import {
  type ConfigUnavailable,
  DEFAULT_TRANSCRIPT_EVERY,
  DEFAULT_TRANSCRIPT_MAX_MB,
} from "#config.ts";
import { sha256 } from "#services/AuditCache.ts";
import {
  projectStore,
  pruneRawTranscripts,
  saveTranscriptRun,
  transcriptStoreIndex,
} from "#workflows/transcript-runs.ts";
import { formatAssistant, formatPrompt, formatToolCall } from "#workflows/transcript.ts";
import { Config, Effect, FileSystem, Option, Path, type PlatformError, Schema } from "effect";
import { Digest } from "effect/crypto";
import { open } from "node:fs/promises";
import { homedir } from "node:os";

export const IMPORT_HARNESSES = ["claude", "codex", "omp"] as const;
export type ImportHarness = (typeof IMPORT_HARNESSES)[number];

export interface ImportOptions {
  readonly harnesses?: ReadonlyArray<ImportHarness>;
  readonly every?: number;
  readonly maxMb?: number;
  readonly locations?: Partial<Record<ImportHarness, string>>;
  /** Optional store override for tests; defaults to `projectStore(root)`. */
  readonly store?: string;
}

export interface ImportSummary {
  readonly imported: number;
  readonly skipped: number;
  readonly byHarness: Readonly<Record<ImportHarness, number>>;
  readonly store: string;
}

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Read just the header when looking for a session's cwd, without splitting a whole rollout. */
function* records(raw: string): Generator<Row> {
  let start = 0;
  while (start < raw.length) {
    const end = raw.indexOf("\n", start);
    const value = decodeJson(raw.slice(start, end === -1 ? raw.length : end));
    if (Option.isSome(value) && isRow(value.value)) yield value.value;
    if (end === -1) return;
    start = end + 1;
  }
}

const blocks = (content: unknown): Row[] => (Array.isArray(content) ? content.filter(isRow) : []);
const textOf = (content: unknown, otherType = "text"): string =>
  typeof content === "string"
    ? content
    : blocks(content)
        .filter((block) => block.type === "text" || block.type === otherType)
        .map((block) => (typeof block.text === "string" ? block.text : ""))
        .join("\n");

interface Turn {
  readonly index: number;
  readonly timestamp: string | undefined;
  readonly prompt: string;
  readonly text: string;
}

/** The three harnesses have the same turn boundary, but different message and call shapes. */
class Turns {
  readonly finished: Turn[] = [];
  private index = -1;
  private prompt = "";
  private timestamp: string | undefined;
  private assistant = "";
  private text = "";
  private readonly pending = new Map<string, { name: string; input: unknown }>();

  constructor(private readonly every: number) {}

  start(prompt: string, timestamp: unknown) {
    this.flush();
    this.index++;
    this.prompt = formatPrompt(prompt, this.every);
    const time =
      typeof timestamp === "string" && /^\d{4}-\d\d-\d\dT/.test(timestamp)
        ? Date.parse(timestamp)
        : NaN;
    this.timestamp = Number.isFinite(time) ? new Date(time).toISOString() : undefined;
  }

  say(text: unknown) {
    if (typeof text === "string" && text.trim()) this.assistant = text;
  }

  call(id: unknown, name: unknown, input: unknown) {
    if (typeof id === "string" && typeof name === "string") this.pending.set(id, { name, input });
  }

  result(id: unknown, output: unknown, fallbackName?: unknown) {
    let key = typeof id === "string" && this.pending.has(id) ? id : undefined;
    if (key === undefined && typeof fallbackName === "string") {
      for (const [candidate, call] of this.pending) {
        if (call.name === fallbackName) {
          key = candidate;
          break;
        }
      }
    }
    if (key === undefined) return;
    const call = this.pending.get(key);
    if (call) this.text += formatToolCall(call.name, call.input, output, this.every);
    this.pending.delete(key);
  }

  flush() {
    if (this.index >= 0) {
      for (const { name, input } of this.pending.values()) {
        this.text += formatToolCall(name, input, "", this.every);
      }
      if (this.assistant) this.text += formatAssistant(this.assistant, this.every);
      if (this.text) {
        this.finished.push({
          index: this.index,
          timestamp: this.timestamp,
          prompt: this.prompt,
          text: this.text,
        });
      }
    }
    this.pending.clear();
    this.text = "";
    this.assistant = "";
  }
}

