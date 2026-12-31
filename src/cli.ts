import {
  AdhereConfig,
  AdhereConfigLive,
  findConfigFile,
  loadConfigFile,
} from "#services/AdhereConfig.ts";
import { AuditCacheLive } from "#services/AuditCache.ts";
import {
  Credentials,
  CredentialsLive,
  CredentialsUnavailable,
  KEY_NAMES,
  KEYS,
} from "#services/Credentials.ts";
import { JevLive } from "#services/Jev.http.ts";
import { SourceReadsLive } from "#services/SourceReads.ts";
import { SourceWalkerLive } from "#services/SourceWalker.ts";
import { Status } from "#services/Status.ts";
import {
  type AuditPlan,
  executeAudit,
  failing,
  type FileDone,
  planAudit,
  pruneCache,
  render,
} from "#workflows/audit.ts";
import {
  describePlan,
  type Progress,
  progressAfter,
  progressLine,
  renderGitHub,
  renderJson,
  renderMarkdown,
  renderOptionsOf,
  renderRuleReports,
  sendQuestion,
} from "#workflows/format.ts";
import { judgeTranscript, linesOf, windowsOf } from "#workflows/transcript.ts";
import { answerHook } from "#workflows/transcript-hook.ts";
import { IMPORT_HARNESSES, importTranscripts } from "#workflows/transcript-import.ts";
import { projectStore, saveTranscriptRun } from "#workflows/transcript-runs.ts";
import {
  DEFAULT_TRANSCRIPT_EVERY,
  DEFAULT_TRANSCRIPT_MAX_MB,
  type Flags,
  RULE_TYPES,
} from "#config.ts";
import { findContradictions, formatContradictions } from "#contradictions.ts";
import { createRule } from "#create/wizard.ts";
import { AGENTS, installedAgents } from "#create/agents.ts";
import { installHooks } from "#hooks.ts";
import { type Install, initProject } from "#init.ts";
import {
  type CatalogMatch,
  type InstallPicks,
  type Source,
  catalogOf,
  cloned,
  describeRules,
  installSelected,
  instructionPath,
  listRules,
  matchOf,
  parseSource,
  rulePath,
} from "#install.ts";
import { renderInstructions } from "#instructions.ts";
import { askTuned, compareModels, type Totals } from "#loops/sample.ts";
import { ScoreRequest, scoreAnswer, scoreLayer } from "#loops/score.ts";
import { trainAdapter } from "#loops/train.ts";
import { recordServed } from "#loops/use.ts";
import { formatLinterCheck, tallyProjectRules } from "#mechanical.ts";
import { type PresetName, presetNames } from "#presets.ts";
import {
  ReadmeUnavailable,
  standardsRepoOf,
  isSharedRepo,
  originUrlAt,
  refreshRemoteReadme,
  refreshSharedReadme,
} from "#readme.ts";
import { globalRuleSet } from "#rules.ts";
import { isStandaloneExecutable } from "#version.ts";
import { formatStrays, straysAmong } from "#wording.ts";
import { spawnSync } from "node:child_process";
import {
  Config,
  Console,
  Effect,
  Exit,
  FileSystem,
  Layer,
  LogLevel,
  Option,
  Path,
  Redacted,
  References,
  Runtime,
  Schema,
  Stdio,
  Stream,
  Terminal,
} from "effect";
import { Argument, CliError, Command, Flag, Prompt } from "effect/cli";
import { FetchHttpClient } from "effect/http";
// A Bun text import (https://bun.sh/docs/bundler/loaders#text): the file's
// contents become a string at bundle time, so the compiled binary carries the
// skill without an --asset flag. `skills/` sits beside `src/`, outside the `#`
// import map, hence the relative path.
import skill from "../skills/adhere/SKILL.md" with { type: "text" };
import fixSkill from "../skills/adhere-fix/SKILL.md" with { type: "text" };
import setupSkill from "../skills/adhere-setup/SKILL.md" with { type: "text" };

// @adhere This file owns CLI flags, progress output, and command wiring. Audit execution,
// scaffolding, rule installation, credential storage, and rule checks are implemented in
// their own modules imported above; the commands here connect them to the CLI.

class FindingsReported extends Schema.TaggedError<FindingsReported>()("FindingsReported", {
  count: Schema.Finite,
}) {
  readonly [Runtime.errorReported] = false;
}

class ContradictionsReported extends Schema.TaggedError<ContradictionsReported>()(
  "ContradictionsReported",
  { count: Schema.Finite },
) {
  readonly [Runtime.errorReported] = false;
}

/** The names each `--preset` gives, split at commas: `--preset effect,alchemy` gives two. */
const presetsIn = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  values
    .flatMap((value) => value.split(","))
    .map((name) => name.trim())
    .filter((name) => name.length > 0);

const isPresetName = (name: string): name is PresetName =>
  (presetNames as ReadonlyArray<string>).includes(name);

const preset = Flag.String("preset").pipe(
  Flag.atLeast(0),
  Flag.filterMap(
    (values): Option.Option<ReadonlyArray<PresetName>> => {
      const names = presetsIn(values);
      return names.every(isPresetName) ? Option.some([...new Set(names)]) : Option.none();
    },
    // The CLI puts this after "Expected:".
    (values) => {
      const unknown = presetsIn(values).filter((name) => !isPresetName(name));
      return `one of ${presetNames.join(", ")}, or several separated by commas (not ${unknown.join(", ")})`;
    },
  ),
  Flag.withDescription(
    `Add built-in rule sets, or their topics, such as effect/basics. Repeat the flag or separate names with commas, as in --preset effect,alchemy. With a preset, .adhere/config.ts is optional. (choices: ${presetNames.join(", ")})`,
  ),
);

const threshold = Flag.Finite("threshold").pipe(
  Flag.optional,
  Flag.withDescription(
    "Report a rule when the model's probability is above this value, 0 to 1. Replaces the config's threshold; per-rule thresholds still apply.",
  ),
);

const sufficiencyThreshold = Flag.Finite("sufficiency-threshold").pipe(
  Flag.optional,
  Flag.withDescription(
    "Warn on a finding when the model's probability that the file shows enough to decide it is below this value, 0 to 1. Replaces the config's sufficiencyThreshold; the default is 0.6.",
  ),
);

const typeAware = Flag.Boolean("type-aware").pipe(
  Flag.optional,
  Flag.withDescription(
    "Include compiler-resolved symbols and declaration excerpts, and the bundled rules that declare them. Off by default.",
  ),
);

const limit = Flag.Int("limit").pipe(
  Flag.filter(
    (files) => files >= 0,
    (files) => `--limit is a number of files, 0 or more, not ${files}.`,
  ),
  Flag.optional,
  Flag.withDescription(
    "Process at most this many files needing requests, in path order, including every pending rule per selected file. Fully cached and located files do not count. A file can send multiple requests. --limit 0 shows the plan without resolving native reads or sending requests.",
  ),
);

const rpm = Flag.Int("rpm").pipe(
  Flag.filter(
    (requests) => requests > 0,
    (requests) => `--rpm is a number of requests a minute, more than 0, not ${requests}.`,
  ),
  Flag.optional,
  Flag.withDescription("Send the model at most this many requests a minute, evenly spaced."),
);

const filter = Flag.String("filter").pipe(
  Flag.atLeast(0),
  Flag.withDescription(
    "Read only files whose path from the working directory matches this glob, such as 'src/**' or '**/*.service.ts'. Repeat it for more; a pattern starting with ! leaves out what it matches.",
  ),
);

