---
title: "Config"
---

A config file is optional. Without one, adhere reads personal rules,
`.adhere/rules/` and any `--preset`. A config names presets, sets the model,
the thresholds, and what the model reads, or gives rules inline. Put it in the
working directory of the repo being audited, at one of these paths (keep one):

- `.adhere/config.ts`, the default, next to the rules
- `adhere.config.ts`
- `.adhere.config.ts`

[Config file](/adhere/reference/config-file/) lists every key.

## Personal rules

Put a `RULE.md` or `RULE.ts` in `~/.config/adhere/rules/<id>/` to use it
in every checkout. If `XDG_CONFIG_HOME` is set, use
`$XDG_CONFIG_HOME/adhere/rules/<id>/` instead. No `adhere init` or per-project
install is needed. These rules use the project's provider and settings,
even when `rules` names another directory or lists rules inline.

A project rule or preset with the same id takes precedence. A nested code
rule replaces the personal one only in its subtree. Pass `--both` to
`adhere lint`, `adhere validate`, or `adhere hooks install` to keep both.
The personal rule then appears as `user/<id>` (with another `user/` if
that name is taken). Its [cache](/adhere/cache/) stays outside the checkout.

## Project config

```ts
import { defineConfig } from "@drkmttr/adhere";

export default defineConfig({
  threshold: 0.8,
  presets: ["effect"],
  exclude: ["**/generated/**"],
  overrides: { "effect/basics/instrument-with-pipe": "off" },
  rules: {
    "data/brand-meaningful-primitives": {
      description:
        "A primitive with semantic meaning, such as an id, email, URL, port, or count, must be a branded schema.",
      must: `
const UserId = Schema.String.pipe(Schema.brand("UserId"))
type UserId = typeof UserId.Type
`,
      never: "type UserId = string",
      threshold: 0.8,
    },
  },
});
```

Every key, grouped by what it changes:

**What adhere loads**

- `presets` — default: none. Built-in rule sets, or their topics. See
  [Presets](/adhere/presets/).
