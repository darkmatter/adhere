import { RULE_TYPES } from "#config.ts";
import { type Prompt } from "#loops/prompts.ts";
import { type Job } from "#loops/protocol.ts";
import { LoopsUnavailable, runLoops } from "#loops/runner.ts";
import { presetNames } from "#presets.ts";
import {
  Cause,
  Console,
  Effect,
  Exit,
  FileSystem,
  Path,
  type Redacted,
  Schema,
  Stream,
} from "effect";

/**
 * What `adhere loops` keeps for a project, in `loops/` of its transcript
 * store, which history never reads:
 *
 * - `adapter.json`: the tuned adapter of the last `train`.
 * - `held-out.jsonl`: the prompts that `train` kept from training, written
 *   with the adapter, so `compare` asks the same ones whatever history holds later.
 * - `active.json`: what the running command has started at Baseten, so the
 *   next command stops what a killed one left billing.
 */
const DIRECTORY = "loops";
const ADAPTER = "adapter.json";
const HELD_OUT = "held-out.jsonl";
const ACTIVE = "active.json";

/** The tuned adapter, and what `ask` and `compare` repeat from the run that made it. */
export const Adapter = Schema.Struct({
  runId: Schema.String,
  baseModel: Schema.String,
  /** The checkpoint to sample, as `bt://loops:<run id>/sampler_weights/<name>`. */
  adapter: Schema.String,
  type: Schema.Literals(RULE_TYPES),
  presets: Schema.Array(Schema.Literals(presetNames)),
  system: Schema.String,
  maxTokens: Schema.Finite,
  steps: Schema.Finite,
  spentUsd: Schema.Finite,
  createdAt: Schema.String,
  /** When Baseten deletes the checkpoint, if it said. */
  expiresAt: Schema.NullOr(Schema.String),
});
export interface Adapter extends Schema.Schema.Type<typeof Adapter> {}

const AdapterJson = Schema.fromJsonString(Adapter);
const PromptJson = Schema.fromJsonString(Schema.Struct({ id: Schema.String, text: Schema.String }));
const ActiveJson = Schema.fromJsonString(
  Schema.Struct({
    pid: Schema.Int,
    runs: Schema.Array(Schema.String),
    samplers: Schema.Array(Schema.String),
  }),
);

const fileOf = Effect.fn("loops.state.fileOf")(function* (store: string, name: string) {
  return (yield* Path.Path).join(store, DIRECTORY, name);
});

/** The file's text, or nothing when there is no such file. */
const read = Effect.fn("loops.state.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .readFileString(file)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)));
});

/** Writes the file whole, for the user alone, so a reader never sees half of it. */
const write = Effect.fn("loops.state.write")(function* (file: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = `${file}.tmp`;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 });
  // A mode applies only when a file is created: never reuse a leftover.
  yield* fs.remove(temporary, { force: true });
  yield* fs.writeFileString(temporary, text, { mode: 0o600 });
  yield* fs.rename(temporary, file);
});

const unreadable = (file: string) => (problem: { readonly message: string }) =>
  LoopsUnavailable.make({
    message: `Cannot read ${file}: ${problem.message} Run \`adhere loops train\` again.`,
  });

const untrained = LoopsUnavailable.make({
  message: "No tuned adapter for this project. Run `adhere loops train` first.",
});

/** The adapter the last `adhere loops train` in this project saved. */
export const readAdapter = Effect.fn("loops.readAdapter")(function* (store: string) {
  const file = yield* fileOf(store, ADAPTER);
  const text = yield* read(file);
  if (text === undefined) return yield* untrained;
  return yield* Schema.decodeUnknownEffect(AdapterJson)(text).pipe(
    Effect.mapError(unreadable(file)),
  );
});

/** The prompts held out from the training of the saved adapter. */
export const readHeldOut = Effect.fn("loops.readHeldOut")(function* (store: string) {
  const file = yield* fileOf(store, HELD_OUT);
  const text = yield* read(file);
  if (text === undefined) return yield* untrained;
  const prompts: ReadonlyArray<Prompt> = yield* Effect.forEach(
    text.split("\n").filter((line) => line.trim() !== ""),
    (line) => Schema.decodeUnknownEffect(PromptJson)(line),
  ).pipe(Effect.mapError(unreadable(file)));
  return prompts;
});

