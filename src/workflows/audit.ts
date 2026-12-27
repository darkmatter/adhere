import { isNote, withoutComments } from "#comments.ts";
import {
  type Examples,
  examplesOf,
  type Level,
  type ReadState,
  type Rule,
  type RuleId,
  type Rules,
  typeOf,
} from "#config.ts";
import { type Excerpt, type Range } from "#excerpt.ts";
import { contentPasses, filtersNeedText, hasFilters, pathsPass, ruleAppliesTo } from "#filters.ts";
import { type ScannedFile, WalkUnavailable } from "#models/Audit.ts";
import { AdhereConfig } from "#services/AdhereConfig.ts";
import { AuditCache, answersOf, type Judgment, sha256, type Tally } from "#services/AuditCache.ts";
import {
  describeState,
  fits,
  Jev,
  type JevBlocked,
  type JevOverflow,
  JevUnavailable,
  type Judged,
  judgeQuestion,
  judgeBody,
  judgeLoad,
  judgeRequests,
  linterQuestion,
  type Located,
  locateBody,
  locateRequests,
  matcherQuestions,
  questionRoom,
  tokensOf,
  logRequestPayload,
} from "#services/Jev.ts";
import { isJsOrTsPath, type SourceReadRequest, SourceReads } from "#services/SourceReads.ts";
import { type SourceFile, SourceWalker } from "#services/SourceWalker.ts";
import { clearingStatus, counted, countOf, Status } from "#services/Status.ts";
import { SAMPLE, tallyKeyOf } from "#mechanical.ts";
import { priceOf } from "#pricing.ts";
import { applicableEntries, globalRuleSet, judgesFile, type RuleEntry, shownId } from "#rules.ts";
import { NO_SUPPRESSIONS, suppresses, type Suppressions, suppressionsOf } from "#suppress.ts";
import {
  dependentFilesIn,
  importSpecifiersIn,
  packageOf,
  workspacePackagesIn,
} from "#workspaces.ts";
import { relative, sep } from "node:path";
import { Duration, Effect, Option, Record, Result, Semaphore, Stream } from "effect";
import type { Digest } from "effect/crypto";

export interface Finding {
  readonly rule: RuleId;
  /** The preset the rule came from, when it is not the project's own. */
  readonly preset?: string;
  readonly description: string;
  readonly examples: Examples;
  readonly file: string;
  /** The section of the file Jev points at, which a finding is in. */
  readonly section: Range;
  /** The lines in the section the code that breaks the rule starts and ends on, when Jev named them. */
  readonly lines?: Range;
  /**
   * The section's code as written, comments and all, without blank lines at
   * either end. A transcript's finding shows only its `lines`, when Jev named them.
   */
  readonly excerpt: Excerpt;
  /**
   * Jev's probability that the file shows enough to check the rule. Below the
   * sufficiency threshold, the report warns, and says how to add the context.
   */
  readonly context?: number;
  /** Jev's probability that the file breaks the rule. */
  readonly probability: number;
  /** The rule's threshold: lint reports the finding only when its probability is above it. */
  readonly threshold: number;
  /** An error fails the run; a warning does not, unless `--deny-warnings`. */
  readonly level: Level;
}

/** The findings that fail a run: its errors, and its warnings too when `denyWarnings`. */
export const failing = (
  findings: ReadonlyArray<Finding>,
  denyWarnings = false,
): ReadonlyArray<Finding> =>
  denyWarnings ? findings : findings.filter((finding) => finding.level === "error");

export interface AuditResult {
  readonly files: number;
  readonly judged: number;
  readonly cached: number;
  readonly skipped: number;
  /** Files whose judge or cached-locate requests `--limit` left for a later run. */
  readonly waiting: number;
  /** Files the firewall in front of Jev's API refused, with the ID to report each by. */
  readonly blocked: ReadonlyArray<Blocked>;
  readonly findings: ReadonlyArray<Finding>;
  /** Findings an `adhere-ignore` comment covers, left out of `findings`. */
  readonly suppressed: number;
}

/** A file whose request the firewall refused, and Cloudflare's Ray ID for the refusal. */
export interface Blocked {
  readonly file: string;
  readonly ray: string;
}

interface FileResult {
  readonly status: "judged" | "cached" | "skipped" | "waiting" | "blocked";
  readonly findings: ReadonlyArray<Finding>;
  readonly blocked?: Blocked;
  /** Findings an `adhere-ignore` comment covers, left out of `findings`. */
  readonly suppressed?: number;
}

/** A rule as a run judges it: with the threshold that applies, and its cache key. */
export interface PreparedRule {
  readonly rule: Rule;
  readonly fingerprint: string;
  readonly threshold: number;

  /** The preset the rule came from, when it is not the project's own. */
  readonly preset?: string;
  /** The user's rule: judgments and tallies read from the user cache. */
  readonly personal?: true;
}

const fileResult = (
  status: FileResult["status"],
  findings: ReadonlyArray<Finding>,
): FileResult => ({ status, findings });

const isEmpty = Record.isEmptyReadonlyRecord;

/** How Jev reads a file, which a judgment depends on: a new layout re-judges every rule. */
const LAYOUT = "sections";

/**
 * What a judgment depends on besides the file: the model, how the file is
 * laid out, what the config has Jev read, and the questions asked for the
 * rule, which carry the rule: its judge question, and its matchers' when it
 * has any. An edited rule or matcher re-judges the rule, and a question asked
 * differently, or other reads, re-judge every rule. So does an edited
 * `appendState`, by its source; what the hook reads outside the file is not
 * known until it runs, so a change there does not. Options set differently
 * re-judge their rule: decoded, a struct's keys come in its schema's order,
 * however the config writes them. What the reads find, such as related
 * files, does not invalidate judgments.
 */