const denyWarnings = Flag.Boolean("deny-warnings").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Fail the run on warnings as well as errors."),
);

const ruleType = Flag.Literals("type", RULE_TYPES).pipe(
  Flag.withDefault("code"),
  Flag.withDescription(
    "What to lint: code, the files under the working directory, or transcript, text on stdin such as a coding agent's work, against the rules that say `type: transcript`.",
  ),
);

const hook = Flag.Boolean("hook").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "With --type transcript, run as a Claude Code or Codex hook: read the hook's event on stdin, keep the agent's turn in the temp directory, and print the answer the agent's harness reads. It exits 0 whatever it finds.",
  ),
);

const both = Flag.Boolean("both").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "Run both versions when a project rule has the same id as a personal rule. The personal id gets a user/ prefix. By default the project wins.",
  ),
);

const yes = Flag.Boolean("yes").pipe(
  Flag.withAlias("y"),
  Flag.withDefault(false),
  Flag.withDescription(
    "Send the requests without asking first. lint only asks with a terminal on stdin and stdout.",
  ),
);

class Cancelled extends Schema.TaggedError<Cancelled>()("Cancelled", {}) {
  readonly [Runtime.errorReported] = false;
}

/** Text on stderr, beside the report on stdout. */
const toStderr = (text: string) =>
  Effect.sync(() => {
    process.stderr.write(text);
  });

/**
 * A counter on stderr, redrawn in place on a terminal as files finish. On
 * anything else it stays quiet, so a log gets the plan and the report rather
 * than a line per file. A failed run keeps its last count on screen.
 */
const counterFor = (plan: AuditPlan, logging: LogLevel.LogLevel) => {
  // Log lines at debug or below would land between redraws and garble the counter.
  const live = process.stderr.isTTY === true && LogLevel.isGreaterThan(logging, "Debug");
  let progress: Progress = { files: 0, requests: 0, findings: 0 };
  const draw = () => (live ? toStderr(`\r\u001b[2K${progressLine(progress, plan)}`) : Effect.void);
  return {
    start: Effect.suspend(draw),
    update: (done: FileDone) =>
      Effect.suspend(() => {
        progress = progressAfter(progress, done);
        return draw();
      }),
    finish: (failed: boolean) => (live ? toStderr(failed ? "\n" : "\r\u001b[2K") : Effect.void),
  };
};

/**
 * The status line for what a run does before its plan: walking the checkout,
 * reading files, planning. On a terminal it is one line of stderr, redrawn at
 * most every 100 ms and cut to the terminal's width; anywhere else, and at
 * debug or below, whose log lines would land in it, it shows nothing.
 */
const statusLayer = Layer.effect(Status)(
  Effect.gen(function* () {
    const logging = yield* References.MinimumLogLevel;
    if (process.stderr.isTTY !== true || !LogLevel.isGreaterThan(logging, "Debug")) {
      return Status.defaultValue();
    }
    let drawn = 0;
    let shown = false;
    return {
      show: (text: string) =>
        Effect.sync(() => {
          const now = Date.now();
          if (now - drawn < 100) return;
          drawn = now;
          shown = true;
          // A terminal that reports no width, as some report 0, gets 80 columns.
          const width = (process.stderr.columns || 80) - 1;
          process.stderr.write(`\r\u001b[2K${text.slice(0, width)}`);
        }),
      clear: Effect.sync(() => {
        if (shown) process.stderr.write("\r\u001b[2K");
        shown = false;
        drawn = 0;
      }),
    };
  }),
);

const force = Flag.Boolean("force").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Overwrite existing scaffold files."),
);

export const auditLayer = (flags: Flags, filter: ReadonlyArray<string> = []) =>
  Layer.mergeAll(
    SourceWalkerLive(filter),
    SourceReadsLive(),
    AuditCacheLive,
    JevLive.pipe(Layer.provide(CredentialsLive)),
  ).pipe(Layer.provideMerge(AdhereConfigLive(flags)), Layer.provideMerge(statusLayer));

/** The lint flags a transcript has no use for, which its check refuses rather than ignores. */
const codeFlagsIn = (input: {
  readonly filter: ReadonlyArray<string>;
  readonly limit: Option.Option<number>;
  readonly typeAware: Option.Option<boolean>;
  readonly md: boolean;
  readonly stdout: boolean;
}): ReadonlyArray<string> => [
  ...(input.filter.length > 0 ? ["--filter"] : []),
  ...(Option.isSome(input.limit) ? ["--limit"] : []),
  ...(Option.isSome(input.typeAware) ? ["--type-aware"] : []),
  ...(input.md ? ["--md"] : []),
  ...(input.stdout ? ["--stdout"] : []),
];

/**
 * `adhere lint --type transcript`: the transcript on stdin, judged in windows
 * against the transcript rules. The report goes to stdout, Markdown or with
 * `--json` JSON, and a copy of it and the transcript to the history in the
 * temp directory. It fails the way lint does. With `--hook`, stdin is an
 * agent hook's event instead, and the answer is the hook's.
 */
const lintTranscript = Effect.fn("lint.transcript")(function* (
  input: Parameters<typeof codeFlagsIn>[0] & {
    readonly json: boolean;
    readonly denyWarnings: boolean;
    readonly hook: boolean;
  },
) {
  const unused = codeFlagsIn(input);
  if (unused.length > 0) {
    return yield* CliError.UserError.make({
      cause: `--type transcript cannot take ${unused.join(", ")}: a transcript has no files, and its report is printed, as Markdown or with --json as JSON.`,
    });
  }
  if (input.hook && input.json) {
    return yield* CliError.UserError.make({
      cause: "--hook prints the answer the agent's harness reads, so it cannot take --json.",
    });
  }
  const stdio = yield* Stdio.Stdio;
  if (yield* stdio.stdinIsTerminal) {
    return yield* CliError.UserError.make({
      cause:
        "--type transcript reads the transcript on stdin: pipe it in, as in `adhere lint --type transcript < transcript.txt`.",
    });
  }
  const text = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
  if (input.hook) return yield* answerHook(text, input.denyWarnings);
  const config = yield* AdhereConfig;
  const path = yield* Path.Path;
  const options = renderOptionsOf(config, path.resolve());
  const lines = linesOf(text);
  if (lines.length === 0) {
    const none = { windows: 0, judged: 0, skipped: 0, blocked: [], findings: [] };
    yield* Console.log(input.json ? renderJson(none, options) : "Nothing to check.");
    return;
  }
  const store = yield* projectStore(path.resolve());
  const result = yield* judgeTranscript(lines, windowsOf(lines, config.transcript.every));
  const report = renderJson(result, options);
  yield* saveTranscriptRun(store, config.transcript.maxMb, {
    source: "lint",
    hasViolation: result.findings.length > 0,
    files: {
      "input.txt": text,
      ...(result.noRules ? {} : { "report.json": report }),
    },
  });
  if (result.noRules) {
    yield* Console.log(input.json ? report : "No transcript rules to check.");
    return;
  }
  yield* Console.log(input.json ? report : renderMarkdown(result, options));
  const failed = failing(result.findings, input.denyWarnings);
  if (failed.length > 0) {
    return yield* FindingsReported.make({ count: failed.length });
  }
});

