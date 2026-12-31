/**
 * Runs one Loops job through `runLoops` for runner.test.ts: the job is JSON in
 * the first argument or on stdin, and each event is printed as one JSON line.
 * A failed stream prints its message on stderr and exits 1.
 */
import { Job } from "#loops/baseten/protocol.ts";
import { runLoops } from "#loops/baseten/runner.ts";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Effect, Redacted, Schema, Stream } from "effect";

const text = process.argv[2] ?? (await Bun.stdin.text());

Schema.decodeUnknownEffect(Schema.fromJsonString(Job))(text).pipe(
  Effect.orDie,
  Effect.flatMap((job) =>
    runLoops(job, Redacted.make("stand-in")).pipe(
      Stream.runForEach((event) => Effect.sync(() => console.log(JSON.stringify(event)))),
    ),
  ),
  Effect.tapError((problem) => Effect.sync(() => console.error(problem.message))),
  Effect.provide(BunServices.layer),
  (program) => BunRuntime.runMain(program, { disableErrorReporting: true }),
);
