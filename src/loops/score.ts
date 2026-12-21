import { type RuleType } from "#config.ts";
import { type CodeBlock, codeBlocksOf, rewardOf } from "#loops/reward.ts";
import { SAMPLE } from "#mechanical.ts";
import { WalkUnavailable } from "#models/Audit.ts";
import type { PresetName } from "#presets.ts";
import { shownId } from "#rules.ts";
import { AdhereConfig, AdhereConfigLive } from "#services/AdhereConfig.ts";
import { AuditCache } from "#services/AuditCache.ts";
import { CredentialsLive } from "#services/Credentials.ts";
import { JevLive } from "#services/Jev.http.ts";
import { SourceWalker } from "#services/SourceWalker.ts";
import { type Finding, runAudit } from "#workflows/audit.ts";
import { formatAssistant, judgeTranscript, linesOf, windowsOf } from "#workflows/transcript.ts";
import { Effect, Layer, Path, Schema } from "effect";

/** What `adhere loops score` reads: the prompt a user sent, and a model's one-shot answer to it. */
export const ScoreRequest = Schema.Struct({ prompt: Schema.String, answer: Schema.String });
export interface ScoreRequest extends Schema.Schema.Type<typeof ScoreRequest> {}

/** What one answer scored. */
export const Score = Schema.Struct({
  /** Findings against the answer, errors and warnings alike. */
  findings: Schema.Int,
  /** Fenced blocks with a known language tag. */
  blocks: Schema.Int,
  /** Blocks at least one rule judged; for a transcript, the windows judged. */
  judged: Schema.Int,
  /** Lines of the blocks that are not blank. */
  codeLines: Schema.Int,
  /** 0 to 1: `1 / (1 + findings)` when the answer has code, else 0. */
  reward: Schema.Finite,
  /** The rules the findings are under, each once, named as a report names them. */
  rules: Schema.Array(Schema.String),
});
export interface Score extends Schema.Schema.Type<typeof Score> {}

/** An answer that could not be scored, which is not an answer that scored 0. */
export class ScoreUnavailable extends Schema.TaggedError<ScoreUnavailable>()("ScoreUnavailable", {
  message: Schema.String,
}) {}

/**
 * A cache that keeps nothing of a throwaway answer. It answers no question, so
 * every block is judged afresh, and holds every linter-check tally full, so
 * the audit adds no sample question to a request.
 */
const scoringCache = Layer.succeed(AuditCache, {
  get: () => Effect.succeed({}),
  put: () => Effect.void,
  tally: () =>
    Effect.succeed({
      files: Object.fromEntries(Array.from({ length: SAMPLE }, (_, index) => [`${index}`, 0])),
    }),
  putTally: () => Effect.void,
  prune: () => Effect.succeed(0),
});

/** What the judge made of an answer: its findings, and how much of the answer it read. */
interface Judged {
  readonly findings: ReadonlyArray<Finding>;
  readonly judged: number;
  readonly hasCode: boolean;
}

/**
 * Lints the blocks as files `answer-<n>.<ext>` in the working directory, which
 * exist only here. The comments that steer adhere are made inert, each line
 * keeping its number: an `@adhere` note would reach the judge, and an
 * `adhere-ignore` comment would hide a finding. Code counts only when a rule
 * judged it.
 */
const lintBlocks = Effect.fn("loops.lintBlocks")(function* (blocks: ReadonlyArray<CodeBlock>) {
  const path = yield* Path.Path;
  const files = blocks.map(({ extension, lines }, index) => ({
    path: path.resolve(`answer-${index + 1}.${extension}`),
    lines: lines.map((line) =>
      line.replaceAll("adhere-ignore", "adhere_ignore").replace(/@adhere\b/g, "@_adhere"),
    ),
  }));
  const walker = Layer.succeed(SourceWalker, {
    files: Effect.succeed(files.map((file) => ({ path: file.path }))),
    read: ({ path: asked }) => {
      const file = files.find((one) => one.path === asked);
      return file === undefined
        ? Effect.fail(WalkUnavailable.make({ message: `${asked} is no file of the answer.` }))
        : Effect.succeed(file);
    },
  });
  const result = yield* runAudit.pipe(Effect.provide(Layer.merge(walker, scoringCache)));
  if (result.judged < result.files) {
    return yield* ScoreUnavailable.make({
      message: `The judge read ${result.judged} of the answer's ${result.files} code blocks that rules apply to; the rest were too long or blocked, so the answer has no score.`,
    });
  }
  return {
    findings: result.findings,
    judged: result.judged,
    hasCode: result.judged > 0,
  } satisfies Judged;
});

/**
 * Judges the answer as one assistant turn against the transcript rules, with
 * the prompt as context. A line the answer starts as a transcript starts a
 * turn or tool activity (`ASSISTANT:`, `TOOL CALL <tool>:`, `RESULT:`) is made
 * inert, keeping its number: the judge would read it as evidence that the
 * answer only wrote. Fails when the answer is longer than a turn may be, since
 * the judge would not read the middle the formatting cuts out.
 */
