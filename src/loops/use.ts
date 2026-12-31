import type { RuleType } from "#config.ts";
import { requireServed } from "#loops/omlx.ts";
import { capturedPrompts, MIN_PROMPT_LENGTH, splitPrompts, SYSTEM } from "#loops/prompts.ts";
import { probeScoring } from "#loops/score.ts";
import { readTuned, saveTuned, type Tuned } from "#loops/tuned.ts";
import { LoopsUnavailable } from "#loops/unavailable.ts";
import type { PresetName } from "#presets.ts";
import { projectStore } from "#workflows/transcript-runs.ts";
import { Effect, Option, Path } from "effect";

/** What `adhere loops use` was asked for. The command owns the defaults. */
export interface UseOptions {
  readonly url: string;
  readonly base: string;
  readonly tuned: string;
  /** Whether answers are scored as code or as a one-turn transcript. */
  readonly type: RuleType;
  /** The presets the scoring adds to the repository's config. */
  readonly presets: ReadonlyArray<PresetName>;
  readonly maxTokens: number;
  /** How many prompts `adhere loops compare` asks. */
  readonly heldOut: number;
}

/**
 * Records two models an oMLX server serves as this project's tuned model and
 * its base, for `ask` and `compare`. It checks that the server serves both
 * and that answers can be scored, and sends no prompt.
 */
export const recordServed = Effect.fn("loops.use")(function* (options: UseOptions) {
  const { base, tuned, type, presets, maxTokens } = options;
  // Paths are added to it, so it keeps no slash at its end.
  const url = options.url.replace(/\/+$/, "");
  if (base === tuned) {
    return yield* LoopsUnavailable.make({
      message: `--base and --tuned both name ${base}. Name the model before tuning and the tuned one, by the ids the server lists.`,
    });
  }
  const store = yield* projectStore((yield* Path.Path).resolve());
  const { heldOut } = splitPrompts(yield* capturedPrompts(store), options.heldOut);
  if (heldOut.length === 0) {
    return yield* LoopsUnavailable.make({
      message: `This project's transcript history holds no prompt of at least ${MIN_PROMPT_LENGTH} characters to compare the models on. Run \`adhere transcripts import\` to copy past agent sessions into history.`,
    });
  }
  yield* requireServed(url, [base, tuned]);
  yield* probeScoring(type);
  const before = yield* Effect.option(readTuned);
  const record: Tuned = {
    models: { _tag: "omlx", url, base, tuned },
    type,
    presets,
    system: SYSTEM,
    maxTokens,
    heldOut,
    createdAt: new Date().toISOString(),
  };
  return {
    file: yield* saveTuned(record),
    heldOut: heldOut.length,
    /** The tuned model the project had until now: only its name is left, and only here. */
    replaced: Option.filter(
      Option.map(before, ({ models }) => models.tuned),
      (name) => name !== tuned,
    ),
  };
});