/** `adhere lint`: the audit. */
export const lintCommand = Command.make(
  "lint",
  {
    type: ruleType,
    hook,
    both,
    preset,
    threshold,
    sufficiencyThreshold,
    typeAware,
    yes,
    limit,
    rpm,
    filter,
    denyWarnings,
    github: Flag.Boolean("github").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Print GitHub Actions annotations for code findings."),
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Write one JSON file per violated rule to .adhere/reports/. Use --stdout for one combined report instead. With --type transcript, print the report as JSON in place of Markdown.",
      ),
    ),
    md: Flag.Boolean("md").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Write one Markdown file per violated rule to .adhere/reports/. Use --stdout for one combined report instead.",
      ),
    ),
    stdout: Flag.Boolean("stdout").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Print all findings together instead of writing files. Select either --json or --md for a formatted report.",
      ),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      if (input.type === "transcript") return yield* lintTranscript(input);
      if (input.hook) {
        return yield* CliError.UserError.make({
          cause: "--hook answers an agent's hook with the transcript rules: add --type transcript.",
        });
      }
      if (input.stdout && input.json && input.md) {
        return yield* CliError.UserError.make({
          cause:
            "Choose either --json or --md with --stdout; both formats can be written to files together.",
        });
      }
      const stdio = yield* Stdio.Stdio;
      const plan = yield* planAudit({ limit: Option.getOrUndefined(input.limit) });
      const limits = { filter: input.filter, rpm: Option.getOrUndefined(input.rpm) };
      yield* toStderr(`${describePlan(plan, limits).join("\n")}\n`);
      if (plan.planOnly === true) {
        // Planning still knows the live content keys, so a complete walk can prune without sending.
        if (input.filter.length === 0) yield* pruneCache(plan);
        return;
      }
      // Keep prompting limited to interactive runs, including when JSON is requested.
      const interactive = (yield* stdio.stdinIsTerminal) && (yield* stdio.stdoutIsTerminal);
      if (
        (plan.requests > 0 || (plan.cachedLocateRequests ?? 0) > 0) &&
        interactive &&
        !input.yes
      ) {
        const send = yield* Prompt.run(
          Prompt.Confirm({ message: sendQuestion(plan), initial: true }),
        ).pipe(
          Effect.updateService(Terminal.Terminal, (terminal) => ({
            ...terminal,
            display: toStderr,
          })),
        );
        if (!send) {
          yield* toStderr("Nothing sent.\n");
          return yield* Cancelled.make({});
        }
      }
      const counter = counterFor(plan, yield* References.MinimumLogLevel);
      yield* counter.start;
      const result = yield* executeAudit(plan, counter.update).pipe(
        Effect.onExit((exit) => counter.finish(Exit.isFailure(exit))),
      );
      // Only a run that read every file knows what the cache still needs.
      if (input.filter.length === 0) yield* pruneCache(plan);
      const color = yield* stdio.stdoutIsTerminal;
      const path = yield* Path.Path;
      const options = {
        color,
        root: path.resolve(),
        threshold: plan.threshold,
        sufficiencyThreshold: plan.sufficiencyThreshold,
        ...(plan.provider === undefined ? {} : { provider: plan.provider }),
      };
      if (input.github) {
        yield* Console.log(renderGitHub(result, process.env.GITHUB_WORKSPACE || options.root));
      } else if (!input.stdout && (input.json || input.md)) {
        const fs = yield* FileSystem.FileSystem;
        const directory = path.join(options.root, ".adhere", "reports");
        const reports = renderRuleReports(result, input, options);
        yield* fs.remove(directory, { recursive: true, force: true });
        yield* fs.makeDirectory(directory, { recursive: true });
        for (const [name, report] of reports) {
          yield* fs.writeFileString(path.join(directory, name), report);
        }
        yield* toStderr(`Wrote ${reports.size} report files to .adhere/reports/.\n`);
      } else {
        // One write: separate Console.log calls have interleaved out of order here.
        yield* Console.log(
          input.json
            ? renderJson(result, options)
            : input.md
              ? renderMarkdown(result, options)
              : render(result, options).join("\n"),
        );
      }
      // Only errors fail the run, unless --deny-warnings: a warning is for a nit or a noisy rule.
      const failed = failing(result.findings, input.denyWarnings);
      if (failed.length > 0) {
        yield* FindingsReported.make({ count: failed.length });
      }
    }),
).pipe(
  Command.withDescription(
    "Audit the working directory against personal rules, project rules and presets. With --type transcript, judge a transcript on stdin against transcript rules.",
  ),
  Command.provide((input) =>
    auditLayer(
      {
        presets: input.preset,
        both: input.both,
        hook: input.hook && input.type === "transcript",
        transcript: input.type === "transcript",
        threshold: Option.getOrUndefined(input.threshold),
        sufficiencyThreshold: Option.getOrUndefined(input.sufficiencyThreshold),
        typeAware: Option.getOrUndefined(input.typeAware),
        rpm: Option.getOrUndefined(input.rpm),
      },
      input.filter,
    ),
  ),
  Command.provideEffectDiscard((input) =>
    input.github && (input.type === "transcript" || input.json || input.md || input.stdout)
      ? Effect.fail(
          CliError.UserError.make({
            cause:
              "--github is for code lint and cannot be combined with --type transcript, --json, --md, or --stdout.",
          }),
        )
      : Effect.void,
  ),
);

/** Jev, with the key `lint` uses, and the config it reads the model and threshold from. */
export const validateLayer = (flags: Flags) =>
  Layer.merge(JevLive.pipe(Layer.provide(CredentialsLive)), AuditCacheLive).pipe(
    Layer.provideMerge(AdhereConfigLive(flags)),
    Layer.provideMerge(statusLayer),
  );

/**
 * `adhere validate`: everything `lint` loads, then how each rule's wording
 * differs from the docs' rule writing tips, then the linter check's tallies
 * from lint, then Jev on whether any two rules that apply to the same files
 * contradict. Only a contradiction fails the run: the tips and the linter
 * check are advice. A config, rule file, or preset that does not decode
 * refuses here the way it would refuse `lint`.
 */
export const validateCommand = Command.make("validate", { preset, both }, () =>
  Effect.gen(function* () {
    const config = yield* AdhereConfig;
    const path = yield* Path.Path;
    const root = path.resolve();
    const entries = config.scopedRules ?? globalRuleSet(config.rules, root);
    const loaded = `${entries.length} ${entries.length === 1 ? "rule" : "rules"} loaded.`;
    const tallied = yield* tallyProjectRules(entries, config.model);
    // The wording and the tallies need no request, so they show before Jev is asked anything.
    yield* Console.log(
      [
        loaded,
        ...formatStrays(straysAmong(entries), root),
        ...formatLinterCheck(tallied, root),
      ].join("\n"),
    );
    const contradictions = yield* findContradictions(entries, config.threshold);
    yield* Console.log(formatContradictions(contradictions));
    if (contradictions.length > 0) {
      return yield* ContradictionsReported.make({ count: contradictions.length });
    }
  }),
).pipe(
  Command.withDescription(
    "Load the config, rule files, and presets the way lint does, check each rule's wording against the docs' rule writing tips, report the rules lint's linter check flags, then ask the model whether any two rules that apply to the same files contradict each other.",
  ),
  Command.provide((input) => validateLayer({ presets: input.preset, both: input.both })),
);

const installLine = (install: Install): string => {
  switch (install.status) {
    case "installed":
      return `installed: ${install.what} with ${install.packageManager}`;
    case "listed":
      return "installed: none, @drkmttr/adhere is already in package.json";
    case "no-package-json":
      return "installed: none, there is no package.json";
  }
};

