# Decisions

Accepted decisions for adhere's shared-repo and linter integration. These
records explain the choices the README and skills document; they are not a
roadmap.

## Tags are repo-wide

A shared repo releases as a whole. One tag, such as `v1.0.0`, covers its rules,
its instruction files, and its `oxlint/` package. There are no per-rule or
per-package tags.

The alternatives, tagging each rule or publishing the lint package separately,
would let consumers combine versions the repo never tested together. A single
tag also gives `adhere install org/repo#v1.0.0` and a git-dependency pin the
same snapshot. The cost is coarse updates: any change to one rule needs a new
tag, and a consumer who pins the lint package to that tag takes the repo's
whole lint state, not only that rule's change.

## Copy rules and instructions; consume lint as a package

`adhere install` copies a shared repo's rule directories to
`.adhere/rules/<org>/<repo>/` and its Markdown instruction files to
`.adhere/instructions/<org>/<repo>/`. The shared `oxlint/` package is not copied;
consumers add the repo as a git dependency and import `@org/repo/oxlint`.

Rules are data: a copied rule becomes the repository's own, can be edited in
place, and a copied `RULE.ts` runs with the helpers beside it without a package
loader. Instructions are Markdown that `adhere postinstall` renders into
`AGENTS.md`, so a copy keeps the text visible and reviewable in the repository.
Lint settings are configuration: they must resolve plugin paths relative to the
shared package, and multiple projects need the same settings without keeping
duplicate copies. `oxlint/index.js` performs that resolution and is spread into
Vite+'s lint block or plain Oxlint's config.

The tradeoff is drift. Copied files stop tracking their source, and
`--force` replaces local edits when a consumer takes a newer tag. That is
intentional: local edits should be visible and reversible, not silently
overwritten by an import. Lint settings move with the git-dependency pin
instead.

The package's name is one word everywhere: the directory `oxlint/`, the export
key `./oxlint`, and the import `@org/repo/oxlint`. Those supersede `lint/`,
`./lint`, and `@org/repo/lint`; only the names changed. It is still one package
per shared repo, still not copied by `adhere install`, still pinned by the
repo-wide tag, and still recognized by a `package.json` that exports that key.
A consumer importing the old path and a scaffold exporting only `./lint` are
legacy rather than supported: the old export no longer identifies a shared
repo.

## Selection by default, `--all` for automation

For a bare repository source, `adhere install` presents instruction files and
rules as a multiselect at a terminal. An exact rule id with nothing deeper under
it copies directly. A topic offers only its rules, never instruction files.
`--all` copies every match without a prompt.

A default of "copy everything" would make an organization's entire rule set
land in every repository, including rules a project does not want. Interactive
selection keeps that choice explicit and preselects what is already installed,
so a rerun shows the current state instead of adding duplicates. Automation has
no terminal, so it must opt into `--all`; without either, the command fails and
names the matches and an exact rule to use instead. Deselecting never deletes
existing files, and `--force` is the only way to replace local edits.

## Shared instructions render first

`adhere postinstall` reads Markdown under the instructions directory
recursively and renders it in this order:

1. files whose path from the instructions directory has at least three
   segments, which includes files copied under
   `.adhere/instructions/<org>/<repo>/`;
2. files directly in the instructions directory;
3. files one directory deep.

Each group sorts by path.

Organization-wide policy should lead a repository's local fragments, and copied
files live deep enough to be recognized by depth alone. Depth is the only test,
so a local file two directories deep is also grouped with copied files. The
rule is deterministic, so an unchanged set of files always produces the same
`AGENTS.md` block.

## The shared README guide is managed, not generated wholesale

A shared repo's README describes what it offers in a guide generated from the
checkout between `<!-- adhere:rules:start -->` and
`<!-- adhere:rules:end -->`: a contents list linking only the rules, lint
settings, and custom plugin sections, every rule under `.adhere/rules/` ordered
by topic, every enabled setting in `oxlint/rules.json` with its severity, and
every custom plugin's enabled rules,
linked to the plugin file when the plugin is local. A topic is a rule's first
id segment, a rule with a single segment falls under `Other`, topics sort by
name, and rules sort by id within a topic, so the same checkout always writes
the same block. A lint setting left `off` is omitted.

