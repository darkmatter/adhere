/**
 * The providers study on four open-source repos, beside `providers.ts` on the
 * Effect preset: how gpt-6-luna, clef, and clef-flash judge and locate
 * findings beside Jev, against `presets-labels.json`'s labeled findings on
 * dub, immich, hono, and excalidraw, read from the repos at the commits
 * `presets.md` names, as `details.ts` reads them. Those labels began with
 * Jev's findings; `providers-labels.json` labels the findings only the other
 * models reported, the same way.
 *
 * Judging asks every rule of the typescript, react, and security presets
 * about each file a labeled finding is in, one request per file as a cold
 * `adhere lint` would. A finding counts as lint reports it: above the
 * threshold, with a yes to every `appliesTo` and to no `excludeIf`. Locating
 * asks where each real finding with lines in `violations.json` is, through
 * adhere's own Jev service with the arm's model as its config's provider, as
 * lint locates a finding, and scores it as `pinpoint.md` does: whether the
 * chosen section, and the chosen lines, hold the violation. `providers.md`
 * has the results. `reposStudy` is that suite for any arms and label files:
 * `decision-index-repos.ts` runs it with its own.
 *
 *   himitsu exec common/openai-api-key cloudflare-account-id cloudflare-api-token typesafe-api-key -- \
 *     bun eval/studies/providers-repos.ts [results.json]
 *   bun eval/studies/providers-repos.ts --rescore results.json…
 */
import { isNote, withoutComments } from "#comments.ts";
import { DEFAULT_THRESHOLD, resolveConfig } from "#config.ts";
import type { Range } from "#excerpt.ts";
import { AdhereConfig } from "#services/AdhereConfig.ts";
import { CredentialsLive } from "#services/Credentials.ts";
import { JevLive } from "#services/Jev.http.ts";
import { Jev, judgeBody } from "#services/Jev.ts";
import { cloudflare, openai, type Provider } from "@drkmttr/adhere";
import { Console, Effect, FileSystem, Layer, Path, Schedule, Schema } from "effect";
import {
  type Arm,
  type Ask,
  aucOf,
  type Costed,
  countedAt,
  judgeRepos,
  labeledRepos,
  merged,
  nameOf,
  percent,
  percentile,
  REPO_THRESHOLDS,
  reported,
  run,
  Run,
  scoredIn,
  table,
  timingOf,
  verdictKey,
  verdictsOf,
} from "../harness.ts";

/** As `adhere lint` asks: without the file's comments, but its `@adhere` notes. */
const asSent: Ask = (model, lines, rules) =>
  judgeBody(model, withoutComments(lines, isNote), rules);

/**
 * `provider`, saying what each request cost: its input tokens at
 * `dollarsPerMillion`, its output free. The harness prices Jev itself.
 */
const priced = (provider: Provider, dollarsPerMillion: number): Provider => ({
  ...provider,
  ask: async (state, questions, options): Promise<Costed> => {
    const answered = await provider.ask(state, questions, options);
    return { ...answered, cost: ((answered.inputTokens ?? 0) * dollarsPerMillion) / 1e6 };
  },
});

const Span = Schema.Struct({ first: Schema.Finite, last: Schema.Finite });
const Violations = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      repo: Schema.String,
      file: Schema.String,
      rule: Schema.String,
      ranges: Schema.Array(Span),
    }),
  ),
);

/** Where an arm located a real finding: the section and lines it chose, when it chose them. */
const Placed = Schema.Struct({
  arm: Schema.String,
  sample: Schema.String,
  rule: Schema.String,
  section: Schema.optionalKey(Span),
  lines: Schema.optionalKey(Span),
});
type Placed = typeof Placed.Type;

/**
 * A real finding an arm's locate request did not answer: over the model's
 * context, or failed, with what the failure said. Not one the model answered
 * and could not place, which is a `Placed` with no section.
 */
const Unlocated = Schema.Struct({
  arm: Schema.String,
  sample: Schema.String,
  rule: Schema.String,
  reason: Schema.Literals(["context", "failed"]),
  message: Schema.optionalKey(Schema.String),
});
type Unlocated = typeof Unlocated.Type;

/**
 * What a run of this study saves: its judging, where each arm located each
 * real finding, and the findings its locate requests did not answer, which
 * results saved before they were recorded lack.
 */
