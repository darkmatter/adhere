import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Effect, Layer, Path } from "effect";
import { Digest } from "effect/crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { capturedPrompts, type Prompt, splitPrompts } from "../src/loops/prompts.ts";
import { saveTranscriptRun } from "../src/workflows/transcript-runs.ts";

const platform = Layer.mergeAll(BunFileSystem.layer, Path.layer, Digest.layerWebCrypto);
const made: Array<string> = [];
afterEach(() =>
  Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))),
);

const RETRY = "Write a function that retries a fetch three times with backoff.";
const PARSE = "Write a parser for ISO 8601 durations that returns seconds.";
const DEBOUNCE = "Write a debounce helper with a typed callback and a cancel method.";

/** One kept turn, as a hook or an import saves it. */
const keep = (store: string, minute: number, hasViolation: boolean, prompt?: string) =>
  saveTranscriptRun(store, 50, {
    id: `2026-12-01T10-${String(minute).padStart(2, "0")}-00.000Z-turn${minute}`,
    source: "hook",
    hasViolation,
    files: {
      "input.txt": `ASSISTANT: answer ${minute}\n\n`,
      ...(prompt === undefined ? {} : { "prompt.txt": prompt }),
    },
  });

describe("loops prompts", () => {
  it("reads each kept prompt once, trimmed, without short ones and turns that have none", async () => {
    const store = await mkdtemp(join(tmpdir(), "adhere-loops-prompts-"));
    made.push(store);
    const prompts = await Effect.runPromise(
      Effect.gen(function* () {
        yield* keep(store, 1, false, `  ${RETRY}\n`);
        // The same prompt again, in the bucket for turns with a violation.
        yield* keep(store, 2, true, RETRY);
        yield* keep(store, 3, true, PARSE);
        yield* keep(store, 4, false, "yes, go ahead");
        yield* keep(store, 5, false);
        yield* keep(store, 6, false, DEBOUNCE);
        return yield* capturedPrompts(store);
      }).pipe(Effect.provide(platform)),
    );

    expect(prompts.map(({ text }) => text).toSorted()).toEqual([DEBOUNCE, PARSE, RETRY].toSorted());
    for (const { id } of prompts) expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set(prompts.map(({ id }) => id)).size).toBe(3);
  });

  it("splits the same prompts the same way in any order, into disjoint sets that lose none", () => {
    const prompts: ReadonlyArray<Prompt> = ["c3", "a1", "e5", "b2", "d4", "f6", "0a"].map((id) => ({
      id,
      text: `prompt ${id}`,
    }));
    const split = splitPrompts(prompts, 3);
    const reversed = splitPrompts(prompts.toReversed(), 3);

    expect(reversed).toEqual(split);
    expect(split.heldOut.map(({ id }) => id)).toEqual(["0a", "a1", "b2"]);
    expect(split.train.map(({ id }) => id)).toEqual(["c3", "d4", "e5", "f6"]);
    expect([...split.heldOut, ...split.train].toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
      prompts.toSorted((a, b) => a.id.localeCompare(b.id)),
    );
  });

  it("holds out every prompt and trains on none when there are too few", () => {
    const prompts = [
      { id: "b", text: "two" },
      { id: "a", text: "one" },
    ];
    expect(splitPrompts(prompts, 30)).toEqual({
      heldOut: [
        { id: "a", text: "one" },
        { id: "b", text: "two" },
      ],
      train: [],
    });
  });
});
