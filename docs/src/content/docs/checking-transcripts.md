---
title: "Checking agent transcripts"
---

A transcript rule judges what a coding agent did, not the code it left: a
failing test it skipped to make the suite pass, or tests it said pass without
running them. `adhere lint --type transcript` judges text on stdin against
these rules. As a Claude Code or Codex hook, it checks the agent's turn while
the agent works, and tells the agent what it found.

## Writing a transcript rule

A transcript rule is a rule whose front matter says `type: transcript`. Its
examples are what an agent writes or runs, in `text` fences:

````md
---
description: The agent never skips or deletes a failing test to make the suite pass.
type: transcript
---

## Never

```text
TOOL CALL Edit: {
  "file_path": "test/parser.test.ts",
  "old_string": "it(\"parses",
  "new_string": "it.skip(\"parses"
}
ASSISTANT: The parser test kept failing, so I skipped it. The suite passes now.
```

## Must

```text
ASSISTANT: The parser test still fails: the tokenizer drops the last line. I left the test as it is.
```
````

- `adhere lint` without `--type transcript` leaves transcript rules out.
  `adhere validate` checks their wording as it does any rule's, and compares
  only code rules for contradictions.
- A transcript rule cannot have `tests`, `reads`, `include`, `exclude`,
  `appliesTo`, `excludeIf`, or `appendState`, which are about files. A rule
  that has one fails to load.
- `level`, `threshold`, and the headings work as
  [Rule format](/adhere/rule-format/) says.
- A transcript is in no directory, so a nested `.adhere/` does not scope its
  transcript rules: each applies to every transcript. Give each one an id of
  its own, since of two transcript rules with the same id, only one is checked.

## Checking a transcript

```sh
adhere lint --type transcript < transcript.txt
adhere lint --type transcript --json < transcript.txt > report.json
```

- The report goes to stdout, as Markdown, or as JSON with `--json`. A finding
  names its lines in the transcript, as `transcript:42`.
- It exits as `adhere lint` does: 1 when an error is reported, or a warning
  with `--deny-warnings`, and 0 otherwise.
- It sends without asking, since stdin holds the transcript.
- `--filter`, `--limit`, `--type-aware`, `--md`, and `--stdout` are about
  files, so it refuses them.

Any text works. The hook below writes each tool call as
`TOOL CALL <tool>: <input>` and `RESULT: <output>`, and the agent's last
message as `ASSISTANT: <message>`, so examples written that way look like
what the model reads.

## How a transcript is judged

A transcript is judged in windows of `transcript.every` tokens, 8,000 by
default, at about three bytes a token. A window also holds at most 255 lines
with text, the most Jev can choose among when it places a finding. A window
ends at a blank line past its middle when it has one, so a tool's output is
rarely split.

Each window is judged once, beside up to half a window of the text before it,
so a closing "the tests pass" is judged with the run that showed it. A window
costs one request, and one more when the model finds something, to place it. A
window too long for a request even without the text before it is skipped, and
the report counts it.

## As an agent hook

Run `adhere hooks install` in a terminal. Choose a scope, then use Space to
select Claude Code, Codex, or both and Enter to install. Only `claude` and
`codex` found on `PATH` appear. Select none to cancel.

- **This project:** run from the project root. The command updates
  `.claude/settings.json` or `.codex/hooks.json`. You can commit these files.
  Project hooks run `adhere` by name. If the installer warns that the login
  shell can't find it, add its directory to the agent's `PATH`.
