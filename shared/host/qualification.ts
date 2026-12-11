import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const reference = new URL("../profiles/claude-text.json", import.meta.url);

export interface RuntimeQualification {
  ok: boolean;
  code: "text-only" | "read-only-unverified";
  message: string;
}

export async function qualifyTextOnly(harness: string): Promise<RuntimeQualification> {
  try {
    // The operator enables the adapter through Coven. Resolve the same registry
    // as the launch command and compare the complete effective source recipe.
    const options = { encoding: "utf8", timeout: 10000 } as const;
    const list = JSON.parse(execFileSync("coven", ["adapter", "list", "--json"], options));
    const adapter = list.find((entry: {id: string}) => entry.id === harness);
    if (harness !== "claude-text" || adapter?.source !== "manifest" ||
        adapter.available !== true || adapter.capabilities?.stream !== true ||
        typeof adapter.manifest_path !== "string") {
      throw new Error("Select the installed claude-text profile for a text-only assignment");
    }
    const installed = await readFile(adapter.manifest_path);
    if (!installed.equals(await readFile(reference))) throw new Error("The installed text-only recipe differs from the verified recipe");
    const runtimeVersion = execFileSync("claude", ["--version"], options).trim();
    const covenVersion = execFileSync("coven", ["--version"], options).trim();
    if (runtimeVersion !== "2.1.345 (Claude Code)" || !/^coven v0\.5\.2(?:\s|$)/.test(covenVersion)) {
      throw new Error(`Unqualified runtime combination: ${covenVersion}, ${runtimeVersion}`);
    }
    return {ok:true, code:"text-only", message:`${covenVersion}, ${runtimeVersion}, verified text-only recipe`};
  } catch (error) {
    return {ok:false, code:"read-only-unverified", message:(error as Error).message};
  }
}
