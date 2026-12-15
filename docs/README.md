# Coven Harnesses

Build a workflow that can answer two questions after a run has finished. Which output did the reviewer see? What evidence shows that the exported file satisfies the rules?

Start with [your first workflow](first-workflow.md) to reconcile a stock count offline. You’ll produce a receipt, then give the reviewer a plausible mistake to approve and see the verifier catch it.

## Choose a starter

| If you need to… | Start with | What the verifier checks |
| --- | --- | --- |
| Compare two sets of records | [Inventory variance](../starters/inventory-variance/README.md) | Every changed SKU appears once with the correct sign and quantity |
| Preserve results while changing their presentation | [Test report](../starters/test-report/) | Every input case retains its recorded outcome |
| Coordinate parallel work and revisions | [Article harness](../starters/article-harness/) | Claims can be traced to source text |

## Where the workflow runs

The [Coven runtime docs](https://github.com/OpenCoven/coven-docs/blob/main/content/docs/harnesses/index.mdx) use *harness* for an executable such as Claude Code that Coven launches. In this repository a *workflow* describes a job, its inputs, the capabilities it needs and the rules for accepting an answer. For example, `stock-check` is a workflow name. Use `node harness.mjs run stock-check` in the generated project. The operator selects which familiar and runtime handle live work.

The [ownership diagram](../README.md#who-owns-each-decision) shows where a recorded run and a live run meet. To add an executable that Coven can launch, start with [coven-runtimes](https://github.com/OpenCoven/coven-runtimes).

## Read next

- [Follow a run from inputs to receipt](architecture/how-a-harness-works.md) to see execution, interruption and inspection diagrams.
- [Customize a starter](../AGENTS.md#customize-the-domain) to change the rule, fixtures, instructions and tests together.
- [Command reference](commands.md) explains which commands create runs and which inspect saved evidence.
- [Troubleshooting](troubleshooting.md) covers unexpected approvals, missing evidence and interrupted runs.

## Qualification and support

[Check a standalone project](qualification/portable-command.md) offline first. Before making provider calls, check the [supported combinations](../README.md#run-a-named-workflow-live) and [operator setup](../AGENTS.md#select-a-live-text-only-runtime). A successful offline run exercises recorded responses. Each live platform and backend needs its own evidence.

| Question | Evidence or procedure |
| --- | --- |
| Which artifacts were checked on macOS? | [Inventory](qualification/inventory-variance.md) and [test report](qualification/test-report.md) |
| Can the operator change backends without editing the workflow? | [One workflow on two runtimes](qualification/second-runtime.md) |
| Can a workflow recover an interrupted review? | [Live recovery](qualification/live-recovery.md) |
| Did the daemon preserve a separate running session? | [Native recovery](qualification/native-recovery.md) |

For design history, see the [canonical template proposal](proposals/canonical-harness-template.md). Use the command reference and the qualification reports for current behavior.