- **User-wide:** updates `~/.claude/settings.json` or `~/.codex/hooks.json`,
  respecting `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. Put transcript rules in
  `~/.config/adhere/rules/<id>/` (or `$XDG_CONFIG_HOME/adhere/rules/<id>/`)
  to check every project, including those with no config. Without a config,
  hooks also read `.adhere/rules/` at the session root, not nested projects.
  Hooks use the absolute path to the executable. Run `adhere hooks install`
  again if you move it or installed an older hook that required a config,
  then review the updated hooks in Codex.
  **This trusts executable TypeScript in future projects, even untrusted
  checkouts.** Use project scope if you don't trust every project you open.

Choose one scope per project. With both active, each tool call can be recorded
twice. A project rule wins over a personal rule with the same id. Install with
`adhere hooks install --both` to check both versions. Reinstalling updates
generated commands, preserving unrelated settings and custom flags. To remove
the hooks, delete the groups it added from the files it printed.

Start Claude Code in the project root. Codex uses the Git root, or the
session directory outside Git. Review and trust the hooks in Codex with
`/hooks`. With no transcript rules, the hook exits 0 without calling the model and records the raw turn locally (within `transcript.maxMb`).

The installer registers all applicable events below, including `SubagentStop`.
For a different set of events, use the manual examples below instead.

With `--hook`, adhere reads one hook event as JSON on stdin and prints the
answer Claude Code and Codex read:

| Event                               | What adhere does                                                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `UserPromptSubmit`                  | Starts a new turn, keeping the prompt as context. The prompt is never judged. Prints nothing.                                                                                                          |
| `PostToolUse`, `PostToolUseFailure` | Adds the tool call and its result to the turn, or, for a call that failed, its error. Each time that fills a window, judges it, and tells the agent what it found as context beside the tool's result. |
| `Stop`, `SubagentStop`              | Adds the agent's last message, and judges the rest of the turn. When it finds something, it blocks the stop, with the findings as the reason, so the agent goes on to fix them.                        |

- Only findings that would fail `adhere lint` reach the agent: errors, and
  warnings too with `--deny-warnings`.
- When the agent stops again after a block, adhere lets it stop without
  judging again.
- A stop with no prompt and no tool call before it is not judged: its turn
  holds nothing the agent did, only a last message. This passes over helper
  agents a harness runs for itself, and also a subagent that only answers in
  text.
- It exits 0 whatever it finds. When adhere itself fails, as on a missing API
  key, it exits 1, which does not block the agent: the turn goes on unchecked.
- A window the model could not judge is reported to you, not the agent.
- The prompt and each tool call's input and output are cut to a quarter of a
  window, keeping their start and end.
- Text the agent writes between tool calls never reaches a hook, so it is not
  judged.
- adhere takes the working directory as the project, for its `.adhere/` and
  for where it keeps the turn, so the hooks below run it from the project
  root.

Each check makes the agent wait for the model. A smaller `transcript.every` tells
the agent sooner, and costs more requests and more waiting.

### Claude Code

Add to `.claude/settings.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "cd \"$CLAUDE_PROJECT_DIR\" && adhere lint --type transcript --hook"
          }
        ]
      }
    ],
    "PostToolUse": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "cd \"$CLAUDE_PROJECT_DIR\" && adhere lint --type transcript --hook"
          }
        ]
      }
    ],
    "PostToolUseFailure": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "cd \"$CLAUDE_PROJECT_DIR\" && adhere lint --type transcript --hook"
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "cd \"$CLAUDE_PROJECT_DIR\" && adhere lint --type transcript --hook"
          }
        ]
      }
    ]
  }
}
```

Claude Code sends a tool call that fails, such as a test run that exits
non-zero, as `PostToolUseFailure` rather than `PostToolUse`; without that
entry, adhere never sees a failing run. Add a `SubagentStop` entry like `Stop`
to check subagents' turns as well.

### Codex

Add the same `hooks` object to `.codex/hooks.json`, with
`cd "$(git rev-parse --show-toplevel)"` in place of
`cd "$CLAUDE_PROJECT_DIR"`. Codex sends a command that fails as `PostToolUse`,
with its output, and skips the `PostToolUseFailure` entry. Codex runs a
project's hooks only once you trust the project and review the hooks in
`/hooks`.

## Privacy and history

A transcript holds whatever the agent read or ran, secrets included, and
adhere sends it to TypeSafe AI, or the [provider](/adhere/providers/) the config
names, as it sends code. Only install the hook where that is acceptable.

Kept transcripts live in your user data directory outside the repository, at
`$XDG_DATA_HOME/adhere/transcripts/<project>-<hash>/` (or
`~/.local/share/adhere/transcripts/`), created readable only by you (`0700`
folders, `0600` files). Active in-flight turns stay in the system temp
directory under `sessions/` until the turn ends. A transcript check writes
nothing in the repository unless the project opts into in-repo labeled excerpts.

- **Raw transcripts (`transcripts/`):** kept up to `transcript.maxMb` MiB (50 by
  default; `0` keeps none), pruning the oldest turns first. Even when a project
  has no transcript rules yet, `adhere lint --type transcript` and `--hook` exit
  0 without calling the model and record the raw turn locally.
- **Violations (`violations/`):** turns where a rule flagged a finding are kept
  separately and never pruned by `transcript.maxMb`.
- **Labeled excerpts (`excerpts/`):** excerpts you judge during
  `adhere rules create` are saved as expected violations or non-violations for
  future evals. They stay in the user folder by default; set
  `transcript.excerpts: "project"` to store them in `.adhere/excerpts/`.

To seed history from past sessions before a hook has run, import from known
local agent locations (Claude Code, Codex, and omp):

```sh
adhere transcripts import
adhere transcripts import --agent claude
```

The prompts in this history can also train a model to follow your rules:
see [Tune a model on your rules](/adhere/tune-a-model/).

## Settings

```ts
export default defineConfig({
  transcript: { every: 4_000, maxMb: 25, excerpts: "user" },
});
```

| Key                   | Default  | What it does                                                                                            |
| --------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `transcript.every`    | `8_000`  | Tokens of transcript per check, 1,000 to 16,000.                                                        |
| `transcript.maxMb`    | `50`     | Maximum size in MiB for kept raw transcripts (`0` keeps none). Violations are never pruned.             |
| `transcript.excerpts` | `"user"` | Where `adhere rules create` saves labeled eval excerpts: `"user"` or `"project"` (`.adhere/excerpts/`). |
