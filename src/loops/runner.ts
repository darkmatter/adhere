import type { RuleType } from "#config.ts";
import { Event, Job } from "#loops/protocol.ts";
import type { PresetName } from "#presets.ts";
import { adhereDataDirectory } from "#services/Credentials.ts";
import { isStandaloneExecutable, version } from "#version.ts";
import { Effect, FileSystem, Path, type Redacted, Schema, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
// A Bun text import, as `cli.ts` imports the skills: the compiled binary carries the script.
import script from "./adhere_loops.py" with { type: "text" };

/**
 * An `adhere loops` command cannot do what was asked. The message says why
 * and, where there is one, what to do. Every cause is one of three kinds:
 *
 * - This machine cannot run the script: it is Windows, uv is missing, or the
 *   script cannot be written or run.
 * - The command cannot begin here: the project has too few prompts or no
 *   trained adapter, there is no terminal to confirm in, a record adhere
 *   keeps cannot be read, or a process recorded by an earlier `adhere loops`
 *   command is still running.
 * - The job did not finish: the script reported an error, was interrupted,
 *   printed a line that is not an event, or ended without its result.
 */
export class LoopsUnavailable extends Schema.TaggedError<LoopsUnavailable>()("LoopsUnavailable", {
  message: Schema.String,
}) {}

const refused = (message: string) => LoopsUnavailable.make({ message });

const JobJson = Schema.fromJsonString(Job);
const EventJson = Schema.fromJsonString(Event);

/**
 * uv's path. uv runs the script and installs what the script declares, its
 * Python included; adhere does not bundle it.
 *
 * Windows is refused first, here, where every `adhere loops` command that
 * reaches Baseten passes. Effect's spawner ends a child there with
 * `taskkill /F`, so an interrupted script could not deactivate what it
 * started, and nothing of this has been run on Windows.
 */
export const requireUv: Effect.Effect<string, LoopsUnavailable> = Effect.suspend(() => {
  if (process.platform === "win32") {
    return Effect.fail(
      refused("`adhere loops` does not support Windows yet; it works on macOS and Linux."),
    );
  }
  const uv = Bun.which("uv");
  return uv === null
    ? Effect.fail(
        refused(
          "`adhere loops` runs its trainer with uv, which is not on PATH. Install it from https://docs.astral.sh/uv/ and run this again.",
        ),
      )
    : Effect.succeed(uv);
});

/**
 * How the script calls back to score an answer: this executable, or in a
 * checkout Bun and the entry script, as `adhere hooks install` pins itself.
 */
export const scoreArgv = (
  type: RuleType,
  presets: ReadonlyArray<PresetName>,
): ReadonlyArray<string> => [
  process.execPath,
  ...(isStandaloneExecutable ? [] : [Bun.main]),
  "loops",
  "score",
  "--type",
  type,
  ...presets.flatMap((preset) => ["--preset", preset]),
];

/**
 * Writes the script to `<adhere data directory>/loops/`, readable by the user
 * alone, before every launch, so an upgrade replaces it. The temporary file
 * is this process's own, so two commands at once do not take each other's.
 */
const installScript = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const data = yield* adhereDataDirectory(path).pipe(
    Effect.mapError(() =>
      refused("No home directory to keep the Loops script in: set HOME or XDG_DATA_HOME."),
    ),
  );
  const directory = path.join(data, "loops");
  const file = path.join(directory, "adhere_loops.py");
  const temporary = `${file}.${process.pid}.tmp`;
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
    // A mode applies only when a file is created: never reuse a leftover.
    yield* fs.remove(temporary, { force: true });
    yield* fs.writeFileString(temporary, script, { mode: 0o600 });
    yield* fs.rename(temporary, file);
  }).pipe(Effect.mapError((problem) => refused(`Cannot write ${file}: ${problem.message}`)));
  return { directory, file };
});

/**
 * Runs one job in the Python script and gives its events in order. The
 * Baseten key exists only in the child's environment.
 *
 * - The child gets its own process group. When the stream is interrupted or
 *   left early, the group gets SIGTERM and the stream waits, without a limit,
 *   for the script to deactivate what it created.
 * - uv runs in the script's directory, not the project, so a project's uv
 *   settings do not apply to it.
 * - uv is told to use a Python it manages itself, at the version the script
 *   pins, and downloads it when it has none: the Python on PATH may be unable
 *   to load the SDK's binary wheels. An exported `UV_PYTHON` overrides this:
 *   uv then runs that interpreter.
 * - After the last event, a non-zero exit fails the stream with the `error`
 *   event's message.
 */
export const runLoops = (
  job: Job,
  key: Redacted.Redacted<string>,
): Stream.Stream<
  Event,
  LoopsUnavailable,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const uv = yield* requireUv;
      const { directory, file } = yield* installScript;
      const input = yield* Schema.encodeEffect(JobJson)(job).pipe(Effect.orDie);
      const cannotRun = (problem: { readonly message: string }) =>
        refused(`Cannot run the Loops script with uv: ${problem.message}`);
      const child = yield* ChildProcess.make(uv, ["run", "--managed-python", "--script", file], {
        cwd: directory,
        env: {
          BASETEN_API_KEY: key,
          // A checkout's version is `0.27.0 (source)`; a client name has no spaces.
          BASETEN_LOOPS_CLIENT_INFO: `adhere/${version.split(" ")[0]}`,
        },
        extendEnv: true,
        stdin: Stream.make(new TextEncoder().encode(input)),
        stderr: "inherit",
      }).pipe(Effect.mapError(cannotRun));
      let failure: string | undefined;
      const events = child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.mapError(cannotRun),
        Stream.mapEffect((line) =>
          Schema.decodeUnknownEffect(EventJson)(line).pipe(
            Effect.mapError(() =>
              refused(
                `The Loops script printed a line that is not an event: ${line.slice(0, 200)}`,
              ),
            ),
          ),
        ),
        Stream.tap((event) =>
          Effect.sync(() => {
            if (event.event === "error") failure = event.message;
          }),
        ),
      );
      const ended = Stream.fromEffect(child.exitCode.pipe(Effect.mapError(cannotRun))).pipe(
        Stream.flatMap((code) =>
          code === 0
            ? Stream.empty
            : Stream.fail(
                refused(
                  failure ??
                    (code === 130
                      ? "The Loops script was interrupted."
                      : `The Loops script exited with code ${code}. What it printed is above.`),
                ),
              ),
        ),
      );
      return Stream.concat(events, ended);
    }),
  );