export const parseClaudeLog = (raw: string, every: number): ReadonlyArray<Turn> => {
  const turns = new Turns(every);
  for (const row of records(raw)) {
    if (row.isSidechain === true || !isRow(row.message)) continue;
    const content = row.message.content;
    if (row.type === "user") {
      // A mixed message can return a previous call and also start the next turn.
      for (const block of blocks(content)) {
        if (block.type === "tool_result") {
          const output = block.content;
          turns.result(block.tool_use_id, Array.isArray(output) ? textOf(output) : output);
        }
      }
      const prompt = textOf(content);
      if (prompt.trim()) turns.start(prompt, row.timestamp);
    } else if (row.type === "assistant") {
      for (const block of blocks(content)) {
        if (block.type === "tool_use") turns.call(block.id, block.name, block.input);
        if (block.type === "text") turns.say(block.text);
      }
    }
  }
  turns.flush();
  return turns.finished;
};

export const parseCodexLog = (raw: string, every: number): ReadonlyArray<Turn> => {
  const turns = new Turns(every);
  for (const row of records(raw)) {
    if (row.type !== "response_item" || !isRow(row.payload)) continue;
    const p = row.payload;
    switch (p.type) {
      case "message":
        if (p.role === "user") turns.start(textOf(p.content, "input_text"), row.timestamp);
        if (p.role === "assistant") turns.say(textOf(p.content, "output_text"));
        break;
      case "function_call": {
        const input = typeof p.arguments === "string" ? decodeJson(p.arguments) : Option.none();
        turns.call(
          p.call_id,
          p.name,
          Option.getOrElse(input, () => p.arguments),
        );
        break;
      }
      case "custom_tool_call":
        turns.call(p.call_id, p.name, p.input);
        break;
      case "function_call_output":
      case "custom_tool_call_output":
        turns.result(p.call_id, p.output);
        break;
    }
  }
  turns.flush();
  return turns.finished;
};

export const parseOmpLog = (raw: string, every: number): ReadonlyArray<Turn> => {
  const turns = new Turns(every);
  for (const row of records(raw)) {
    if (row.type !== "message" || !isRow(row.message)) continue;
    const m = row.message;
    if (m.role === "user") turns.start(textOf(m.content), row.timestamp);
    else if (m.role === "assistant") {
      for (const block of blocks(m.content)) {
        if (block.type === "toolCall") turns.call(block.id, block.name, block.arguments);
        if (block.type === "text") turns.say(block.text);
      }
    } else if (m.role === "toolResult") turns.result(m.toolCallId, textOf(m.content), m.toolName);
  }
  turns.flush();
  return turns.finished;
};

const harnessLogs = {
  claude: {
    variable: "CLAUDE_CONFIG_DIR",
    home: ".claude",
    dir: "projects",
    parse: parseClaudeLog,
  },
  codex: { variable: "CODEX_HOME", home: ".codex", dir: "sessions", parse: parseCodexLog },
  omp: { variable: "OMP_AGENT_DIR", home: ".omp/agent", dir: "sessions", parse: parseOmpLog },
};

const HEAD_BYTES = 65_536;

/** Reads at most the first 64 KiB of a log file so non-matching multi-GB session trees are skipped cheaply. */
const readHead = (file: string) =>
  Effect.tryPromise({
    try: async () => {
      const handle = await open(file, "r");
      try {
        const buf = Buffer.allocUnsafe(HEAD_BYTES);
        const { bytesRead } = await handle.read(buf, 0, HEAD_BYTES, 0);
        return buf.subarray(0, bytesRead).toString("utf8");
      } finally {
        await handle.close();
      }
    },
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));

/** A matching header wins over the filename; only cwd-less Claude logs use the encoded folder. */
const sessionFor = (
  harness: ImportHarness,
  head: string,
  file: string,
  root: string,
  path: Path.Path,
) => {
  const fallbackId = path.basename(file, ".jsonl");
  const matches = (cwd: unknown) =>
    typeof cwd === "string" && cwd !== "" && path.resolve(cwd) === root;
  let hasCwd = false;
  let sessionId = fallbackId;
  for (const row of records(head)) {
    if (harness === "claude") {
      if (row.isSidechain === true) continue;
      if (typeof row.sessionId === "string" && row.sessionId) sessionId = row.sessionId;
      if (typeof row.cwd === "string" && row.cwd !== "") {
        hasCwd = true;
        return matches(row.cwd) ? sessionId : undefined;
      }
    } else {
      const header =
        harness === "omp" && row.type === "session"
          ? row
          : harness === "codex" && row.type === "session_meta" && isRow(row.payload)
            ? row.payload
            : undefined;
      if (header) {
        return matches(header.cwd)
          ? typeof header.id === "string" && header.id
            ? header.id
            : fallbackId
          : undefined;
      }
    }
  }
  return harness === "claude" &&
    !hasCwd &&
    path.basename(path.dirname(file)) === root.replace(/[^a-zA-Z0-9]/g, "-")
    ? sessionId
    : undefined;
};

