/**
 * The trial's transcript side: judges one draft `type: transcript` rule over
 * kept turns in the project's persistent user store (violations first, then
 * raw transcripts newest-first). Writes its report under `<store>/trial/`
 * rather than `.adhere/trial/` so transcript text never enters the repo.
 */
import { type ResolvedConfig, type Rule } from "#config.ts";
import {
  type AdhereTrialDraft,
  TrialUnavailable,
  type TrialFinding,
  type TrialPreview,
  type TrialRun,
  type TrialScope,
} from "#create/oxlint-trial.ts";
import { priceOf } from "#pricing.ts";
import { AdhereConfig } from "#services/AdhereConfig.ts";
import { sha256 } from "#services/AuditCache.ts";
import { Credentials, CredentialsLive } from "#services/Credentials.ts";
import { fits, Jev, tokensOf } from "#services/Jev.ts";
import { JevLive } from "#services/Jev.http.ts";
import {
  type KeptTranscript,
  listTranscriptHistory,
  projectStore,
} from "#workflows/transcript-runs.ts";
import { earlierOf, judgeTranscript, linesOf, windowsOf } from "#workflows/transcript.ts";
import { Effect, FileSystem, Layer, Option, Path } from "effect";

export interface TranscriptTrialOptions {
  readonly root: string;
  readonly store?: string;
  readonly files?: ReadonlyArray<string>;
  readonly writeReport?: boolean;
  readonly jev?: Layer.Layer<Jev>;
}

const trialError = (
  reason: Parameters<typeof TrialUnavailable.make>[0]["reason"],
  message: string,
) => TrialUnavailable.make({ reason, message });

interface TranscriptSelection {
  readonly turns: ReadonlyArray<KeptTranscript>;
  readonly eligible: number;
  readonly selectedPaths: ReadonlyArray<string>;
  readonly missingPinned: ReadonlyArray<string>;
}

const selectTurns = (
  all: ReadonlyArray<KeptTranscript>,
  scope: TrialScope,
  pinned: ReadonlyArray<string> | undefined,
): Effect.Effect<TranscriptSelection, TrialUnavailable> =>
  Effect.gen(function* () {
    if (pinned !== undefined) {
      const wanted = [...new Set(pinned)];
      const byPath = new Map(all.map((turn) => [turn.relativePath, turn] as const));
      const turns: Array<KeptTranscript> = [];
      const missingPinned: Array<string> = [];
      for (const rel of wanted) {
        const match = byPath.get(rel);
        if (match === undefined) missingPinned.push(rel);
        else turns.push(match);
      }
      return { turns, eligible: all.length, selectedPaths: wanted, missingPinned };
    }
    const limit = scope.kind === "files" ? scope.limit : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
      return yield* trialError(
        "selection",
        `The transcript cap must be a whole number, zero or more; got ${limit}.`,
      );
    }
    const chosen = limit === undefined ? all : all.slice(0, limit);
    return {
      turns: chosen,
      eligible: all.length,
      selectedPaths: chosen.map((turn) => turn.relativePath),
      missingPinned: [],
    };
  });

const estimateTurns = (
  turns: ReadonlyArray<KeptTranscript>,
  id: string,
  rule: Rule,
  config: ResolvedConfig,
) => {
  const rules = { [id]: rule };
  let requests = 0;
  let tokens = 0;
  let skipped = 0;
  for (const turn of turns) {
    const lines = linesOf(turn.text);
    const windows = windowsOf(lines, config.transcript.every);
    for (const window of windows) {
      const text = lines.slice(window.first - 1, window.last);
      const earlier = earlierOf(lines, window.first, config.transcript.every / 2);
      const context = {
        ...(turn.prompt === undefined || turn.prompt.trim() === ""
          ? {}
          : { userPrompt: turn.prompt }),
        ...(earlier.trim() === "" ? {} : { earlierTranscript: earlier }),
      };
      const readState = fits(text, rules, context) ? context : {};
      if (!fits(text, rules, readState)) {
        skipped += 1;
        continue;
      }
      requests += 1;
      tokens += tokensOf(text) + tokensOf(rules) + tokensOf(readState);
    }
  }
  return { requests, tokens, skipped };
};

export const previewTranscriptTrial = (
  draft: AdhereTrialDraft,
  rule: Rule,
  config: ResolvedConfig,
  scope: TrialScope,
  options: TranscriptTrialOptions,
) =>
  Effect.gen(function* () {
    const store = options.store ?? (yield* projectStore(options.root));
    const all = yield* listTranscriptHistory(store);
    const selected = yield* selectTurns(all, scope, options.files);
    const estimate = estimateTurns(selected.turns, draft.id, rule, config);
    const price = config.provider === undefined ? priceOf(config.model) : undefined;
    return {
      unit: "transcripts",
      eligible: selected.eligible,
      selected: selected.selectedPaths.length,
      requests: estimate.requests,
      tokens: estimate.tokens,
      ...(price === undefined ? {} : { price }),
      cached: 0,
      deferred: 0,
      skipped: estimate.skipped + selected.missingPinned.length,
      model: config.model,
      ...(config.provider === undefined ? {} : { provider: config.provider.model }),
    } satisfies TrialPreview;
  });

