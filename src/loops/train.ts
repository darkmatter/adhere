import { type RuleType } from "#config.ts";
import { capturedPrompts, MIN_PROMPT_LENGTH, splitPrompts } from "#loops/prompts.ts";
import { LoopsUnavailable, requireUv, scoreArgv } from "#loops/runner.ts";
import { probeScoring } from "#loops/score.ts";
import { type Adapter, runJob, saveAdapter } from "#loops/state.ts";
import { type PresetName } from "#presets.ts";
import { Credentials } from "#services/Credentials.ts";
import { projectStore } from "#workflows/transcript-runs.ts";
import { Effect, Path, Runtime, Schema, Stdio, Stream, Terminal } from "effect";
import { Prompt } from "effect/cli";

/** What every answer is asked under, in training and after it: a one-shot answer has no tools. */
const SYSTEM =
  "You are a coding assistant without tools or repository access. Answer with complete code in fenced code blocks that name their language.";

/** What `adhere loops train` was asked for. The command owns the defaults. */
export interface TrainOptions {
  /** Whether answers are scored as code or as a one-turn transcript. */
  readonly type: RuleType;
  /** The presets the scoring adds to the repository's config. */
  readonly presets: ReadonlyArray<PresetName>;
  readonly model: string;
  readonly steps: number;
  /** Prompts sampled in a step. */
  readonly batch: number;
  /** Answers sampled for a prompt. */
  readonly groupSize: number;
  readonly maxTokens: number;
  readonly maxSeqLen: number;
  readonly learningRate: number;
  readonly rank: number;
  /** How many prompts are kept from training, for `adhere loops compare`. */
  readonly heldOut: number;
  /** The job refuses any call that could take its metered spend past this. */
  readonly maxUsd: number;
  /** Send the prompts without asking. */
  readonly yes: boolean;
}

export interface TrainResult {
  readonly adapter: Adapter;
  /** Where the adapter's record was saved. */
  readonly file: string;
  /** Prompts trained on. */
  readonly trained: number;
  /** Prompts held out. */
  readonly heldOut: number;
  /** True when the spend limit ended training before the last step. */
  readonly limited: boolean;
}

/** The user answered no to sending the prompts. "Nothing sent." is already on stderr. */
export class Declined extends Schema.TaggedError<Declined>()("Declined", {}) {
  readonly [Runtime.errorReported] = false;
}

const toStderr = (text: string) =>
  Effect.sync(() => {
    process.stderr.write(text);
  });

const usd = (amount: number): string => `$${amount.toFixed(2)}`;

/**
 * Tunes an adapter on this project's prompts and saves it for `ask` and
 * `compare`. Nothing is sent or paid for before the question is answered:
 * the checks before it are local, and the one that asks the rule judge
 * comes after it.
 */
export const trainAdapter = Effect.fn("loops.train")(function* (options: TrainOptions) {
  const root = (yield* Path.Path).resolve();
  const store = yield* projectStore(root);
  const prompts = yield* capturedPrompts(store);
  const split = splitPrompts(prompts, options.heldOut);
  if (split.train.length === 0) {
    return yield* LoopsUnavailable.make({
      message: `This project's transcript history holds ${prompts.length} different prompt${prompts.length === 1 ? "" : "s"} of at least ${MIN_PROMPT_LENGTH} characters, and training needs at least ${options.heldOut + 1}: ${options.heldOut} held out and one to train on. Run \`adhere transcripts import\` to copy past agent sessions into history, or lower --held-out.`,
    });
  }
  const key = yield* (yield* Credentials).key("baseten");
  yield* requireUv;

  if (!options.yes) {
    // A transcript's judge reads the prompt as the context of each answer; code is judged alone.
    const to = options.type === "transcript" ? "Baseten and to the rule judge" : "Baseten";
    const stdio = yield* Stdio.Stdio;
    if (!(yield* stdio.stdinIsTerminal) || !(yield* stdio.stdoutIsTerminal)) {
      return yield* LoopsUnavailable.make({
        message: `Training sends ${prompts.length} prompts from this project's agent history to ${to}, which adhere asks about first. There is no terminal to ask in: pass --yes to send them.`,
      });
    }
    const send = yield* Prompt.run(
      Prompt.Confirm({
        message: `Send ${prompts.length} prompts from this project's agent history to ${to}? ${split.train.length} train ${options.model}, at up to ${usd(options.maxUsd)}, and ${split.heldOut.length} are held out for \`adhere loops compare\`. Prompts can hold secrets you pasted.`,
        initial: false,
      }),
    ).pipe(
      Effect.updateService(Terminal.Terminal, (terminal) => ({ ...terminal, display: toStderr })),
    );
    if (!send) {
      yield* toStderr("Nothing sent.\n");
      return yield* Declined.make({});
    }
  }

  yield* probeScoring(options.type);

  let runId = "";
  let limited = false;
  let saved: TrainResult | undefined;
  yield* runJob(
    store,
    (cleanup) => ({
      mode: "train",
      cwd: root,
      model: options.model,
      system: SYSTEM,
      prompts: split.train,
      steps: options.steps,
      batch: options.batch,
      groupSize: options.groupSize,
      maxTokens: options.maxTokens,
      maxSeqLen: options.maxSeqLen,
      learningRate: options.learningRate,
      rank: options.rank,
      maxUsd: options.maxUsd,
      score: scoreArgv(options.type, options.presets),
      cleanup,
    }),
    key,
  ).pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        switch (event.event) {
          case "run":
            runId = event.runId;
            return yield* toStderr(`Run ${event.runId} on ${event.model}.\n`);
          case "step":
            return yield* toStderr(
              `Step ${event.step} of ${options.steps}: ${event.usable} of ${event.groups} groups usable, ${event.withCode} of ${event.answers} answers with code, mean reward ${event.meanReward.toFixed(3)}, mean findings ${event.meanFindings.toFixed(2)}, ${usd(event.spentUsd)} spent.\n`,
            );
          case "limit":
            limited = true;
            return yield* toStderr(
              `Stopped at the spend limit: ${usd(event.spentUsd)} spent, and the next call could cost ${usd(event.nextUsd)}, past --max-usd ${event.maxUsd}.\n`,
            );
          case "result": {
            // Saved as soon as it exists: a failure while stopping the run must not lose a paid adapter.
            if (event.adapter === undefined || event.steps === undefined) return;
            const adapter: Adapter = {
              runId,
              baseModel: options.model,
              adapter: event.adapter,
              type: options.type,
              presets: options.presets,
              system: SYSTEM,
              maxTokens: options.maxTokens,
              steps: event.steps,
              spentUsd: event.spentUsd,
              createdAt: new Date().toISOString(),
              expiresAt: event.expiresAt ?? null,
            };
            saved = {
              adapter,
              file: yield* saveAdapter(store, adapter, split.heldOut),
              trained: split.train.length,
              heldOut: split.heldOut.length,
              limited,
            };
            return;
          }
          default:
            return;
        }
      }),
    ),
  );
  return (
    saved ??
    (yield* LoopsUnavailable.make({ message: "The training job ended without an adapter." }))
  );
});