const fingerprintOf = (model: string, reads: string, rule: Rule) => {
  const matchers = matcherQuestions("", rule).map(([, question]) => question);
  const scope = matchers.length === 0 ? "" : `\u0000${JSON.stringify(matchers)}`;
  const hook = rule.appendState === undefined ? "" : `\u0000${rule.appendState.toString()}`;
  const options =
    rule.optionValues === undefined ? "" : `\u0000${JSON.stringify(rule.optionValues)}`;
  // Filters decide which files a rule may judge, not what Jev answers, so they
  // do not change the fingerprint: applicability is checked before the cache.
  return sha256(
    `${model}\u0000${LAYOUT}${reads}\u0000${JSON.stringify(judgeQuestion(rule))}${scope}${hook}${options}`,
  );
};

/** A section's lines as written, without the blank lines at either end. */
export const excerptOf = (lines: ReadonlyArray<string>, { first, last }: Range): Excerpt => {
  let start = first;
  let end = last;
  while (start < end && (lines[start - 1] ?? "").trim() === "") start += 1;
  while (end > start && (lines[end - 1] ?? "").trim() === "") end -= 1;
  return { start, lines: lines.slice(start - 1, end) };
};

/** A matcher's score counts as a yes above this. */
const MATCHER_THRESHOLD = 0.5;

/** Whether a judgment's matchers let it stand: a yes to every `appliesTo`, and to no `excludeIf`. */
export const inScope = (judgment: Pick<Judgment, "appliesTo" | "excludeIf">): boolean =>
  (judgment.appliesTo ?? []).every((score) => score > MATCHER_THRESHOLD) &&
  !(judgment.excludeIf ?? []).some((score) => score > MATCHER_THRESHOLD);

/** The matchers that dropped a judgment, with their scores, as the debug log names them. */
const scopeMisses = (rule: Rule, judgment: Judgment): string =>
  [
    ...(rule.appliesTo ?? []).flatMap((matcher, index) => {
      const score = judgment.appliesTo?.[index] ?? 0;
      return score > MATCHER_THRESHOLD ? [] : [`appliesTo "${matcher}" (${score.toFixed(2)})`];
    }),
    ...(rule.excludeIf ?? []).flatMap((matcher, index) => {
      const score = judgment.excludeIf?.[index] ?? 0;
      return score > MATCHER_THRESHOLD ? [`excludeIf "${matcher}" (${score.toFixed(2)})`] : [];
    }),
  ].join(", ");

/** One file before anything is sent: its rules, and which of them the cache answers. */
export interface FilePlan {
  /** Only the path and classification; contents are loaded in bounded passes, never kept here. */
  readonly file: SourceFile;
  /** Selected work is known to overflow the cheap budget; deferred files may be unbudgeted. */
  readonly skipped: boolean;
  readonly hash: string;
  /** Only this file's imported workspace packages; native reads stay local to send time. */
  readonly readState: ReadState;
  readonly prepared: Readonly<Record<RuleId, PreparedRule>>;
  /** Cached judgments still valid for the file's content and the rule's text. */
  readonly kept: Readonly<Record<RuleId, Judgment>>;
  readonly pending: Readonly<Record<RuleId, PreparedRule>>;
  /** The file's entire request workload, including cached locating, waits for a later run. */
  readonly deferred: boolean;
  /** Pending rules whose linter check question rides along on this file, each with its tally's key. */
  readonly sampled: Readonly<Record<RuleId, string>>;
  /** What the file's `adhere-ignore` comments suppress. */
  readonly suppressions: Suppressions;
}

/** A run worked out from the files, the rules, and the cache, before any request. */
export interface AuditPlan {
  readonly model: string;
  readonly files: ReadonlyArray<FilePlan>;
  /** The normalization used for content keys, also used when reloading a selected file. */
  readonly includeComments?: boolean;
  /** Explicit --limit 0 intent: no native resolution, judging, or locating, even for cached flags. */
  readonly planOnly?: boolean;
  /** Requested native context, not its results. Only execution discovers and uses SourceReads. */
  readonly nativeReads?: SourceReadRequest;
  /**
   * The content hashes of files read that no rule in the run judges, such as
   * tests when no rule says `tests`: a prune keeps what other runs know of them.
   */
  readonly unjudged: ReadonlyArray<string>;
  /** Rules applying to files not known to be skipped, including unbudgeted deferred files. */
  readonly rules: number;
  /** File/rule pairs not known to be skipped; deferred work stays counted until budgeted. */
  readonly checks: number;
  /** Checks a cached judgment answers. */
  readonly cached: number;
  /** Files whose selected work is known to exceed the cheap budget. */
  readonly skipped: number;
  /** Files whose judge or cached-locate requests `--limit` leaves for a later run. */
  readonly deferred: number;
  /** Judge requests estimated from code and cheap context; native reads may split or skip at send time. */
  readonly requests: number;
  /** Cheap-context request estimate for locating known cached flags; omitted means zero. */
  readonly cachedLocateRequests?: number;
  /** Estimated judge input tokens, excluding native reads and locating findings. */
  readonly tokens: number;
  /** The model's price per million input tokens, in dollars, when adhere knows it. */
  readonly price?: number;
  /** The model a config's provider asks in place of Jev, which the plan names instead. */
  readonly provider?: string;
  /** The run's threshold, which a rule's own, or an override's, replaces for that rule. */
  readonly threshold: number;
  /** Below this, a finding's sufficiency adds a warning to it. */
  readonly sufficiencyThreshold: number;
}

/** A file finished, for a progress counter: the requests it took and the findings it has. */
export interface FileDone {
  readonly requests: number;
  readonly findings: number;
}

const rulesOf = (some: Readonly<Record<RuleId, PreparedRule>>) => Record.map(some, (k) => k.rule);

const sizeOf = (some: Readonly<Record<string, unknown>>): number => Object.keys(some).length;

