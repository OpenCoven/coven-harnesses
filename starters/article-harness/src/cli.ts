import { readFile } from "node:fs/promises";
import { starterCLI } from "../../../shared/cli.ts";
import workflow from "./workflow.ts";
import { policy } from "./policy.ts";

const root = new URL("../", import.meta.url);
await starterCLI(root, workflow, policy, async () => {
  const brief = (await readFile(new URL(workflow.inputs.brief, root), "utf8")).replace(/<!--[\s\S]*?-->/g, "");
  const audience = /^Audience:\s*(.*)$/m.exec(brief)?.[1] ?? "";
  return /mobile/i.test(audience) ? "mobile.trace.json" : "desktop.trace.json";
});
