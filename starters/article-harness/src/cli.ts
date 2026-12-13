import { readFile } from "node:fs/promises";
import { starterCLI } from "../../../shared/cli.ts";
import workflow from "./workflow.ts";
import { policy } from "./policy.ts";

function stripHtmlComments(input: string): string {
  let previous: string;
  let output = input;
  do {
    previous = output;
    output = output.replace(/<!--[\s\S]*?-->/g, "");
  } while (output !== previous);
  return output;
}

const root = new URL("../", import.meta.url);
await starterCLI(root, workflow, policy, async () => {
  const brief = stripHtmlComments(await readFile(new URL(workflow.inputs.brief, root), "utf8"));
  const audience = /^Audience:\s*(.*)$/m.exec(brief)?.[1] ?? "";
  return /mobile/i.test(audience) ? "mobile.trace.json" : "desktop.trace.json";
});