const shared = Flag.String("shared").pipe(
  Flag.filter(
    (repo) => /^[\w.-]+\/[\w.-]+$/.test(repo),
    (repo) => `--shared names a GitHub repo as org/repo, not ${repo}.`,
  ),
  Flag.optional,
  Flag.withDescription(
    "Scaffold a repo of instructions, rules, and a lint package other repos use, named org/repo on GitHub: example instructions and rules, a README, a CI workflow that runs adhere validate, and an alchemy.run.ts that creates the repo, public unless you make it private when asked, and its TYPESAFE_API_KEY secret.",
  ),
);

/** `adhere init`: the scaffold. */
export const initCommand = Command.make("init", { force, shared }, (input) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const stdio = yield* Stdio.Stdio;
    // A shared repo is public unless the user, asked at a terminal, makes it private.
    const interactive = (yield* stdio.stdinIsTerminal) && (yield* stdio.stdoutIsTerminal);
    const makePrivate =
      Option.isSome(input.shared) && interactive
        ? yield* Prompt.run(Prompt.Confirm({ message: "Make the repo private?", initial: false }))
        : false;
    const result = yield* initProject(path.resolve(), {
      force: input.force,
      visibility: makePrivate ? "private" : "public",
      ...Option.match(input.shared, { onNone: () => ({}), onSome: (repo) => ({ shared: repo }) }),
    });
    const lines = [
      result.created.length > 0 ? `created: ${result.created.join(", ")}` : "created: none",
      result.skipped.length > 0 ? `skipped: ${result.skipped.join(", ")}` : "skipped: none",
      installLine(result.install),
    ];
    yield* Console.log(lines.join("\n"));
  }),
).pipe(
  Command.withDescription(
    "Scaffold .adhere/config.ts, .adhere/tsconfig.json, and example Markdown rules, and add @drkmttr/adhere to devDependencies with the project's package manager.",
  ),
);

const source = Argument.String("source").pipe(
  Argument.filterMap(
    (spec) => Option.fromNullishOr(parseSource(spec)),
    (spec) => `org/repo, then optionally a topic or rule and #ref, not ${spec}`,
  ),
  Argument.withDescription(
    "A GitHub repo with instructions in .adhere/instructions/ and rules in .adhere/rules/, as org/repo, optionally followed by a topic or a rule, as in org/repo/data/brand-ports, and by #branch or #tag.",
  ),
);

/** `adhere list org/repo`: the rules another repo's `.adhere/rules/` holds. */
export const listCommand = Command.make("list", { source }, (input) =>
  Effect.gen(function* () {
    const rules = yield* listRules(input.source);
    const width = Math.max(...rules.map(({ id }) => id.length));
    yield* Console.log(
      rules.map(({ id, description }) => `${id.padEnd(width)}  ${description}`).join("\n"),
    );
  }),
).pipe(
  Command.withDescription(
    "List the rules in a GitHub repo's .adhere/rules/, each with its description, for adhere install. Clones with git, so a private repo needs git's credentials for it.",
  ),
);

class InstallUnavailable extends Schema.TaggedError<InstallUnavailable>()("InstallUnavailable", {
  message: Schema.String,
}) {}

/**
 * What `adhere install` copies: one exact rule without asking, everything
 * when `--all` is given, or what the user picks at a terminal. Without a
 * terminal, a choice refuses and says what `--all` would copy and which exact
 * rule can be named instead. A choice already installed is preselected, so
 * running install again offers to bring it up to date, and deselecting it
 * leaves it as it is.
 */
const choosePicks = Effect.fn("install.choosePicks")(function* (
  source: Source,
  match: CatalogMatch,
  options: { readonly all: boolean; readonly root: string; readonly clone: string },
) {
  if (match.kind === "direct") {
    return { instructions: [], rules: [match.rule.id] } satisfies InstallPicks;
  }
  if (options.all) {
    return {
      instructions: match.instructions,
      rules: match.rules.map(({ id }) => id),
    } satisfies InstallPicks;
  }
  const pinned = source.ref === undefined ? "" : `#${source.ref}`;
  const stdio = yield* Stdio.Stdio;
  if (!(yield* stdio.stdinIsTerminal) || !(yield* stdio.stdoutIsTerminal)) {
    const [first] = match.rules;
    const ids = [
      ...match.instructions.map((file) => `instructions/${file}`),
      ...match.rules.map(({ id }) => id),
    ];
    const spec = `${source.repo}${source.rule === "" ? "" : `/${source.rule}`}${pinned}`;
    const exact =
      first === undefined
        ? ""
        : `, or name one rule exactly, as in ${source.repo}/${first.id}${pinned}`;
    return yield* new InstallUnavailable({
      message: `adhere install ${spec}: no terminal to choose from. Pass --all to copy every match (${ids.join(", ")})${exact}.`,
    });
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  type Pick =
    | { readonly kind: "instruction"; readonly path: string }
    | { readonly kind: "rule"; readonly id: string };
  const instructionChoices = yield* Effect.forEach(match.instructions, (file) =>
    fs.exists(path.join(options.root, instructionPath(source, file))).pipe(
      Effect.orElseSucceed(() => false),
      Effect.map((selected) => ({
        title: `instructions/${file}`,
        value: { kind: "instruction", path: file } as const,
        selected,
      })),
    ),
  );
  const described = yield* describeRules(source, options.clone, match.rules);
  const ruleChoices = yield* Effect.forEach(described, (rule) =>
    fs.exists(path.join(options.root, rulePath(source, rule.id))).pipe(
      Effect.orElseSucceed(() => false),
      Effect.map((selected) => ({
        title: rule.id,
        description: rule.description,
        value: { kind: "rule", id: rule.id } as const,
        selected,
      })),
    ),
  );
  const picks: ReadonlyArray<Pick> = yield* Prompt.run(
    Prompt.MultiSelect<Pick>({
      message:
        source.rule === ""
          ? `What should adhere copy from ${source.repo}${pinned}?`
          : `Which rules under ${source.repo}/${source.rule}${pinned} should adhere copy?`,
      choices: [...instructionChoices, ...ruleChoices],
    }),
  );
  return {
    instructions: picks.flatMap((pick) => (pick.kind === "instruction" ? [pick.path] : [])),
    rules: picks.flatMap((pick) => (pick.kind === "rule" ? [pick.id] : [])),
  } satisfies InstallPicks;
});

/** `adhere install org/repo`: another repo's instructions and rules, copied into this one's `.adhere/`. */
export const installCommand = Command.make(
  "install",
  {
    source,
    force: Flag.Boolean("force").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Replace instruction files and rules already in .adhere/, file by file and directory by directory.",
      ),
    ),
    all: Flag.Boolean("all").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Copy every instruction file and rule the source names, without asking. Needs no terminal.",
      ),
    ),
  },
  (input) =>
    Effect.scoped(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = path.resolve();
        const clone = yield* cloned(input.source);
        const catalog = yield* catalogOf(input.source, clone);
        const match = yield* matchOf(input.source, catalog);
        const picks = yield* choosePicks(input.source, match, {
          all: input.all,
          root,
          clone,
        });
        const result = yield* installSelected(root, input.source, clone, picks, {
          force: input.force,
        });
        yield* Console.log(
          [
            result.created.length > 0 ? `created: ${result.created.join(", ")}` : "created: none",
            result.skipped.length > 0 ? `skipped: ${result.skipped.join(", ")}` : "skipped: none",
          ].join("\n"),
        );
      }),
    ),
).pipe(
  Command.withDescription(
    "Copy instruction files and rules from a GitHub repo's .adhere/ into this repo's .adhere/instructions/<org>/<repo>/ and .adhere/rules/<org>/<repo>/. At a terminal, choose which instruction files and rules to copy; name a topic for its rules, or name one rule exactly to copy it without asking. --all copies everything. Existing files are skipped unless --force.",
  ),
);

