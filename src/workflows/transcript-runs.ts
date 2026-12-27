import { ConfigUnavailable, EXCERPTS_DIRECTORY } from "#config.ts";
import { sha256 } from "#services/AuditCache.ts";
import { adhereDataDirectory } from "#services/Credentials.ts";
import { Effect, FileSystem, Option, Path, Schema } from "effect";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The project's folder key: its basename and 12 hex characters of its path
 * hash, shared between the ephemeral temp folder (in-flight hook sessions)
 * and the persistent user store (kept raw transcripts, violations, excerpts,
 * and trial reports).
 */
const projectKey = Effect.fn("transcript.projectKey")(function* (root: string) {
  const path = yield* Path.Path;
  const resolved = path.resolve(root);
  return `${path.basename(resolved)}-${(yield* sha256(resolved)).slice(0, 12)}`;
});

/**
 * The project's ephemeral folder in the system temp directory, for active
 * in-flight hook turns (`sessions/`). Made for the user alone if missing.
 */
export const projectTemp = Effect.fn("transcript.projectTemp")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const uid = process.getuid?.();
  const base = path.join(tmpdir(), uid === undefined ? "adhere" : `adhere-${uid}`);
  const project = path.join(base, yield* projectKey(root));
  yield* fs.makeDirectory(project, { recursive: true, mode: 0o700 });
  return project;
});

/**
 * The project's persistent user folder outside the repo, under
 * `$XDG_DATA_HOME/adhere/transcripts/` (or `~/.local/share/adhere/transcripts/`),
 * mode `0700`. Fails explicitly if no home directory is set or the folder
 * cannot be created, rather than silently splitting history into temp.
 */
export const projectStore = Effect.fn("transcript.projectStore")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dataDir = yield* adhereDataDirectory(path).pipe(
    Effect.mapError(() =>
      ConfigUnavailable.make({
        message: "No home directory to keep transcript history in: set HOME or XDG_DATA_HOME.",
      }),
    ),
  );
  const project = path.join(dataDir, "transcripts", yield* projectKey(root));
  yield* fs.makeDirectory(project, { recursive: true, mode: 0o700 });
  return project;
});

/** A kept turn folder's name: ISO timestamp with `:` as `-`, then `-<pid or hash>`. */
const RUN_NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-zA-Z0-9]+$/;

/** Whether `id` is a safe run folder name (prevents path traversal from temp files). */
export const isRunId = (id: string): boolean => RUN_NAME.test(id);

export interface SaveTranscriptOptions {
  readonly id?: string;
  readonly source: "hook" | "lint" | "import";
  readonly hasViolation: boolean;
  readonly files: Readonly<Record<string, string>>;
  readonly harness?: "claude" | "codex" | "omp";
  readonly sessionId?: string;
  /** Default true. Pass false in batch imports, then call `pruneRawTranscripts` once. */
  readonly prune?: boolean;
}

const directoryBytes = Effect.fn("transcript.directoryBytes")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
  let total = 0;
  for (const name of names) {
    const info = yield* fs
      .lstat(path.join(directory, name))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (info?.type === "File") total += Number(info.size);
  }
  return total;
});

/**
 * Saves one transcript turn under `<store>/violations/<id>/` (never pruned)
 * when a violation was found or already recorded for that `id`, otherwise
 * under `<store>/transcripts/<id>/` and prunes the oldest raw transcript
 * folders until total raw size is within `maxMb` MiB. `maxMb` 0 keeps no raw
 * transcripts (while still keeping violations).
 */