/** Flagged judgments whose section or sufficiency still needs a locate request. */
const unlocated = (
  prepared: Readonly<Record<RuleId, PreparedRule>>,
  judged: Readonly<Record<RuleId, Judgment>>,
) =>
  Record.filter(prepared, (k, id) => {
    const judgment = judged[id];
    return (
      judgment !== undefined &&
      judgment.probability > k.threshold &&
      inScope(judgment) &&
      (judgment.section === undefined || judgment.sufficiency === undefined)
    );
  });

const needsRequests = (plan: FilePlan): boolean =>
  !plan.skipped &&
  !plan.deferred &&
  (!isEmpty(plan.pending) || !isEmpty(unlocated(plan.prepared, plan.kept)));

/**
 * The findings among the judgments of the text at `path`: each located one
 * above its rule's threshold and in its scope, with its section as written.
 * Located findings survive skipped new work; suppression is applied by the
 * file workflow.
 */
export const findingsOf = (
  path: string,
  prepared: Readonly<Record<RuleId, PreparedRule>>,
  judged: Readonly<Record<RuleId, Judgment>>,
  original: ReadonlyArray<string>,
): ReadonlyArray<Finding> =>
  Object.entries(judged)
    .flatMap(([id, judgment]): ReadonlyArray<Finding> => {
      const k = prepared[id];
      return k !== undefined &&
        judgment.section !== undefined &&
        judgment.probability > k.threshold &&
        inScope(judgment)
        ? [
            {
              rule: id,
              ...(k.preset === undefined ? {} : { preset: k.preset }),
              description: k.rule.description,
              examples: examplesOf(k.rule),
              file: path,
              section: judgment.section,
              ...(judgment.lines === undefined ? {} : { lines: judgment.lines }),
              excerpt: excerptOf(original, judgment.section),
              ...(judgment.sufficiency === undefined ? {} : { context: judgment.sufficiency }),
              probability: judgment.probability,
              threshold: k.threshold,
              level: k.rule.level ?? "error",
            },
          ]
        : [];
    })
    .sort((a, b) => (a.lines ?? a.section).first - (b.lines ?? b.section).first);

/** A refusal that names the file it stopped at. Files finished before it are already cached. */
const inFile =
  (file: SourceFile) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.mapError(self, (problem) =>
      problem instanceof JevUnavailable
        ? JevUnavailable.make({
            message: `${file.path}: ${problem.message}. Files judged before it are cached, so a rerun continues from there.`,
          })
        : problem,
    );

/** Preserve other languages verbatim; only JS/TS directives and comments are normalized. */
const normalized = (path: string, original: ReadonlyArray<string>, includeComments: boolean) => {
  if (!isJsOrTsPath(path)) return { lines: original, suppressions: NO_SUPPRESSIONS };

  const { lines, suppressions } = suppressionsOf(original);
  return {
    lines: includeComments ? lines : withoutComments(lines, isNote),
    suppressions,
  };
};

interface LoadedFile {
  readonly file: ScannedFile;
  readonly original: ReadonlyArray<string>;
}

/** Ignore directives are absent from the code key, but their parsed policy still belongs to the plan. */
const sameSuppressions = (left: Suppressions, right: Suppressions): boolean => {
  if (left === right) return true;
  const sameRules = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && [...a].every((rule) => b.has(rule));
  return (
    sameRules(left.file, right.file) &&
    left.statements.length === right.statements.length &&
    left.statements.every((statement, index) => {
      const other = right.statements[index]!;
      return (
        statement.first === other.first &&
        statement.last === other.last &&
        sameRules(statement.rules, other.rules)
      );
    })
  );
};

/**
 * Validate code, ignore policy, and text-dependent filters before sending a
 * request or showing a cached excerpt. A comment-only edit keeps the code hash
 * but can change what a content filter sees, so those filters are rechecked
 * against the new text; path filters cannot change for the same file.
 */
const reloadFile = Effect.fn("audit.reload")(function* (plan: FilePlan, includeComments: boolean) {
  const original = yield* (yield* SourceWalker).read(plan.file);
  const { lines, suppressions } = normalized(plan.file.path, original.lines, includeComments);
  if (
    (yield* sha256(lines.join("\n"))) !== plan.hash ||
    !sameSuppressions(plan.suppressions, suppressions)
  ) {
    return yield* WalkUnavailable.make({
      message: `${plan.file.path}: source changed since planning. Rerun adhere lint to create a fresh plan; changed contents were not sent or cached under the old content key. Files already completed remain cached.`,
    });
  }
  let written: string | undefined;
  const dropped = Object.entries(plan.prepared).flatMap(([id, { rule }]) =>
    filtersNeedText(rule) && !contentPasses(rule, (written ??= original.lines.join("\n")))
      ? [id]
      : [],
  );
  if (dropped.length > 0) {
    return yield* WalkUnavailable.make({
      message: `${plan.file.path}: source changed since planning, and content filters no longer apply to ${dropped.join(", ")}. Rerun adhere lint to create a fresh plan; changed contents were not sent or cached under the old content key. Files already completed remain cached.`,
    });
  }
  return { file: { ...plan.file, lines }, original: original.lines } satisfies LoadedFile;
});

/** A cached finding needs the source again even when no request will be sent. */
const hasLocatedFindings = (plan: FilePlan): boolean =>
  Object.entries(plan.kept).some(([id, judgment]) => {
    const prepared = plan.prepared[id];
    return (
      prepared !== undefined &&
      judgment.section !== undefined &&
      judgment.probability > prepared.threshold &&
      inScope(judgment)
    );
  });

/** At most this many of a file's dependent files are listed; the rest are counted. */
const MAX_DEPENDENT_FILES = 50;

export interface PlanOptions {
  /** Select at most this many files needing judge or cached-locate requests; zero plans only. */
  readonly limit?: number | undefined;
  /** The checkout Jev's paths are relative to. Defaults to the working directory. */
  readonly root?: string | undefined;
}

