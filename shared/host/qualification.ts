import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { Preflight, NativeRuntime } from "./types.ts";

const profiles = new Map([
  ["claude-text", {
    executable: "claude", versionArgs: ["--version"], versions: [
      ["0.5.2", "2.1.345 (Claude Code)"],
      ["0.5.3", "2.1.346 (Claude Code)"],
    ],
    sha256: "a181d8e4710ce2f95470c786b8e0682dc8a762ea9ec6b7a238a7eb7814f51315", stream: true,
  }],
  ["copilot-text", {
    executable: "copilot", versionArgs: ["--no-auto-update", "--version"], versions: [
      ["0.5.2", "GitHub Copilot CLI 1.0.119."],
      ["0.5.3", "GitHub Copilot CLI 1.0.119."],
      ["0.5.3", "GitHub Copilot CLI 1.0.125."],
    ],
    sha256: "051619c2bfbeba88f3438ab588592000c30616eef2240abd307fdc44d579215e", stream: false,
  }],
]);

export interface RuntimeQualification {
  harness: string;
  ok: boolean;
  code: "text-only" | "read-only-unverified";
  message: string;
  observed?: Preflight;
  action?: string;
}

export function supported(runtime: Preflight): boolean {
  const profile = profiles.get(runtime.profile);
  const version = /^coven v(\S+)/.exec(runtime.coven)?.[1];
  return !!profile && runtime.manifestSha256 === profile.sha256 &&
    profile.versions.some(([cli, backend]) => cli === version && backend === runtime.backend);
}

// Native parser eligibility is necessary. Execution also binds the selected
// CLI, manifest and exact backend to the observed session through matchesNative.
export function knownCopilotVersion(version: unknown): boolean {
  return typeof version === "string" && !!profiles.get("copilot-text")?.versions.some(
    ([, backend]) => backend === "GitHub Copilot CLI " + version + ".",
  );
}

export function matchesNative(runtime: Preflight, native?: NativeRuntime): boolean {
  if (!native || typeof native.version !== "string" || typeof native.model !== "string" || !native.model.trim()) return false;
  return runtime.profile === "claude-text"
    ? runtime.backend === native.version + " (Claude Code)"
    : runtime.backend === "GitHub Copilot CLI " + native.version + "." && native.model === "gpt-5.6-sol";
}

export async function qualifyTextOnly(harness: string): Promise<RuntimeQualification> {
  let observed: Preflight | undefined;
  const profile = profiles.get(harness);
  let action = "Select a verified claude-text or copilot-text manifest and install its executable";
  try {
    // The operator enables the adapter through Coven. Resolve the same registry
    // as the launch command and compare the complete effective source recipe.
    const options = { encoding: "utf8", timeout: 10000 } as const;

    if (!profile) throw new Error("Select a qualified text-only adapter");
    const list = JSON.parse(execFileSync("coven", ["adapter", "list", "--json"], options));
    const adapter = list.find((entry: {id: string}) => entry.id === harness);
    if (adapter?.source !== "manifest" ||
        adapter.available !== true || adapter.executable !== profile.executable || adapter.capabilities?.stream !== profile.stream ||
        typeof adapter.manifest_path !== "string") {
      throw new Error("Selected adapter is unavailable or lacks the verified text-only profile");
    }
    const installed = await readFile(adapter.manifest_path);
    observed = {
      profile: harness,
      manifestSha256: createHash("sha256").update(installed).digest("hex"),
      backend: execFileSync(profile.executable, profile.versionArgs, options).trim().split(/\r?\n/)[0],
      coven: execFileSync("coven", ["--version"], options).trim(),
    };
    if (observed.manifestSha256 !== profile.sha256) {
      action = `Restore shared/profiles/${harness}.json and select it via COVEN_HARNESS_ADAPTER_MANIFEST`;
      throw new Error("The installed text-only recipe differs from the verified recipe");
    }
    const description = `${observed.coven}, ${observed.backend}`;
    if (!supported(observed)) {
      action = profile.versions.map(([cli, backend]) => `Coven ${cli} with ${backend}`).join(" or ");
      const missingStart = harness === "copilot-text" && /^GitHub Copilot CLI 1\.0\.(103|107)\.$/.test(observed.backend);
      const detail = missingStart ? " Native session.start evidence is required and was absent in qualification." : "";
      throw new Error(`Unqualified runtime combination: ${description}${detail}`);
    }
    return {harness, observed, ok:true, code:"text-only", message:`${description}, verified text-only recipe`};
  } catch (error) {
    return {harness, observed, action, ok:false, code:"read-only-unverified", message:(error as Error).message};
  }
}