export const saveTranscriptRun = Effect.fn("transcript.saveTranscriptRun")(function* (
  store: string,
  maxMb: number,
  options: SaveTranscriptOptions,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const recordedAt = new Date().toISOString();
  const id =
    options.id !== undefined && RUN_NAME.test(options.id)
      ? options.id
      : `${recordedAt.replaceAll(":", "-")}-${process.pid}`;
  const violationsRoot = path.join(store, "violations");
  const transcriptsRoot = path.join(store, "transcripts");
  const violationDir = path.join(violationsRoot, id);
  const rawDir = path.join(transcriptsRoot, id);
  const alreadyViolation = !options.hasViolation && (yield* fs.exists(violationDir));
  const hasViolation = options.hasViolation || alreadyViolation;
  const meta = {
    id,
    source: options.source,
    recordedAt,
    hasViolation,
    ...(options.harness === undefined ? {} : { harness: options.harness }),
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
  };

  const writeFiles = (directory: string, preserveReport: boolean) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
      for (const [name, text] of Object.entries({
        ...options.files,
        "meta.json": `${JSON.stringify(meta, null, 2)}\n`,
      })) {
        // A later clean check of a violating turn keeps the earlier violating report.json.
        if (preserveReport && name === "report.json") continue;
        const target = path.join(directory, name);
        // Never overwrite a longer turn text with a shorter prefix from a slower concurrent check.
        if (name === "input.txt") {
          const existing = yield* fs
            .readFileString(target)
            .pipe(Effect.orElseSucceed(() => undefined));
          if (existing !== undefined && existing.length > text.length) continue;
        }
        yield* fs
          .writeFileString(target, text, { mode: 0o600 })
          .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
      }
    });

  if (hasViolation) {
    yield* writeFiles(violationDir, alreadyViolation && !options.hasViolation);
    // Promote cleanly so one turn never appears in both raw transcripts and violations.
    yield* fs.remove(rawDir, { recursive: true, force: true });
    return violationDir;
  }

  yield* fs.makeDirectory(transcriptsRoot, { recursive: true, mode: 0o700 });
  if (maxMb > 0) {
    yield* writeFiles(rawDir, false);
    // If a concurrent violating check promoted this turn while we wrote, remove the raw duplicate.
    if (yield* fs.exists(violationDir)) {
      yield* fs.remove(rawDir, { recursive: true, force: true });
      return violationDir;
    }
  }

  if (maxMb <= 0) {
    yield* pruneRawTranscripts(store, 0);
    return undefined;
  }
  if (options.prune !== false) yield* pruneRawTranscripts(store, maxMb, id);
  return rawDir;
});

/** Prunes oldest raw transcript folders in `transcripts/` until total size is within `maxMb` MiB. */
export const pruneRawTranscripts = Effect.fn("transcript.pruneRaw")(function* (
  store: string,
  maxMb: number,
  keepId?: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const transcriptsRoot = path.join(store, "transcripts");
  const names = (yield* fs.readDirectory(transcriptsRoot).pipe(Effect.orElseSucceed(() => [])))
    .filter((name) => RUN_NAME.test(name))
    .sort();
  if (maxMb <= 0) {
    for (const name of names) {
      yield* fs.remove(path.join(transcriptsRoot, name), { recursive: true, force: true });
    }
    return;
  }
  const budget = Math.floor(maxMb * 1024 * 1024);
  const sized = yield* Effect.forEach(names, (name) =>
    Effect.map(directoryBytes(path.join(transcriptsRoot, name)), (bytes) => ({ name, bytes })),
  );
  let total = sized.reduce((sum, entry) => sum + entry.bytes, 0);
  for (const entry of sized) {
    if (total <= budget) break;
    if (keepId !== undefined && entry.name === keepId) continue;
    yield* fs.remove(path.join(transcriptsRoot, entry.name), { recursive: true, force: true });
    total -= entry.bytes;
  }
});

/** Snapshot of existing store suffixes, input hashes, and raw byte total for O(N) idempotent import. */
export const transcriptStoreIndex = Effect.fn("transcript.storeIndex")(function* (store: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const suffixes = new Set<string>();
  const inputHashes = new Set<string>();
  let rawBytes = 0;
  let oldestRaw: string | undefined;

  for (const bucket of ["violations", "transcripts"] as const) {
    const dir = path.join(store, bucket);
    const names = (yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [])))
      .filter((name) => RUN_NAME.test(name))
      .sort();
    if (bucket === "transcripts" && names.length > 0) oldestRaw = names[0];
    for (const name of names) {
      const dash = name.lastIndexOf("-");
      if (dash >= 0) suffixes.add(name.slice(dash + 1));
      const folder = path.join(dir, name);
      if (bucket === "transcripts") rawBytes += yield* directoryBytes(folder);
      const input = yield* fs
        .readFileString(path.join(folder, "input.txt"))
        .pipe(Effect.orElseSucceed(() => undefined));
      if (input !== undefined && input.trim() !== "") {
        inputHashes.add(yield* sha256(input.trim()));
      }
    }
  }
  return { suffixes, inputHashes, rawBytes, oldestRaw };
});

