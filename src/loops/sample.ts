import type { Answer, AnswersRequest, Target } from "#loops/answers.ts";
import { basetenAnswers } from "#loops/baseten/answers.ts";
import { omlxAnswers } from "#loops/omlx.ts";
import { type Score, scoreAnswer, scoreLayer } from "#loops/score.ts";
import { readTuned, type Tuned } from "#loops/tuned.ts";
import { LoopsUnavailable } from "#loops/unavailable.ts";
import { Console, Effect, Match, Option, Stream } from "effect";

/** The most one `adhere loops ask` may spend by the job's meter: one answer costs far less. */
const ASK_MAX_USD = 0.5;

/** Answers judged at once, so that judging one does not hold up the host's next. */
const SCORED_AT_ONCE = 4;

/** Asks the models where they run, under what the tuned model was recorded with. */
const answersOf = (
  { models, system, maxTokens }: Tuned,
  asked: Omit<AnswersRequest, "system" | "maxTokens">,
) => {
  const request = { ...asked, system, maxTokens };
  return Match.valueTags(models, {
    baseten: (at) => basetenAnswers(at, request),
    omlx: (at) => omlxAnswers(at, request),
  });
};

/** One answer from the tuned model to `prompt`, sampled as `compare` samples its answers. */
export const askTuned = Effect.fn("loops.ask")(function* (prompt: string) {
  const answer = yield* answersOf(yield* readTuned, {
    targets: ["tuned"],
    prompts: [{ id: "ask", text: prompt }],
    samples: 1,
    maxUsd: ASK_MAX_USD,
  }).pipe(
    // To the end, since a host stops what it started only after its last answer.
    Stream.runLast,
  );
  if (Option.isNone(answer)) {
    return yield* LoopsUnavailable.make({ message: "The tuned model gave no answer." });
  }
  return answer.value.text;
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

/** An answer with what it scored, or null when it could not be scored. */
type Scored = Answer & { readonly score: Score | null };

export interface Comparison {
  /** The two models, by their names on the host. */
  readonly models: Readonly<Record<Target, string>>;
  /** Held-out prompts asked. */
  readonly prompts: number;
  /** Answers asked of each model for each prompt. */
  readonly samples: number;
  readonly base: Totals;
  readonly tuned: Totals;
  /** Whether every tuned answer was scored and holds code a rule judged. */
  readonly tunedAllCode: boolean;
  readonly spentUsd: number;
  readonly answers: ReadonlyArray<Scored>;
}

const totalsOf = (answers: ReadonlyArray<Scored>): Totals => {
  const scores = answers.flatMap(({ score }) => (score === null ? [] : [score]));
  return {
    answers: answers.length,
    unscored: answers.length - scores.length,
    findings: scores.reduce((sum, score) => sum + score.findings, 0),
    withCode: scores.filter((score) => score.reward > 0).length,
    codeLines: scores.reduce((sum, score) => sum + score.codeLines, 0),
  };
};

/**
 * Asks the base model and the tuned model each held-out prompt `samples`
 * times, and scores every answer as training scores one, with the rules the
 * project has now. The host refuses the whole comparison, before any answer,
 * when it could cost more than `maxUsd`, so the totals are always over every
 * answer.
 */
export const compareModels = Effect.fn("loops.compare")(function* (options: {
  readonly samples: number;
  readonly maxUsd: number;
}) {
  const tuned = yield* readTuned;
  const prompts = new Map(tuned.heldOut.map(({ id, text }) => [id, text]));
  const answers = yield* answersOf(tuned, {
    targets: ["base", "tuned"],
    prompts: tuned.heldOut,
    ...options,
  }).pipe(
    Stream.mapEffect(
      (answer) =>
        scoreAnswer({
          prompt: prompts.get(answer.promptId) ?? "",
          answer: answer.text,
          type: tuned.type,
        }).pipe(
          Effect.catch((problem) =>
            Console.error(`An answer was not scored: ${problem.message}`).pipe(Effect.as(null)),
          ),
          Effect.map((score): Scored => ({ ...answer, score })),
        ),
      { concurrency: SCORED_AT_ONCE },
    ),
    Stream.runCollect,
    // The record says which presets score, so the config that adds them is made here.
    Effect.provide(scoreLayer(tuned.presets)),
  );
  const of = (target: Target) => totalsOf(answers.filter((answer) => answer.target === target));
  const totals = { base: of("base"), tuned: of("tuned") };
  return {
    models: { base: tuned.models.base, tuned: tuned.models.tuned },
    prompts: tuned.heldOut.length,
    samples: options.samples,
    ...totals,
    tunedAllCode: totals.tuned.answers > 0 && totals.tuned.withCode === totals.tuned.answers,
    spentUsd: answers.at(-1)?.spentUsd ?? 0,
    answers,
  } satisfies Comparison;
});
