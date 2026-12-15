# adhere's eval

The eval measures how well adhere's request to Jev tells code that breaks a
rule from code that follows it, so that a change to the request, a preset, or
the rule format is judged by numbers rather than by feel. Each change to how
adhere asks Jev since 0.6 was decided here; `studies/` has the write-ups.

## What it runs

- **Rules:** the Effect preset, `presets/effect/`.
- **Planted files:** `cases/` has one Markdown file per preset rule. Each fence
  tagged `ts breaks` is a file written to break that rule, and each tagged
  `ts follows` is one written to follow it, including cases the rule itself
  exempts. 21 break a rule and 28 follow one.
- **Real code:** every `.ts` file of adhere's own `src/`.
- **Arms:** each arm is a way of building adhere's request. Every arm asks
  every rule of every file, one request per file, as a cold `adhere lint`
  would.

`harness.ts` runs the arms and prints the report. `judge.ts` is the standing
comparison: 0.4's request, which put every rule in the shared state, adhere's
questions without their criteria, and adhere's questions as it sends them. A
study in `studies/` is a script that hands the harness its own arms.

## Reading the report

Most pairs of a rule and a file are easy: the rule does not apply, and every
arm answers near 0. The report is about the rest.

- **Planted AUC** and **rules separated** use only each planted file's own
  rule: how often a violation outscores a compliant file, and for how many
  rules every violation outscores every compliant file. Every arm tried so far
  scores near 1 here, so these no longer tell arms apart.
- **Labeled pairs** are what does. `labels.json` holds pairs of a rule and a
  file, other than a planted file and its own rule, that some arm flagged above
  0.7, each judged by hand with a note saying why:
  - `real`: the file breaks the rule;
  - `false`: it does not, or the rule does not apply;
  - `debatable`: reasonable reviewers would disagree. These count toward
    neither side.
- **Caught** is planted violations plus pairs labeled real that score above a
  threshold. **Wrong** is planted compliant files plus pairs labeled false
  that do. adhere's default threshold is 0.8.
- **Hard AUC** is how often a caught-kind pair outscores a wrong-kind pair,
  over all of them: the ranking where it matters.
- **Unanswered**, **skipped**, and **failed** count what an arm did not
  answer: questions left out of a request it answered; requests over its
  model's context, for which lint would skip the file; and requests its
  provider refused for another reason, in a study that leaves those out
  rather than stop. A skipped or failed request's pairs are not scored for
  that arm.
- **Cost** is dollars for an arm's answered requests, each one's last
  attempt: Jev's input tokens at its list price, or what a study's provider
  says each request cost, and `–` when it says none.

Comparing two arms at one threshold favors the one whose probabilities run
lower or higher to suit that threshold. Compare caught at an equal number
wrong, or hard AUC.

**Noise.** Jev is steady but not deterministic. Between two identical runs the
median probability moved 0.01, the 95th percentile 0.05, and 18 of 6,006
answers crossed 0.7. Hard AUC moved by about 0.005, and caught and wrong by 1
or 2. Smaller differences than that are noise.

**Labels on `src/`** were judged against adhere's source as it stood; when a
file changes, its labels may go stale. The report ends with the pairs that
have no label: per arm, how many it scores above each threshold and how many
above 0.7 no other arm does, and then every pair above 0.7: judge it, add it
to `labels.json`, and rescore.

## Running it

Needs a TypeSafe AI API key, as `adhere lint` does: the one `adhere login`
saved, or `TYPESAFE_API_KEY`.

```sh
bun eval/judge.ts results.json                   # the standing comparison
bun eval/studies/<name>.ts results.json          # a study
bun eval/judge.ts --rescore results.json…        # report saved runs again, with the current labels
```

The path is optional; with it, every probability and each request's token
usage is written there. Each arm is 69 requests: a few cents. `--rescore`
takes one or more such files, each holding some of the arms, and reports the
arms in them as one run. It sends nothing, so labeling new pairs and
re-reporting is free.

To add a study, write `studies/<name>.ts` that calls `runStudy` from
`harness.ts` with its arms, and `studies/<name>.md` with the question, the
arms' exact wording, the results, and what was decided.

## Other repos

`repos/` shows what `adhere lint` reports when run on other codebases, one
directory per repo and one file per rule.

- [agents](repos/agents/README.md): 28 verified false positives across seven
  Effect rules in adhere 0.25.0; 18 concerned dependency wiring.
- [alchemy](repos/alchemy/README.md): 3,083 findings from 45 rules of adhere
  0.9.5's `effect` and `alchemy` presets, on alchemy-run/alchemy at `8a284d0`.

## Studies

All on jev-1.13.0 but the last two, on jev-1.14.0. The Effect preset's are scored against `labels.json` as
committed; the one on alchemy against the verdicts it lists, checked against
AWS; the typescript, react, and security presets' against
`studies/presets-labels.json`, 424 findings on dub, immich, hono, and
excalidraw labeled by hand, 40 of them for the details study, and
`studies/violations.json`, the lines each real one's violation is on. Those
read the repos from `~/.agents/repos/<owner>/<repo>`, or `$ADHERE_EVAL_REPOS`,
at the commits `studies/presets.md` names, and take the key from
`TYPESAFE_API_KEY` alone.