interface Discovered extends Turn {
  readonly harness: ImportHarness;
  readonly sessionId: string;
  readonly timestamp: string;
}

const discover = Effect.fn("transcript.discover")(function* (
  root: string,
  harness: ImportHarness,
  location: string,
  every: number,
  turns: Discovered[],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directories = [location];
  for (const directory of directories) {
    const names = yield* fs.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    for (const name of names) {
      const file = path.join(directory, name);
      const info = yield* fs.lstat(file).pipe(Effect.orElseSucceed(() => undefined));
      if (info?.type === "Directory" && (harness !== "claude" || directory === location)) {
        directories.push(file);
      }
      if (info?.type !== "File" || !name.endsWith(".jsonl")) continue;
      if (
        (harness === "omp" && name.startsWith("__")) ||
        (harness === "claude" && directory === location)
      ) {
        continue;
      }
      const head = yield* readHead(file);
      if (head === undefined) continue;
      const sessionId = sessionFor(harness, head, file, root, path);
      if (sessionId === undefined) continue;
      const raw = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));
      if (raw === undefined) continue;
      for (const turn of harnessLogs[harness].parse(raw, every)) {
        const timestamp =
          turn.timestamp ?? Option.getOrElse(info.mtime, () => new Date(0)).toISOString();
        turns.push({ ...turn, timestamp, sessionId, harness });
      }
    }
  }
});

export const importTranscripts: (
  root: string,
  options?: ImportOptions,
) => Effect.Effect<
  ImportSummary,
  PlatformError.PlatformError | ConfigUnavailable,
  FileSystem.FileSystem | Path.Path
> = Effect.fn("transcript.import")(function* (root: string, options: ImportOptions = {}) {
  const path = yield* Path.Path;
  const project = path.resolve(root);
  const store = options.store ?? (yield* projectStore(project));
  const maxMb = options.maxMb ?? DEFAULT_TRANSCRIPT_MAX_MB;
  const byHarness = { claude: 0, codex: 0, omp: 0 };
  if (maxMb <= 0) return { imported: 0, skipped: 0, byHarness, store };

  const turns: Discovered[] = [];
  for (const harness of new Set(options.harnesses ?? IMPORT_HARNESSES)) {
    const { variable, home, dir } = harnessLogs[harness];
    const location =
      options.locations?.[harness] ??
      path.join(
        yield* Config.NonEmptyString(variable).pipe(
          Effect.orElseSucceed(() => path.join(homedir(), home)),
        ),
        dir,
      );
    yield* discover(project, harness, location, options.every ?? DEFAULT_TRANSCRIPT_EVERY, turns);
  }

  // Walk newest-first so an over-budget store stays idempotent and never evicts newer turns with older re-imports.
  turns.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const index = yield* transcriptStoreIndex(store);
  const budget = Math.floor(maxMb * 1024 * 1024);
  const encoder = new TextEncoder();
  let plannedBytes = index.rawBytes;
  let imported = 0;
  let skipped = 0;

  for (const { harness, sessionId, index: turnIndex, timestamp, prompt, text } of turns) {
    const suffix = (yield* sha256(`${harness}\u0000${sessionId}\u0000${turnIndex}`)).slice(0, 12);
    const contentHash = yield* sha256(text.trim());
    if (index.suffixes.has(suffix) || index.inputHashes.has(contentHash)) {
      skipped++;
      continue;
    }
    const id = `${timestamp.replaceAll(":", "-")}-${suffix}`;
    // Estimate folder size (input + optional prompt + ~200B meta.json); stop adding older turns once at budget.
    const entryBytes =
      encoder.encode(text).length + (prompt === "" ? 0 : encoder.encode(prompt).length) + 200;
    if (plannedBytes > 0 && plannedBytes + entryBytes > budget) {
      if (index.oldestRaw === undefined || id < index.oldestRaw) {
        skipped++;
        continue;
      }
    }
    const run = yield* saveTranscriptRun(store, maxMb, {
      id,
      source: "import",
      hasViolation: false,
      harness,
      sessionId,
      prune: false,
      files: {
        "input.txt": text,
        ...(prompt === "" ? {} : { "prompt.txt": prompt }),
      },
    });
    if (run !== undefined) {
      index.suffixes.add(suffix);
      index.inputHashes.add(contentHash);
      plannedBytes = Math.min(budget, plannedBytes + entryBytes);
      imported++;
      byHarness[harness]++;
    } else {
      skipped++;
    }
  }
  if (imported > 0) yield* pruneRawTranscripts(store, maxMb);
  return { imported, skipped, byHarness, store };
}, Effect.provide(Digest.layerWebCrypto));