/** One kept transcript turn, ready for `adhere rules create` examples or trial. */
export interface KeptTranscript {
  readonly id: string;
  /** Path relative to `store`, e.g. `violations/<id>/input.txt`. */
  readonly relativePath: string;
  readonly file: string;
  readonly hasViolation: boolean;
  readonly text: string;
  readonly prompt?: string;
}

/** Kept turns for this project: violations newest-first, followed by raw transcripts newest-first. */
export const listTranscriptHistory = Effect.fn("transcript.listHistory")(function* (store: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const kept: Array<KeptTranscript> = [];
  for (const bucket of ["violations", "transcripts"] as const) {
    const dir = path.join(store, bucket);
    const names = (yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [])))
      .filter((name) => RUN_NAME.test(name))
      .sort()
      .reverse();
    for (const id of names) {
      const file = path.join(dir, id, "input.txt");
      const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));
      if (text === undefined || text.trim() === "") continue;
      const prompt = yield* fs
        .readFileString(path.join(dir, id, "prompt.txt"))
        .pipe(Effect.orElseSucceed(() => undefined));
      kept.push({
        id,
        relativePath: `${bucket}/${id}/input.txt`,
        file,
        hasViolation: bucket === "violations",
        text,
        ...(prompt === undefined || prompt.trim() === "" ? {} : { prompt }),
      });
    }
  }
  return kept as ReadonlyArray<KeptTranscript>;
});

const LabeledExcerptSchema = Schema.Struct({
  excerpt: Schema.String,
  expected: Schema.Literals(["violation", "ok"]),
  note: Schema.optionalKey(Schema.String),
  source: Schema.Literals(["examples", "trial"]),
  recordedAt: Schema.String,
});

export interface LabeledExcerpt extends Schema.Schema.Type<typeof LabeledExcerptSchema> {}

const ExcerptFileSchema = Schema.Struct({
  rule: Schema.String,
  cases: Schema.Array(LabeledExcerptSchema),
});

/** Where labeled excerpts for `ruleId` are stored: user store by default, `.adhere/excerpts/` when opted in. */
export const excerptsFilePath = (
  root: string,
  store: string,
  mode: "user" | "project",
  ruleId: string,
): string =>
  mode === "project"
    ? join(root, EXCERPTS_DIRECTORY, `${ruleId}.json`)
    : join(store, "excerpts", `${ruleId}.json`);

export const loadLabeledExcerpts = Effect.fn("transcript.loadExcerpts")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(file))) return [] as ReadonlyArray<LabeledExcerpt>;
  const raw = yield* fs.readFileString(file);
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(ExcerptFileSchema))(raw);
  if (Option.isNone(decoded)) {
    return yield* ConfigUnavailable.make({
      message: `${file}: could not read existing labeled excerpts; fix or remove it before saving.`,
    });
  }
  return decoded.value.cases;
});

/**
 * Merges `additions` into the rule's labeled excerpts file, deduplicating by
 * trimmed excerpt (latest wins). Fails rather than overwriting a malformed
 * existing file. Uses `0700`/`0600` when `isPrivate` is true (user store).
 */
export const saveLabeledExcerpts = Effect.fn("transcript.saveExcerpts")(function* (
  file: string,
  ruleId: string,
  additions: ReadonlyArray<LabeledExcerpt>,
  isPrivate = false,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const existing = yield* loadLabeledExcerpts(file);
  const byExcerpt = new Map<string, LabeledExcerpt>();
  for (const item of [...existing, ...additions]) {
    const key = item.excerpt.trim();
    if (key === "") continue;
    byExcerpt.set(key, { ...item, excerpt: item.excerpt.trimEnd() });
  }
  const cases = [...byExcerpt.values()];
  yield* fs.makeDirectory(path.dirname(file), {
    recursive: true,
    ...(isPrivate ? { mode: 0o700 } : {}),
  });
  yield* fs.writeFileString(
    file,
    `${JSON.stringify({ rule: ruleId, cases }, null, 2)}\n`,
    isPrivate ? { mode: 0o600 } : undefined,
  );
  return file;
});