const hooksInstallCommand = Command.make("install", { both }, (input) =>
  Effect.gen(function* () {
    const installed = installedAgents().filter((agent) => agent === "claude" || agent === "codex");
    if (installed.length === 0) {
      return yield* new InstallUnavailable({
        message:
          "No supported coding agent found on PATH. Install Claude Code (claude) or Codex (codex).",
      });
    }
    const stdio = yield* Stdio.Stdio;
    if (!(yield* stdio.stdinIsTerminal) || !(yield* stdio.stdoutIsTerminal)) {
      return yield* new InstallUnavailable({
        message: "Run `adhere hooks install` in a terminal to choose a scope and coding agents.",
      });
    }
    const path = yield* Path.Path;
    const project = path.resolve();
    yield* Console.log(
      "Transcript hooks can send prompts and tool output, including secrets, to the configured provider.",
    );
    const scope = yield* Prompt.run(
      Prompt.Select({
        message: "Where should adhere install transcript hooks?",
        choices: [
          { title: `This project (${project})`, value: "project" as const },
          {
            title: "User-wide (every project, even without an Adhere config)",
            value: "user" as const,
          },
        ],
      }),
    );
    if (scope === "user") {
      yield* Console.log(
        "Personal transcript rules can send data from every project. This also runs TypeScript configs and rules in untrusted checkouts.",
      );
    }
    const selected = yield* Prompt.run(
      Prompt.MultiSelect({
        message: "Which agents? Space to toggle, Enter to install, none to cancel.",
        choices: installed.map((agent) => ({
          title: agent === "claude" ? "Claude Code" : "Codex",
          value: agent,
        })),
      }),
    );
    if (selected.length === 0) return yield* Console.log("No agents selected. Nothing changed.");
    if (scope === "project") {
      const shell = yield* Config.NonEmptyString("SHELL").pipe(Config.withDefault("/bin/sh"));
      const probe = spawnSync(shell, ["-lc", "command -v adhere"], {
        stdio: "ignore",
        timeout: 5_000,
      });
      if (probe.status !== 0) {
        yield* Console.warn(
          `Warning: could not find adhere in the login shell (${shell}). Add adhere to the agent's PATH or use user-wide hooks.`,
        );
      }
      if (selected.includes("codex")) {
        yield* Console.log(
          "Codex runs adhere from the Git root, or the session directory outside Git.",
        );
      }
      yield* installHooks(selected, "project", project, input.both);
    } else {
      const user = isStandaloneExecutable ? [process.execPath] : [process.execPath, Bun.main];
      yield* installHooks(selected, { user }, project, input.both);
      yield* Console.log("Run `adhere hooks install` again if you move the executable.");
    }
    yield* Console.log("Add transcript rules in your personal or project rules directory.");
    if (selected.includes("codex"))
      yield* Console.log("Review and trust the hooks in Codex /hooks.");
  }),
).pipe(
  Command.withDescription(
    "Choose project or user-wide transcript hooks, then select installed Claude Code or Codex agents. User-wide hooks check personal rules everywhere and run project configs and rules even in untrusted checkouts.",
  ),
);

const hooksCommand = Command.make("hooks").pipe(
  Command.withDescription("Install transcript checks for coding agents."),
  Command.withSubcommands([hooksInstallCommand]),
);

/**
 * The key typed at a masked prompt, or piped in: `adhere login < key.txt`.
 * Whitespace around it, like the newline a pipe ends with, is dropped.
 */
const readApiKey = Effect.fn("login.readApiKey")(function* (label: string) {
  const stdio = yield* Stdio.Stdio;
  const typed: string = (yield* stdio.stdinIsTerminal)
    ? Redacted.value(yield* Prompt.run(Prompt.Password({ message: label })))
    : yield* stdio.stdin.pipe(
        Stream.decodeText(),
        Stream.mkString,
        Effect.mapError((problem) =>
          CredentialsUnavailable.make({
            message: `Cannot read the key from stdin: ${problem.message}`,
          }),
        ),
      );
  const key = typed.trim();
  if (key.length === 0) {
    return yield* CredentialsUnavailable.make({
      message: "No API key given: type it at the prompt, or pipe it in.",
    });
  }
  return Redacted.make(key);
});

/**
 * `adhere login`: save an API key, so a run needs no TYPESAFE_API_KEY,
 * OPENAI_API_KEY, OPENROUTER_API_KEY, BASETEN_API_KEY, or OMLX_API_KEY. A
 * terminal is asked which key, with TypeSafe AI's first, so Enter picks it.
 * Piped input can answer no question, so the key it carries is TypeSafe AI's.
 */
export const loginCommand = Command.make("login", {}, () =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    const name = (yield* stdio.stdinIsTerminal)
      ? yield* Prompt.run(
          Prompt.Select({
            message: "Which API key do you want to add?",
            choices: KEY_NAMES.map((key) => ({ title: KEYS[key].label, value: key })),
          }),
        )
      : "typesafe";
    const { label, said } = KEYS[name];
    const credentials = yield* Credentials;
    yield* credentials.save(name, yield* readApiKey(label));
    yield* Console.log(`Saved the ${said} to ${yield* credentials.file}.`);
  }),
).pipe(
  Command.withDescription(
    "Save an API key in ~/.config/adhere ($XDG_CONFIG_HOME/adhere when set), readable only by you, so lint runs without the key in the environment. Asks which key to add: TypeSafe AI's, for Jev, OpenAI's or OpenRouter's, for the openai and openrouter providers, or Baseten's or oMLX's, for adhere loops. Then prompts for the key. Without a terminal, reads a TypeSafe AI API key from stdin.",
  ),
  Command.provide(CredentialsLive),
);

/**
 * `adhere logout`: delete a saved API key. The only saved key goes without a
 * question. With more than one saved, a terminal is asked which; without a
 * terminal the command refuses, and deletes nothing.
 */
export const logoutCommand = Command.make("logout", {}, () =>
  Effect.gen(function* () {
    const credentials = yield* Credentials;
    const file = yield* credentials.file;
    const saved = yield* credentials.saved;
    let [name] = saved;
    if (name === undefined) return yield* Console.log(`No API key is saved in ${file}.`);
    if (saved.length > 1) {
      if (!(yield* (yield* Stdio.Stdio).stdinIsTerminal)) {
        return yield* CredentialsUnavailable.make({
          message: "Run `adhere logout` in a terminal to choose which key to delete.",
        });
      }
      name = yield* Prompt.run(
        Prompt.Select({
          message: "Which saved API key do you want to delete?",
          choices: saved.map((key) => ({ title: KEYS[key].label, value: key })),
        }),
      );
    }
    yield* credentials.remove(name);
    yield* Console.log(`Deleted the ${KEYS[name].said} saved in ${file}.`);
  }),
).pipe(
  Command.withDescription(
    "Delete a saved API key, asking which when more than one is saved. TYPESAFE_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, BASETEN_API_KEY, or OMLX_API_KEY, when set, still applies.",
  ),
  Command.provide(CredentialsLive),
);

/** The agent skills the binary carries, by the name `adhere skill` takes. */
const skills = { docs: skill, setup: setupSkill, fix: fixSkill } as const;

