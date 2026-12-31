import { LoopsUnavailable, scoreArgv } from "#loops/runner.ts";
import { type Score } from "#loops/score.ts";
import { readAdapter, readHeldOut, runJob } from "#loops/state.ts";
import { Credentials } from "#services/Credentials.ts";
import { projectStore } from "#workflows/transcript-runs.ts";
import { Effect, Path, Stream } from "effect";

/** The most one `adhere loops ask` may spend by the job's meter: one answer costs far less. */
const ASK_MAX_USD = 0.5;

/** The names a sample job's answers carry for the two models. */
const BASE = "base";
const TUNED = "tuned";

/** One answer from the tuned adapter to `prompt`, sampled as the training sampled its answers. */
export const askAdapter = Effect.fn("loops.ask")(function* (prompt: string) {
  const root = (yield* Path.Path).resolve();
  const store = yield* projectStore(root);
  const adapter = yield* readAdapter(store);
  const key = yield* (yield* Credentials).key("baseten");
  let answer: string | undefined;
  yield* runJob(
    store,
    (cleanup) => ({
      mode: "sample",
      cwd: root,
      model: adapter.baseModel,
      system: adapter.system,
      targets: [{ name: TUNED, modelPath: adapter.adapter }],
      prompts: [{ id: "ask", text: prompt }],
      samples: 1,
      maxTokens: adapter.maxTokens,
      maxUsd: ASK_MAX_USD,
      score: null,
      cleanup,
    }),
    key,
  ).pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        if (event.event === "answer") answer = event.text;
      }),
    ),
  );
  return answer ?? (yield* LoopsUnavailable.make({ message: "The tuned model gave no answer." }));
});

/** One model's answers to the held-out prompts, added up. */
export interface Totals {
  readonly answers: number;
  /** Answers the rule judge could not score. They count in no other total. */
  readonly unscored: number;
  readonly findings: number;
  /** Answers with code a rule judged. */
  readonly withCode: number;
  /** Lines of code that are not blank, which shows a model that learned to answer with next to nothing. */
  readonly codeLines: number;
}

export interface Comparison {
  /** The tuned adapter's checkpoint. */
  readonly adapter: string;
  /** Held-out prompts asked. */
  readonly prompts: number;
  /** Answers asked of each model for each prompt. */
  readonly samples: number;
  readonly base: Totals;
  readonly tuned: Totals;
  /** Whether every tuned answer was scored and holds code a rule judged. */
  readonly tunedAllCode: boolean;
  readonly spentUsd: number;
  readonly answers: ReadonlyArray<{
    readonly promptId: string;
    readonly target: string;
    readonly index: number;
    readonly text: string;
    readonly score: Score | null;
  }>;
}

const NONE: Totals = { answers: 0, unscored: 0, findings: 0, withCode: 0, codeLines: 0 };

const add = (totals: Totals, score: Score | null): Totals =>
  score === null
    ? { ...totals, answers: totals.answers + 1, unscored: totals.unscored + 1 }
    : {
        answers: totals.answers + 1,
        unscored: totals.unscored,
        findings: totals.findings + score.findings,
        withCode: totals.withCode + (score.reward > 0 ? 1 : 0),
        codeLines: totals.codeLines + score.codeLines,
      };

/**
 * Asks the untuned model and the tuned adapter each held-out prompt
 * `samples` times, and scores every answer with the rules the training
 * scored with. The job refuses the whole comparison, before any answer, when
 * it could pass `maxUsd`, so the totals are always over every answer.
 */
export const compareAdapters = Effect.fn("loops.compare")(function* (options: {
  readonly samples: number;
  readonly maxUsd: number;
}) {
  const root = (yield* Path.Path).resolve();
  const store = yield* projectStore(root);
  const adapter = yield* readAdapter(store);
  const heldOut = yield* readHeldOut(store);
  const key = yield* (yield* Credentials).key("baseten");
  const answers: Array<Comparison["answers"][number]> = [];
  let base = NONE;
  let tuned = NONE;
  let spentUsd: number | undefined;
  yield* runJob(
    store,
    (cleanup) => ({
      mode: "sample",
      cwd: root,
      model: adapter.baseModel,
      system: adapter.system,
      targets: [
        { name: BASE, modelPath: null },
        { name: TUNED, modelPath: adapter.adapter },
      ],
      prompts: heldOut,
      samples: options.samples,
      maxTokens: adapter.maxTokens,
      maxUsd: options.maxUsd,
      score: scoreArgv(adapter.type, adapter.presets),
      cleanup,
    }),
    key,
  ).pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => {
        switch (event.event) {
          case "answer":
            answers.push({
              promptId: event.promptId,
              target: event.target,
              index: event.index,
              text: event.text,
              score: event.score,
            });
            if (event.target === TUNED) tuned = add(tuned, event.score);
            else base = add(base, event.score);
            return;
          case "result":
            spentUsd = event.spentUsd;
            return;
          default:
            return;
        }
      }),
    ),
  );
  if (spentUsd === undefined) {
    return yield* LoopsUnavailable.make({ message: "The comparison ended without a result." });
  }
  return {
    adapter: adapter.adapter,
    prompts: heldOut.length,
    samples: options.samples,
    base,
    tuned,
    tunedAllCode: tuned.answers > 0 && tuned.withCode === tuned.answers,
    spentUsd,
    answers,
  } satisfies Comparison;
});
