import { Score } from "#loops/score.ts";
import { Schema } from "effect";

/** A captured prompt, under the id the held-out file and the events know it by. */
const Prompt = Schema.Struct({ id: Schema.String, text: Schema.String });

/** Runs and samplers an earlier, killed process left active. The script deactivates them first. */
const Cleanup = Schema.Struct({
  runs: Schema.Array(Schema.String),
  samplers: Schema.Array(Schema.String),
});

/** The workspace's serverless prices for the model, in USD per million tokens. */
export const Prices = Schema.Struct({
  prefill: Schema.Finite,
  sample: Schema.Finite,
  train: Schema.Finite,
});
export interface Prices extends Schema.Schema.Type<typeof Prices> {}

/** Tune an adapter: sample a group per prompt, score each answer, step the trainer. */
export const TrainJob = Schema.Struct({
  mode: Schema.Literal("train"),
  /** Where the score command runs. */
  cwd: Schema.String,
  model: Schema.String,
  system: Schema.String,
  prompts: Schema.Array(Prompt),
  steps: Schema.Int,
  /** Prompts per step. */
  batch: Schema.Int,
  /** Answers per prompt. */
  groupSize: Schema.Int,
  maxTokens: Schema.Int,
  maxSeqLen: Schema.Int,
  learningRate: Schema.Finite,
  rank: Schema.Int,
  maxUsd: Schema.Finite,
  /** The whole argv of `adhere loops score`. */
  score: Schema.Array(Schema.String),
  cleanup: Cleanup,
});
export interface TrainJob extends Schema.Schema.Type<typeof TrainJob> {}

/** Sample each target for each prompt: the base model without a `modelPath`, else that adapter. */
export const SampleJob = Schema.Struct({
  mode: Schema.Literal("sample"),
  cwd: Schema.String,
  /** The base model: what the prices are read for, and what a target without a path samples. */
  model: Schema.String,
  system: Schema.String,
  targets: Schema.Array(
    Schema.Struct({ name: Schema.String, modelPath: Schema.NullOr(Schema.String) }),
  ),
  prompts: Schema.Array(Prompt),
  /** Answers per prompt and target. */
  samples: Schema.Int,
  maxTokens: Schema.Int,
  maxUsd: Schema.Finite,
  /** Null leaves the answers unscored. */
  score: Schema.NullOr(Schema.Array(Schema.String)),
  cleanup: Cleanup,
});
export interface SampleJob extends Schema.Schema.Type<typeof SampleJob> {}

/** What the script reads on stdin. */
export const Job = Schema.Union([TrainJob, SampleJob]);
export type Job = typeof Job.Type;

/** What the script writes on stdout, one a line, told apart by `event`. */
export const Event = Schema.Union([
  /** The training run exists. */
  Schema.Struct({
    event: Schema.Literal("run"),
    runId: Schema.String,
    sessionId: Schema.String,
    model: Schema.String,
    prices: Prices,
  }),
  /** A standalone sampler exists for the target. */
  Schema.Struct({
    event: Schema.Literal("sampler"),
    samplerId: Schema.String,
    target: Schema.String,
  }),
  /** One optimizer step was applied. */
  Schema.Struct({
    event: Schema.Literal("step"),
    step: Schema.Int,
    groups: Schema.Int,
    /** Groups whose answers did not all score alike, which are the ones trained on. */
    usable: Schema.Int,
    /** Answers that were scored. */
    answers: Schema.Int,
    withCode: Schema.Int,
    meanReward: Schema.Finite,
    meanFindings: Schema.Finite,
    spentUsd: Schema.Finite,
  }),
  /** One answer of a sample job. A null score: not asked for, or the answer could not be scored. */
  Schema.Struct({
    event: Schema.Literal("answer"),
    promptId: Schema.String,
    target: Schema.String,
    index: Schema.Int,
    text: Schema.String,
    score: Schema.NullOr(Score),
  }),
  /** Work whose worst case would pass the spend limit was refused. */
  Schema.Struct({
    event: Schema.Literal("limit"),
    spentUsd: Schema.Finite,
    nextUsd: Schema.Finite,
    maxUsd: Schema.Finite,
  }),
  /** The work finished. A training job always has the adapter, its steps and its expiry. */
  Schema.Struct({
    event: Schema.Literal("result"),
    spentUsd: Schema.Finite,
    adapter: Schema.optionalKey(Schema.String),
    steps: Schema.optionalKey(Schema.Int),
    expiresAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
  /**
   * The runs and samplers that were deactivated, of those the job named and
   * those it created. One that could not be deactivated is absent, and the
   * caller keeps it recorded.
   */
  Schema.Struct({
    event: Schema.Literal("stopped"),
    runs: Schema.Array(Schema.String),
    samplers: Schema.Array(Schema.String),
  }),
  /** The work failed. The script exits 1. */
  Schema.Struct({ event: Schema.Literal("error"), message: Schema.String }),
]);
export type Event = typeof Event.Type;