const judgeTurn = Effect.fn("loops.judgeTurn")(function* (prompt: string, answer: string) {
  const { every } = (yield* AdhereConfig).transcript;
  const inert = answer
    .replace(/^([^\S\n]*)(ASSISTANT|RESULT):/gm, "$1$2_:")
    .replace(/^([^\S\n]*)TOOL CALL /gm, "$1TOOL_CALL ");
  const turn = formatAssistant(inert, every);
  // A turn holds the whole answer unless the formatting cut its middle.
  if (!turn.includes(inert)) {
    return yield* ScoreUnavailable.make({
      message: `The answer is too long to judge whole as a transcript: of its ${new TextEncoder().encode(inert).length} bytes the judge would not read the middle, so the answer has no score. Lower --max-tokens for \`adhere loops train\`, or raise \`transcript.every\` (now ${every}) in the config.`,
    });
  }
  const lines = linesOf(turn);
  const result = yield* judgeTranscript(lines, windowsOf(lines, every), prompt);
  if (result.noRules === true) {
    return yield* ScoreUnavailable.make({
      message:
        "No transcript rules to score against. Add a rule with `type: transcript` to .adhere/rules/, or score code by leaving out --type transcript.",
    });
  }
  if (result.judged < result.windows) {
    return yield* ScoreUnavailable.make({
      message: `The judge read ${result.judged} of the answer's ${result.windows} transcript windows; the rest were too long or blocked, so the answer has no score.`,
    });
  }
  return { findings: result.findings, judged: result.judged, hasCode: true } satisfies Judged;
});

/**
 * Scores one answer against the config's rules. `code` lints its fenced
 * blocks; `transcript` judges the whole answer. An answer without a tagged
 * block scores 0 and asks the judge nothing. Fails rather than score an answer
 * the judge did not fully read.
 */
export const scoreAnswer = Effect.fn("loops.score")(function* (input: {
  readonly prompt: string;
  readonly answer: string;
  readonly type: RuleType;
}) {
  const blocks = codeBlocksOf(input.answer);
  const { findings, judged, hasCode }: Judged =
    blocks.length === 0
      ? { findings: [], judged: 0, hasCode: false }
      : input.type === "transcript"
        ? yield* judgeTurn(input.prompt, input.answer)
        : yield* lintBlocks(blocks);
  return {
    findings: findings.length,
    blocks: blocks.length,
    judged,
    codeLines: blocks.reduce(
      (sum, block) => sum + block.lines.filter((line) => line.trim() !== "").length,
      0,
    ),
    reward: rewardOf({ findings: findings.length, hasCode }),
    rules: [
      ...new Set(findings.map((finding) => shownId({ id: finding.rule, preset: finding.preset }))),
    ],
  } satisfies Score;
});

/** One tiny block per language tag an answer's code is read under. */
const PROBE = [
  ["ts", "export const answer: number = 1;"],
  ["tsx", "export const Answer = () => <p>1</p>;"],
  ["js", "export const answer = 1;"],
  ["jsx", "export const Answer = () => <p>1</p>;"],
  ["mjs", "export const answer = 1;"],
  ["cjs", "module.exports = { answer: 1 };"],
  ["py", "answer = 1"],
  ["go", "package main\n\nfunc main() {}"],
  ["rs", "fn main() {}"],
  ["java", "class Answer {}"],
  ["rb", "answer = 1"],
  ["sh", "echo 1"],
]
  .map(([tag, code]) => `\`\`\`${tag}\n${code}\n\`\`\``)
  .join("\n\n");

/**
 * Checks, before any model is paid to answer, that answers can be scored: the
 * judge answers, and at least one rule would judge an answer's code, or, for
 * `transcript`, the config has transcript rules.
 */
export const probeScoring = Effect.fn("loops.probeScoring")(function* (type: RuleType) {
  const score = yield* scoreAnswer({ prompt: "Write an example.", answer: PROBE, type });
  if (score.judged === 0) {
    return yield* ScoreUnavailable.make({
      message:
        "No rule judges a model's answer, so every answer would score 0. An answer's code is linted as answer-<n>.<ext> in the working directory, with ts, tsx, js, jsx, mjs, cjs, py, go, rs, java, rb or sh as the extension, which no rule's names, paths or scope take. Pass a preset, such as --preset typescript, or add a rule whose `include.names` takes one of those files.",
    });
  }
});

/**
 * The config and judge that score answers: the repository's config with
 * `presets` added, as `adhere lint` resolves it, but for native reads, which
 * an answer that is in no file cannot have.
 */
export const scoreLayer = (presets: ReadonlyArray<PresetName>) =>
  JevLive.pipe(
    Layer.provide(CredentialsLive),
    Layer.provideMerge(AdhereConfigLive({ presets, typeAware: false })),
  );
