// Offline stand-in for the CLI process boundary. Each invocation runs in the
// driver's temporary home with no real executable or credentials on PATH.
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
const home = process.env.COVEN_HOME;
const file = name => join(home, name);
const emit = value => console.log(JSON.stringify(value));
// Store synthetic rows in the database so qualification can inspect a private
// snapshot. Close before waiting for signals, like a completed transaction.
const { DatabaseSync } = require("node:sqlite");
function withLedger(fn) {
  const db = new DatabaseSync(file("coven.sqlite3"));
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("CREATE TABLE IF NOT EXISTS fixture (id TEXT PRIMARY KEY, data TEXT)");
    return fn(db);
  } finally {
    db.close();
  }
}
const records = () => withLedger(db => db.prepare("SELECT data FROM fixture").all().map(row => JSON.parse(row.data)));
function save(row) {
  withLedger(db => db.prepare("INSERT OR REPLACE INTO fixture VALUES (?, ?)").run(row.id, JSON.stringify(row)));
}

switch (args[0]) {
  case "--version":
    console.log("coven v0.5.2");
    break;
  case "adapter":
    emit([{ id: "claude-text", source: "manifest", executable: "claude", available: true,
      capabilities: { stream: true }, manifest_path: process.env.COVEN_HARNESS_ADAPTER_MANIFEST }]);
    break;
  case "sessions":
    emit({ sessions: records() });
    break;
  case "vacuum":
    break;
  case "daemon":
    if (args[1] === "start") {
      for (const row of records()) {
        if (row.status === "running" && row.labels.includes("attempt:verify.a1")) {
          save({ ...row, status: "orphaned" });
        }
      }
      fs.writeFileSync(file("daemon"), "");
    } else if (args[1] === "stop") {
      fs.unlinkSync(file("daemon"));
      fs.writeFileSync(file("release"), "");
    } else emit({ status: fs.existsSync(file("daemon")) ? "running" : "stopped" });
    break;
  case "run": {
    const labels = args[args.indexOf("--labels") + 1].split(",");
    const row = { id: randomUUID(), familiar_id: "sage", harness: args[1], labels, status: "running", exit_code: null };
    save(row);
    function finish() {
      save({ ...row, status: "completed", exit_code: 0 });
      const session_id = row.id;
      emit({ type: "system", subtype: "init", session_id, tools: [], permission: "read-only" });
      emit({ type: "system", subtype: "init", session_id, tools: [], permissionMode: "plan",
        claude_code_version: "2.1.345", model: "fixture" });
      const result = labels.includes("attempt:summarize.a1")
        ? fs.readFileSync("results.json", "utf8") : JSON.stringify({ decision: "accept", findings: [] });
      emit({ type: "result", session_id, subtype: "success", is_error: false, result });
    }
    if (labels.includes("attempt:verify.a1")) setTimeout(() => process.exit(42), 20000);
    else if (labels[0].startsWith("control-")) {
      const limit = setTimeout(() => process.exit(42), 25000);
      const timer = setInterval(() => {
        if (fs.existsSync(file("release"))) {
          clearTimeout(limit);
          clearInterval(timer);
          finish();
        }
      }, 50);
    } else finish();
    break;
  }
  default: process.exit(42);
}
