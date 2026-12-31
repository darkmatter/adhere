import { type Cleanup, type Job } from "#loops/baseten/protocol.ts";
import { requireUv, runLoops } from "#loops/baseten/runner.ts";
import { loopsFile, readKept, writeKept } from "#loops/store.ts";
import { LoopsUnavailable } from "#loops/unavailable.ts";
import { Credentials } from "#services/Credentials.ts";
import { Cause, Console, Effect, Exit, FileSystem, Schema, Stream } from "effect";

/**
 * `active.json`: what the running command has started at Baseten, so the next
 * one that runs a job there stops what a killed one left billing.
 */
const ActiveJson = Schema.fromJsonString(
  Schema.Struct({
    pid: Schema.Int,
    runs: Schema.Array(Schema.String),
    samplers: Schema.Array(Schema.String),
  }),
);

/** Fails unless this machine has what a job needs: the Baseten key, and uv. Sends nothing. */
export const requireBaseten = Effect.gen(function* () {
  yield* (yield* Credentials).key("baseten");
  yield* requireUv;
});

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
export const runJob = (job: (cleanup: Cleanup) => Job) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const key = yield* (yield* Credentials).key("baseten");
      const fs = yield* FileSystem.FileSystem;
      const file = yield* loopsFile("active.json");
      const text = yield* readKept(file);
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
        writeKept(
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
                  ? `Interrupted. adhere deactivates what this command started at Baseten before it exits, but can no longer confirm that it worked. The next adhere loops command in this project that uses Baseten deactivates what ${file} lists again, to make sure.`
                  : `A Baseten run or sampler may still be active and billing. The next adhere loops command in this project that uses Baseten deactivates what ${file} lists. Once Baseten shows none of them active, you can delete the file.`,
              ),
        ),
      );
    }),
  );
