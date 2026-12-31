import type { AnswersOf } from "#loops/answers.ts";
import { runJob } from "#loops/baseten/jobs.ts";
import { Schema, Stream, Struct } from "effect";

/** An adapter `adhere loops train` trained at Baseten, and the model it was trained on. */
export const BasetenModels = Schema.TaggedStruct("baseten", {
  base: Schema.String,
  /** The checkpoint to sample, as `bt://loops:<run id>/sampler_weights/<name>`. */
  tuned: Schema.String,
  runId: Schema.String,
  steps: Schema.Int,
  spentUsd: Schema.Finite,
  /** When Baseten deletes the checkpoint, if it said. */
  expiresAt: Schema.NullOr(Schema.String),
});
export interface BasetenModels extends Schema.Schema.Type<typeof BasetenModels> {}

/** Answers from serverless samplers at Baseten, one at a time, each stopped after its answers. */
export const basetenAnswers: AnswersOf<
  BasetenModels,
  Stream.Services<ReturnType<typeof runJob>>
> = (models, { targets, ...request }) =>
  runJob((cleanup) => ({
    mode: "sample",
    model: models.base,
    ...request,
    targets: targets.map((name) => ({ name, modelPath: name === "tuned" ? models.tuned : null })),
    cleanup,
  })).pipe(
    Stream.filter((event) => event.event === "answer"),
    Stream.map((event) => Struct.omit(event, ["event"])),
  );