const skillName = Argument.Literals("skill", ["docs", "setup", "fix"] as const).pipe(
  Argument.withDefault("docs" as const),
  Argument.withDescription(
    "docs, the default, the reference for rules, the config, and reports; setup, to set adhere up in a repo with the user, through its first lint and CI; fix, to verify and fix the findings lint reports.",
  ),
);

/** `adhere skill [docs|setup|fix]`: an agent skill, as shipped in the binary. */
export const skillCommand = Command.make("skill", { name: skillName }, ({ name }) =>
  Console.log(skills[name].trimEnd()),
).pipe(
  Command.withDescription(
    "Print an agent skill: by default adhere's reference, for writing rules, configuring adhere, and reading reports; with setup, the one that sets adhere up in a repo with the user, from choosing rules through the first lint to CI; with fix, the one that verifies and fixes lint's findings. Pipe it into .agents/skills/<name>/SKILL.md or hand it to an agent.",
  ),
);

const agent = Flag.Literals("agent", AGENTS).pipe(
  Flag.optional,
  Flag.withDescription(
    "The coding agent to ask this time: claude, codex, or omp, in place of the one setup saved.",
  ),
);

/** `adhere rules create [idea]`: a wizard that writes one rule, with a coding agent's help. */
const rulesCreateCommand = Command.make(
  "create",
  {
    idea: Argument.String("idea").pipe(
      Argument.optional,
      Argument.withDescription("What the rule should enforce. Asked for when left out."),
    ),
    agent,
    setup: Flag.Boolean("setup").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Choose again which agent to ask and which GitHub repo, as org/repo, holds the organization's shared rules. The first run asks without it.",
      ),
    ),
  },
  (input) => createRule(input.idea, input.agent, input.setup).pipe(Effect.provide(statusLayer)),
).pipe(
  Command.withDescription(
    "Write a code or transcript rule with a coding agent's help: asks whether the rule judges code or an agent's transcript (with the agent's suggestion first). For code rules, routes to a native Oxlint rule, a custom Oxlint JS plugin, a RULE.md, or a RULE.ts, judges repo excerpts, and trials on real files. For transcript rules, imports or reads kept transcript history for examples and trials the draft on kept turns, saving judged excerpts for future evals.",
  ),
);

/** The shared rules repo to refresh instead of this checkout's, as `org/repo`. */
const sharedRepo = Argument.String("repo").pipe(
  Argument.filterMap(
    (spec) => Option.fromNullishOr(/^[\w.-]+\/[\w.-]+$/.test(spec) ? spec : undefined),
    (spec) => `org/repo, as on GitHub, not ${spec}`,
  ),
  Argument.optional,
  Argument.withDescription(
    "The shared rules repo to refresh, as org/repo, instead of this checkout or the org's standards repo this checkout's origin names.",
  ),
);

/**
 * `adhere rules readme [org/repo]`: refresh the managed index in a shared
 * rules repo's README from the rules and lint config checked out there. In a
 * shared repo it writes that README; otherwise it clones the GitHub repo named
 * here, or the org's standards repo this checkout's origin names, and pushes the refreshed
 * README on a review branch for a pull request.
 */
const rulesReadmeCommand = Command.make("readme", { repo: sharedRepo }, ({ repo }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = path.resolve();
    const named = Option.isSome(repo) ? repo.value : undefined;
    if (named === undefined && (yield* isSharedRepo(root))) {
      const refreshed = yield* refreshSharedReadme(root);
      yield* Console.log(refreshed.message);
      return;
    }
    const origin = named === undefined ? yield* originUrlAt(root) : undefined;
    // A consumer repo's shared rules live in its org's standards repo, never in the repo itself.
    const target = named ?? (origin === undefined ? undefined : standardsRepoOf(origin));
    if (target === undefined) {
      return yield* ReadmeUnavailable.make({
        message:
          origin === undefined
            ? `${root} is not a shared rules repo, and git names no origin here, so there is no README to refresh. Run this in the shared repo, name it as adhere rules readme org/repo, or add a GitHub origin.`
            : `${root} is not a shared rules repo, and its origin ${origin} is not a GitHub repo. Run this in the shared repo, or name one: adhere rules readme org/repo.`,
      });
    }
    const refreshed = yield* refreshRemoteReadme(target);
    yield* Console.log(
      refreshed.branch === undefined
        ? `${refreshed.message}\nNo change, so nothing was pushed.`
        : [
            refreshed.message,
            `Pushed ${refreshed.branch} to ${refreshed.repo}.`,
            `Open the pull request: https://github.com/${refreshed.repo}/compare/${refreshed.branch}?expand=1`,
          ].join("\n"),
    );
  }).pipe(Effect.provide(statusLayer)),
).pipe(
  Command.withDescription(
    "Refresh the managed index in a shared rules repo's README from .adhere/rules/ and oxlint/rules.json: each rule's link and description, each enabled native Oxlint setting, and each custom plugin's enabled rules. In the shared repo it writes that README. Elsewhere it refreshes the GitHub repo named as org/repo, or the org's standards repo this checkout's origin names, from a clone, pushes README.md alone on a review branch, and prints the pull request link; a current README pushes nothing. It preserves the rest of the README and refuses malformed markers.",
  ),
);

export const rulesCommand = Command.make("rules").pipe(
  Command.withDescription("Work on this repo's rules."),
  Command.withSubcommands([rulesCreateCommand, rulesReadmeCommand]),
);

const importSource = Flag.Literals("agent", IMPORT_HARNESSES).pipe(
  Flag.optional,
  Flag.withDescription("Import only from one agent's local sessions: claude, codex, or omp."),
);

const transcriptsImportCommand = Command.make("import", { agent: importSource }, ({ agent }) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = path.resolve();
    const configFile = yield* findConfigFile(root);
    const raw =
      configFile === undefined ? undefined : yield* loadConfigFile(path.join(root, configFile));
    const maxMb = raw?.transcript?.maxMb ?? DEFAULT_TRANSCRIPT_MAX_MB;
    if (maxMb <= 0) {
      yield* Console.log("transcript.maxMb is 0, so no raw transcripts are kept.");
      return;
    }
    const summary = yield* importTranscripts(root, {
      ...(Option.isSome(agent) ? { harnesses: [agent.value] } : {}),
      every: raw?.transcript?.every ?? DEFAULT_TRANSCRIPT_EVERY,
      maxMb,
    });
    const detail = IMPORT_HARNESSES.filter((name) => summary.byHarness[name] > 0)
      .map((name) => `${name}: ${summary.byHarness[name]}`)
      .join(", ");
    yield* Console.log(
      summary.imported === 0
        ? `No new transcripts imported (${summary.skipped} already kept or over budget). Store: ${summary.store}`
        : `Imported ${summary.imported} transcript${summary.imported === 1 ? "" : "s"} (${detail})${summary.skipped > 0 ? `, ${summary.skipped} skipped` : ""}. Store: ${summary.store}`,
    );
  }),
).pipe(
  Command.withDescription(
    "Import past coding-agent turns for this repository from Claude Code, Codex, and omp into adhere's local transcript history.",
  ),
);

export const transcriptsCommand = Command.make("transcripts").pipe(
  Command.withDescription("Manage local transcript history for this repository."),
  Command.withSubcommands([transcriptsImportCommand]),
);

export const postinstallCommand = Command.make("postinstall", {}, () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    yield* Console.log(yield* renderInstructions(path.resolve()));
  }),
).pipe(
  Command.withDescription(
    "Render instruction files recursively into a managed block in AGENTS.md.",
  ),
);

