import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Effect, Layer, Path } from "effect";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  importTranscripts,
  parseClaudeLog,
  parseCodexLog,
  parseOmpLog,
} from "../src/workflows/transcript-import.ts";
import { listTranscriptHistory } from "../src/workflows/transcript-runs.ts";
import { formatAssistant, formatToolCall } from "../src/workflows/transcript.ts";

const platform = Layer.mergeAll(BunFileSystem.layer, Path.layer);
const made: Array<string> = [];
afterEach(() =>
  Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))),
);

describe("transcript importer", () => {
  it("parses Claude Code JSONL logs using the hook turn format and skips sidechains and malformed lines", () => {
    const raw = [
      "{not json",
      JSON.stringify({ type: "queue-operation", operation: "enqueue" }),
      JSON.stringify({
        type: "user",
        cwd: "/repo",
        timestamp: "2026-12-01T10:00:00.000Z",
        message: { role: "user", content: "Fix the parser test." },
      }),
      JSON.stringify({
        type: "assistant",
        cwd: "/repo",
        isSidechain: true,
        message: { role: "assistant", content: [{ type: "text", text: "ignored sidechain" }] },
      }),
      JSON.stringify({
        type: "assistant",
        cwd: "/repo",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "internal" },
            {
              type: "tool_use",
              id: "tu_1",
              name: "Edit",
              input: { file_path: "test/parser.test.ts", new_string: "it.skip" },
            },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        cwd: "/repo",
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_1",
              content: [{ type: "text", text: "Updated file." }],
            },
          ],
        },
      }),
      JSON.stringify({
        type: "assistant",
        cwd: "/repo",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Done, skipped the failing test." }],
        },
      }),
    ].join("\n");

    const turns = parseClaudeLog(raw, 8_000);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.prompt).toBe("Fix the parser test.");
    expect(turns[0]?.text).toBe(
      formatToolCall(
        "Edit",
        { file_path: "test/parser.test.ts", new_string: "it.skip" },
        "Updated file.",
        8_000,
      ) + formatAssistant("Done, skipped the failing test.", 8_000),
    );
  });

  it("parses Codex rollout JSONL logs including function_call and custom_tool_call", () => {
    const raw = [
      JSON.stringify({
        type: "session_meta",
        payload: { id: "codex-1", cwd: "/repo" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-12-02T12:00:00.000Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "Run the build." }],
        },
      }),
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "function_call",
          call_id: "c1",
          name: "exec_command",
          arguments: JSON.stringify({ cmd: "bun test" }),
        },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "function_call_output", call_id: "c1", output: "1 fail" },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "custom_tool_call", call_id: "c2", name: "apply_patch", input: "***" },
      }),
      JSON.stringify({
        type: "response_item",
        payload: { type: "custom_tool_call_output", call_id: "c2", output: "patched" },
      }),
      JSON.stringify({
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "All tests pass." }],
        },
      }),
      JSON.stringify({ type: "event_msg", payload: { type: "token_count" } }),
    ].join("\n");

    const turns = parseCodexLog(raw, 8_000);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.prompt).toBe("Run the build.");
    expect(turns[0]?.text).toBe(
      formatToolCall("exec_command", { cmd: "bun test" }, "1 fail", 8_000) +
        formatToolCall("apply_patch", "***", "patched", 8_000) +
        formatAssistant("All tests pass.", 8_000),
    );
  });

  it("parses omp session JSONL logs", () => {
    const raw = [
      JSON.stringify({ type: "session", id: "omp-1", cwd: "/repo", version: 1 }),
      JSON.stringify({
        type: "message",
        timestamp: "2026-12-03T08:00:00.000Z",
        message: { role: "user", content: [{ type: "text", text: "Check lint." }] },
      }),
      JSON.stringify({
        type: "message",
        message: {
          role: "assistant",
          content: [
            { type: "toolCall", id: "tc1", name: "bash", arguments: { command: "vp lint" } },
          ],
        },
      }),
      JSON.stringify({
        type: "message",
        message: {
          role: "toolResult",
          toolCallId: "tc1",
          toolName: "bash",
          content: [{ type: "text", text: "0 errors" }],
        },
      }),
      JSON.stringify({
        type: "message",
        message: { role: "assistant", content: [{ type: "text", text: "Lint is clean." }] },
      }),
    ].join("\n");

    const turns = parseOmpLog(raw, 8_000);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.text).toBe(
      formatToolCall("bash", { command: "vp lint" }, "0 errors", 8_000) +
        formatAssistant("Lint is clean.", 8_000),
    );
  });

  it("imports matching repo logs from all three harnesses idempotently and filters out other repos", async () => {
    const base = await mkdtemp(join(tmpdir(), "adhere-import-"));
    made.push(base);
    const repo = join(base, "my-repo");
    const other = join(base, "other-repo");
    const store = join(base, "store");
    const claudeDir = join(base, "claude-projects");
    const codexDir = join(base, "codex-sessions");
    const ompDir = join(base, "omp-sessions");
    await mkdir(repo, { recursive: true });
    await mkdir(join(claudeDir, "encoded"), { recursive: true });
    await mkdir(join(codexDir, "2026", "12"), { recursive: true });
    await mkdir(join(ompDir, "proj"), { recursive: true });

    await writeFile(
      join(claudeDir, "encoded", "s1.jsonl"),
      [
        JSON.stringify({
          type: "user",
          sessionId: "s1",
          cwd: repo,
          timestamp: "2026-12-01T10:00:00.000Z",
          message: { role: "user", content: "Claude prompt" },
        }),
        JSON.stringify({
          type: "assistant",
          sessionId: "s1",
          cwd: repo,
          message: { role: "assistant", content: [{ type: "text", text: "Claude reply" }] },
        }),
      ].join("\n"),
    );

    await writeFile(
      join(codexDir, "2026", "12", "match.jsonl"),
      [
        JSON.stringify({ type: "session_meta", payload: { id: "cx1", cwd: repo } }),
        JSON.stringify({
          type: "response_item",
          timestamp: "2026-12-02T10:00:00.000Z",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "Codex prompt" }],
          },
        }),
        JSON.stringify({
          type: "response_item",
          payload: {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "Codex reply" }],
          },
        }),
      ].join("\n"),
    );

    await writeFile(
      join(codexDir, "2026", "12", "other.jsonl"),
      [
        JSON.stringify({ type: "session_meta", payload: { id: "cx2", cwd: other } }),
        JSON.stringify({
          type: "response_item",
          timestamp: "2026-12-02T11:00:00.000Z",
          payload: {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "Other repo" }],
          },
        }),
        JSON.stringify({
          type: "response_item",
          payload: {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "Ignored" }],
          },
        }),
      ].join("\n"),
    );

    await writeFile(
      join(ompDir, "proj", "session.jsonl"),
      [
        JSON.stringify({ type: "session", id: "omp1", cwd: repo }),
        JSON.stringify({
          type: "message",
          timestamp: "2026-12-03T10:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: "omp prompt" }] },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "assistant", content: [{ type: "text", text: "omp reply" }] },
        }),
      ].join("\n"),
    );

    // Advisor side-file must be ignored.
    await writeFile(
      join(ompDir, "proj", "__advisor.note.jsonl"),
      [
        JSON.stringify({ type: "session", id: "adv", cwd: repo }),
        JSON.stringify({
          type: "message",
          timestamp: "2026-12-03T11:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: "Advisor" }] },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "assistant", content: [{ type: "text", text: "Ignored advisor" }] },
        }),
      ].join("\n"),
    );

    const locations = { claude: claudeDir, codex: codexDir, omp: ompDir };
    const first = await Effect.runPromise(
      importTranscripts(repo, { locations, store }).pipe(Effect.provide(platform)),
    );
    expect(first.imported).toBe(3);
    expect(first.skipped).toBe(0);
    expect(first.byHarness).toEqual({ claude: 1, codex: 1, omp: 1 });

    const history = await Effect.runPromise(
      listTranscriptHistory(store).pipe(Effect.provide(platform)),
    );
    expect(history).toHaveLength(3);
    expect(history[0]?.text).toContain("omp reply");
    expect(history[2]?.text).toContain("Claude reply");

    const second = await Effect.runPromise(
      importTranscripts(repo, { locations, store }).pipe(Effect.provide(platform)),
    );
    expect(second.imported).toBe(0);
    expect(second.skipped).toBe(3);
  });

  it("stays idempotent over maxMb and skips turns already kept by hooks", async () => {
    const base = await mkdtemp(join(tmpdir(), "adhere-import-cap-"));
    made.push(base);
    const repo = join(base, "repo");
    const store = join(base, "store");
    const ompDir = join(base, "omp");
    await mkdir(repo, { recursive: true });
    await mkdir(join(ompDir, "proj"), { recursive: true });
    const pad = "x".repeat(1_400);
    await writeFile(
      join(ompDir, "proj", "s.jsonl"),
      [
        JSON.stringify({ type: "session", id: "omp-cap", cwd: repo }),
        JSON.stringify({
          type: "message",
          timestamp: "2026-12-01T10:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: "old" }] },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "assistant", content: [{ type: "text", text: `old ${pad}` }] },
        }),
        JSON.stringify({
          type: "message",
          timestamp: "2026-12-02T10:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: "mid" }] },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "assistant", content: [{ type: "text", text: `mid ${pad}` }] },
        }),
        JSON.stringify({
          type: "message",
          timestamp: "2026-12-03T10:00:00.000Z",
          message: { role: "user", content: [{ type: "text", text: "new" }] },
        }),
        JSON.stringify({
          type: "message",
          message: { role: "assistant", content: [{ type: "text", text: `new ${pad}` }] },
        }),
      ].join("\n"),
    );

    const locations = { claude: join(base, "no-c"), codex: join(base, "no-x"), omp: ompDir };
    const first = await Effect.runPromise(
      importTranscripts(repo, { locations, store, maxMb: 0.002 }).pipe(Effect.provide(platform)),
    );
    expect(first.imported).toBe(1);
    expect(first.skipped).toBe(2);
    // Re-running over budget must be strictly idempotent (0 imported, 3 skipped).
    const second = await Effect.runPromise(
      importTranscripts(repo, { locations, store, maxMb: 0.002 }).pipe(Effect.provide(platform)),
    );
    expect(second.imported).toBe(0);
    expect(second.skipped).toBe(3);
    const kept = await Effect.runPromise(
      listTranscriptHistory(store).pipe(Effect.provide(platform)),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]?.text).toContain("new ");
  });
});
