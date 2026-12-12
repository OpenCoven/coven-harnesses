#!/usr/bin/env node
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const [command, starter, ...args] = process.argv.slice(2);
const validName = /^[a-z0-9][a-z0-9-]*$/;

async function nameWorkflow(directory, name) {
  // Change only the starter's literal workflow name. Capabilities, policy
  // versions and fixture text have separate meanings even if they match it.
  const file = join(directory, "src", "workflow.ts");
  const source = await readFile(file, "utf8");
  const declaration = /^(export default\s*\{\s*name:\s*)(["'])([a-z0-9-]+)\2/m;
  if (source.match(declaration)?.[3] !== starter) {
    throw new Error(`--name requires src/workflow.ts to start its default export with name: "${starter}"`);
  }
  await writeFile(file, source.replace(declaration, `$1"${name}"`));
}

async function main() {
  if (!starter || !validName.test(starter)) throw new Error("Expected a starter directory name");
  const domain = join(root, "starters", starter);
  const cli = join(domain, "src", "cli.ts");
  await readFile(cli);
  if (command === "create") {
    if (args.length !== 1 && !(args.length === 3 && args[1] === "--name")) {
      throw new Error("Usage: node harness.mjs create <starter> <new-directory> [--name <workflow>]");
    }
    const name = args[2] ?? starter;
    if (!validName.test(name)) throw new Error("Expected a lowercase workflow name starting with a letter or digit and containing only letters, digits and hyphens");
    const dest = resolve(args[0]);
    const copy = join(dest, "starters", name);
    await mkdir(dest);
    try {
      for (const file of ["shared", "harness.mjs", "package.json", "AGENTS.md", "docs/architecture/how-a-harness-works.md"]) {
        await cp(join(root, file), join(dest, file), { recursive: true });
      }
      await cp(domain, copy, {
        recursive: true, filter: src => src === domain || !["runs", "node_modules"].includes(basename(src)),
      });
      if (name !== starter) await nameWorkflow(copy, name);
    } catch (error) {
      await rm(dest, {recursive:true, force:true});
      throw error;
    }
    console.log(JSON.stringify({ directory: dest, starter: name }));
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