const Results = Schema.fromJsonString(
  Schema.Struct({
    run: Run,
    placed: Schema.Array(Placed),
    unlocated: Schema.optionalKey(Schema.Array(Unlocated)),
  }),
);

const overlaps = (a: Range, b: Range) => a.first <= b.last && b.first <= a.last;

const study = Effect.fn("eval.reposStudy")(function* (
  arms: ReadonlyArray<Arm>,
  labelFiles: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const { rules, labels, files, samples, kept } = yield* labeledRepos(labelFiles);
  const judged = new Map(samples.map((sample) => [sample.name, sample]));
  const violations = (yield* Schema.decodeUnknownEffect(Violations)(
    yield* fs.readFileString(path.join(import.meta.dirname, "violations.json")),
  )).filter((entry) => rules[entry.rule] !== undefined && judged.has(nameOf(entry)));

  /**
   * Where each arm locates each real finding, as lint locates it: through
   * Jev's service, the arm's model its config's provider. A request over the
   * model's context, or one that still fails on its fourth try, leaves the
   * finding unlocated, with why.
   */
  const locate = Effect.forEach(arms, ([arm, , provider]) =>
    Effect.forEach(
      violations,
      (finding) => {
        const leaveOut = (reason: Unlocated["reason"], message?: string) => {
          const left: Unlocated = {
            arm,
            sample: nameOf(finding),
            rule: finding.rule,
            reason,
            ...(message === undefined ? {} : { message }),
          };
          return Effect.as(
            Console.error(
              `left out ${arm} locating ${left.rule} on ${left.sample}: ${message ?? "over the model's context"}`,
            ),
            left,
          );
        };
        return Effect.gen(function* () {
          const sample = judged.get(nameOf(finding));
          const rule = rules[finding.rule];
          if (sample === undefined || rule === undefined) return undefined;
          const jev = yield* Jev;
          const located = yield* jev.locate(
            withoutComments(sample.lines, isNote),
            { [finding.rule]: rule },
            { path: sample.path, contents: sample.text },
          );
          const at = located[finding.rule];
          return {
            arm,
            sample: sample.name,
            rule: finding.rule,
            ...(at === undefined ? {} : { section: at.section }),
            ...(at?.lines === undefined ? {} : { lines: at.lines }),
          } satisfies Placed;
        }).pipe(
          // Asking again does not shorten the request: only other failures are retried.
          Effect.catchTag("JevOverflow", () => leaveOut("context")),
          Effect.retry({ schedule: Schedule.exponential("1 second"), times: 3 }),
          Effect.catch((problem) => leaveOut("failed", String(problem))),
        );
      },
      { concurrency: 8 },
    ).pipe(
      Effect.provide(
        JevLive.pipe(
          Layer.provide([
            CredentialsLive,
            Layer.succeed(
              AdhereConfig,
              resolveConfig({
                presets: [],
                rules: {},
                ...(provider === undefined ? {} : { provider }),
              }),
            ),
          ]),
        ),
      ),
    ),
  );

  const [first, ...rest] = process.argv.slice(2);
  const saved = first === "--rescore" ? rest : undefined;
  const results =
    saved === undefined
      ? yield* Effect.gen(function* () {
          const run = yield* judgeRepos(arms, samples, rules);
          yield* Console.error(
            `locating ${violations.length} real findings for each of ${arms.length} arms`,
          );
          const asked = (yield* locate).flat().filter((entry) => entry !== undefined);
          return {
            run,
            placed: asked.flatMap((entry) => ("reason" in entry ? [] : [entry])),
            unlocated: asked.flatMap((entry) => ("reason" in entry ? [entry] : [])),
          };
        })
      : yield* Effect.map(
          Effect.forEach(saved, (file) =>
            Effect.flatMap(fs.readFileString(file), Schema.decodeUnknownEffect(Results)),
          ),
          // Each file holds some of the arms, such as one arm's run: together, one run of them all.
          (each) => ({
            run: merged(each.map((result) => result.run)),
            placed: each.flatMap((result) => result.placed),
            unlocated: each.flatMap((result) => result.unlocated ?? []),
          }),
        );
  if (saved === undefined && first !== undefined) {
    yield* fs.writeFileString(first, `${JSON.stringify(results, null, 2)}\n`);
    yield* Console.error(`wrote ${first}`);
  }
  const { run, placed, unlocated } = results;
  const leftOut = run.leftOut ?? [];
  /** The arms the results hold, each where it first appears: saved results can hold other arms than the script's. */
  const names = [...new Set([...run.requests, ...leftOut, ...placed].map((entry) => entry.arm))];
  const verdicts = verdictsOf(run);

  const decided = kept.filter((entry) => entry.label !== "debatable");
  const count = (label: string) => kept.filter((entry) => entry.label === label).length;
  yield* Console.log(
    `${run.models}: ${Object.keys(rules).length} rules; ${samples.length} files, ${files.length - samples.length} left out as too long; ${kept.length} labeled findings (${count("real")} real, ${count("false")} false, ${count("debatable")} debatable); ${violations.length} real findings with their lines marked.\n`,
  );

  const requestsOf = (arm: string) => run.requests.filter((r) => r.arm === arm);
  /** The requests of an arm left out for `reason`. */
  const left = (arm: string, reason: (typeof leftOut)[number]["reason"]) =>
    leftOut.filter((entry) => entry.arm === arm && entry.reason === reason).length;
  /** What an arm's requests cost together, of those that say. */
  const cost = (arm: string) => {
    const costs = requestsOf(arm).flatMap((r) => (r.cost === undefined ? [] : [r.cost]));
    return costs.length === 0 ? "–" : `$${costs.reduce((sum, each) => sum + each, 0).toFixed(2)}`;
  };

  yield* Console.log(
    "Judging: real / false among the labeled findings lint would report, with precision. Unanswered counts questions a model left out of a request it answered. Skipped counts the requests over a model's context, and failed those it refused for another reason: their files' findings go unanswered.\n",
  );
  yield* Console.log(
    table(
      [
        "arm",
        "labeled findings answered",
        "AUC, judge",
        "AUC, as reported",
        ...REPO_THRESHOLDS.map((t) => `real / false at ${t}`),
        "unanswered",
        "skipped",
        "failed",
        "input tokens",
        "cost",
        "median / p95 ms",
      ],
      names.map((arm) => {
        const rows = scoredIn(verdicts, arm, decided);
        const asked = requestsOf(arm).reduce((sum, r) => sum + r.questions, 0);
        const answered = run.judgments.filter((j) => j.arm === arm).length;
        const tokens = requestsOf(arm).reduce((sum, r) => sum + r.used, 0);
        return [
          arm,
          `${rows.length} of ${decided.length}`,
          aucOf(rows, (row) => row.verdict.judge),
          aucOf(rows, (row) => row.lint),
          ...REPO_THRESHOLDS.map((t) => countedAt(rows, t)),
          `${asked - answered} of ${asked}`,
          String(left(arm, "context")),
          String(left(arm, "failed")),
          tokens.toLocaleString("en-US"),
          cost(arm),
          timingOf(requestsOf(arm).flatMap((r) => (r.ms === undefined ? [] : [r.ms]))),
        ];
      }),
    ),
  );

  yield* Console.log(
    `\nLocating the ${violations.length} real findings with marked lines, as lint locates them. Answered counts the findings whose locate request an arm answered, and located those of them it chose a section for. Of the answered: whether the section it shows, and the lines it underlines, hold the violation. Skipped counts the requests over a model's context, and failed those that failed for another reason. Left out counts those of results saved before the reason was, which say neither.\n`,
  );
  yield* Console.log(
    table(
      [
        "arm",
        "answered",
        "located",
        "section holds the violation, of answered",
        "lines hold the violation, of answered",
        "lines underlined, median",
        "skipped",
        "failed",
        "left out",
      ],
      names.map((arm) => {
        const own = placed.filter((entry) => entry.arm === arm);
        const unanswered = (reason: Unlocated["reason"]) =>
          unlocated.filter((entry) => entry.arm === arm && entry.reason === reason).length;
        const ranges = (entry: Placed) =>
          violations.find((v) => nameOf(v) === entry.sample && v.rule === entry.rule)?.ranges ?? [];
        const holds = (range: Range | undefined, entry: Placed) =>
          range !== undefined && ranges(entry).some((violation) => overlaps(range, violation));
        const underlined = own.flatMap((entry) =>
          entry.lines === undefined ? [] : [entry.lines.last - entry.lines.first + 1],
        );
        return [
          arm,
          `${own.length} of ${violations.length}`,
          String(own.filter((entry) => entry.section !== undefined).length),
          percent(own.filter((entry) => holds(entry.section, entry)).length, own.length),
          percent(own.filter((entry) => holds(entry.lines, entry)).length, own.length),
          String(percentile(underlined, 0.5) ?? "–"),
          String(unanswered("context")),
          String(unanswered("failed")),
          String(violations.length - own.length - unanswered("context") - unanswered("failed")),
        ];
      }),
    ),
  );

  // Findings no one labeled: how many each arm reports at each threshold, and those reported at the default, with every arm's judge score.
  const labeled = new Set(labels.map((entry) => `${nameOf(entry)}\u0000${entry.rule}`));
  /** The unlabeled findings reported at `threshold`, each with the arms that report it. */
  const unlabeledAt = (threshold: number) => {
    const found = new Map<string, Set<string>>();
    for (const [key, verdict] of verdicts) {
      const [arm = "", sample = "", rule = ""] = key.split("\u0000");
      const pair = `${sample}\u0000${rule}`;
      if (!labeled.has(pair) && reported(verdict, threshold)) {
        found.set(pair, (found.get(pair) ?? new Set()).add(arm));
      }
    }
    return found;
  };
  const byThreshold = REPO_THRESHOLDS.map(unlabeledAt);
  const unlabeled = unlabeledAt(DEFAULT_THRESHOLD);
  yield* Console.log(
    `\nUnlabeled findings reported at each threshold, by arm, and those at ${DEFAULT_THRESHOLD} no other arm reports:\n`,
  );
  yield* Console.log(
    table(
      [
        "arm",
        ...REPO_THRESHOLDS.map((t) => `reported at ${t}`),
        `by this arm alone at ${DEFAULT_THRESHOLD}`,
      ],
      names.map((arm) => [
        arm,
        ...byThreshold.map((found) =>
          String([...found.values()].filter((by) => by.has(arm)).length),
        ),
        String([...unlabeled.values()].filter((by) => by.has(arm) && by.size === 1).length),
      ]),
    ),
  );
  if (unlabeled.size > 0) {
    yield* Console.log(
      `\nTo label, reported at ${DEFAULT_THRESHOLD}, with each arm's judge score (${names.join(", ")}):\n`,
    );
    for (const pair of [...unlabeled.keys()].sort()) {
      const [sample = "", rule = ""] = pair.split("\u0000");
      const scores = names.map(
        (arm) => verdicts.get(verdictKey(arm, sample, rule))?.judge.toFixed(2) ?? "–",
      );
      yield* Console.log(`- ${rule} on ${sample}: ${scores.join(" ")}`);
    }
  }
});