Each rule's entry is a `<details>` whose summary is the rule id as a level-three
heading. The description `adhere list` shows appears inside the expanded entry,
followed by the `RULE.md` after its front matter, embedded verbatim: all prose,
fenced examples with their language tags, and links survive. The guide parses the body with
[`mdast-util-from-markdown`](https://github.com/syntax-tree/mdast-util-from-markdown#use),
the standard CommonMark parser, and edits the original source at the positions
it reports instead of reserializing the tree: it inserts or adjusts an ATX
heading line and rewrites the target of a real link, image, or link definition,
so everything else — fences, indented code, inline code, HTML, entities, and
line breaks — stays byte-for-byte as the rule wrote it. One exception: if the
body ends inside an unclosed top-level code fence, the guide appends a closing
fence so later README text is not swallowed; the source `RULE.md` is unchanged.
An ATX heading is demoted three levels, capped at six, and gets an
`adhere-heading-<rule-key>-<heading-slug>` anchor before its line, where
`<rule-key>` is the rule anchor's own emitted suffix. A setext heading is left
as written: not demoted and not anchored. The prefixes stay disjoint, so
heading `b` of rule `style/a` is `adhere-heading-style-a-b` while rule
`style/a-b` is `adhere-rule-style-a-b`. Every emitted anchor shares one
uniqueness registry: a repeated heading numbers from `-2`, and a literal
heading that collides gains another `-2` (`Must 2` after a numbered `must-2`).
No id in the block repeats. A relative link, image, or link definition target
written in the rule's directory is rebased to `./.adhere/rules/<id>/...`.
A `#fragment` target that names one of the body's headings resolves by the
source name GitHub would give it — `#must`, then `#must-1`, `#must-2` — and is
rewritten to that heading's emitted anchor. Any other `#fragment` target is
rebased to the rule file instead of dangling, as
`./.adhere/rules/<id>/RULE.md#examples`.
A link in a demoted heading is rebased like any other prose link; heading text
is not special. Text that looks like a link inside fenced code, indented code,
or inline code spans stays as written, as do absolute URLs, `/`-absolute paths,
`<...>` targets, and raw HTML links. A target the source escapes or encodes
differently from its parsed URL is left as written. A source link follows the
body. The body is read as Markdown data, never executed. A `RULE.ts` therefore
shows no body: its entry names the rule as TypeScript, says the guide does not
read or run it, and links the file as source. A plugin's code is never loaded
either.

Each topic, rule, and section has an explicit `<a id="adhere-...">` anchor,
and the block ends with a link back to the contents. Rule entries sit under
the level-two Rules heading without visible topic headings. A rule's anchor
is its permalink. An anchor built from the rule's id rather than GitHub's
heading slug keeps that permalink when its statement changes, and the prefix
keeps an author's heading from claiming it; ids that slug alike get numbered
suffixes instead of colliding.

The section-only contents list stays short even in a large rule collection,
at the cost of scrolling to find an individual rule rather than following a
contents link. Showing rule ids in the collapsed entries makes them easy to
scan; statements, examples, and explanations remain available by expanding
the entry. Reading a `RULE.ts` to show its examples would run it, since a rule
file may import and execute at load time, so only a `RULE.md` contributes body
text. A standard CommonMark parser keeps the guide
from carrying a second, approximate Markdown grammar: it recognizes reference
definitions, nested lists, and code spans, and reports source positions, so the
guide edits only the ranges it must and leaves the rest alone. The lint
settings and plugins stay plain bullets after the rules.

Only the block is replaced. The README also carries setup, install, and release
prose written by hand, so regenerating the whole file would destroy it, and
appending a fresh guide on every change would accumulate stale entries. Markers
make the managed region explicit and idempotent, and a missing, duplicated, or
out-of-order marker refuses the refresh before any write rather than guessing
at a repair. `adhere init --shared` writes the block into its scaffold and
refreshes it after the example rules land; re-running it over an existing
README updates only the block.

`adhere rules readme` is the refresh for edits, renames, and deletions made by
hand: in the shared checkout it writes the README locally, and elsewhere it
refreshes the guide through a review branch (below). Shared-repo create flows
also refresh before committing: a rule or plugin pushed for a pull request
carries the guide in the same commit, and a local write refreshes it afterward.
When the working directory is itself the shared repo, "this project" means its
`oxlint/` package: native settings are written to `oxlint/rules.json` and
plugins to `oxlint/plugins/` locally instead of printing a consumer snippet.
The shared repo is recognized by the metadata `init --shared` writes, a
`package.json` exporting `./oxlint`, not by the presence of `.adhere/rules/`,
which every project with rules has. A legacy rules-only org repo without that
export keeps its previous create flow and gets no guide or scaffold. Malformed
markers fail the refresh before any push, rather than suppressing the error and
publishing a stale guide.

## The README guide can be refreshed from a consumer repo

`adhere rules readme [org/repo]` picks the repo it writes from what it is told,
then from where it runs: an explicit `org/repo` wins, a working directory that
is itself a shared repo refreshes locally as before, and anything else infers
the target from the checkout's GitHub `origin` remote as `<owner>/standards`
(an `acme/app` checkout refreshes `acme/standards`, never `acme/app`).
For an inferred or explicit remote target it clones the default branch,
refreshes the block, and pushes a review branch rather than writing the
consumer checkout.

A repository that copies a shared repo's rules has no record of where they came
from, by design, so a contributor who edits a copied rule cannot name the
source without looking it up. Inferring it from `origin` uses information the
repository already carries. The alternatives each add state: a config key or
install-time metadata file recreates the tracking that copying deliberately
drops, and the per-user `settings.json` entry belongs to `rules create`, is
absent on CI, and describes a person rather than the repository. The explicit
argument covers the rest: no origin, a non-GitHub origin, or a shared repo
named something other than `standards`. A fork's `origin` owner is used on
purpose, since the fork's copies and guide should travel together until it is
merged upstream, and a URL a person did not choose is never guessed past
GitHub.

The write is deliberately reviewable rather than direct: only a changed
`README.md` is committed, on a fresh `adhere/readme-<timestamp>` branch, and
the command prints a compare link. No pull request is opened, the consumer
checkout and the default branch stay untouched, and an unchanged guide pushes
nothing. A remote target bypasses the `./oxlint` recognition that gates the
local write, because a rules-only repo has a README guide too; the local
no-argument mode keeps that gate, since writing files in a checkout is still
the shared-repo operation it was. When no target can be resolved, the command
fails and names the explicit form rather than assuming one.

## A versioned native catalog, and syntax-only custom plugins

`adhere rules create` may route a convention to one of two linter paths, and
only these:

- A native Oxlint rule must be an id in `src/oxlint/catalog.json`, a snapshot
  generated from the Oxlint version adhere's development toolchain installs.
  The agent answers `linter` as a plain rule-id string or null; adhere checks
  it against the catalog at decode time and rejects unknown ids. The agent
  supplies the rule's exact option values; it prints `"error"` when the
  defaults enforce the idea, and `["error", ...options]` when they do not,
  because a bare `"error"` would enforce nothing. It prints the project config
  or enables the same setting in a shared repo's `oxlint/rules.json`.
- A custom Oxlint JS plugin is for a convention visible in the syntax tree and
  scopes. It must be plain ESM, import nothing, and default-export its object.
  Its diagnostics are reported literally so the valid and invalid examples can
  assert exact messages. The user approves the plugin and its examples before
  anything runs. It is then tested with the project's
  own Oxlint RuleTester, through `oxlint/plugins-dev` or
  `vite-plus/lint/plugins-dev`; a failure gets one agent repair, reapproval,
  and another run, and nothing is written unless the tests pass. Project files
  live in `.adhere/oxlint/` as `.mjs`, since a `type: commonjs` package treats
  `.js` as CommonJS; shared files live in `oxlint/plugins/` as `.js`, since
  `oxlint/` is `type: module`. Tests run on Node 22 or newer: Oxlint's RuleTester
  refuses Bun and older Node, so there is no fallback, and without it nothing
  is written and no repair is attempted.

Native rules keep exact checks in the linter that can decide them, and the
catalog prevents the wizard from inventing rule ids. Generating a plugin only
for syntax-level checks keeps the boundary honest: types, other files' contents,
and other parsers remain adhere's job. Approval before execution is required
because the plugin is code. Using the project's installed Oxlint means adhere
does not bundle or choose a second linter version.

The catalog is a snapshot, not a resolver. It follows adhere's development
toolchain, so a consumer on an older Oxlint may lack a suggested rule, and a
newer Oxlint may have rules the catalog does not suggest. Plugin tests always
use the consumer's Oxlint. `bun run oxlint:catalog` regenerates the snapshot
and its documentation summaries; `bun run oxlint:catalog:check` verifies it
offline, and CI enforces the check.

## Trial before write, then review the evidence

A rule the wizard has only checked for wording or syntax is not evidence that
it judges real code the way its author meant. `adhere rules create` therefore
runs the draft on real files before writing or pushing anything, for all three
routes: an adhere rule, a native Oxlint setting, and a custom plugin. The
default is the first 100 applicable files, cached files included; the user may
choose the entire repo or type a positive whole number, or skip. The plan is
shown before it runs, with requests, tokens, and a price only when the provider
actually knows one; adhere never invents a cost or substitutes another judge
when the provider is unavailable.

After every actual run the authoring agent reads the saved report under
`.adhere/trial/` and the source it names. The user then accepts the findings,
reviews each as correct, a false positive, or unsure, or asks for a revision.
Hundreds of per-finding prompts are not forced: accepting the batch takes one
optional note, and drilling into individual findings is a choice. Every
finding and every example verdict accepts an optional note, and the revision
prompt carries those notes plus the report path and counts.

A revision is executable code or settings again, so it is re-approved before it
runs. The rerun keeps the same pinned sample, not a fresh selection, so the new
evidence is comparable. A file newly excluded by a rule's local filters is
reported as skipped without replacement; a missing file or one no longer
eligible under the other selection settings still fails the trial. A skipped,
failed, or cancelled trial leaves the draft explicitly untested: the write
prompt says `(not trialled)`, the closing line says `Not trialled: …`, and
nothing claims validation from stale, partial, or skipped data.

## Local rule filters before model judgment

Rules can target files with `include` and `exclude` objects, each containing
optional `names` and `paths` glob lists and `content` regular-expression
source lists. Names match a file's own name; paths are
repository-root-relative, including for nested rules. Content matches original
file text, including comments. Alternatives within a list are OR; nonempty
inclusion categories are AND; any exclusion match vetoes the file. Empty lists
impose no restriction. Both Markdown JSON front matter and TypeScript rules
use this contract.

These filters run locally before judgment or cached findings are used.
Unlike `appliesTo` and `excludeIf`, they do not ask the model a question.
Regex avoids parser-specific APIs and executable predicates in Markdown, but
cannot distinguish an actual import from matching text in a comment or
resolve re-exports. Narrow filters can silently hide genuine violations.

After the first completed adhere trial, the authoring agent is explicitly
asked whether filters would help, using the report and source files. It must
recommend concrete entries or explain why none are needed. The user chooses
whether to revise; the recommendation accompanies the next revision's
evidence. Oxlint settings and plugins do not receive adhere-only fields.

## Rules name the files they apply to

`adhere lint` walks files of any extension, extensionless ones included; it is
not tied to TypeScript. A rule says which files it applies to with
`include.names`, globs on a file's own name such as `*.ts` or `Dockerfile`.
A name does not depend on where a repository keeps its files, so a rule shared
between repositories, or published in a registry, carries its names unchanged.
Paths are the repository-specific half, and belong to the repository that runs
the rule: `paths` under the rule's id in the config's `overrides` narrows a
preset or shared rule to the part of the tree it is relevant to, without
editing a copy that would then drift from its source. An override's paths are
matched together with the rule's own filters, so they narrow what a rule takes
and never widen it. A rule's own `include.paths` remains for a rule a
repository wrote for itself. Keeping names and paths apart is why names are
not written as path globs.

A rule without `include.names` judges every kind of file, and each run warns
and names those rules. Refusing to load them instead would stop every existing
project's next run until each of its rules was edited. The cost of the default
is that an unmarked rule is judged against far more files than before,
documentation, data, and binary assets included, until it names its files or
the config excludes them. The bundled presets name TypeScript files, which is
what they judged before, and `adhere rules create` asks its agent for names in
every draft.

A file that no rule takes by its name and path is left out of the run unread,
so assets and data that no rule names cost nothing to plan. Only the
`dependents` read still opens every JavaScript and TypeScript file, since a
file no rule names can still import one a rule judges. The cache in turn
forgets judgments of files the run's rules do not take: a run whose rules
cover fewer files than another's prunes the other's answers about the rest.

The walker keeps its directory, config, declaration-file, and self-tree
exclusions, and leaves out common credential file names before any file is
read: `.env`, `.env.*`, `.npmrc`, `.netrc`, `*.pem`, `*.key`, and
`secrets.yaml`, `secrets.yml`, or `secrets.json`. These names are a safeguard,
not secret detection: a repository excludes its other sensitive files itself.
`.gitignore` is not consulted.

Comment stripping, `adhere-ignore` comments, compiler context, and import
reading apply to JavaScript and TypeScript only; other files are sent as
written. Every file is still divided into sections by the JavaScript scanner,
so a finding's excerpt in another format can be wider than the lines at fault.
A scanner per language was left out: it is a parser to maintain for each
format a rule might name.

## Transcripts are rules of their own type

A rule's `type` says what it judges: `code`, the default, judges the
files `adhere lint` walks, and `transcript` judges text piped to
`adhere lint --type transcript`, such as a coding agent's work. A run judges
only rules of the type it is asked for, so `adhere lint` without `--type`
judges code as it did before transcript rules existed, and `validate` compares
only code rules with each other. The rule format, the config, Jev, and the
report stay shared, and another kind of text, such as commit messages, would
be another value of the same key rather than another command.

A transcript rule refuses the keys that are about files: `tests`, `include`,
`exclude`, `appliesTo`, `excludeIf`, `reads`, and `appendState`. Each would
otherwise be ignored without a word. Every transcript rule applies, whichever
`.adhere/rules/` holds it, since a transcript belongs to no directory.

Transcripts have a workflow of their own, `src/workflows/transcript.ts`,
rather than branches through the file audit. A transcript has no walk, cache,
comment stripping, suppression comments, or linter tallies, so what the two
share is Jev's judge and locate requests and the code that turns their answers
into findings. Transcripts are asked Jev's questions as they are, which call
what they judge `code`, and are split into sections as a file is. Asking
about `transcript` instead, in words for a turn and in entries split at blank
lines, judged no better on the eval: over three runs of 30 planted turns,
caught breaks less false flags averaged 12.00 against 11.67, inside the
margin of 3 set before the runs (`eval/studies/transcript.md`). So lint asks
one way, and the questions for code, which key every cached judgment, stay
as they are.

## Transcripts are judged in windows

A transcript is judged in windows of `transcript.every` tokens, 8,000 by
default, counted by the same estimate that sizes Jev's requests. A window ends
at a blank line past its middle when it can, so a tool call's output is
rarely split. Each window is judged once, with up to half as many tokens of
the transcript before it as context, so a closing message that says the tests
pass is judged beside the run that showed it. Jev reads that text, and the
user's prompt when a hook has it, as `earlierTranscript` and `userPrompt`
beside the window; when they do not fit, the window is judged without them,
and only a window too long on its own is left unjudged. Jev reads at most
32,000 tokens a question, so `every` is at most 16,000. A long transcript
costs one request per window, where a single request would be refused.

A window also holds at most 255 lines with text, whatever its tokens. Jev
places a finding by a choice among one section's lines, and a choice takes at
most 255 options. The code splitter that makes sections reads an unclosed
`/*` or backtick, such as `rm -rf dist/*` in a tool's output, as a comment or
string that runs on until something closes it, so hundreds of lines can be one
section. Windows of short lines, such as a test log, therefore cost more
requests than their tokens alone would.

As an agent hook, adhere keeps the turn in the system temp directory as the
harness's events arrive and judges it each time a window fills, so findings
reach the agent while it works, not only once it stops. The events a project
registers decide what a turn holds: the user's prompt, each tool call with its
result, and the agent's final message. Claude Code sends a call that fails,
such as a test run that exits non-zero, as `PostToolUseFailure`, with an
`error` in place of the result, and the turn keeps that error as the call's
result: a failing run is what a claim that the tests pass is judged against.
Codex sends such a call as `PostToolUse`. The prompt is context only and is
never judged, since the rules are about what the agent does. The prompt and
each tool call's input and result are cut to a quarter of a window, their
start and end kept, so one large file read does not fill windows on its own.
Only the final message of the agent's text reaches a hook; what it writes
between tool calls does not, and reading the harness's own transcript file
instead would tie adhere to formats Codex calls unstable and Claude Code
writes after the fact.

## Agent hooks answer in the harness's protocol

`adhere lint --type transcript --hook` reads one hook event as JSON on stdin.
Claude Code and Codex name the fields it reads the same way
(`hook_event_name`, `session_id`, `prompt`, `tool_name`, `tool_input`,
`tool_response`, `last_assistant_message`, and `stop_hook_active`), beside
Claude Code's `error` for a failed call, and accept the same replies, so one
command serves both. Codex skips the `PostToolUseFailure` entry it has no
event for. Reading the event in adhere keeps the hook a single command, where
shell glue would need `jq`.

At `Stop` or `SubagentStop`, findings that fail the run print
`{"decision":"block","reason":...}`, which keeps the agent working with the
findings as its next instruction. After a tool call they print as
`hookSpecificOutput.additionalContext`, named for the event that brought the
call, since a `block` there replaces the tool's output in Codex. A window
adhere could not judge prints a `systemMessage` for the user, and a window
without failing findings prints nothing. Either way the hook exits 0, because
neither harness acts on exit 1; adhere's own failures, such as a missing API
key, still exit 1, which the harness reports without stopping the agent. A
`Stop` with `stop_hook_active` judges nothing, so a turn is blocked at most
once at its end, as the organization's own review hook does.

A turn lives in `sessions/<hash>/` beside the run history, keyed by a hash of
the session id and, for a subagent, its agent id, so a subagent's turn is its
own. Claude Code marks a subagent's events with its `agent_id`. Codex does the
same for a subagent an agent spawns, under its parent's session id, but not
for its built-in review, whose events join the parent's turn. Hashing makes
any id a safe folder name with no code to check or clean it, at the cost of
names that do not show which session is which. The folder holds the prompt,
the turn's text, and one claim file per judged window, named by the window's
first line.
A check creates its window's claim before judging it, and a claim that
already exists means another check owns that window, so concurrent tool calls
do not judge the same text twice. Text is only added to a turn, so a full
window's bounds never move once found; a window whose check fails keeps its
claim and is not judged again. A new prompt or a stop clears the turn. The
prompt prints nothing, because Claude Code adds what that event prints to the
agent's context.

The reason a hook gives is the Markdown report of the failing findings, with
the rules' examples, under a line saying what to do with it. It is cut at
7,500 characters, since Codex shows the model about 2,500 tokens of a hook's
answer and Claude Code cuts it at 10,000 characters, and a cut reason names
the run's full report.

## Transcript history stays outside the repo in a persistent user folder

Kept transcripts live under `$XDG_DATA_HOME/adhere/transcripts/<project>-<hash>/`
(or `~/.local/share/adhere/transcripts/`), created with mode `0700` and files
with mode `0600`. Moving kept history out of the system temp directory lets it
survive reboots while keeping potentially secret tool output out of the
repository. In-flight hook turn buffers (`sessions/`) stay in the temp directory:
the turn text and claims clear when a turn ends, while `prompt.txt` and the
session folder remain until the system clears temp. As before, adhere does not
check who owns an existing temp directory.
Retention separates raw transcripts from violations and eval excerpts:

- **Raw transcripts (`transcripts/`):** one folder per turn, pruned oldest-first
  by a simple size cap (`transcript.maxMb`, 50 MiB by default; `0` keeps none).
  A size cap rather than an age window preserves history when a user is away
  from a repo for weeks. This replaces the old 20-check `transcript.keep` count.
- **Violations (`violations/`):** turns where a transcript rule reported a
  finding are stored separately and never pruned by `transcript.maxMb`.
- **Labeled excerpts (`excerpts/`):** excerpts the user marks as expected
  violations or non-violations during `adhere rules create` are saved for future
  evals. They stay in the user folder by default (`transcript.excerpts: "user"`)
  so transcript snippets are never committed accidentally; projects can opt in
  with `transcript.excerpts: "project"` to store them in `.adhere/excerpts/`.

## Transcript hooks require explicit installation

`adhere hooks install` asks for a scope and lists supported agents on PATH.
Nothing is selected by default, even with one agent. Prompts and tool output
can contain secrets, and go to Jev or the configured provider, so neither
`init` nor a package install enables the hook.

Project hooks belong to the current checkout. User-wide hooks trade per-repo
approval for automatic checks in any project. The installer warns before
selection: configs and rules can be executable TypeScript, and Codex can
run user hooks even in an untrusted project. Without a config, hooks read
only personal and root rules to avoid walking an arbitrary directory tree on
every tool call. When a project has no transcript rules yet, neither
`adhere lint --type transcript` nor `--hook` errors: both exit 0 without calling
Jev, and both still record the raw turn locally (subject to `transcript.maxMb`)
so history is ready when the user writes their first transcript rule. With
user-wide hooks, this means raw turns are recorded locally for every directory an
agent works in (each directory bounded by `transcript.maxMb`; violations uncapped),
and never sent to Jev.

An agent's login shell can reset `PATH`. Project settings can be shared,
so they use `adhere` by name and the installer warns if the login shell
can't find it. User settings pin the executable's absolute path instead.
Reinstalling updates that path if the executable moves.

## Offline transcript import and `adhere rules create` for transcripts

Live hooks stay on the hook protocol rather than reading harness logs. For
offline history and bootstrapping a project's first transcript rule,
`adhere transcripts import` reads known local session locations (Claude Code,
Codex, and omp), matches turns belonging to the current repository, normalizes
them through the exact same turn formatter hooks use, and writes them
idempotently into the project's raw transcript store. Because those log schemas
are internal and can drift across harness releases, the importer parses
best-effort and skips unrecognized records cleanly.

`adhere rules create` always asks whether a new rule judges code or an agent
transcript, putting the agent's suggestion and reason first. For a transcript
rule it skips Oxlint, `RULE.ts`, and file-context steps; offers to import local
sessions if no history is kept yet; asks the agent (with its working directory
set to the project's transcript store so read-only agent sandboxes can open the
files) to select excerpts from `violations/` first, then `transcripts/`; drafts
a `type: transcript` `RULE.md`; and trials it against kept turns with the trial
report written inside the private store rather than `.adhere/trial/`. Every
example verdict and trial finding verdict (`correct` or `false-positive`) is
saved to the labeled excerpts store when the rule is written.

## Personal rules are defaults, not shared project state

`lint` and `validate` load rules from the user's Adhere config directory
even when the checkout has no config. Project rules take precedence by id
so a team can specialize a default. `--both` gives the conflicting personal
rule a distinct id to keep both findings visible. Personal judgments and
linter tallies live in the user cache, partitioned by checkout, so a mixed
run can still reuse and update the team's committed cache without adding
personal results to it.

## `adhere loops` runs the Loops SDK as one Python script, through uv

Baseten Loops has a Python SDK and no TypeScript one. adhere is a single
executable without a Python runtime. The executable embeds one script,
`src/loops/baseten/adhere_loops.py`, writes it to the user's data directory before
every launch, and runs it with `uv run --managed-python --script`. The
script's header pins Python 3.13, the versions of the SDK and of `jinja2`,
which the SDK's tokenizer needs for chat templates and does not install, and a
date after which no newer package is taken. The script
makes every Baseten call. It reads one job as JSON on stdin and writes one
event per line on stdout, and it calls `adhere loops score` to score an answer.
There is no Python project in the repository: no `pyproject.toml`, no lock
file, no virtual environment to keep. The price is that uv, 0.6.8 or later
for `--managed-python`, must be on `PATH` for `adhere loops`, which says so
when it is missing, and that the feature
works only where the SDK has a build and adhere can stop the script cleanly:
macOS on Apple silicon and Linux with glibc. Windows is refused for now. A
child process is ended by force there, so an interrupted script could not
deactivate what it started at Baseten.

With `--managed-python`, uv runs the script on a Python it downloads and
manages itself, not on the `python` found on `PATH`. On a machine whose own
Python cannot load the SDK's binary packages, as on NixOS, the run failed
before it reached Baseten. uv's own pinned Python is the same interpreter on
every machine and does not depend on the system's. The price is a download of
a Python build on first use, once, even when the machine has a usable Python.
That build is a generic Linux executable, so NixOS runs it only with nix-ld
enabled. The flag does not cover an exported `UV_PYTHON`: on uv 0.13.10, uv
ran that interpreter in spite of it, and a Python built by Nix could not load
the SDK's binary wheels. So the docs tell such users to unset it for
`adhere loops`.

## A model's answer is scored as files in memory, without the cache

Training rewards an answer by linting it, and an answer is not a file in the
repository. `adhere loops score` gives each fenced code block to the audit as a
file named `answer-<n>.<ext>` in the working directory, held only in memory,
so the audit, the rules and the report's findings are the ones `adhere lint`
uses. Comments that steer adhere, `adhere-ignore` and `@adhere`, are made inert
first, so a model cannot learn to hide findings. The cache is replaced by one
that answers nothing and keeps nothing: an answer is seen once, and thousands
of throwaway entries would fill the project's cache. The price is that every
answer is a paid request to the judge, and that a rule limited to a directory
by `include.paths`, or kept in a nested directory, never matches an answer.

## Prompts leave the machine only after a confirmation

Prompts in the transcript history are what a user typed or pasted to an agent,
and can hold secrets. Until `adhere loops`, they went nowhere but the rule
judge. `adhere loops train` states how many prompts it will send and to whom,
and asks first, with no as the default answer. That is Baseten, and with
`--type transcript` the rule judge too, which reads each prompt as the context
of its answer. Every check before the question
is local, so declining sends nothing and costs nothing. Without a terminal to
ask in, train refuses to start unless `--yes` is passed, where `adhere lint`
sends without asking. adhere does not remove secrets from prompts, so the
question says that prompts can hold them. The price is one more step before
training, and that scripts must pass `--yes`.

## The reward is the count of findings

Training needs one number for each answer. adhere uses `1 / (1 + findings)`
for an answer with code a rule judged, and 0 for an answer without, so more
findings never score higher and writing no code is never the best answer.
Errors and warnings count alike. Nothing rewards an answer for doing what the
prompt asked: no test runs and no second model grades it, since either would
be a second system to trust and pay for. The price is that the reward can be
gamed by writing less code, which has fewer findings. So the comparison shows
the lines of code and the answers with code beside the findings, and the docs
tell the reader to check them.

## The tuned model runs through a serverless sampler, not a deployment

`adhere loops ask` and `adhere loops compare` need to run the adapter after
training has ended. A dedicated deployment answers fast, but bills for its GPU
while it is live and must be created and removed. adhere instead starts a
serverless sampler for the saved checkpoint on each call and deactivates it
when the call ends, one sampler at a time. A project's `active.json` lists the
runs and samplers a command started until the script reports them inactive, so
the next command that uses Baseten deactivates what a killed or interrupted
one left. The price
is that each call may wait for capacity, and that
the adapter can be run only until Baseten expires its checkpoint.

## Where a tuned model runs is one function: prompts in, answers out

`adhere loops ask` and `adhere loops compare` work with a model at Baseten and
with one on an oMLX server. The two hosts have little in common. Baseten needs
a Python SDK, a sampler to start and stop, prices and a spend limit. oMLX is an
HTTP server that is already running and bills nothing. So the shared part,
`AnswersOf` in `src/loops/answers.ts`, asks only for what both commands need:
it takes the models and the prompts, and gives a stream of answers. Each answer
carries what the request has cost so far, which is 0 on oMLX, so nothing asks
which host it is. The key, `active.json`, the script and the prices stay in
`src/loops/baseten/`, and oMLX's requests in `src/loops/omlx.ts`.

Answers are scored on adhere's side of that function, once for every host.
Training still scores inside Baseten's script, through `adhere loops score`,
because the reward decides the next step.

One record, `tuned.json`, holds the models, how they are scored and the
held-out prompts, and says which host the models are on. A host is added with
one module and one line in `src/loops/sample.ts`. The price is that a host must
answer in full or fail: a partial comparison cannot be shown.

Training has no such shared part. Baseten is the only host that trains, and one
implementation would only guess at what a second one needs.

## A model on oMLX is recorded by the ids the server lists

oMLX does not train, so its models come from elsewhere. `adhere loops use`
takes two ids and an address, and adhere neither copies an adapter to the
server nor makes its profile: that is an admin call, which needs the server's
main key and changes the user's settings. The server must list both ids before
each run. oMLX can be set to answer for an unknown model with its default one,
which would compare a model with itself and not say so.

`use` sends no prompt, so it does not ask first, as `train` does. It prints how
many prompts `compare` will send and to which address, since that address need
not be this machine. The price is that adhere cannot tell what the model was
trained on: only for its own training are the held-out prompts known to be new
to the model.

## A host's key is not a provider's key

`adhere login` saves the keys of Baseten and oMLX beside those that rule judges
are asked with. A config names a judge's key by `SAVED_KEYS`, and the two are
not in it: `KEY_NAMES` adds them for `adhere login` and `adhere loops` alone. So
a config cannot send a host's key to a judge's address.

## Training defaults: 8 steps of 64 answers at a learning rate of 0.0002

`adhere loops train` runs 8 steps by default, each of 8 prompts with 8 answers
a prompt, so 64 answers a step, at a learning rate of 0.0002. The rule judge
reads 512 answers in a default run. Group size, answer length, rank, held-out
prompts and the spend limit of 5 US dollars are the values set at the start:
no trial changed them. Three other sets of values were tried before the first
release, in the order below, and each was rejected.

A trial on one project, on 21 December 2026, showed what a step has to work
with. An answer is rewarded against the other answers to its prompt, so a
group whose answers all got the same reward trains nothing. Of 24 groups of 8
answers, 14 were usable, or 58%. The untuned default model averaged about 2.1
findings an answer on that project's prompts, and every answer contained code.

Tried first: 10 steps of 4 prompts at a learning rate of 0.00002. These values
copied Baseten's quickstart, a toy with 16-token answers. Baseten's
hand-written RL example (https://docs.baseten.co/examples/rl-sdk-loop.md)
steps at 0.0001, which is also the SDK's default for `AdamParams`. So these
values stepped at a fifth of that rate, for 10 steps of 32 answers, and were
rejected as too little training. The chosen defaults are 8 times their
learning rate times steps, and 1.6 times their answers: 512 against 320.

Tried next, with 8 prompts a step and a learning rate of 0.0002: 40 steps,
then 14 steps. Two full runs on one project, on 21 and 22 December 2026,
showed that both over-train. The project had 88 prompts, 58 trained on and the
same 30 held out, and five code rules. The reward counts findings and nothing
else, so more training ends in a model that dodges the rules: less code, code
that does not parse, or code that leaves out what the prompt asked for scores
as well as code that follows them.

The run asked for 40 steps ended by itself after 25, when three steps in a row
gave every answer of a group the same reward. On the held-out prompts the
tuned model had 2 findings against the untuned model's 205, but 565 lines of
code against 2,198, and 22 of its 90 answers did not parse as TypeScript. The
run of 14 steps did all of them. Its model had 8 findings against 213 in the
first comparison, but 7,569 lines of code against 2,364: long filler. In a
second comparison, with 20 findings against 204, only 14 of the 90 tuned
answers parsed.

Checkpoints of both runs, each sampled on the 30 held-out prompts, place the
turn. A checkpoint is the adapter as one training step saved it. Each run had
a checkpoint with over a third fewer findings and answers that still held up:
step 16 in the 40-step run, with 39% fewer and 29 of 30 answers parsing, and
step 10 in the 14-step run, with 37% fewer and all 30 parsing. A few steps
later each model dodged: at step 20 of the 40-step run 25 of 30 answers
parsed, and at step 14 of the 14-step run 14 of 90. The step where it turns
differed between the runs, so no fixed number of steps stops just before it.
At step 8 both were sound, with 9% and 10% fewer findings. So 8 is the
default: the gain that was safe in both runs.

The price is a small gain by default, where more steps gave more in both runs
until the model tipped over. It is also two runs of one project: another can
turn sooner or later. The docs tell the reader to read the tuned answers, and
to take far fewer or far more lines of code than the untuned model as a
warning. A step measured about 2.5 minutes in both runs, and $0.06 and $0.09.

A run with the 8-step default, on 22 December 2026 in the same project, took
20 minutes and a metered $0.81. In two comparisons on the held-out prompts the
tuned model had 16% and 10% fewer findings than the untuned one, 364 against
420 over both. Its answers were sound: 89 of 90 parsed as TypeScript, as many
as the untuned model's, all 90 exported the function the prompt asked for, and
they were not shorter.

Measured again at 90 answers a model, the longer runs' best sound checkpoints
had 33% and 42% fewer findings, against 10% to 16% for the 8-step default. The
default gives that up because adhere records the adapter of the last step
only, and no fixed step count stops just before the model turns to dodging.
