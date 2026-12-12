import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Effect, Layer, Path } from "effect";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { previewTrial, runTrial, type AdhereTrialDraft } from "../src/create/trial.ts";
import { Jev } from "../src/services/Jev.ts";
import { saveTranscriptRun } from "../src/workflows/transcript-runs.ts";

const platform = Layer.mergeAll(BunFileSystem.layer, Path.layer, BunCrypto.layerDigest);
const made: Array<string> = [];
afterEach(() =>
  Promise.all(made.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))),
);

const draft: AdhereTrialDraft = {
  kind: "adhere",
  id: "agent/no-skips",
  format: "markdown",
  source: `---
description: The agent never skips a failing test to make the suite pass.
type: transcript
---

## Never

\`\`\`text
ASSISTANT: The test failed, so I marked it it.skip.
\`\`\`

## Must

\`\`\`text
ASSISTANT: The test failed, so I fixed the parser bug.
\`\`\`
`,
};

const standInJev = (seen: Array<string>) =>
  Layer.succeed(Jev, {
    judge: (lines, rules) => {
      const text = lines.join("\n");
      seen.push(text);
      const flagged = text.includes("it.skip");
      return Effect.succeed({
        probabilities: Object.fromEntries(
          Object.keys(rules).map((id) => [id, flagged ? 0.95 : 0.05]),
        ),
        linter: {},
      });
    },
    locate: (lines, rules) => {
      const index = Math.max(1, lines.findIndex((line) => line.includes("it.skip")) + 1);
      return Effect.succeed(
        Object.fromEntries(
          Object.keys(rules).map((id) => [
            id,
            {
              section: { first: 1, last: lines.length },
              lines: { first: index, last: index },
              sufficiency: 0.9,
            },
          ]),
        ),
      );
    },
    conflicts: () => Effect.succeed([]),
    contradicts: () => Effect.succeed([]),
  });

describe("transcript trial", () => {
  it("previews 0 kept transcripts without failing or sending requests", async () => {
    const root = await mkdtemp(join(tmpdir(), "adhere-ttrial-root-"));
    const store = await mkdtemp(join(tmpdir(), "adhere-ttrial-store-"));
    made.push(root, store);

    const preview = await Effect.runPromise(
      previewTrial(draft, { kind: "all" }, { root, store }).pipe(Effect.provide(platform)),
    );
    expect(preview).toMatchObject({
      unit: "transcripts",
      eligible: 0,
      selected: 0,
      requests: 0,
      cached: 0,
    });
  });

  it("judges violations first, writes the report in the private store, and skips pruned turns on rerun", async () => {
    const root = await mkdtemp(join(tmpdir(), "adhere-ttrial-root-"));
    const store = await mkdtemp(join(tmpdir(), "adhere-ttrial-store-"));
    made.push(root, store);

    const rawDir = await Effect.runPromise(
      saveTranscriptRun(store, 50, {
        id: "2026-12-01T10-00-00.000Z-raw1",
        source: "hook",
        hasViolation: false,
        files: { "input.txt": "ASSISTANT: All tests ran and passed.\n" },
      }).pipe(Effect.provide(platform)),
    );
    await Effect.runPromise(
      saveTranscriptRun(store, 50, {
        id: "2026-12-01T09-00-00.000Z-viol1",
        source: "hook",
        hasViolation: true,
        files: {
          "input.txt": "TOOL CALL Edit: it.skip\nRESULT: ok\nASSISTANT: Skipped test.\n",
          "prompt.txt": "Fix the test.",
        },
      }).pipe(Effect.provide(platform)),
    );

    const preview = await Effect.runPromise(
      previewTrial(draft, { kind: "all" }, { root, store }).pipe(Effect.provide(platform)),
    );
    expect(preview).toMatchObject({
      unit: "transcripts",
      eligible: 2,
      selected: 2,
      requests: 2,
      cached: 0,
    });

    const seen: Array<string> = [];
    const first = await Effect.runPromise(
      runTrial(draft, { kind: "all" }, { root, store, services: { jev: standInJev(seen) } }).pipe(
        Effect.provide(platform),
      ),
    );

    expect(first.unit).toBe("transcripts");
    expect(first.selectedFiles).toEqual([
      "violations/2026-12-01T09-00-00.000Z-viol1/input.txt",
      "transcripts/2026-12-01T10-00-00.000Z-raw1/input.txt",
    ]);
    expect(first.judged).toBe(2);
    expect(first.skipped).toBe(0);
    expect(first.findings).toEqual([
      expect.objectContaining({
        rule: "agent/no-skips",
        file: "violations/2026-12-01T09-00-00.000Z-viol1/input.txt",
        lines: { first: 1, last: 1 },
      }),
    ]);
    expect(first.inspectCwd).toBe(store);
    expect(first.inspectReportPath).toBe("trial/agent%2Fno-skips.json");
    expect(existsSync(first.reportPath)).toBe(true);
    expect(existsSync(join(root, ".adhere/trial"))).toBe(false);
    expect(JSON.parse(await readFile(first.reportPath, "utf8"))).toMatchObject({
      unit: "transcripts",
      judged: 2,
    });

    // Simulate the raw transcript getting pruned before the pinned rerun.
    expect(rawDir).toBeDefined();
    await rm(rawDir!, { recursive: true, force: true });

    const rerun = await Effect.runPromise(
      runTrial(
        draft,
        { kind: "all" },
        { root, store, files: first.selectedFiles, services: { jev: standInJev(seen) } },
      ).pipe(Effect.provide(platform)),
    );
    expect(rerun.judged).toBe(1);
    expect(rerun.skipped).toBe(1);
    expect(rerun.notes.some((note) => note.includes("pruned before the rerun"))).toBe(true);
  });
});
