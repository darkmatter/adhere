import { LoopsUnavailable } from "#loops/unavailable.ts";
import { projectStore } from "#workflows/transcript-runs.ts";
import { Effect, FileSystem, Path } from "effect";

const refused = (message: string) => LoopsUnavailable.make({ message });

/** A file `adhere loops` keeps for this project: in `loops/` of its transcript store, which history never reads. */
export const loopsFile = Effect.fn("loops.store.file")(function* (name: string) {
  const path = yield* Path.Path;
  const store = yield* projectStore(path.resolve()).pipe(
    Effect.catchTags({
      ConfigUnavailable: ({ message }) => Effect.fail(refused(message)),
      PlatformError: ({ message }) =>
        Effect.fail(refused(`Cannot make this project's folder: ${message}`)),
    }),
  );
  return path.join(store, "loops", name);
});

/** The file's text, or nothing when there is no such file. */
export const readKept = Effect.fn("loops.store.read")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(file).pipe(
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)),
    Effect.mapError(({ message }) => refused(`Cannot read ${file}: ${message}`)),
  );
});

/** Writes the file whole, for the user alone, so a reader never sees half of it. */
export const writeKept = Effect.fn("loops.store.write")(function* (file: string, text: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = `${file}.tmp`;
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 });
    // A mode applies only when a file is created: never reuse a leftover.
    yield* fs.remove(temporary, { force: true });
    yield* fs.writeFileString(temporary, text, { mode: 0o600 });
    yield* fs.rename(temporary, file);
  }).pipe(Effect.mapError(({ message }) => refused(`Cannot write ${file}: ${message}`)));
});
