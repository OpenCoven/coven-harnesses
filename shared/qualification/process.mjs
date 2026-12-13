import { spawn, execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

// Never reconstruct a process group from a pid file, ledger or caller input.
export function supervisor(env, cwd, record) {
  const active = new Set();
  let stopping = false;
  function launch(command, args, timeout = 30000, cleanup = false) {
    if (stopping && !cleanup) throw Error("interrupted");
    const proc = spawn(command, args, { env, cwd, detached: true, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    let failure;
    function signal(name, group = true) {
      if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return false;
      try {
        process.kill(group ? -proc.pid : proc.pid, name);
        return true;
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
        return false;
      }
    }
    active.add(signal);
    const timer = setTimeout(() => {
      failure = "timeout";
      proc.stdout.destroy();
      signal("SIGKILL");
    }, timeout);
    proc.stdout.setEncoding("utf8").on("data", chunk => {
      if (stdout.length + chunk.length > 8 * 1024 * 1024) {
        failure = "output limit";
        signal("SIGKILL");
      } else stdout += chunk;
    });
    const done = new Promise(resolve => {
      proc.on("error", error => { failure = error.code; });
      proc.once("close", (code, killed) => {
        clearTimeout(timer);
        active.delete(signal);
        const result = { pid: proc.pid, code, signal: killed, failure };
        record({ command, args, ...result });
        resolve({ ...result, stdout });
      });
    });
    function state() {
      if (!signal(0, false)) return null;
      return execFileSync("/bin/ps", ["-o", "stat=", "-p", String(proc.pid)],
        { timeout: 3000, encoding: "utf8" }).trim();
    }
    return { done, signal, state, pid: proc.pid, alive: () => signal(0, false) };
  }
  function stop() {
    stopping = true;
    for (const signal of active) signal("SIGKILL");
  }
  return { launch, stop };
}

export async function observe(child, sample, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && child.alive()) {
    const result = await sample();
    if (result && child.alive()) return result;
    await sleep(100);
  }
  throw Error("no in-flight native attempt observed");
}

export function verifyRecovery(states, exit) {
  const phases = ["before", "after signal", "after resume", "vacuum", "startup", "status", "released"];
  if (states.length !== phases.length || states.some((s, i) => s.phase !== phases[i])) {
    throw Error("incomplete reconciliation observations");
  }
  if (states.slice(0, -1).some(s => !s.alive || !s.state?.includes("T") || s.control !== "running")) throw Error("live control lost ownership");
  if (states.slice(0, -1).some(s => s.controlExit != null) ||
      states.some(s => s.original === "orphaned" && s.originalExit != null)) {
    throw Error("unexpected exit on a suspended control or orphaned review");
  }
  if (states.at(-1).control !== "completed" || states.at(-1).controlExit !== 0 || exit !== 0) throw Error("control failed to complete");
  const terminal = ["orphaned", "failed", "killed", "cancelled"];
  if (states.slice(-3).some(s => !terminal.includes(s.original))) throw Error("dead review unresolved");
}