/** How `adhere loops train` and `adhere loops score` read an answer. */
const answerType = Flag.Literals("type", RULE_TYPES).pipe(
  Flag.withDefault("code"),
  Flag.withDescription(
    "How an answer is scored: code, the default, lints the code in its fenced blocks against the code rules; transcript judges the whole answer as one agent turn against the rules that say `type: transcript`, and sends the prompt to the rule judge with it.",
  ),
);

/** A whole number of at least `least`, for the `adhere loops` flags that count something. */
const countFlag = (name: string, fallback: number, description: string, least = 1) =>
  Flag.Int(name).pipe(
    Flag.filter(
      (count) => count >= least,
      (count) => `--${name} is a whole number, ${least} or more, not ${count}.`,
    ),
    Flag.withDefault(fallback),
    Flag.withDescription(`${description} The default is ${fallback}.`),
  );

const maxTokensFlag = countFlag("max-tokens", 1024, "The most tokens one answer may have.");

/** `--max-usd`, which Baseten's script checks against its own token meter before every call. */
const maxUsdFlag = (fallback: number, description: string) =>
  Flag.Finite("max-usd").pipe(
    Flag.filter(
      (amount) => amount > 0,
      (amount) => `--max-usd is an amount in US dollars, more than 0, not ${amount}.`,
    ),
    Flag.withDefault(fallback),
    Flag.withDescription(`${description} The default is ${fallback}.`),
  );

const DEFAULT_LOOPS_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1214";
// Why train steps 8 times over 8 prompts at this rate: "Training defaults" in docs/decisions.md.
const DEFAULT_LEARNING_RATE = 0.0002;

/**
 * `adhere loops train`: tune an adapter on this project's prompts. Progress
 * goes to stderr as the trainer reports it; the summary of what was saved
 * goes to stdout. The flag names are `TrainOptions`' own.
 */
const loopsTrainCommand = Command.make(
  "train",
  {
    presets: preset,
    type: answerType,
    model: Flag.String("model").pipe(
      Flag.withDefault(DEFAULT_LOOPS_MODEL),
      Flag.withDescription(
        `The Baseten model to tune, one that Baseten Loops supports. The default is ${DEFAULT_LOOPS_MODEL}.`,
      ),
    ),
    steps: countFlag("steps", 8, "How many training steps to run."),
    batch: countFlag("batch", 8, "How many prompts a step samples answers for."),
    groupSize: countFlag(
      "group-size",
      8,
      "How many answers a step samples for each prompt. An answer is rewarded against the others to its prompt.",
    ),
    maxTokens: maxTokensFlag,
    maxSeqLen: countFlag(
      "max-seq-len",
      8192,
      "The most tokens a prompt and its answer may have together in training.",
    ),
    learningRate: Flag.Finite("learning-rate").pipe(
      Flag.filter(
        (rate) => rate > 0,
        (rate) => `--learning-rate is a number more than 0, not ${rate}.`,
      ),
      Flag.withDefault(DEFAULT_LEARNING_RATE),
      Flag.withDescription(
        `The optimizer's learning rate. The default is ${DEFAULT_LEARNING_RATE}.`,
      ),
    ),
    rank: countFlag("rank", 8, "The rank of the LoRA adapter that is trained."),
    heldOut: countFlag(
      "held-out",
      30,
      "How many prompts to keep out of training, for adhere loops compare.",
      0,
    ),
    maxUsd: maxUsdFlag(
      5,
      "Stop training before a call that could take the spend past this many US dollars, by adhere's count of tokens at your Baseten workspace's prices. An adapter trained for at least one step is still saved.",
    ),
    yes: Flag.Boolean("yes").pipe(
      Flag.withAlias("y"),
      Flag.withDefault(false),
      Flag.withDescription(
        "Send the prompts without asking first. Without a terminal to ask in, train refuses to start unless this is passed.",
      ),
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const { models, file, trained, heldOut, limited } = yield* trainAdapter(input);
      // One write, as lint's report is.
      yield* Console.log(
        [
          `Adapter: ${models.tuned}`,
          `Recorded in: ${file}`,
          `Prompts: ${trained} trained on, ${heldOut} held out`,
          `Steps: ${models.steps} of ${input.steps}`,
          `Metered spend: $${models.spentUsd.toFixed(2)}`,
          ...(limited ? [`The spend limit, --max-usd ${input.maxUsd}, ended training early.`] : []),
        ].join("\n"),
      );
    }),
).pipe(
  Command.withDescription(
    "Tune a LoRA adapter of a Baseten-hosted model on the prompts in this project's transcript history, with Baseten Loops, so the model's answers break fewer of your rules. The prompts and the answers the model samples to them are sent to Baseten, and the answers are sent to the rule judge that lint uses. With --type transcript, the prompts are sent to the rule judge too. Prompts can hold secrets you pasted, so train asks before sending anything unless --yes is passed. Each answer is linted against the config's rules and presets, and fewer findings is a higher reward. Needs a Baseten API key from adhere login or BASETEN_API_KEY, the judge's key, uv on PATH, and prompts from adhere hooks install or adhere transcripts import. Prints progress on stderr, then the adapter, the file it is recorded in for ask and compare, the prompt counts, the steps done and the metered spend. Exits 0 when an adapter was saved.",
  ),
  Command.provide((input) => Layer.merge(scoreLayer(input.presets), CredentialsLive)),
);

/** Where an oMLX server listens unless it is told otherwise. */
const DEFAULT_OMLX_URL = "http://127.0.0.1:8000/v1";

/** `adhere loops use`: point `ask` and `compare` at two models an oMLX server serves. */
const loopsUseCommand = Command.make(
  "use",
  {
    base: Flag.String("base").pipe(
      Flag.withDescription("The model before tuning, by the id the server lists it under."),
    ),
    tuned: Flag.String("tuned").pipe(
      Flag.withDescription(
        "The tuned model, by the id the server lists it under. oMLX lists a LoRA adapter's profile as <model>:<profile>.",
      ),
    ),
    url: Flag.String("url").pipe(
      Flag.withDefault(DEFAULT_OMLX_URL),
      Flag.withDescription(
        `The server's OpenAI-compatible address, which ends in /v1. The default is ${DEFAULT_OMLX_URL}.`,
      ),
    ),
    presets: preset,
    type: answerType,
    maxTokens: maxTokensFlag,
    heldOut: countFlag(
      "held-out",
      30,
      "How many of the project's prompts adhere loops compare asks. The same prompts are always picked.",
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const { file, heldOut, replaced } = yield* recordServed(input);
      yield* Console.log(
        [
          `Tuned model: ${input.tuned}`,
          `Base model: ${input.base}`,
          `Recorded in: ${file}`,
          `Prompts: ${heldOut} held out, which adhere loops compare sends to ${input.url}`,
          ...(Option.isSome(replaced) ? [`Replaced: ${replaced.value}`] : []),
        ].join("\n"),
      );
    }),
).pipe(
  Command.withDescription(
    "Make a model that your oMLX server serves this project's tuned model, so adhere loops ask and adhere loops compare send it their prompts instead of Baseten. oMLX does not train: bring a LoRA adapter you have, or any two models you want to compare. Checks that the server serves both models and that the rule judge can score an answer, and sends the server no prompt. Replaces the tuned model the project had, one from adhere loops train included. A server that asks for a key gets the oMLX API key from adhere login or OMLX_API_KEY. Prints both models, the file they are recorded in, and how many held-out prompts adhere loops compare will send to the server.",
  ),
  Command.provide((input) =>
    Layer.mergeAll(scoreLayer(input.presets), CredentialsLive, FetchHttpClient.layer),
  ),
);