/**
 * Runs the repos' suite for `arms` and prints its report: judging and
 * locating the findings labeled in `labelFiles`, in `studies/`, on the four
 * repos. With a path as the script's first argument, also saves the results
 * there; with `--rescore` and one or more such files, each holding some arms,
 * reports the arms in them as one run without asking anything. A request a
 * provider refuses is left out and counted, not the end of the run.
 */
export const reposStudy = (arms: ReadonlyArray<Arm>, labelFiles: ReadonlyArray<string>): void =>
  run(study(arms, labelFiles));

if (import.meta.main) {
  const {
    OPENAI_API_KEY = "",
    CLOUDFLARE_ACCOUNT_ID = "",
    CLOUDFLARE_API_TOKEN = "",
  } = process.env;
  const cloudflareKeys = { accountId: CLOUDFLARE_ACCOUNT_ID, apiToken: CLOUDFLARE_API_TOKEN };
  // Dollars per million input tokens, from each model's page on 2026-10-07.
  const providers = [
    priced(openai({ apiKey: OPENAI_API_KEY }), 0.1),
    priced(cloudflare({ ...cloudflareKeys, model: "clef" }), 0.24),
    priced(cloudflare({ ...cloudflareKeys, model: "clef-flash" }), 0.09),
  ];
  reposStudy(
    [["jev", asSent], ...providers.map((provider): Arm => [provider.model, asSent, provider])],
    // Findings only the other models reported are labeled in `providers-labels.json`, the same way.
    ["presets-labels.json", "providers-labels.json"],
  );
}
