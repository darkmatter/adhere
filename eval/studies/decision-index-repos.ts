/**
 * The decision index on four open-source repos, beside `decision-index.ts`
 * on adhere's own eval: how each decision model of `decision-index-arms.ts`
 * judges and locates findings beside Jev, on dub, immich, hono, and
 * excalidraw. It is `providers-repos.ts`'s suite with these arms, against the
 * same labels: `presets-labels.json`'s findings and `providers-labels.json`'s.
 * `decision-index-labels.json` holds the findings only this study's models
 * reported, labeled the same way.
 * A request a model refuses is left out and counted, and a finding it fails
 * to locate counts as not located.
 *
 * Names the arms to run after the results file, or none for them all, with
 * the keys of those arms in the environment; `decision-index-arms.ts` says
 * which. One file per arm can be rescored together.
 *
 *   bun eval/studies/decision-index-repos.ts <results.json> [arm…]
 *   bun eval/studies/decision-index-repos.ts --rescore <results.json…>
 */
import { chosen } from "./decision-index-arms.ts";
import { reposStudy } from "./providers-repos.ts";

const [first, ...names] = process.argv.slice(2);
// Rescoring reads its arms from the files after `--rescore`: those are not arm names, and it asks no provider.
reposStudy(first === "--rescore" ? [] : chosen(names), [
  "presets-labels.json",
  "providers-labels.json",
  "decision-index-labels.json",
]);
