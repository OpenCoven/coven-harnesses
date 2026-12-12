import { knownCopilotVersion } from "./qualification.ts";
import type { ExecutionOutput } from "./types.ts";

const model = "gpt-5.6-sol";

/** Coven frames carry the ledger ID. The enclosed Copilot JSONL has its own session ID. */
export function parseCopilotResult(stdout: string): ExecutionOutput | null {
  try {
    const frames = stdout.trim().split("\n").map(line => JSON.parse(line));
    const init = frames[0];
    const end = frames.at(-1);
    if (init.type !== "system" || init.subtype !== "init" || init.permission !== "read-only" ||
        (init.tools !== undefined && (!Array.isArray(init.tools) || init.tools.length !== 0)) ||
        typeof init.session_id !== "string" || !init.session_id ||
        end.type !== "result" || end.subtype !== "success" || end.is_error !== false ||
        frames.some(frame => frame.session_id !== init.session_id)) return null;
    const chunks: string[] = [];
    for (const frame of frames.slice(1, -1)) {
      if (frame.type === "user") continue;
      if (frame.type !== "output" || typeof frame.text !== "string") return null;
      chunks.push(frame.text);
    }
    // The PTY can echo its EOF keystroke before the first record. Drop only
    // this exact prefix. JSON records may span multiple outer frames.
    const rows = chunks.join("").trim().replace(/^\^D\x08\x08/, "").split(/\r?\n/).map(line => JSON.parse(line));
    const first = rows[0];
    const last = rows.at(-1);
    const nativeId = first.data?.sessionId;
    if (first.type !== "session.start" || first.data.producer !== "copilot-agent" ||
        !knownCopilotVersion(first.data.copilotVersion) || first.data.selectedModel !== model ||
        typeof nativeId !== "string" || !nativeId.trim() || nativeId === init.session_id || last.type !== "result" ||
        last.exitCode !== 0 || last.sessionId !== nativeId ||
        (end.harness_session_id != null && end.harness_session_id !== nativeId)) return null;

    let answer: string | undefined;
    let checkedTools = false;
    let successfulCall = false;
    let finalCall = false;
    for (const row of rows.slice(1, -1)) {
      const data = row.data;
      if (["session.start", "session.error", "result"].includes(row.type) || row.type.startsWith("tool.")) return null;
      if (row.type === "model.call_start" && data.model !== model) return null;
      if (row.type === "model.call_final_result") {
        if (data.model !== model || data.result !== "success") return null;
        finalCall = true;
      }
      if (row.type === "model.call_finished") {
        if (data.outcome !== "success") return null;
        successfulCall = true;
      }
      if (row.type === "assistant.message") {
        if (!Array.isArray(data.toolRequests) || data.toolRequests.length || data.model !== model) return null;
        if (data.phase === "final_answer") {
          if (answer !== undefined || typeof data.content !== "string" || !data.content.trim()) return null;
          answer = data.content;
        }
      }
      if (row.type === "session.usage_checkpoint") {
        if (!Array.isArray(data.promptCacheBreakState) || !data.promptCacheBreakState.length) return null;
        for (const checkpoint of data.promptCacheBreakState) {
          const tools = checkpoint.models?.[model]?.tools;
          if (Object.keys(checkpoint.models ?? {}).length !== 1 || !Array.isArray(tools) || tools.length) return null;
        }
        checkedTools = true;
      }
    }
    return answer && successfulCall && finalCall && checkedTools ? {text: answer, sessionId: init.session_id, backendSessionId: nativeId, nativeRuntime: { version: first.data.copilotVersion, model }} : null;
  } catch {
    return null;
  }
}
