/**
 * The one thing `adhere loops ask` and `adhere loops compare` need from the
 * host a tuned model runs on: answers. Baseten (`baseten/answers.ts`) and an
 * oMLX server (`omlx.ts`) each give them as an `AnswersOf`. What else a host
 * takes, such as its key, a sampler to stop, or its prices, stays in its module.
 */
import type { Prompt } from "#loops/prompts.ts";
import type { LoopsUnavailable } from "#loops/unavailable.ts";
import type { CredentialsUnavailable } from "#services/Credentials.ts";
import { Schema, type Stream } from "effect";

/** The tuned model, or the base model it was tuned from. */
export const Target = Schema.Literals(["base", "tuned"]);
export type Target = typeof Target.Type;

/** What to ask a host's models. */
export interface AnswersRequest {
  /** The models that answer. Each answers every prompt before the next one starts. */
  readonly targets: ReadonlyArray<Target>;
  readonly system: string;
  readonly prompts: ReadonlyArray<Prompt>;
  /** Answers to each prompt from each model. */
  readonly samples: number;
  /** The most tokens one answer may have. */
  readonly maxTokens: number;
  /** What the request may cost at most, in USD. One that could cost more is refused before any answer. */
  readonly maxUsd: number;
}

export const Answer = Schema.Struct({
  target: Target,
  promptId: Schema.String,
  /** Which of the prompt's `samples` answers this is, from 0. */
  index: Schema.Int,
  text: Schema.String,
  /** What the request has cost up to this answer, in USD: 0 on a host that bills nothing. */
  spentUsd: Schema.Finite,
});
export interface Answer extends Schema.Schema.Type<typeof Answer> {}

/**
 * How a host answers with its `Models`. The stream gives every answer that was
 * asked for, or fails: totals over some of the answers would mislead.
 */
export type AnswersOf<Models, Services> = (
  models: Models,
  request: AnswersRequest,
) => Stream.Stream<Answer, LoopsUnavailable | CredentialsUnavailable, Services>;