- `rules` — default: `.adhere/rules/`. Rules inline, as above, or a directory
  (see [Where rules live](/adhere/rule-format/#where-rules-live)). Either form replaces
  `.adhere/rules/`: none of its rules, root or nested, is read then.
- `overrides` — default: none. Settings for a rule by its id. See
  [Overrides](#overrides).
- `exclude` — default: none. Globs, relative to the working directory, for
  files no rule judges.
- `instructions` — default: `.adhere/instructions/`, then
  `.agents/instructions/`. Instructions directory relative to the config file;
  `adhere postinstall` renders its Markdown files recursively into `AGENTS.md`.
  See [Compose your AGENTS.md](/adhere/compose-agents-md/).

**Thresholds**

- `threshold` — default: `0.8`. Report a rule when the model's probability is above
  this.
- `sufficiencyThreshold` — default: `0.6`. Below it, a finding warns that the model
  may not see enough to decide.

**What the model reads**

- `reads` — default: `["workspacePackages"]`. The workspace context the model
  reads. See [What the model reads](/adhere/state-hooks/#what-the-model-reads).
  A project's own rule may declare the context it needs; that declaration
  does not enable anything, and lint warns when the config does not enable
  it.
- `typeAware` — default: `false`. Add the compiler's `symbols` and
  `references`, as `--type-aware` does. Without it, a bundled rule that
  declares either is left out of the run rather than judged with less
  context; a project's own rule still runs and warns.
- `includeComments` — default: `false`. Send every comment to the model. See
  [Comments](/adhere/comments-and-suppressions/#comments).
- `maxSymbolDocumentationLength` — default: `256`. Maximum characters of each
  symbol's combined documentation and JSDoc tags, before `maxSymbolLength`
  applies. A non-negative integer; `0` omits them.
- `maxSymbolLength` — default: `256`. Maximum characters of each complete
  `symbols[name]` string, including type signatures and documentation. A
  non-negative integer; `0` leaves names with empty content.

**Model**

- `model` — default: `"jev-latest"`. The model id sent to TypeSafe AI.
- `provider` — default: TypeSafe AI's Jev. Where the questions go instead, with
  its own model. See [Providers](/adhere/providers/).

**Transcripts**

- `transcript` — default: `{ every: 8000, maxMb: 50, excerpts: "user" }`. How
  `adhere lint --type transcript` checks and stores transcripts: `every` is the
  tokens in each window (1,000 to 16,000), `maxMb` caps raw transcript history
  in MiB (`0` keeps none; violations are always kept), and `excerpts` chooses
  whether labeled eval excerpts live in the user folder (`"user"`) or in
  `.adhere/excerpts/` (`"project"`). See
  [Checking agent transcripts](/adhere/checking-transcripts/#settings).

An invalid shape refuses the run. A config can import other files by relative
path, but no packages besides `@drkmttr/adhere`: the executable does not
resolve `node_modules`.

<details>
<summary>More on types in the editor</summary>

- `defineConfig` types the config for the editor and returns it as it is.
  `satisfies Config`, with `import type { Config }`, does the same.
- The executable supplies `@drkmttr/adhere` to the config whether or not the
  repo has the package installed. The editor's types come from the package,
  which `adhere init` adds as a dev dependency.
- A tsconfig's globs skip dot directories, so the editor opens
  `.adhere/config.ts` outside any project, where it cannot resolve the package's
  types: they are reached only by `bundler`, `node16`, or `nodenext` resolution.
  `adhere init` writes `.adhere/tsconfig.json`, a project for the config and any
  [rules written in TypeScript](/adhere/rule-format/#rules-as-typescript-files), with `bundler`
  resolution. For a config written by hand, add that file, or include
  `.adhere/config.ts` in a tsconfig that resolves the same way.

</details>

## Overrides

Use `overrides` to change a rule without copying its text into `rules`. Name
the rule by the id the report shows. A preset rule's id starts with the
preset's name, as in `alchemy/providers/idempotent-delete`:

```ts
export default defineConfig({
  presets: ["effect", "alchemy", "security"],
  overrides: {
    "alchemy/providers/idempotent-delete": { level: "warning", threshold: 0.9 },
    "effect/basics/instrument-with-pipe": "off",
    "security/parameterized-queries": { paths: ["apps/api/**", "packages/db/**"] },
  },
});
```

| Value                                  | Effect                                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `"off"`                                | drops the rule                                                                                             |
| `"warning"`, `"error"`                 | sets its level                                                                                             |
| `{ level, threshold, options, paths }` | sets any of them; `options` only for a rule that takes them ([options](/adhere/state-hooks/#rule-options)) |

`paths` says where in this repository a rule applies: globs from the repository
root, as a rule's own `include.paths` are. The rule then judges only the files
they match, among those it takes itself by its own `include` and `exclude`. Use
it to apply a preset rule, or a rule shared between repositories, to the part
of your tree it is relevant to, without editing the rule. It narrows only: a
file the rule's own filters leave out stays out. A transcript rule judges no
file, so paths for one refuse the run.

An id that no preset, project or personal rule has refuses the run, so a typo
does not go unnoticed. A rule of a preset that the run does not name is accepted.
An override for a personal rule alone will fail on a teammate's machine if
they don't have that rule.

## Precedence

For the model and the threshold, highest first:

1. `--threshold` on the command line
2. the config file
3. presets, in order (a later preset wins)
4. the defaults, `jev-latest` and `0.8`

For one rule:

- A rule's own `threshold` beats all of the above for that rule.
- An entry in `overrides` beats the rule's own `threshold` and `level`.
- A rule in `rules` replaces a preset rule with the same id.

`--sufficiency-threshold` beats the config's `sufficiencyThreshold`, which beats
the default, `0.6`.
