# Reconcile inventory

The `reconcile` step reads `expected.json` and `counted.json`. Each file contains an array of unique, nonblank SKU strings and nonnegative safe integer quantities. A missing SKU counts as zero. The `review` step reads both inputs and the proposed result. Both steps require `inventory-reconciliation`.

The accepted `variance.json` is an array of objects with exactly two fields, `sku` and `variance`. Include each changed SKU once in any order. Compute variance as counted minus expected.

| SKU | Expected | Counted | Export |
|---|---:|---:|---|
| A | 10 | 10 | Omitted |
| B | 8 | 5 | −3 |
| C | 3 | 5 | +2 |
| D | 0 | 4 | +4 |

## Change a result offline

From the project root, run the preview and verification commands in [the builder guide](../../AGENTS.md). In the standalone copy, edit the following files inside the single starter directory.

1. In `counted.json`, change C from 5 to 6. Run verification again. The recorded producer still returns 2 for C, so the verifier refuses the result even though the recorded reviewer accepts it.
2. In `fixtures/recorded.trace.json`, change C's variance in `steps.reconcile[0].output` to 3. Rerun verification. Compare the new `variance.json` and digest with the first run. Each run keeps its own input snapshot.
3. To change the acceptance rule, update the shared instruction for both steps in `src/workflow.ts`, the calculation in `src/verify.ts` and the policy version in `src/policy.ts`. For example, a minimum discrepancy of two units requires omitting both +1 and −1. Exercise both signs and the threshold in `tests/verify.test.ts`, then update the recorded output for any affected inputs.

The offline binding uses a demo familiar. For live work, map `inventory-reconciliation` to an existing familiar in the operator's binding file and follow the text-only runtime instructions in the builder guide.
