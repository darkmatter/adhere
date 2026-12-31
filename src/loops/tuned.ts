import { RULE_TYPES } from "#config.ts";
import { BasetenModels } from "#loops/baseten/answers.ts";
import { OmlxModels } from "#loops/omlx.ts";
import { Prompt } from "#loops/prompts.ts";
import { loopsFile, readKept, writeKept } from "#loops/store.ts";
import { LoopsUnavailable } from "#loops/unavailable.ts";
import { presetNames } from "#presets.ts";
import { Effect, Schema } from "effect";

/**
 * The project's tuned model: where it runs, and what `ask` and `compare`
 * repeat every time. `train` records the adapter it trained at Baseten, and
 * `use` a model an oMLX server serves. The held-out prompts are in the same
 * record, so a model is never compared on another model's prompts.
 */
export const Tuned = Schema.Struct({
  models: Schema.Union([BasetenModels, OmlxModels]),
  type: Schema.Literals(RULE_TYPES),
  presets: Schema.Array(Schema.Literals(presetNames)),
  system: Schema.String,
  maxTokens: Schema.Int,
  /** The prompts `compare` asks both models. */
  heldOut: Schema.Array(Prompt),
  createdAt: Schema.String,
});
export interface Tuned extends Schema.Schema.Type<typeof Tuned> {}

const TunedJson = Schema.fromJsonString(Tuned);
const tunedFile = loopsFile("tuned.json");

/** The tuned model this project's last `adhere loops train` or `adhere loops use` recorded. */
export const readTuned = Effect.gen(function* () {
  const file = yield* tunedFile;
  const text = yield* readKept(file);
  if (text === undefined) {
    return yield* LoopsUnavailable.make({
      message:
        "No tuned model for this project. Run `adhere loops train` to tune one at Baseten, or `adhere loops use` for one your oMLX server serves.",
    });
  }
  return yield* Schema.decodeUnknownEffect(TunedJson)(text).pipe(
    Effect.mapError((problem) =>
      LoopsUnavailable.make({
        message: `Cannot read ${file}: ${problem.message} Run \`adhere loops train\` or \`adhere loops use\` again.`,
      }),
    ),
  );
}).pipe(Effect.withSpan("loops.readTuned"));

/** Records the project's tuned model, replacing the last one. Answers with the record's file. */
export const saveTuned = Effect.fn("loops.saveTuned")(function* (tuned: Tuned) {
  const file = yield* tunedFile;
  yield* writeKept(file, `${yield* Schema.encodeEffect(TunedJson)(tuned).pipe(Effect.orDie)}\n`);
  return file;
});
