/**
 * The decision index on adhere's own eval: how each decision model of
 * `decision-index-arms.ts` judges adhere's questions beside Jev, on the
 * planted files and adhere's `src/`, as `providers.ts` asks its three. Every
 * arm asks adhere's judge questions as adhere sends them. A request a model
 * refuses is left out and counted, so a run of many arms is not lost to one.
 * `decision-index-repos.ts` is the same arms on the four repos.
 *
 * Names the arms to run after the results file, or none for them all, with
 * the keys of those arms in the environment; `decision-index-arms.ts` says
 * which. One file per arm can be rescored together.
 *
 *   bun eval/studies/decision-index.ts <results.json> [arm…]
 *   bun eval/studies/decision-index.ts --rescore <results.json…>
 */
import { runStudy } from "../harness.ts";
import { chosen } from "./decision-index-arms.ts";

const [first, ...names] = process.argv.slice(2);
// Rescoring reads its arms from the files after `--rescore`: those are not arm names, and it asks no provider.
runStudy(first === "--rescore" ? [] : chosen(names), true);
