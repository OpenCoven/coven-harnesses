import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { copyFile, lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { join, sep } from "node:path";

export function incomplete(message) {
  return Object.assign(new Error(message), { incomplete: true });
}

// Opening even a read-only WAL database can create -shm and -wal files.
// Stage a stable database and its committed WAL frames before SQLite sees
// either file. SQLite rebuilds the shared-memory index in the private home.
async function stageLedger(home, scratch) {
  const database = "coven.sqlite3";
  async function fingerprint(name) {
    try {
      const file = await lstat(join(home, name), { bigint: true });
      if (!file.isFile()) throw Error("Unexpected ledger file type: " + name);
      return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join("/");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  async function state() {
    if (await fingerprint(database + "-journal")) throw Error("Rollback journal present");
    return [await fingerprint(database), await fingerprint(database + "-wal")];
  }
  const [main, wal] = await state();
  if (!main) throw Error("Missing ledger");
  await copyFile(join(home, database), join(scratch, database));
  if (wal) await copyFile(join(home, database + "-wal"), join(scratch, database + "-wal"));
  const [current, log] = await state();
  if (main !== current || wal !== log) throw Error("Ledger changed during inspection. Retry when stable");
}

async function sessions(dir) {
  if (!process.env.COVEN_HOME?.trim()) throw incomplete("Set COVEN_HOME to the isolated ledger for this run");
  const home = await realpath(process.env.COVEN_HOME).catch(() => undefined);
  if (!home) throw incomplete("Cannot resolve COVEN_HOME. Select the isolated home used for this run");
  const run = await realpath(dir);
  if (home === run || home.startsWith(run + sep)) throw new Error("Choose a ledger outside the run directory");
  const ledger = await lstat(join(home, "coven.sqlite3")).catch(() => undefined);
  if (!ledger?.isFile()) throw incomplete("Missing coven.sqlite3 in COVEN_HOME. Select the isolated home used for this run");
  // Even a sessions query can migrate a previous CLI's ledger. Give Coven a
  // transactionally consistent private snapshot, never the operator's store.
  const temp = await realpath(tmpdir());
  if (temp === run || temp.startsWith(run + sep)) throw incomplete("Choose a temporary directory outside the run");
  const scratch = await mkdtemp(join(temp, "qualification-ledger-"));
  let result;
  try {
    await stageLedger(home, scratch);
    result = spawnSync("coven", ["sessions", "--all", "--json"], {
      encoding: "utf8", timeout: 30000, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, COVEN_HOME: scratch },
    });
  } catch (error) {
    throw incomplete("Cannot snapshot the selected ledger: " + error.message);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  if (result.status !== 0) {
    throw incomplete("Cannot read coven sessions --all --json: " + (result.error?.code ?? result.signal ?? result.status));
  }
  let rows;
  try { rows = JSON.parse(result.stdout)?.sessions; } catch { /* handled below */ }
  if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string")) throw incomplete("Expected a sessions array from coven sessions --all --json");
  return rows;
}

function labelsMatch(row, report, attempt) {
  if (!Array.isArray(row.labels) || row.familiar_id !== attempt.familiar) return false;
  const labels = { run: report.runId, attempt: attempt.attemptId, harness: report.workflow.replace(/[^\w.-]+/g, "-") };
  return Object.entries(labels).every(([key, value]) => {
    const found = row.labels.filter(label => typeof label === "string" && label.startsWith(key + ":"));
    return found.length === 1 && found[0] === key + ":" + value;
  });
}

export async function verifyLedger(report) {
  const rows = await sessions(report.runDir);
  const { attempts } = report;
  report.interruptedSessions = [];
  for (const attempt of attempts.filter(a => a.status !== "completed")) {
    const matches = rows.filter(row => labelsMatch(row, report, attempt));
    report.interruptedSessions.push({
      attemptId: attempt.attemptId, status: attempt.status,
      sessions: matches.map(({ id, status, exit_code }) => ({ id, status, exitCode: exit_code })),
    });
  }
  report.sessions = [];
  const ids = new Set();
  for (const attempt of attempts.filter(a => a.status === "completed")) {
    const { sessionId, backendSessionId, attemptId } = attempt;
    if (typeof sessionId !== "string" || !sessionId.trim()) throw incomplete(attemptId + " lacks a ledger ID");
    if (report.executor === "coven:copilot-text" &&
        (typeof backendSessionId !== "string" || !backendSessionId.trim() || backendSessionId === sessionId ||
         ids.has(backendSessionId))) {
      throw new Error(attemptId + " requires a distinct Copilot provider session ID");
    }
    const found = rows.filter(row => row.id === sessionId);
    if (!found.length) throw incomplete(attemptId + " session missing from selected ledger. Check COVEN_HOME");
    const [row] = found;
    if (found.length !== 1 || ids.has(sessionId) || !labelsMatch(row, report, attempt) ||
        row.harness !== report.executor.slice(6)) {
      throw new Error(attemptId + " ledger ID, labels, harness or familiar mismatch");
    }
    ids.add(sessionId);
    if (backendSessionId) ids.add(backendSessionId);
    report.sessions.push({ attemptId, sessionId, backendSessionId, status: row.status, exitCode: row.exit_code });
    if (row.status !== "completed" || row.exit_code !== 0) throw new Error(attemptId + " ledger session did not complete successfully");
  }
}
