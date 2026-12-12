import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const profiles = new Map([
  ["claude-text", {
    executable: "claude", versionArgs: ["--version"], version: "2.1.345 (Claude Code)",
    sha256: "a181d8e4710ce2f95470c786b8e0682dc8a762ea9ec6b7a238a7eb7814f51315", stream: true,
  }],
  ["copilot-text", {
    executable: "copilot", versionArgs: ["--no-auto-update", "--version"], version: "GitHub Copilot CLI 1.0.119.",
    sha256: "051619c2bfbeba88f3438ab588592000c30616eef2240abd307fdc44d579215e", stream: false,
  }],
]);

export interface RuntimeQualification {
  harness: string;
  ok: boolean;
  code: "text-only" | "read-only-unverified";
  message: string;
}

export async function qualifyTextOnly(harness: string): Promise<RuntimeQualification> {
  try {
    // The operator enables the adapter through Coven. Resolve the same registry
    // as the launch command and compare the complete effective source recipe.
    const options = { encoding: "utf8", timeout: 10000 } as const;
    const profile = profiles.get(harness);
    if (!profile) throw new Error("Select a qualified text-only adapter");
    const list = JSON.parse(execFileSync("coven", ["adapter", "list", "--json"], options));
    const adapter = list.find((entry: {id: string}) => entry.id === harness);
    if (adapter?.source !== "manifest" ||
        adapter.available !== true || adapter.executable !== profile.executable || adapter.capabilities?.stream !== profile.stream ||
        typeof adapter.manifest_path !== "string") {
      throw new Error("Selected adapter is unavailable or lacks the verified text-only profile");
    }
    const installed = await readFile(adapter.manifest_path);
    if (createHash("sha256").update(installed).digest("hex") !== profile.sha256) throw new Error("The installed text-only recipe differs from the verified recipe");
    const runtimeVersion = execFileSync(profile.executable, profile.versionArgs, options).trim().split(/\r?\n/)[0];
    const covenVersion = execFileSync("coven", ["--version"], options).trim();
    if (runtimeVersion !== profile.version || !/^coven v0\.5\.2(?:\s|$)/.test(covenVersion)) {
      throw new Error(`Unqualified runtime combination: ${covenVersion}, ${runtimeVersion}`);
    }
    return {harness, ok:true, code:"text-only", message:`${covenVersion}, ${runtimeVersion}, verified text-only recipe`};
  } catch (error) {
    return {harness, ok:false, code:"read-only-unverified", message:(error as Error).message};
  }
}