export const planAudit = (
  options: PlanOptions = {},
): Effect.Effect<
  AuditPlan,
  WalkUnavailable,
  AdhereConfig | AuditCache | Digest.Digest | SourceWalker
> =>
  Effect.gen(function* () {
    const config = yield* AdhereConfig;
    const cache = yield* AuditCache;
    const workspacePackages = config.reads.includes("workspacePackages")
      ? (config.workspacePackages ?? {})
      : undefined;
    const catalog = config.workspacePackages ?? {};
    const nativeReads: SourceReadRequest = {
      symbols: config.typeAware,
      references: config.typeAware,
      includeComments: config.includeComments === true,
      maxSymbolLength: config.maxSymbolLength,
      maxSymbolDocumentationLength: config.maxSymbolDocumentationLength,
    };
    const walker = yield* SourceWalker;
    const files = yield* walker.files;
    // Each file's path from the checkout, `/`-separated, as Jev reads it.
    const root = options.root ?? process.cwd();
    const fromRoot = new Map(
      files.map((file) => [file.path, relative(root, file.path).split(sep).join("/")]),
    );
    // Only the specifiers stay in memory: each file is read again when it is planned.
    const dependentFiles = config.reads.includes("dependents")
      ? dependentFilesIn(
          new Map(
            yield* Effect.forEach(
              files,
              (file) =>
                // Only JavaScript and TypeScript import: prose that mentions an import names no dependency.
                isJsOrTsPath(file.path)
                  ? Effect.map(
                      walker.read(file),
                      ({ lines }) =>
                        [fromRoot.get(file.path)!, importSpecifiersIn(lines.join("\n"))] as const,
                    )
                  : Effect.succeed([
                      fromRoot.get(file.path)!,
                      [] as ReadonlyArray<string>,
                    ] as const),
              { concurrency: 8 },
            ),
          ),
        )
      : undefined;
    const dependentsOf = (file: SourceFile) => {
      const at = fromRoot.get(file.path)!;
      const name = packageOf(at, catalog);
      const importers = dependentFiles?.get(at) ?? [];
      return {
        packages: (name === undefined ? undefined : config.workspaceDependents?.[name]) ?? {},
        files: importers.slice(0, MAX_DEPENDENT_FILES),
        ...(importers.length > MAX_DEPENDENT_FILES
          ? { omittedFiles: importers.length - MAX_DEPENDENT_FILES }
          : {}),
      };
    };

    const entries = config.scopedRules ?? globalRuleSet(config.rules, root);
    const global =
      config.scopedRules === undefined
        ? Record.fromEntries(entries.map((entry) => [entry.id, entry] as const))
        : undefined;
    const entriesFor = (file: SourceFile) => global ?? applicableEntries(file.path, entries);

    // The rules that judge a file: the code rules scoped to it, of which only the rules that
    // say `tests` judge a test, none that an adhere-ignore-file comment names, and none whose
    // own include/exclude filters leave this file out.
    const configuredRules = (file: SourceFile, suppressions: Suppressions, text: () => string) =>
      Record.filter(entriesFor(file), (entry) => {
        const { rule } = entry;
        return (
          typeOf(rule) === "code" &&
          judgesFile(rule, file.test === true) &&
          !suppressions.file.has(shownId(entry)) &&
          (!hasFilters(rule) || ruleAppliesTo(rule, fromRoot.get(file.path)!, text()))
        );
      });

    // Cache ownership follows a scoped entry, even when two entries share the same rule.
    // The reads that take effect key every judgment; code-only keeps the key it always had.
    // includeComments shapes other files' `references` excerpts, which the target's hash misses.
    const reads = [
      ...(workspacePackages === undefined ? [] : ["workspacePackages"]),
      ...(dependentFiles === undefined ? [] : ["dependents"]),
      ...(config.typeAware
        ? [
            `symbols:${config.maxSymbolLength}:${config.maxSymbolDocumentationLength}:${config.includeComments === true}`,
          ]
        : []),
    ];
    const readsKey = reads.length === 0 ? "" : `\u0000${reads.join(",")}`;
    const preparedRules = new Map<RuleEntry, PreparedRule>(
      yield* Effect.forEach(entries, (entry) => {
        const { rule, preset, personal } = entry;
        return Effect.map(
          fingerprintOf(config.model, readsKey, rule),
          (fingerprint) =>
            [
              entry,
              Object.freeze({
                rule,
                fingerprint,
                threshold: rule.threshold ?? config.threshold,
                ...(preset === undefined ? {} : { preset }),
                ...(personal ? { personal: true as const } : {}),
              }),
            ] as const,
        );
      }),
    );

    const planFile = Effect.fn("audit.plan")(function* (file: SourceFile) {
      const original = yield* walker.read(file);
      const { lines, suppressions } = normalized(
        file.path,
        original.lines,
        config.includeComments === true,
      );
      // A rule's content filters read the file as written, comments and all, even
      // when Jev is sent code without them. The decision is kept in `prepared`;
      // reloading rechecks only those filters, in case a comment-only edit changed
      // their answer without changing the code hash.
      let written: string | undefined;
      const rules = configuredRules(
        file,
        suppressions,
        () => (written ??= original.lines.join("\n")),
      );
      const code = lines.join("\n");
      const readState: ReadState = {
        ...(workspacePackages === undefined
          ? {}
          : {
              workspacePackages: isJsOrTsPath(file.path)
                ? workspacePackagesIn(code, workspacePackages)
                : {},
            }),
        ...(dependentFiles === undefined ? {} : { dependents: dependentsOf(file) }),
      };
      // Hashed even when unjudged or skipped, so a prune keeps what other runs know of its content.
      const hash = yield* sha256(code);
      const prepared = Record.map(rules, (entry) => preparedRules.get(entry)!);
      const active = Object.values(prepared);
      const project = active.some((one) => !one.personal)
        ? yield* cache.get(hash, file.path)
        : undefined;
      const user = active.some((one) => one.personal)
        ? yield* cache.get(hash, file.path, true)
        : undefined;
      const kept: Record<RuleId, Judgment> = Record.filterMap(
        prepared,
        ({ fingerprint, personal }) => {
          const answer = (personal ? user : project)?.[fingerprint];
          return answer === undefined
            ? Result.failVoid
            : Result.succeed({ fingerprint, ...answer });
        },
      );
      const pending = Record.filter(prepared, (_, id) => kept[id] === undefined);
      yield* Effect.logTrace(
        `plan ${file.path}: ${sizeOf(prepared)} rules, ${sizeOf(kept)} cached, ${sizeOf(pending)} to judge`,
      );
      return {
        lines,
        plan: {
          file,
          skipped: false,
          hash,
          readState,
          prepared,
          kept,
          pending,
          deferred: false,
          sampled: {},
          suppressions,
        } satisfies FilePlan,
      };
    });

    // A file no code rule takes by its name and path is left out unread: a repository's
    // assets and data cost nothing when no rule names them. Its content is not hashed
    // either, so a prune does not keep what another run knew of it.
    const named = files.filter((file) =>
      Object.values(entriesFor(file)).some(
        ({ rule }) => typeOf(rule) === "code" && pathsPass(rule, fromRoot.get(file.path)!),
      ),
    );

    // Ordered prefetch keeps only a bounded number of normalized files alive. Select whole
    // request-bearing files before budgeting them; cheap overflow leaves the slot for the next path.
    const sorted = named.sort((a, b) => a.path.localeCompare(b.path));
    const limited: Array<FilePlan> = [];
    const unjudged: Array<string> = [];
    const rooms = new Map<FilePlan, number>();
    // Undefined marks a full tally, avoiding repeated lookups without retaining its file map.
    const needs = new Map<
      PreparedRule,
      { readonly key: string; readonly tallied: Tally["files"] } | undefined
    >();
    const baseLoads = new Map<
      SourceFile,
      { readonly requests: number; readonly tokens: number; readonly locating: number }
    >();
    const status = yield* Status;
    let left = options.limit ?? Infinity;
    let done = 0;
    yield* clearingStatus(
      Stream.fromIterable(sorted).pipe(
        Stream.mapEffect(planFile, { concurrency: 8 }),
        Stream.runForEach(({ plan, lines }) =>
          Effect.gen(function* () {
            if (isEmpty(plan.prepared)) {
              unjudged.push(plan.hash);
            } else {
              const pending = plan.pending;
              const flagged = unlocated(plan.prepared, plan.kept);
              const checking = { ...pending, ...flagged };
              if (isEmpty(checking)) {
                limited.push(plan);
              } else if (left <= 0) {
                limited.push({ ...plan, pending: {}, deferred: true });
              } else if (!fits(lines, rulesOf(checking), plan.readState)) {
                yield* logRequestPayload(
                  `${plan.file.path}: too long preflight payload (planning)`,
                  () => ({
                    judge: judgeBody(config.model, lines, rulesOf(checking), [], plan.readState),
                    locate: locateBody(config.model, lines, rulesOf(checking), plan.readState),
                  }),
                );
                limited.push({ ...plan, skipped: true, pending: {} });
              } else {
                left -= 1;
                const selected = plan;
                limited.push(selected);
                if (!isEmpty(checking)) {
                  // Exact base estimates while the code is already loaded; retain only scalars.
                  const load = isEmpty(pending)
                    ? { requests: 0, tokens: 0 }
                    : judgeLoad(lines, rulesOf(pending), [], plan.readState);
                  baseLoads.set(selected.file, {
                    ...load,
                    locating: isEmpty(flagged)
                      ? 0
                      : locateRequests(lines, rulesOf(flagged), plan.readState),
                  });
                }
                let candidate = false;
                for (const one of Object.values(pending)) {
                  if (one.preset !== undefined) continue;
                  const { rule, personal } = one;
                  if (!needs.has(one)) {
                    const key = yield* tallyKeyOf(config.model, rule);
                    const tallied = (yield* cache.tally(key, personal === true))?.files ?? {};
                    needs.set(
                      one,
                      Object.keys(tallied).length >= SAMPLE ? undefined : { key, tallied },
                    );
                  }
                  const need = needs.get(one);
                  if (need !== undefined && need.tallied[selected.file.path] === undefined)
                    candidate = true;
                }
                if (candidate) rooms.set(selected, questionRoom(lines, plan.readState));
              }
            }
            done += 1;
            yield* status.show(
              `Planning: ${counted(done)} of ${countOf(sorted.length, "file", "files")}`,
            );
          }),
        ),
      ),
    );

    // Source text has left the pipeline; sampling needs only candidate metadata and room.

    /**
     * The linter check's samples: for each project rule its tally still needs
     * answers for, files this run judges it on, spread evenly over them in path
     * order, skipping files the tally has and files its question would not fit.
     */
    const withSamples = (plans: ReadonlyArray<FilePlan>) => {
      if (rooms.size === 0) return plans;

      const candidates = new Map<
        PreparedRule,
        Array<{ readonly plan: FilePlan; readonly id: RuleId }>
      >();
      const tokens = new Map<Rule, number>();
      for (const plan of plans) {
        const room = rooms.get(plan);
        if (room === undefined) continue;
        for (const [id, one] of Object.entries(plan.pending)) {
          const { rule } = one;
          const need = needs.get(one);
          if (need === undefined || need.tallied[plan.file.path] !== undefined) continue;
          const size = tokens.get(rule) ?? tokensOf(linterQuestion(rule));
          tokens.set(rule, size);
          if (size > room) continue;
          const found = candidates.get(one);
          if (found === undefined) candidates.set(one, [{ plan, id }]);
          else found.push({ plan, id });
        }
      }

      const sampled = new Map<FilePlan, Record<RuleId, string>>();
      for (const [one, found] of candidates) {
        const need = needs.get(one);
        if (need === undefined) continue;
        const count = Math.min(found.length, SAMPLE - Object.keys(need.tallied).length);
        for (let index = 0; index < count; index++) {
          const pick = found[Math.floor((index * found.length) / count)];
          if (pick !== undefined) {
            sampled.set(pick.plan, { ...sampled.get(pick.plan), [pick.id]: need.key });
          }
        }
      }
      return plans.map((plan) => {
        const some = sampled.get(plan);
        return some === undefined ? plan : { ...plan, sampled: some };
      });
    };

    const planned = withSamples(limited);
    const judged = planned.filter((plan) => !plan.skipped);
    // Only added sample questions can change the base judge estimate. Recompute those files
    // after global sampling, with the same snapshot validation as execution. Locating is unchanged.
    yield* Effect.forEach(
      judged.filter((plan) => !isEmpty(plan.sampled)),
      (plan) =>
        Effect.gen(function* () {
          const { file } = yield* reloadFile(plan, config.includeComments === true);
          const load = judgeLoad(
            file.lines,
            rulesOf(plan.pending),
            Object.keys(plan.sampled),
            plan.readState,
          );
          baseLoads.set(plan.file, { ...load, locating: baseLoads.get(plan.file)!.locating });
        }),
      { concurrency: 8, discard: true },
    );
    const loads = [...baseLoads.values()];
    const price = priceOf(config.model);
    const total = (count: (plan: FilePlan) => number) =>
      judged.reduce((sum, plan) => sum + count(plan), 0);
    const cachedLocateRequests = loads.reduce((sum, load) => sum + load.locating, 0);
    return {
      model: config.model,
      files: planned,
      ...(config.includeComments === true ? { includeComments: true } : {}),
      ...(options.limit === 0 ? { planOnly: true } : {}),
      ...(cachedLocateRequests > 0 ? { cachedLocateRequests } : {}),
      ...(nativeReads.symbols || nativeReads.references ? { nativeReads } : {}),
      unjudged,
      rules: new Set(judged.flatMap((plan) => Object.keys(plan.prepared))).size,
      checks: total((plan) => sizeOf(plan.prepared)),
      cached: total((plan) => sizeOf(plan.kept)),
      skipped: planned.length - judged.length,
      deferred: total((plan) => (plan.deferred ? 1 : 0)),
      requests: loads.reduce((sum, load) => sum + load.requests, 0),
      tokens: loads.reduce((sum, load) => sum + load.tokens, 0),
      ...(price === undefined ? {} : { price }),
      ...(config.provider === undefined ? {} : { provider: config.provider.model }),
      threshold: config.threshold,
      sufficiencyThreshold: config.sufficiencyThreshold,
    };
  });