export const runTranscriptTrial = (
  draft: AdhereTrialDraft,
  rule: Rule,
  config: ResolvedConfig,
  scope: TrialScope,
  options: TranscriptTrialOptions,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const store = options.store ?? (yield* projectStore(options.root));
    const all = yield* listTranscriptHistory(store);
    const selected = yield* selectTurns(all, scope, options.files);
    const estimate = estimateTurns(selected.turns, draft.id, rule, config);

    if (
      estimate.requests > 0 &&
      options.jev === undefined &&
      (config.provider === undefined || config.provider.savedKey !== undefined)
    ) {
      const credentials = yield* Effect.serviceOption(Credentials);
      if (Option.isSome(credentials)) {
        yield* credentials.value
          .key(config.provider?.savedKey ?? "typesafe")
          .pipe(Effect.mapError((problem) => trialError("provider", problem.message)));
      }
    }

    const jev =
      options.jev ??
      JevLive.pipe(
        Layer.provideMerge(CredentialsLive),
        Layer.provide(Layer.succeed(AdhereConfig, config)),
      );
    const context = yield* Layer.build(Layer.mergeAll(Layer.succeed(AdhereConfig, config), jev));

    let judged = 0;
    let skipped = selected.missingPinned.length;
    const findings: Array<TrialFinding> = [];
    for (const turn of selected.turns) {
      const lines = linesOf(turn.text);
      const windows = windowsOf(lines, config.transcript.every);
      if (windows.length === 0) {
        skipped += 1;
        continue;
      }
      const result = yield* judgeTranscript(lines, windows, turn.prompt).pipe(
        Effect.provideContext(context),
      );
      if (result.judged > 0) judged += 1;
      else skipped += 1;
      for (const finding of result.findings) {
        findings.push({
          rule: finding.preset === undefined ? finding.rule : `${finding.preset}/${finding.rule}`,
          file: turn.relativePath,
          section: finding.section,
          ...(finding.lines === undefined ? {} : { lines: finding.lines }),
          excerpt: finding.excerpt.lines.join("\n"),
          probability: finding.probability,
          threshold: finding.threshold,
          ...(finding.context === undefined ? {} : { context: finding.context }),
        });
      }
    }

    const revision = yield* sha256(
      JSON.stringify({
        kind: "adhere",
        unit: "transcripts",
        id: draft.id,
        source: draft.source,
        scope,
        selectedFiles: selected.selectedPaths,
        runtime: {
          model: config.model,
          provider: config.provider?.model,
          threshold: config.threshold,
          sufficiencyThreshold: config.sufficiencyThreshold,
          every: config.transcript.every,
        },
      }),
    );

    const relativeReport = `trial/${encodeURIComponent(draft.id)}.json`;
    const fullReport = path.join(store, relativeReport);
    const notes = [
      ...(selected.missingPinned.length > 0
        ? [
            `${selected.missingPinned.length} pinned transcript${selected.missingPinned.length === 1 ? " was" : "s were"} pruned before the rerun and skipped: ${selected.missingPinned.join(", ")}.`,
          ]
        : []),
      ...(estimate.requests === 0
        ? ["No requests were needed for this selection."]
        : [
            `The plan estimated ${estimate.requests} window request${estimate.requests === 1 ? "" : "s"}.`,
          ]),
    ];

    if (options.writeReport !== false) {
      yield* fs.makeDirectory(path.dirname(fullReport), { recursive: true, mode: 0o700 });
      yield* fs
        .writeFileString(
          fullReport,
          `${JSON.stringify(
            {
              kind: "adhere",
              unit: "transcripts",
              revision,
              draft,
              scope,
              eligible: selected.eligible,
              selectedFiles: selected.selectedPaths,
              ...(selected.missingPinned.length === 0
                ? {}
                : { skippedFiles: selected.missingPinned }),
              judged,
              skipped,
              findings,
              notes,
            },
            null,
            2,
          )}\n`,
          { mode: 0o600 },
        )
        .pipe(
          Effect.mapError((problem) =>
            trialError(
              "other",
              `Could not write the transcript trial report: ${problem instanceof Error ? problem.message : String(problem)}`,
            ),
          ),
        );
    }

    return {
      unit: "transcripts",
      draft,
      scope,
      revision,
      selectedFiles: selected.selectedPaths,
      files: selected.selectedPaths.length,
      judged,
      cached: 0,
      skipped,
      waiting: 0,
      findings,
      reportPath: fullReport,
      inspectCwd: store,
      inspectReportPath: relativeReport,
      ...(config.provider === undefined ? {} : { provider: config.provider.model }),
      notes,
    } satisfies TrialRun;
  });