| Study                                                         | Question                                                                                                                                                     | Finding                                                                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Where the rule goes](studies/question-shape.md)              | Rules in the shared state, or each in its own question; with criteria or without                                                                             | Each in its own question, with criteria that only mark the rule's scope. Probabilities ran higher, so the default threshold went from 0.7 to 0.8.                                                    |
| [Words for a rule's examples](studies/rule-vocabulary.md)     | `reference` and `avoid`, or `must` and `never`, or `should` and `should not`; with a bad example or without                                                  | A bad example helped every wording. The must/never sentence read examples too literally.                                                                                                             |
| [Must and never in the description](studies/must-never.md)    | With the preset's descriptions saying must and never too, which sentence should Jev read?                                                                    | Rewording the descriptions, with a bad example per rule, was the largest gain of any study. 0.6's sentence still beats the must/never one.                                                           |
| [How many examples](studies/example-count.md)                 | One example of each kind, or three; or only one kind                                                                                                         | One of each. Both kinds matter; more of one kind alone made it worse.                                                                                                                                |
| [Tokens and context](studies/tokens.md)                       | How Jev counts tokens, and what it does past its context                                                                                                     | 3.2 bytes a token for numbered TypeScript. A request past the context is a 400.                                                                                                                      |
| [Comments](studies/comments.md)                               | With the file's comments taken out, or kept                                                                                                                  | On the Effect preset, no change: the same ranking, and more flags on other rules' questions.                                                                                                         |
| [Idempotent deletes on alchemy](studies/idempotent-delete.md) | alchemy's idempotent-delete rule scoped to a provider's delete handler, and without the file's comments                                                      | Scoping dropped every finding outside providers. Without comments, Jev flagged all 9 real deletes, 8 hidden by wrong comments, at about the same share of flags real.                                |
| [The new presets on four repos](studies/presets.md)           | How often a finding from typescript, react, and security is real, and whether the misses follow patterns                                                     | 73% real above 0.8. The misses there mostly repeat within a rule; excludeIf matchers scored real and false findings alike, so they thinned both.                                                     |
| [Sufficiency](studies/sufficiency.md)                         | Whether asking if the file shows enough to decide tells real findings from false                                                                             | No better than a higher threshold as a filter. Asked directly, as a warning below 0.6 it marks one finding in ten, most of them false.                                                               |
| [Sections](studies/sections.md)                               | The file as numbered lines, or as sections of whole statements, keyed, marked, or in an array                                                                | The same judgment every way. Keyed sections locate as well as lines, in one request, with options that need no text; an array's index is off by one.                                                 |
| [Lines within a section](studies/pinpoint.md)                 | Once in a section, can Jev name the lines: by tenths, choices, halving, or a noul per line                                                                   | A noul per line spans the violation; a choice names its first line; tenths miss a third of the time; halving adds requests for nothing.                                                              |
| [Details](studies/details.md)                                 | Prose after a rule's description: why it holds, where it does not apply, or its matchers' words                                                              | All three ranked findings 0.12 better; at 0.8, precision went from 79% to 92% with as many real findings. Matchers did more as the rule's words.                                                     |
| [Decision models beside Jev](studies/providers.md)            | gpt-6-luna, clef, and clef-flash asked adhere's questions through providers, on adhere's eval and four repos                                                 | Jev ranked best on adhere's eval and located best; gpt-6-luna tied it on the four repos, its probabilities higher; clef was the most precise and 18 times slower; clef-flash missed most violations. |
| [Domain scope](studies/domain-scope.md)                       | The Effect preset's data and service rules scoped to domain types, on agents                                                                                 | False findings fell from 108 to 19, real ones from 24 to 19. A payload exemption needed a sentence keeping domain references in scope.                                                               |
| [Native context on Alchemy](studies/alchemy-context.md)       | Filtered symbols and flat, described declaration excerpts versus code alone on 51 known cases                                                                | One run: code-only and symbols caught 9/9 real cases with 30 false flags; references caught 8/9 with 30 false flags, using 2.36 times baseline input. No overflows exercised fallback.               |
| [Transcript wording](studies/transcript.md)                   | A coding agent's turn under `code` in sections, as lint sends a file, or under `transcript` in entries split at blank lines, asked about in words for a turn | Within the margin: over three runs, caught − wrong 11.67 for code and 12.00 for transcript. Lint sends a turn the way it sends a file.                                                               |
| [The Decision Index's models](studies/decision-index.md)      | 13 of the 22 decision models above Jev on Artificial Analysis's Decision Index, asked adhere's questions on adhere's eval and four repos                     | Gemini Decision 2 and Decider v1.3 did best on both suites; on the four repos 8 of the 13 ranked findings better than Jev. Jev was 3 to 73 times faster. adhere gains an `openrouter` provider.      |