/**
 * Judges what the plan left pending and locates the findings, a file at a
 * time, telling `progress` as each file finishes. A plan-only run reports
 * cached findings without resolving native context or sending requests.
 */
export const executeAudit = (
  plan: AuditPlan,
  progress: (done: FileDone) => Effect.Effect<void> = () => Effect.void,
): Effect.Effect<
  AuditResult,
  WalkUnavailable | JevUnavailable,
  AuditCache | Digest.Digest | Jev | SourceWalker
> =>
  Effect.gen(function* () {
    const jev = yield* Jev;
    const cache = yield* AuditCache;
    const planOnly = plan.planOnly === true;
    const nativeReads =
      plan.nativeReads?.symbols || plan.nativeReads?.references ? plan.nativeReads : undefined;
    const eligible = planOnly
      ? []
      : plan.files.filter((file) => needsRequests(file) && isJsOrTsPath(file.file.path));
    const sourceReads =
      nativeReads === undefined || eligible.length === 0
        ? Option.none()
        : yield* Effect.serviceOption(SourceReads);
    if (nativeReads !== undefined && eligible.length > 0) {
      if (Option.isNone(sourceReads)) {
        return yield* WalkUnavailable.make({
          message:
            "symbols/references require the SourceReads service during execution. Run lint through adhere's npm launcher or a checkout with its development dependencies installed, or set reads: [] for code-only audits.",
        });
      }
      yield* sourceReads.value.prepare(eligible.map(({ file }) => file.path));
    }
    // Files finish together; each tally is read, extended, and written back by one file at a time.
    const tallying = yield* Semaphore.make(1);

    /** Adds one file's linter check answers to their rules' tallies. */
    const record = (
      file: string,
      sampled: Readonly<Record<RuleId, string>>,
      linter: Readonly<Record<RuleId, number>>,
      prepared: FilePlan["prepared"],
    ) =>
      tallying.withPermits(1)(
        Effect.forEach(
          Object.entries(linter),
          ([id, probability]) => {
            const key = sampled[id];
            const personal = prepared[id]?.personal === true;
            return key === undefined
              ? Effect.void
              : Effect.flatMap(cache.tally(key, personal), (tally) =>
                  cache.putTally(
                    key,
                    { files: { ...tally?.files, [file]: probability } },
                    personal,
                  ),
                );
          },
          { discard: true },
        ),
      );

    /** Judges and locates one file, keeping its full read state local and counting send-time splits. */
    const judgeFile = Effect.fn("audit.judgeFile")(function* (
      filePlan: FilePlan,
      { file, original }: LoadedFile,
      sent: (requests: number) => void,
    ) {
      const { hash, prepared, kept, pending, sampled, readState: cheapState } = filePlan;
      // What native reads and a rule's appendState get: the file as written, not as Jev reads it.
      const asWritten = { path: file.path, contents: original.join("\n") };
      const checking = { ...pending, ...unlocated(prepared, kept) };
      let readState = cheapState;
      if (!isEmpty(checking)) {
        if (nativeReads !== undefined && Option.isSome(sourceReads) && isJsOrTsPath(file.path)) {
          const native = yield* sourceReads.value
            .read(asWritten, file.lines, nativeReads)
            .pipe(
              Effect.mapError((problem) =>
                WalkUnavailable.make({ message: `${file.path}: ${problem.message}` }),
              ),
            );
          readState = {
            ...cheapState,
            ...Record.filter(
              native,
              (_, name) =>
                (name === "symbols" && nativeReads.symbols) ||
                (name === "references" && nativeReads.references),
            ),
          };
        }
      }
      let referencesOmitted = false;
      const hasHooks = Object.values(checking).some(({ rule }) => rule.appendState !== undefined);
      let referencesForHooks: unknown;
      const omitReferences = (reason: string) =>
        Effect.gen(function* () {
          referencesForHooks = hasHooks ? readState.references : undefined;
          readState = Record.filter(readState, (_, name) => name !== "references");
          referencesOmitted = true;
          yield* Effect.logDebug(`${file.path}: ${reason}; attempting without references`);
        });
      const rulesFor = (entries: FilePlan["prepared"]): Rules => {
        const rules = rulesOf(entries);
        if (!referencesOmitted) return rules;
        return Record.map(rules, (rule) => {
          const appendState = rule.appendState;
          return appendState === undefined
            ? rule
            : {
                ...rule,
                appendState: async (state, file, bun) => {
                  const input =
                    referencesForHooks === undefined
                      ? state
                      : describeState({ ...state, references: referencesForHooks });
                  return Record.filter(
                    await appendState(input, file, bun),
                    (_, name) => name !== "references",
                  );
                },
              };
        });
      };
      const retryWithoutReferences = <A>(
        work: () => Effect.Effect<A, JevUnavailable | JevOverflow | JevBlocked>,
      ) =>
        Effect.suspend(work).pipe(
          Effect.catchTag("JevOverflow", (problem) =>
            referencesOmitted || (!("references" in readState) && !hasHooks)
              ? Effect.fail(problem)
              : omitReferences("provider context limit").pipe(Effect.andThen(Effect.suspend(work))),
          ),
        );
      if (!isEmpty(checking) && !fits(file.lines, rulesOf(checking), readState)) {
        yield* logRequestPayload(`${file.path}: too long preflight payload (full context)`, () => ({
          judge: judgeBody(plan.model, file.lines, rulesOf(checking), [], readState),
          locate: locateBody(plan.model, file.lines, rulesOf(checking), readState),
        }));
        if ("references" in readState) {
          // Let the provider decide whether the reduced payload fits; do not veto the fallback.
          yield* omitReferences("full context too long for Jev (preflight limit)");
        } else {
          yield* Effect.logDebug(`${file.path}: full context too long for Jev, skipped`);
          return fileResult("skipped", findingsOf(filePlan.file.path, prepared, kept, original));
        }
      }
      const room = questionRoom(file.lines, readState);
      const sentSamples = Record.filter(sampled, (_, id) => {
        const k = pending[id];
        if (k === undefined) return false;
        // A rule with options asks beside them, in a request of its own.
        const left =
          k.rule.optionValues === undefined
            ? room
            : questionRoom(file.lines, { ...readState, options: k.rule.optionValues });
        return tokensOf(linterQuestion(k.rule)) <= left;
      });
      const sampleIds = Object.keys(sentSamples);
      const { probabilities, linter, matchers }: Judged = isEmpty(pending)
        ? { probabilities: {}, linter: {} }
        : yield* retryWithoutReferences(() => {
            const rules = rulesFor(pending);
            sent(judgeRequests(file.lines, rules, sampleIds, readState));
            return jev.judge(file.lines, rules, sampleIds, asWritten, readState).pipe(inFile(file));
          });
      if (!isEmpty(linter)) yield* record(file.path, sentSamples, linter, prepared);
      const judged: Record<RuleId, Judgment> = { ...kept };
      for (const [id, probability] of Object.entries(probabilities)) {
        const k = pending[id];
        if (k !== undefined) {
          judged[id] = { fingerprint: k.fingerprint, probability, ...matchers?.[id] };
        }
      }
      // Above its threshold, but its matchers put the code out of the rule's scope.
      for (const [id, judgment] of Object.entries(judged)) {
        const k = prepared[id];
        if (k !== undefined && judgment.probability > k.threshold && !inScope(judgment)) {
          yield* Effect.logDebug(
            `${file.path}: ${id} (${judgment.probability.toFixed(2)}) dropped by ${scopeMisses(k.rule, judgment)}`,
          );
        }
      }

      const flagged = unlocated(prepared, judged);
      // A blocked locate question still leaves the judgments worth caching: a rerun
      // asks only for the sections again, not for every rule.
      const {
        places,
        blocked,
      }: {
        readonly places: Readonly<Record<RuleId, Located>>;
        readonly blocked: Blocked | undefined;
      } = isEmpty(flagged)
        ? { places: {}, blocked: undefined }
        : yield* retryWithoutReferences(() => {
            const rules = rulesFor(flagged);
            sent(locateRequests(file.lines, rules, readState));
            return jev.locate(file.lines, rules, asWritten, readState);
          }).pipe(
            Effect.map((places) => ({ places, blocked: undefined })),
            Effect.catchTag("JevBlocked", ({ ray }) =>
              Effect.succeed({ places: {}, blocked: { file: file.path, ray } }),
            ),
            inFile(file),
          );
      const located = Record.map(judged, (judgment, id) => {
        const place = places[id];
        return place === undefined ? judgment : { ...judgment, ...place };
      });

      const cached = isEmpty(pending) && isEmpty(flagged);
      if (!cached) {
        const [locatedPersonal, locatedProject] = Record.partition(located, (judgment, id) =>
          prepared[id]?.personal ? Result.succeed(judgment) : Result.fail(judgment),
        );
        if (!isEmpty(locatedProject)) yield* cache.put(hash, answersOf(locatedProject));
        if (!isEmpty(locatedPersonal)) yield* cache.put(hash, answersOf(locatedPersonal), true);
      }

      const findings = findingsOf(filePlan.file.path, prepared, located, original);
      return blocked === undefined
        ? fileResult(cached ? "cached" : "judged", findings)
        : ({ status: "blocked", findings, blocked } satisfies FileResult);
    });

    const auditFile = Effect.fn("audit.file")(function* (filePlan: FilePlan) {
      const requesting = !planOnly && needsRequests(filePlan);
      const loaded =
        requesting || hasLocatedFindings(filePlan)
          ? yield* reloadFile(filePlan, plan.includeComments === true)
          : undefined;
      const keptFindings =
        loaded === undefined
          ? []
          : findingsOf(filePlan.file.path, filePlan.prepared, filePlan.kept, loaded.original);
      let sent = 0;
      const judging = (
        !requesting || loaded === undefined
          ? Effect.succeed(
              fileResult(
                filePlan.skipped
                  ? "skipped"
                  : filePlan.deferred || !isEmpty(filePlan.pending)
                    ? "waiting"
                    : "cached",
                keptFindings,
              ),
            )
          : judgeFile(filePlan, loaded, (requests) => {
              sent += requests;
            })
      ).pipe(
        // Jev counted more than `fits` estimated. Its count decides: skipped the same way.
        Effect.catchTag("JevOverflow", () => Effect.succeed(fileResult("skipped", keptFindings))),
        // The firewall refuses this file's code every time; the rest of the run goes on.
        Effect.catchTag("JevBlocked", ({ ray }) =>
          Effect.succeed({
            status: "blocked",
            findings: keptFindings,
            blocked: { file: filePlan.file.path, ray },
          } satisfies FileResult),
        ),
        Effect.map((result) => ({ result, requests: sent })),
      );
      // Everything logged while judging a file, requests included, names the file.
      // A file that sent nothing, whether cached or too long, is a trace line: a
      // large repo's cache would otherwise bury the requests.
      const [, { result, requests }] = yield* Effect.timed(judging).pipe(
        Effect.tap(([elapsed, { result, requests }]) =>
          (requests > 0 ? Effect.logDebug : Effect.logTrace)(
            `${result.status}: ${requests} ${requests === 1 ? "request" : "requests"}, ${result.findings.length} ${result.findings.length === 1 ? "finding" : "findings"}, ${Math.round(Duration.toMillis(elapsed))} ms`,
          ),
        ),
        Effect.annotateLogs("file", filePlan.file.path),
      );
      // A finding an adhere-ignore comment covers is left out of the report, and counted.
      const shown = result.findings.filter(
        (finding) =>
          !suppresses(
            filePlan.suppressions,
            shownId({ id: finding.rule, preset: finding.preset }),
            finding.lines ?? finding.section,
          ),
      );
      if (shown.length < result.findings.length) {
        yield* Effect.logDebug(
          `${result.findings.length - shown.length} suppressed by adhere-ignore`,
        ).pipe(Effect.annotateLogs("file", filePlan.file.path));
      }
      yield* progress({ requests, findings: shown.length });
      return { ...result, findings: shown, suppressed: result.findings.length - shown.length };
    });

    const results = yield* Effect.forEach(plan.files, auditFile, { concurrency: 8 });
    const count = (status: FileResult["status"]) =>
      results.filter((result) => result.status === status).length;
    return {
      files: plan.files.length,
      judged: count("judged"),
      cached: count("cached"),
      skipped: count("skipped"),
      waiting: count("waiting"),
      blocked: results.flatMap((result) => (result.blocked === undefined ? [] : [result.blocked])),
      findings: results.flatMap((result) => result.findings),
      suppressed: results.reduce((sum, result) => sum + (result.suppressed ?? 0), 0),
    };
  });