/** `adhere loops ask [prompt]`: one answer from the tuned model, and nothing else on stdout. */
const loopsAskCommand = Command.make(
  "ask",
  {
    prompt: Argument.String("prompt").pipe(
      Argument.optional,
      Argument.withDescription("What to ask the tuned model. Read from stdin when left out."),
    ),
  },
  ({ prompt }) =>
    Effect.gen(function* () {
      const stdio = yield* Stdio.Stdio;
      if (Option.isNone(prompt) && (yield* stdio.stdinIsTerminal)) {
        return yield* CliError.UserError.make({
          cause:
            'adhere loops ask takes the prompt as an argument or on stdin: as in `adhere loops ask "Write a retry helper"`, or pipe it in.',
        });
      }
      const asked = (
        Option.isSome(prompt)
          ? prompt.value
          : yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString)
      ).trim();
      if (asked.length === 0) {
        return yield* CliError.UserError.make({ cause: "The prompt is empty." });
      }
      yield* Console.log(yield* askTuned(asked));
    }),
).pipe(
  Command.withDescription(
    "Ask this project's tuned model one prompt, given as the argument or on stdin, and print its answer alone on stdout. The prompt is sent to where the model runs: Baseten for an adapter that adhere loops train saved, which needs the Baseten API key and uv on PATH, or the oMLX server that adhere loops use named.",
  ),
  Command.provide(Layer.merge(CredentialsLive, FetchHttpClient.layer)),
);

/** The columns of `adhere loops compare`'s table: each title, and the total under it. */
const COMPARE_COLUMNS = [
  ["answers", "answers"],
  ["unscored", "unscored"],
  ["findings", "findings"],
  ["with code", "withCode"],
  ["code lines", "codeLines"],
] as const satisfies ReadonlyArray<readonly [string, keyof Totals]>;

const compareRow = (
  model: string,
  cell: (column: (typeof COMPARE_COLUMNS)[number]) => string,
): string =>
  [
    model.padEnd("model".length),
    ...COMPARE_COLUMNS.map((column) => cell(column).padStart(column[0].length)),
  ].join("  ");

/** `adhere loops compare`: the untuned model against the tuned one, on the held-out prompts. */
const loopsCompareCommand = Command.make(
  "compare",
  {
    samples: countFlag("samples", 3, "How many answers each model gives to each held-out prompt."),
    maxUsd: maxUsdFlag(
      2,
      "Refuse the comparison, before any answer, when it could cost more than this many US dollars, by adhere's count of tokens at your Baseten workspace's prices. Models on an oMLX server cost nothing.",
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDefault(false),
      Flag.withDescription(
        "Print the whole comparison as JSON, with every answer and its score, instead of the table.",
      ),
    ),
  },
  ({ json, ...options }) =>
    Effect.gen(function* () {
      const comparison = yield* compareModels(options);
      // A row for each model, then what a reader checks first.
      yield* Console.log(
        json
          ? JSON.stringify(comparison, undefined, 2)
          : [
              compareRow("model", ([title]) => title),
              compareRow("base", ([, total]) => `${comparison.base[total]}`),
              compareRow("tuned", ([, total]) => `${comparison.tuned[total]}`),
              `every tuned answer contains code: ${comparison.tunedAllCode ? "yes" : "no"}`,
              `metered spend: $${comparison.spentUsd.toFixed(2)}`,
            ].join("\n"),
      );
    }),
).pipe(
  Command.withDescription(
    "Compare the model before tuning with this project's tuned model, on the held-out prompts. Both answer every held-out prompt, each answer is scored the way training scores one, with the rules as they are now, and a table shows per model the answers, the answers the judge could not score, the findings in total, the answers with code and the lines of code, then whether every tuned answer contains code and the metered spend. The held-out prompts are sent to where the models run, Baseten or your oMLX server, and the answers to the rule judge. When the tuned model was recorded with --type transcript, the held-out prompts are sent to the rule judge too. Exits 0 when the comparison completed.",
  ),
  Command.provide(Layer.merge(CredentialsLive, FetchHttpClient.layer)),
);

const ScoreRequestJson = Schema.fromJsonString(ScoreRequest);

/**
 * `adhere loops score`: one answer's findings and reward, as one line of JSON.
 * The trainer runs it for every answer it samples.
 */
const loopsScoreCommand = Command.make("score", { presets: preset, type: answerType }, ({ type }) =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    const usage =
      'adhere loops score reads one JSON object on stdin, as in `echo \'{"prompt": "...", "answer": "..."}\' | adhere loops score`';
    if (yield* stdio.stdinIsTerminal) {
      return yield* CliError.UserError.make({ cause: `${usage}.` });
    }
    const text = yield* stdio.stdin.pipe(Stream.decodeText(), Stream.mkString);
    const request = yield* Schema.decodeUnknownEffect(ScoreRequestJson)(text).pipe(
      Effect.mapError((problem) =>
        CliError.UserError.make({ cause: `${usage}: ${problem.message}` }),
      ),
    );
    yield* Console.log(JSON.stringify(yield* scoreAnswer({ ...request, type })));
  }),
).pipe(
  Command.withDescription(
    "Score one model answer the way adhere loops train rewards it. Reads a JSON object with the prompt and the answer on stdin, lints the code in the answer's fenced blocks against the config's rules and presets, or with --type transcript judges the whole answer, and prints one line of JSON: findings, blocks, judged, codeLines, reward and rules. The code in the answer is sent to the rule judge. With --type transcript, the whole answer and the prompt are sent to it. The reward is 1 / (1 + findings) for an answer with code and 0 for one without. The trainer runs this for every answer; you only need it to see what an answer would score. Exits 1 when the answer could not be scored, which is not a score of 0.",
  ),
  Command.provide((input) => scoreLayer(input.presets)),
);

export const loopsCommand = Command.make("loops").pipe(
  Command.withDescription(
    "Tune a Baseten-hosted model on this project's prompts with Baseten Loops, rewarding answers that break fewer of your rules, and measure a tuned model at Baseten or on your own oMLX server.",
  ),
  Command.withSubcommands([
    loopsTrainCommand,
    loopsUseCommand,
    loopsAskCommand,
    loopsCompareCommand,
    loopsScoreCommand,
  ]),
);

/** The whole CLI. Bare `adhere` prints its help. */
export const cli = Command.make("adhere").pipe(
  Command.withDescription(
    "Lint a repository against the rules in .adhere/rules/, judged by a decision model: TypeSafe AI's Jev, unless the config names another provider.",
  ),
  Command.withExamples([
    {
      command: "adhere init",
      description: "Scaffold config, tsconfig, and two example rules",
    },
    {
      command: "adhere validate",
      description: "Check the rules' wording, and ask the model whether any contradict",
    },
    { command: "adhere login", description: "Save your TypeSafe AI API key for later runs" },
    { command: "adhere lint", description: "Audit the working directory" },
    {
      command: "adhere install org/repo",
      description: "Copy another repo's instructions and rules into this one",
    },
    {
      command: "adhere lint --preset effect",
      description: "Audit against the built-in Effect rules",
    },
  ]),
  Command.withSubcommands([
    lintCommand,
    validateCommand,
    initCommand,
    postinstallCommand,
    listCommand,
    installCommand,
    hooksCommand,
    loginCommand,
    logoutCommand,
    skillCommand,
    rulesCommand,
    transcriptsCommand,
    loopsCommand,
  ]),
);
