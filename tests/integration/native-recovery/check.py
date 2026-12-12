"""Run with python3 tests/integration/native-recovery/check.py /path/to/native/coven."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


def wait_for(predicate, what):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.05)
    raise TimeoutError(what)


def state(pid):
    result = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True)
    if result.returncode == 1 and not result.stderr and not result.stdout.strip():
        return ""
    result.check_returncode()
    return result.stdout.strip()


def snapshot(folder):
    return {p: (p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).digest())
            for p in folder.rglob("*") if p.is_file()}


def check(binary, home, start_first):
    node = Path(shutil.which("node"))
    (home / "coven").symlink_to(binary)
    worker = home / "recovery-worker"
    shutil.copyfile(HERE / "worker.py", worker)
    worker.chmod(0o700)
    domain = ROOT / "starters/test-report"
    shutil.copyfile(domain / "fixtures/familiars.toml", home / "familiars.toml")
    shutil.copyfile(domain / "results.json", home / "results.json")
    (home / "config.toml").write_text('gateway_url = "http://127.0.0.1:1"\n')
    manifest = json.loads((ROOT / "shared/profiles/claude-text.json").read_text())
    manifest["adapters"][0].update(id="recovery-fixture", executable=worker.name)
    (home / "fixture.json").write_text(json.dumps(manifest))
    env = dict(PATH=f"{home}:{node.parent}:/usr/bin:/bin", HOME=str(home), COVEN_HOME=str(home),
               COVEN_HARNESS_ADAPTER_MANIFEST=str(home / "fixture.json"))

    def call(*args):
        return subprocess.check_output(args, cwd=home, env=env, text=True, timeout=90)

    def ledger():
        rows = json.loads(call(binary, "sessions", "--all", "--json"))["sessions"]
        return {s["id"]: s for s in rows}

    def launch(*args):
        return subprocess.Popen(args, env=env, cwd=home, start_new_session=True, stdout=subprocess.DEVNULL)

    def barrier(role, proc):
        def ready():
            if proc.poll() is not None:
                raise RuntimeError(f"{role} exited early with {proc.returncode}")
            path = home / role
            return path.exists() and path.stat().st_size

        wait_for(ready, role)
        sid, child, parent = json.loads((home / role).read_text())
        assert os.getpgid(parent) == proc.pid
        assert int(subprocess.check_output(["ps", "-o", "ppid=", "-p", str(child)])) == parent
        assert ledger()[sid]["status"] == "running"
        return sid, child, parent

    print(json.dumps(dict(version=call(binary, "--version").strip(), fixture=True,
                          startBeforeResume=start_first)), flush=True)
    workflow = [node, HERE / "workflow.mjs", home / "runs"]
    control = launch(binary, "run", "recovery-fixture", "--familiar", "sage", "--permission",
                     "read-only", "--stream-json", "--archive", "--labels", "control", "control")
    job = None
    started = False
    try:
        live, worker_pid, parent = barrier("control", control)
        assert parent == control.pid
        # The stream worker can have a separate process group. Hold it at its
        # file barrier while the actual CLI owner is suspended.
        control.send_signal(signal.SIGSTOP)
        wait_for(lambda: "T" in state(control.pid), "control suspension")
        job = launch(*workflow)
        dead, review_pid, supervisor = barrier("review", job)
        group = [job.pid, supervisor, review_pid]
        folder, = (home / "runs").glob("run-*")
        events = folder / "events.jsonl"
        initial = [json.loads(line) for line in events.read_text().splitlines()]
        producer, = [e for e in initial if e["type"] == "attempt.completed"]
        assert producer["attemptId"] == "summarize.a1"
        samples = []

        def observe(phase):
            rows = ledger()
            assert rows[producer["sessionId"]]["status"] == "completed"
            sample = dict(phase=phase, control=live, review=dead, controlStatus=rows[live]["status"],
                          reviewStatus=rows[dead]["status"], controlState=state(control.pid),
                          controlPid=control.pid, controlWorker=worker_pid, pids=group)
            samples.append(sample)
            print(json.dumps(sample), flush=True)
            if phase != "released":
                assert "T" in sample["controlState"] and state(worker_pid)

        observe("before")
        assert samples[0]["reviewStatus"] == "running"
        assert job.poll() is None and os.getpgid(job.pid) == job.pid
        os.killpg(job.pid, signal.SIGKILL)
        assert job.wait(timeout=30) == -signal.SIGKILL
        wait_for(lambda: not any(state(pid) for pid in group), "review process group death")
        observe("killed")
        for action in (["start", "resume"] if start_first else ["resume", "start"]):
            if action == "start":
                started = True
                call(binary, "daemon", "start")
                observe("started")
            else:
                call(*workflow, folder.name)
                observe("resumed")
        journal = [json.loads(line) for line in events.read_text().splitlines()]
        assert sum(e["type"] == "run.accepted" for e in journal) == 1
        assert [e["attemptId"] for e in journal if e["type"] == "attempt.dispatched"] == [
            "summarize.a1", "verify.a1", "verify.a2"]
        assert [e["attemptId"] for e in journal if e["type"] == "attempt.abandoned"] == ["verify.a1"]
        call(binary, "daemon", "restart")
        observe("restarted")
        before = snapshot(folder), ledger()
        result = json.loads(call(node, ROOT / "shared/qualify.mjs", "test-report", "--run-dir", folder, "--json"))
        assert (snapshot(folder), ledger()) == before
        assert len(before[1]) == 4
        assert result["ok"] and result["review"]["attemptId"] == "verify.a2"
        assert result["sessions"][0]["sessionId"] == producer["sessionId"]
        assert result["interruptedSessions"][0]["sessions"][0]["id"] == dead
        print(json.dumps(dict(run=folder.name, accepted=result["accepted"], sessions=result["sessions"])), flush=True)
        (home / "release").touch()
        control.send_signal(signal.SIGCONT)
        assert control.wait(timeout=45) == 0
        wait_for(lambda: not state(worker_pid), "control worker exit")
        observe("released")
        finished = [live, *[s["sessionId"] for s in result["sessions"]]]
        assert len(set([dead, *finished])) == 4
        for sid in [dead, *finished]:
            history = json.loads(call(binary, "sessions", "events", sid, "--json"))
            assert not history["hasMore"]
            exits = [e for e in history["events"] if e["kind"] == "exit"]
            assert len(exits) == (0 if sid == dead else 1), (sid, exits)
        assert samples[-1]["controlStatus"] == "completed"
        startup = next(i for i, s in enumerate(samples) if s["phase"] == "started")
        assert all(s["reviewStatus"] == "orphaned" for s in samples[startup:])
        assert all(s["controlStatus"] == "running" for s in samples[:-1]), "live control falsely orphaned"
    finally:
        for proc in (job, control):
            if proc and proc.poll() is None:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=20)
        if started:
            call(binary, "daemon", "stop")
            status = json.loads(call(binary, "daemon", "status", "--json"))
            assert status["status"] == "stopped", status
            print(json.dumps(dict(daemon="stopped")), flush=True)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization so assertions are enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    parser.add_argument("--cycles", type=int, default=1, help="alternate startup before and after resume")
    options = parser.parse_args()
    if options.cycles < 1:
        parser.error("cycles must be positive")
    for index in range(options.cycles):
        with tempfile.TemporaryDirectory(prefix="recover-", dir="/tmp") as scratch:
            check(options.binary.resolve(strict=True), Path(scratch).resolve(), index % 2 == 1)