/**
 * Deletes from the cache the answers about content no file has anymore.
 * Answers to rules the run left out stay, since a run with other presets or
 * rules asks them, and so do answers about files the run read but judged
 * against no rule. Answers about a file no rule of the run takes by name and
 * path go, since the plan never read it. Only after a run that read every
 * file it plans; a run narrowed by `--filter` cannot tell what content the
 * files it left out have.
 */
export const pruneCache = Effect.fn("audit.prune")(function* (plan: AuditPlan) {
  const config = yield* AdhereConfig;
  const cache = yield* AuditCache;
  // An inactive store may contain results for files this plan never considered.
  const active = new Map<boolean, Set<Rule>>();
  for (const entry of config.scopedRules ?? globalRuleSet(config.rules, process.cwd())) {
    const personal = entry.personal === true;
    if (typeOf(entry.rule) === "code" && !active.has(personal)) active.set(personal, new Set());
  }
  for (const file of plan.files) {
    for (const { rule, personal } of Object.values(file.prepared)) {
      active.get(personal === true)?.add(rule);
    }
  }
  // A file too long to judge counts: a run with shorter questions judges it.
  const hashes = new Set([...plan.files.map((file) => file.hash), ...plan.unjudged]);
  let deleted = 0;
  for (const [personal, rules] of active) {
    const tallies = yield* Effect.forEach(rules, (rule) => tallyKeyOf(config.model, rule));
    deleted += yield* cache.prune({ hashes, tallies: new Set(tallies) }, personal);
  }
  yield* Effect.logDebug(`cache pruned: ${deleted} ${deleted === 1 ? "file" : "files"} deleted`);
});

/** Plans the run and executes it, without asking and without a counter. */
export const runAudit: Effect.Effect<
  AuditResult,
  WalkUnavailable | JevUnavailable,
  AdhereConfig | AuditCache | Digest.Digest | Jev | SourceWalker
> = Effect.flatMap(planAudit(), (plan) => executeAudit(plan));

export { type RenderOptions, render } from "#workflows/format.ts";
