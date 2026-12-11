#!/usr/bin/env node
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const [command, starter, ...args] = process.argv.slice(2);

async function main() {
  if (!starter || !/^[a-z0-9][a-z0-9-]*$/.test(starter)) throw new Error("Expected a starter directory name");
  const domain = join(root, "starters", starter);
  const cli = join(domain, "src", "cli.ts");
  await readFile(cli);
  if (command === "create") {
    if (args.length !== 1) throw new Error("Usage: node harness.mjs create <starter> <new-directory>");
    const dest = resolve(args[0]);
    await mkdir(dest);
    try {
      for (const file of ["shared", "harness.mjs", "package.json", "AGENTS.md"]) {
        await cp(join(root, file), join(dest, file), { recursive: true });
      }
      await cp(domain, join(dest, "starters", starter), {
        recursive: true, filter: src => !["runs", "node_modules"].includes(basename(src)),
      });
    } catch (error) {
      await rm(dest, {recursive:true, force:true});
      throw error;
    }
    console.log(JSON.stringify({directory:dest, starter}));
    return;
  }
  if (command === "verify") {
    if (args.length) throw new Error("Offline verify takes only a starter name");
    const dir = await mkdtemp(join(tmpdir(), "coven-starter-verify-"));
    const result = spawnSync(process.execPath, [cli, "run", "--executor", "scripted", "--json", "--runs-dir", dir], { encoding:"utf8", env:{...process.env, COVEN_HOME:join(dir,"absent")} });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stdout || result.stderr);
    const run = JSON.parse(result.stdout);
    const receipt = JSON.parse(await readFile(join(run.runDir, "receipt.json"), "utf8"));
    const bytes = await readFile(join(run.runDir, receipt.accepted.artifact));
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (receipt.status !== "accepted" || receipt.runId !== run.runId || receipt.accepted.sha256 !== digest) throw new Error("Receipt does not match the accepted artifact");
    console.log(JSON.stringify({ok:true, runDir:run.runDir, runId:run.runId, artifact:receipt.accepted.artifact, sha256:digest}));
    return;
  }
  if (!["preview", "run", "show"].includes(command)) throw new Error("Choose create, preview, verify, run or show");
  process.argv = [process.execPath, cli, command, ...args];
  await import(new URL(`./starters/${starter}/src/cli.ts`, import.meta.url));
}

try {
  await main();
} catch (error) {
  console.error(JSON.stringify({ok:false, error:error.message}));
  process.exitCode = 1;
}