/**
 * Saves the adapter and its held-out prompts, replacing the last ones. The
 * prompts go first: a crash between the two leaves the old adapter with the
 * new prompts, which the next `train` replaces. Answers with the adapter's file.
 */
export const saveAdapter = Effect.fn("loops.saveAdapter")(function* (
  store: string,
  adapter: Adapter,
  heldOut: ReadonlyArray<Prompt>,
) {
  yield* write(
    yield* fileOf(store, HELD_OUT),
    heldOut.map(({ id, text }) => `${JSON.stringify({ id, text })}\n`).join(""),
  );
  const file = yield* fileOf(store, ADAPTER);
  yield* write(file, `${yield* Schema.encodeEffect(AdapterJson)(adapter).pipe(Effect.orDie)}\n`);
  return file;
});

/** Runs and samplers a job must deactivate before it starts its own. */
export interface Cleanup {
  readonly runs: ReadonlyArray<string>;
  readonly samplers: ReadonlyArray<string>;
}

/** Whether a process with this id runs for this user. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Runs one job and passes its events on, keeping `active.json` as they come:
 *
 * - It refuses while another `adhere loops` command runs for this project,
 *   since this job would deactivate what that one is paying for.
 * - `job` is given what a killed command left active, to deactivate first.
 * - Each run and sampler is recorded when it starts, and forgotten when a
 *   `stopped` event names it: the job has deactivated those, and only those.
 * - With none left the file goes. Otherwise it stays for the next command,
 *   and the command says so. After an interrupt that is every one: the
 *   runner waits while the job deactivates what it started, but the job's
 *   `stopped` is no longer read, so the next command deactivates them again.
 */
export const runJob = (
  store: string,
  job: (cleanup: Cleanup) => Job,
  key: Redacted.Redacted<string>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const file = yield* fileOf(store, ACTIVE);
      const text = yield* read(file);
      const left =
        text === undefined
          ? undefined
          : yield* Schema.decodeUnknownEffect(ActiveJson)(text).pipe(
              Effect.mapError((problem) =>
                LoopsUnavailable.make({
                  message: `Cannot read ${file}, which lists what an earlier adhere loops command left active at Baseten: ${problem.message}`,
                }),
              ),
            );
      if (left !== undefined && left.pid !== process.pid && alive(left.pid)) {
        return yield* LoopsUnavailable.make({
          message: `Process ${left.pid}, recorded in ${file}, is running: wait for that adhere loops command to finish. If it is not one, deactivate the runs and samplers the file lists at Baseten, then delete the file.`,
        });
      }
      const cleanup: Cleanup = { runs: left?.runs ?? [], samplers: left?.samplers ?? [] };
      const runs = new Set(cleanup.runs);
      const samplers = new Set(cleanup.samplers);
      const record = Effect.suspend(() =>
        write(
          file,
          `${JSON.stringify({ pid: process.pid, runs: [...runs], samplers: [...samplers] })}\n`,
        ),
      );
      yield* record;
      return runLoops(job(cleanup), key).pipe(
        Stream.tap((event) => {
          switch (event.event) {
            case "run":
              runs.add(event.runId);
              return record;
            case "sampler":
              samplers.add(event.samplerId);
              return record;
            case "stopped":
              for (const id of event.runs) runs.delete(id);
              for (const id of event.samplers) samplers.delete(id);
              return record;
            default:
              return Effect.void;
          }
        }),
        Stream.onExit((exit) =>
          runs.size + samplers.size === 0
            ? fs.remove(file, { force: true }).pipe(Effect.ignore)
            : Console.error(
                Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
                  ? `Interrupted. adhere deactivates what this command started at Baseten before it exits, but can no longer confirm that it worked. The next adhere loops command in this project deactivates what ${file} lists again, to make sure.`
                  : `A Baseten run or sampler may still be active and billing. The next adhere loops command in this project deactivates what ${file} lists. Once Baseten shows none of them active, you can delete the file.`,
              ),
        ),
      );
    }),
  );
