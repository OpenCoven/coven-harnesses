import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const guide = "docs/architecture/how-a-harness-works.md";
const read = file => readFileSync(file, "utf8");

function checkLinks(base, file) {
  const source = join(base, file);
  for (const [, href] of read(source).matchAll(/\]\(([^)]+)\)/g)) {
    if (href.startsWith("https://")) continue;
    const [path, anchor] = href.split("#");
    const target = path ? resolve(dirname(source), path) : source;
    assert.ok(target.startsWith(resolve(base) + sep) && existsSync(target), file + " → " + href);
    if (anchor) {
      const headings = [...read(target).matchAll(/^#+ (.+)$/gm)].map(m =>
        m[1].toLowerCase().replace(/[^\w -]/g, "").replaceAll(" ", "-"));
      assert.ok(headings.includes(anchor), file + " → " + href);
    }
  }
}

test("documentation links and heading fragments resolve in the checkout", () => {
  for (const name of readdirSync(join(root, "docs"))) {
    if (name.endsWith(".md")) checkLinks(root, "docs/" + name);
  }
});

test("four distinct Mermaid views explain the builder path", () => {
  const blocks = ["README.md", guide].flatMap(file => {
    checkLinks(root, file);
    return [...read(join(root, file)).matchAll(/^```mermaid\n([\s\S]*?)\n```$/gm)].map(m => m[1]);
  });
  assert.equal(blocks.length, 4);
  assert.match(blocks[0], /ScriptedExecutor[\s\S]*CovenExecutor/);
  assert.match(blocks[1], /sequenceDiagram[\s\S]*review\.decided[\s\S]*run\.accepted/);
  assert.match(blocks[2], /review\.a1[\s\S]*review\.a2/);
  assert.match(blocks[3], /SQLite[\s\S]*live-verified/);
});

test("each starter and a second generation keep a self-contained guide", t => {
  const dir = mkdtempSync(join(tmpdir(), "guide-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function create(from, starter, name) {
    const dest = join(dir, name);
    execFileSync(process.execPath, ["harness.mjs", "create", starter, dest, "--name", name], { cwd: from });
    assert.equal(read(join(dest, guide)), read(join(root, guide)));
    assert.deepEqual(readdirSync(join(dest, "docs"), { recursive: true }).sort(), ["architecture", "architecture/how-a-harness-works.md"]);
    for (const file of ["AGENTS.md", guide, "starters/" + name + "/README.md"]) {
      if (file.endsWith("README.md") && !existsSync(join(dest, file))) continue;
      checkLinks(dest, file);
    }
    return dest;
  }
  checkLinks(root, "AGENTS.md");
  for (const starter of ["inventory-variance", "test-report", "article-harness"]) {
    const name = starter + "-copy";
    const copy = create(root, starter, name);
    if (starter === "inventory-variance") create(copy, name, "large-gaps");
  }
});
