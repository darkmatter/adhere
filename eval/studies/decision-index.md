# Decision models above Jev on the Decision Index

**Question.** Jev is 23rd of the 34 decision models on Artificial Analysis's
Decision Index v2.1. Do the models above it judge and locate adhere's
findings better than Jev does?

**Setup.** 2026-12-16 and 17. Jev answered as jev-1.14.0, beside 13 of the 22
decision models above it, the ones that could be reached; the table under
"How each arm is asked" names the build of each that answered.

The [Decision Index](https://artificialanalysis.ai/evaluations/artificial-analysis-decision-index),
read on 2026-12-16, is a weighted average of six evaluations
([methodology](https://artificialanalysis.ai/methodology/decision-index)):

- AA-Paperclip, 30%: document decisions and extraction;
- EvalSafe-O\*NET-AA, 15%: judgements about workplace documents, based on
  TypeSafe's benchmark;
- AA-Omniscience-Decision, 15%: knowledge;
- HLE-MultiChoice, 15%: reasoning;
- AA-Symmetry, 15%: whether a decision holds when reworded;
- When2Call, 10%: tool calling.

None is about source code. Jev 1.14 scores 66.2. Among the 38 entries the
page can show, four of them language models, it is 5th on O\*NET, 22nd on
Omniscience and Symmetry, 25th on HLE, 26th on Paperclip, and 27th on
When2Call. The 22 decision models above it, and the arm that tested each:

| rank | model                  | host             | Decision Index | Paperclip | O*NET | When2Call | Omniscience | HLE  | Symmetry | $ per 1M tasks | ms per task | arm in this study                                                        |
| ---- | ---------------------- | ---------------- | -------------- | --------- | ----- | --------- | ----------- | ---- | -------- | -------------- | ----------- | ------------------------------------------------------------------------ |
| 1    | GLiDE v1.3             | Fastino          | 79.1           | 85.8      | 92.2  | 96.1      | 61.7        | 45.2 | 92.9     | 142            | 351         | not tested: Fastino; in no catalog we can reach                          |
| 2    | Gemini Decision 2      | Google AI Studio | 78.6           | 80.4      | 91.1  | 96.1      | 79.4        | 47.3 | 81.5     | 341            | 123         | gemini-decision-2                                                        |
| 3    | SubQ Snap 1.3          | Subquadratic     | 76.9           | 77.1      | 91.8  | 96.8      | 60.7        | 49.5 | 92.2     | 137            | 138         | not tested: Subquadratic; in no catalog we can reach                     |
| 4    | Drex Max v2            | Nace.AI          | 76.9           | 79.3      | 89.0  | 95.8      | 60.2        | 50.3 | 90.6     | 137            | 300         | drex-max-v2                                                              |
| 5    | d1.3-ultra             | Liquid AI        | 76.4           | 77.2      | 89.7  | 97.0      | 66.2        | 48.3 | 86.2     | 133            | 191         | d1.3-ultra                                                               |
| 6    | Bison 31B              | Base Labs        | 75.9           | 73.3      | 93.5  | 98.4      | 60.1        | 50.8 | 89.2     | 345            | 154         | bison-1                                                                  |
| 7    | Drex Max v1.2          | Nace.AI          | 75.1           | 78.1      | 87.9  | 94.7      | 60.3        | 50.6 | 82.7     | 137            | 360         | drex-max is one of v1.1 and v1.2; which is not stated                    |
| 8    | d1.2-ultra             | Liquid AI        | 74.8           | 75.8      | 89.5  | 96.5      | 60.8        | 46.4 | 86.3     | 133            | 218         | not tested: listed on OpenRouter, which answers 404 "No endpoints found" |
| 9    | Solon 1.0              | Sciforium        | 74.4           | 74.3      | 90.0  | 91.8      | 61.4        | 48.6 | 86.3     | 74             | 254         | not tested: Sciforium; in no catalog we can reach                        |
| 10   | Drex Max v1.1          | Nace.AI          | 72.6           | 72.8      | 88.3  | 95.3      | 60.3        | 46.6 | 79.8     | 103            | 283         | drex-max is one of v1.1 and v1.2; which is not stated                    |
| 11   | SubQ Snap 1.2          | Subquadratic     | 72.6           | 71.6      | 88.6  | 96.1      | 61.0        | 45.6 | 81.4     | 137            | 162         | not tested: Subquadratic; in no catalog we can reach                     |
| 12   | GLiDE v1.2             | Fastino          | 72.5           | 71.4      | 89.7  | 95.1      | 60.9        | 44.6 | 82.1     | 780            | 284         | not tested: Fastino; in no catalog we can reach                          |
| 13   | Mammoth 27B            | Base Labs        | 71.4           | 64.2      | 88.8  | 95.8      | 58.9        | 47.4 | 88.2     | 264            | 106         | mammoth-1                                                                |
| 14   | d1-ultra               | Liquid AI        | 70.6           | 64.7      | 88.1  | 93.8      | 64.4        | 47.4 | 78.7     | 133            | 301         | d1-ultra                                                                 |
| 15   | Decider v1.3           | Perplexity       | 70.4           | 68.7      | 89.1  | 94.6      | 58.9        | 42.9 | 77.9     | 68             | 289         | pplx-decider-v1.3                                                        |
| 16   | Decider v1.2           | Perplexity       | 69.8           | 67.3      | 88.4  | 90.0      | 60.1        | 44.4 | 77.6     | 68             | 229         | pplx-decider-v1.2                                                        |
| 17   | d1.2                   | Liquid AI        | 68.7           | 62.6      | 86.6  | 96.1      | 60.9        | 44.7 | 76.5     | 63             | 150         | d1.2                                                                     |
| 18   | SubQ Snap 1.1          | Subquadratic     | 67.9           | 63.3      | 86.2  | 95.3      | 59.9        | 42.8 | 73.7     | 137            | 144         | not tested: Subquadratic; in no catalog we can reach                     |
| 19   | Microsoft-Decision-1.1 | Microsoft Azure  | 67.8           | 58.7      | 88.8  | 95.1      | 60.5        | 46.1 | 75.7     | 140            | 123         | microsoft-decision-1.1                                                   |
| 20   | d1.1                   | Liquid AI        | 66.5           | 58.5      | 87.1  | 93.8      | 59.3        | 44.5 | 72.7     | 63             | 253         | not tested: listed on OpenRouter, which answers 404 "No endpoints found" |
| 21   | Elephant 9B            | Base Labs        | 66.4           | 52.4      | 87.4  | 95.5      | 56.0        | 45.8 | 84.9     | 92             | 79          | elephant-1                                                               |
| 22   | Nemotron 3.5 Decision  | DeepInfra        | 66.4           | 58.4      | 83.4  | 95.2      | 56.5        | 47.8 | 74.5     | 0              | 98          | nemotron-3.5-decision-8b                                                 |
| 23   | Jev 1.14               | TypeSafe         | 66.2           | 57.5      | 91.1  | 84.4      | 60.1        | 44.5 | 74.5     | 156            | 92          | jev                                                                      |

13 were tested. 9 were not: GLiDE v1.3 and v1.2, SubQ Snap 1.3, 1.2 and 1.1,
and Solon 1.0 are in no catalog that could be reached; d1.2-ultra and d1.1
are listed on OpenRouter, which answers 404 "No endpoints found"; and
OpenRouter serves one `nace-ai/drex-max`, which is Drex Max v1.1 or v1.2
without saying which, so one of those two is untested. The page's
language-model entries are not in this study.

### How each arm is asked

Every arm gets adhere's questions as adhere sends them: the file without its
comments but its `@adhere` notes, and every rule of the presets about it, one
request per file as a cold `adhere lint` would.

- **jev**: adhere's own provider, [`jev.ts`](../../src/providers/jev.ts),
  with the key `adhere login` saved, straight to TypeSafe's API.
- **The other 13**: one provider, in
  [`decision-index-arms.ts`](decision-index-arms.ts). It posts TypeSafe's
  System One request, as adhere builds it, to omp's auth gateway
  (`$OMP_AUTH_GATEWAY_URL/v1/systemone`), which passes it to OpenRouter's
  Decisions API under the arm's selector: `openrouter/` and the build's name
  without its date, and `:free` after it for `pplx-decider-v1.3`.

The gateway provider differs from how Jev is asked where the models' APIs
made it:

- **Ids.** Each question goes under its place in its call, `q0`, `q1`, and
  on. Gemini takes ids of letters, digits, `_` and `-`, and adhere's hold `/`
  and `:`.
- **Choices of one option.** A `choice` with one option, which adhere asks
  where a section holds one line of code, is answered with that option and
  not sent.
- **Calls.** Jev gets a file's questions in one request, split only past
  64,000 tokens. The gateway provider packs them into as few calls as hold
  them, sent together: each call is the file with the questions that fit
  beside it in three quarters of the model's context, by adhere's estimate of
  one token per three bytes. A call holds at most 64 questions, which is what
  Nemotron takes, 16 for the Drex models, and at most 512 options for
  Baseten's, a yes/no question counting 2 and a choice its options. So a
  model with a small context reads the file once per call.
- **Skipped files.** A file is skipped, as lint skips one over Jev's context,
  when a question has no room beside it in those three quarters, or when the
  model answers that the request is over its context.
- **Drex's part-read.** Drex refuses no request for its length. Each question
  reads at most about 10,240 tokens of the file, by Drex's own count; of a
  longer file it reads a part and scores it anyway, without saying so. Both
  Drex arms skip a file adhere estimates over 10,240 tokens. The estimate
  runs high, so they skip some files Drex would have read in full.
- **429s.** A call answered 429 is sent again every half second until 20
  seconds after its request began. Bison and Drex Max have at most 8 calls in
  flight, and Nemotron 1.

| arm                      | index rank | build that answered                       | context, tokens                            | limits                                                            |
| ------------------------ | ---------- | ----------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------- |
| jev                      | 23         | jev-1.14.0                                | 32,000 for a file and its longest question | adhere's own                                                      |
| gemini-decision-2        | 2          | google/gemini-decision-2-20261215         | 262,144                                    |                                                                   |
| drex-max-v2              | 4          | nace-ai/drex-max-v2-20261214              | 262,144                                    | 16 questions a call; files up to 10,240 tokens                    |
| drex-max                 | 7 or 10    | nace-ai/drex-max-20261016                 | 262,144                                    | 16 questions a call; files up to 10,240 tokens; 8 calls in flight |
| d1.3-ultra               | 5          | liquid/d1.3-ultra-20261130                | 65,536                                     |                                                                   |
| d1-ultra                 | 14         | liquid/d1-ultra-20261015                  | 32,768                                     |                                                                   |
| d1.2                     | 17         | liquid/d1.2-20261116                      | 65,536                                     |                                                                   |
| bison-1                  | 6          | baseten/bison-1-20261120                  | 135,168                                    | 512 options a call; 8 calls in flight                             |
| mammoth-1                | 13         | baseten/mammoth-1-20261021                | 16,384                                     | 512 options a call                                                |
| elephant-1               | 21         | baseten/elephant-1-20261021               | 16,384                                     | 512 options a call                                                |
| pplx-decider-v1.3        | 15         | perplexity/pplx-decider-v1.3-20261112     | 262,144                                    | OpenRouter's free route                                           |
| pplx-decider-v1.2        | 16         | perplexity/pplx-decider-v1.2-20261016     | 262,144                                    |                                                                   |
| microsoft-decision-1.1   | 19         | microsoft/microsoft-decision-1.1-20261117 | 32,768                                     |                                                                   |
| nemotron-3.5-decision-8b | 22         | nvidia/nemotron-3.5-decision-8b-20261208  | 131,072                                    | 1 call in flight                                                  |

What each model's API did when asked, on 2026-12-16 and 17, which is where
the limits come from:

| family                             | most questions a call                                                                                               | ids with `/` and `:`                                          | over-context reply                                                            | other                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gemini Decision 2                  | 200 taken                                                                                                           | refused: 400, ids must be `[A-Za-z0-9_-]`, 1 to 64 characters | 400 "input token count exceeds the maximum number of tokens allowed (262144)" |                                                                                                                                                                                                                                                                       |
| Drex Max v2, Drex Max              | 16; more is a 422                                                                                                   | taken                                                         | none: answers 200 at any size                                                 | each question reads at most about 10,240 tokens of state by Drex's own count; a longer state is read in part and scored anyway, so the arm skips a state adhere estimates over 10,240 tokens. `drex-max` answered 429 "Model busy, retry later" at 48 calls in flight |
| Liquid d1 family                   | 128                                                                                                                 | taken                                                         | 422 "over the model's input limit of 65536 tokens … or 250000 bytes of text"  |                                                                                                                                                                                                                                                                       |
| Baseten (Bison, Mammoth, Elephant) | 200 taken; 512 options a request, where a yes/no question counts 2 and a choice its options; 255 options a question | taken                                                         | 422 "exceeding max_len 16000" (Bison 131072)                                  | Bison answers 429 "Rate limit exceeded" to a quarter or more of calls whatever the load, with no header naming a limit; the arm resends                                                                                                                               |
| Perplexity Decider                 | 200 taken                                                                                                           | taken                                                         | 400 "exceeding maximum context length (262144)"                               |                                                                                                                                                                                                                                                                       |
| Microsoft-Decision-1.1             | 200 taken                                                                                                           | taken                                                         | 413 `question_context_limit`                                                  |                                                                                                                                                                                                                                                                       |
| Nemotron 3.5 Decision              | 64                                                                                                                  | taken                                                         | 400 "prompt tokens exceed max_num_batched_tokens=131072"                      | reads the state once per question: 29.8M input tokens on the four repos where the others read 4.3M to 5.7M. Answers one call after another; 429 "Model busy, retry later" under load                                                                                  |

### The two suites

- **adhere's eval** ([`decision-index.ts`](decision-index.ts)): the Effect
  preset's 16 rules on the 49 planted files and adhere's `src/` as it stood,
  64 files, scored against `labels.json`, as the rest of the eval is.
- **Four repos** ([`decision-index-repos.ts`](decision-index-repos.ts)): the
  25 rules of the typescript, react, and security presets on 313 files of
  dub, immich, hono, and excalidraw at the commits [`presets.md`](presets.md)
  names. Judging is scored against `presets-labels.json`,
  `providers-labels.json`, and `decision-index-labels.json`, which holds the
  findings only this study's models reported. Locating covers the 176 real
  findings whose lines `violations.json` marks, through adhere's own Jev
  service with each model as its config's provider, and is scored as
  [`pinpoint.md`](pinpoint.md) scores it.

One arm, into one file per suite, and then every arm's files as one report:

```sh
bun eval/studies/decision-index.ts eval-gemini-decision-2.json gemini-decision-2
bun eval/studies/decision-index-repos.ts repos-gemini-decision-2.json gemini-decision-2
bun eval/studies/decision-index.ts --rescore eval-*.json
bun eval/studies/decision-index-repos.ts --rescore repos-*.json
```

`jev` needs the key `adhere login` saved, or `TYPESAFE_API_KEY`; every other
arm needs `OMP_AUTH_GATEWAY_URL` and `OMP_AUTH_GATEWAY_TOKEN`. Each arm ran
alone, 8 files at a time, from one machine. The results are not committed.

Times are each file's judge request, with every attempt and the waits
between them, and for a gateway arm the wait for a place among its calls in
flight. Jev's are straight to TypeSafe; the others' pass through the gateway
and OpenRouter. Costs are of judging alone, each answered request's last
attempt: what each model's API said its calls cost, and for Jev its input
tokens at the $0.042 a million `src/pricing.ts` holds. OpenRouter's free
route reports no cost, so `pplx-decider-v1.3` has none.

## Results

Arms are in order of the result, Jev's row in bold. Index rank is the
model's place on the Decision Index.

### adhere's eval

49 planted files, and adhere's `src/` as it stood, 64 files: 145 labeled
pairs, 29 real, 71 false, and 45 debatable.

| arm                      | index rank | hard AUC | caught / wrong at 0.7 | at 0.8  | at 0.9 | planted AUC | breaks | src     | skipped | median / p95 ms | cost, $ |
| ------------------------ | ---------- | -------- | --------------------- | ------- | ------ | ----------- | ------ | ------- | ------- | --------------- | ------- |
| pplx-decider-v1.3        | 15         | 0.960    | 31 / 2                | 25 / 1  | 20 / 0 | 1.000       | 20/21  | 7/1024  | 0       | 418 / 815       | –       |
| gemini-decision-2        | 2          | 0.958    | 32 / 0                | 30 / 0  | 27 / 0 | 1.000       | 21/21  | 15/1024 | 0       | 375 / 641       | 0.0907  |
| d1.3-ultra               | 5          | 0.939    | 25 / 0                | 22 / 0  | 18 / 0 | 1.000       | 20/21  | 2/1024  | 0       | 381 / 625       | 0.0371  |
| d1-ultra                 | 14         | 0.935    | 24 / 0                | 23 / 0  | 16 / 0 | 1.000       | 20/21  | 3/1024  | 0       | 323 / 685       | 0.0378  |
| mammoth-1                | 13         | 0.919    | 30 / 4                | 26 / 1  | 23 / 0 | 0.997       | 20/21  | 12/960  | 4       | 500 / 985       | 0.0902  |
| pplx-decider-v1.2        | 16         | 0.919    | 25 / 0                | 24 / 0  | 22 / 0 | 1.000       | 21/21  | 4/1024  | 0       | 420 / 737       | 0.0170  |
| nemotron-3.5-decision-8b | 22         | 0.915    | 19 / 1                | 18 / 0  | 12 / 0 | 0.993       | 14/21  | 4/1024  | 0       | 2161 / 7972     | 0.1818  |
| drex-max-v2              | 4          | 0.908    | 25 / 0                | 23 / 0  | 20 / 0 | 1.000       | 21/21  | 3/960   | 4       | 654 / 1135      | 0.0467  |
| bison-1                  | 6          | 0.906    | 32 / 8                | 26 / 1  | 22 / 1 | 1.000       | 20/21  | 10/1024 | 0       | 5028 / 10436    | 0.0942  |
| **jev**                  | 23         | 0.905    | 35 / 6                | 25 / 2  | 17 / 0 | 1.000       | 19/21  | 9/1024  | 0       | 91 / 144        | 0.0367  |
| drex-max                 | 7 or 10    | 0.891    | 29 / 3                | 26 / 0  | 23 / 0 | 1.000       | 21/21  | 6/960   | 4       | 1295 / 2164     | 0.0522  |
| microsoft-decision-1.1   | 19         | 0.884    | 33 / 6                | 31 / 1  | 24 / 0 | 1.000       | 21/21  | 16/1024 | 0       | 279 / 515       | 0.0380  |
| d1.2                     | 17         | 0.838    | 16 / 0                | 10 / 0  | 7 / 0  | 0.995       | 10/21  | 0/1024  | 0       | 396 / 847       | 0.0177  |
| elephant-1               | 21         | 0.754    | 24 / 18               | 21 / 10 | 17 / 2 | 0.976       | 20/21  | 4/960   | 4       | 331 / 436       | 0.0316  |

Breaks counts the 21 planted violations above 0.8, and src the pairs of a
rule and a file of `src/` above it. No arm left a question unanswered, and no
request failed. Skipped counts files of `src/` over a model's context: the
four arms that skipped 4 are scored on the other 60, where Jev's hard AUC is
0.914 and it catches 25 with 1 wrong at 0.8.

### Four repos: judging

774 labeled findings over 313 files: 332 real, 381 false, and 61 debatable.
Real / false counts the labeled findings lint would report, with the share
real. AUC, judge, ranks the real findings above the false by the judge
question's score. AUC, as reported, scores a finding its rule's matchers
drop as 0, as lint would.

| arm                      | index rank | labeled findings answered | AUC, judge | AUC, as reported | real / false at 0.7 | at 0.8          | at 0.9         |
| ------------------------ | ---------- | ------------------------- | ---------- | ---------------- | ------------------- | --------------- | -------------- |
| gemini-decision-2        | 2          | 713 of 713                | 0.862      | 0.847            | 246 / 61 (80%)      | 222 / 45 (83%)  | 150 / 22 (87%) |
| pplx-decider-v1.3        | 15         | 713 of 713                | 0.838      | 0.860            | 235 / 63 (79%)      | 208 / 40 (84%)  | 155 / 18 (90%) |
| bison-1                  | 6          | 713 of 713                | 0.830      | 0.847            | 280 / 112 (71%)     | 257 / 78 (77%)  | 197 / 56 (78%) |
| drex-max                 | 7 or 10    | 682 of 713                | 0.826      | 0.818            | 167 / 34 (83%)      | 139 / 22 (86%)  | 105 / 13 (89%) |
| drex-max-v2              | 4          | 682 of 713                | 0.823      | 0.804            | 186 / 40 (82%)      | 165 / 30 (85%)  | 140 / 18 (89%) |
| pplx-decider-v1.2        | 16         | 713 of 713                | 0.808      | 0.803            | 214 / 54 (80%)      | 188 / 40 (82%)  | 143 / 18 (89%) |
| d1.3-ultra               | 5          | 713 of 713                | 0.804      | 0.775            | 137 / 27 (84%)      | 87 / 12 (88%)   | 49 / 4 (92%)   |
| d1-ultra                 | 14         | 713 of 713                | 0.795      | 0.723            | 115 / 22 (84%)      | 74 / 7 (91%)    | 39 / 5 (89%)   |
| mammoth-1                | 13         | 693 of 713                | 0.777      | 0.783            | 215 / 88 (71%)      | 185 / 71 (72%)  | 130 / 32 (80%) |
| microsoft-decision-1.1   | 19         | 713 of 713                | 0.769      | 0.766            | 251 / 121 (67%)     | 229 / 108 (68%) | 185 / 83 (69%) |
| **jev**                  | 23         | 713 of 713                | 0.766      | 0.761            | 185 / 80 (70%)      | 131 / 37 (78%)  | 52 / 5 (91%)   |
| nemotron-3.5-decision-8b | 22         | 713 of 713                | 0.718      | 0.670            | 52 / 12 (81%)       | 46 / 9 (84%)    | 37 / 6 (86%)   |
| d1.2                     | 17         | 713 of 713                | 0.706      | 0.625            | 45 / 18 (71%)       | 29 / 12 (71%)   | 11 / 1 (92%)   |
| elephant-1               | 21         | 693 of 713                | 0.705      | 0.683            | 95 / 39 (71%)       | 68 / 27 (72%)   | 25 / 7 (78%)   |

Every finding any arm reports at 0.8 is labeled. At 0.7 some are not: 28 of
Bison's, 16 of Microsoft's, 10 of Gemini's, 9 of Mammoth's, 7 of Decider
v1.3's, 5 of Jev's, and 3 or fewer of each other arm's.

On the findings the Drex arms answered, Jev's AUC is 0.773 and it reports
128 real to 37 false at 0.8. On those Mammoth and Elephant answered, 0.772
and 130 to 37.

### Four repos: what judging cost

The last three columns are worked out from the saved results: cost over
files answered, cost over input tokens, and each median over Jev's.

| arm                      | files answered | input tokens | cost  | cost per 1,000 files | $ per million input tokens | median / p95 ms | median, times Jev's |
| ------------------------ | -------------- | ------------ | ----- | -------------------- | -------------------------- | --------------- | ------------------- |
| gemini-decision-2        | 313 of 313     | 4,700,287    | $0.47 | $1.50                | $0.100                     | 459 / 807       | 3.9                 |
| pplx-decider-v1.3        | 313 of 313     | 4,319,710    | –     | –                    | –                          | 563 / 824       | 4.7                 |
| bison-1                  | 313 of 313     | 4,907,861    | $0.49 | $1.57                | $0.100                     | 8690 / 18386    | 73.0                |
| drex-max                 | 303 of 313     | 5,719,529    | $0.34 | $1.13                | $0.060                     | 3393 / 4641     | 28.5                |
| drex-max-v2              | 303 of 313     | 5,024,747    | $0.30 | $0.99                | $0.060                     | 1534 / 2401     | 12.9                |
| pplx-decider-v1.2        | 313 of 313     | 4,387,541    | $0.09 | $0.28                | $0.020                     | 567 / 792       | 4.8                 |
| d1.3-ultra               | 313 of 313     | 4,649,462    | $0.20 | $0.62                | $0.042                     | 577 / 1141      | 4.8                 |
| d1-ultra                 | 313 of 313     | 4,792,484    | $0.20 | $0.64                | $0.042                     | 484 / 928       | 4.1                 |
| mammoth-1                | 306 of 313     | 5,701,864    | $0.57 | $1.86                | $0.100                     | 586 / 1599      | 4.9                 |
| microsoft-decision-1.1   | 313 of 313     | 4,628,994    | $0.19 | $0.62                | $0.042                     | 370 / 495       | 3.1                 |
| **jev**                  | 313 of 313     | 4,770,102    | $0.20 | $0.64                | $0.042                     | 119 / 166       | 1.0                 |
| nemotron-3.5-decision-8b | 313 of 313     | 29,798,132   | $1.25 | $4.00                | $0.042                     | 6575 / 17980    | 55.3                |
| d1.2                     | 313 of 313     | 4,649,462    | $0.09 | $0.30                | $0.020                     | 421 / 658       | 3.5                 |
| elephant-1               | 306 of 313     | 5,701,864    | $0.20 | $0.65                | $0.035                     | 406 / 571       | 3.4                 |

### Four repos: locating

Of the findings each arm's locate request answered: whether the section it
shows, and the lines it underlines, hold the violation.

| arm                      | index rank | answered   | section holds the violation | lines hold the violation | lines underlined, median | skipped |
| ------------------------ | ---------- | ---------- | --------------------------- | ------------------------ | ------------------------ | ------- |
| gemini-decision-2        | 2          | 176 of 176 | 98%                         | 98%                      | 3                        | 0       |
| pplx-decider-v1.3        | 15         | 176 of 176 | 98%                         | 98%                      | 4                        | 0       |
| bison-1                  | 6          | 176 of 176 | 97%                         | 97%                      | 3                        | 0       |
| d1.3-ultra               | 5          | 176 of 176 | 97%                         | 96%                      | 3                        | 0       |
| d1-ultra                 | 14         | 176 of 176 | 97%                         | 96%                      | 4                        | 0       |
| pplx-decider-v1.2        | 16         | 176 of 176 | 97%                         | 96%                      | 4                        | 0       |
| d1.2                     | 17         | 176 of 176 | 97%                         | 95%                      | 5                        | 0       |
| mammoth-1                | 13         | 175 of 176 | 97%                         | 95%                      | 3                        | 1       |
| drex-max                 | 7 or 10    | 173 of 176 | 97%                         | 95%                      | 4                        | 3       |
| drex-max-v2              | 4          | 173 of 176 | 95%                         | 95%                      | 6                        | 3       |
| **jev**                  | 23         | 174 of 176 | 95%                         | 94%                      | 1                        | 2       |
| microsoft-decision-1.1   | 19         | 176 of 176 | 94%                         | 93%                      | 3                        | 0       |
| elephant-1               | 21         | 175 of 176 | 89%                         | 86%                      | 2                        | 1       |
| nemotron-3.5-decision-8b | 22         | 176 of 176 | 41%                         | 41%                      | 4                        | 0       |

Every arm chose a section for every finding it answered. The skipped are
files too long for the locate request.

### Skipped, failed, unanswered

No request failed in either suite, and no arm left out a question of a
request it answered. What was skipped was over a model's context:

| arms                  | adhere's eval, of 113 files | four repos, of 313 files | labeled findings in them, of 713 | locate requests, of 176 |
| --------------------- | --------------------------- | ------------------------ | -------------------------------- | ----------------------- |
| drex-max-v2, drex-max | 4                           | 10                       | 31: 15 real, 16 false            | 3                       |
| mammoth-1, elephant-1 | 4                           | 7                        | 20: 9 real, 11 false             | 1                       |
| jev                   | 0                           | 0                        | 0                                | 2                       |
| the other nine        | 0                           | 0                        | 0                                | 0                       |

The 4 on adhere's eval are the same files of `src/` for all four arms, and
hold 2 real, 2 false, and 4 debatable labeled pairs. Mammoth's and
Elephant's 7 are among Drex's 10. Neither suite holds a file over Jev's
context for judging, so what the larger contexts would add is not measured.

### What the new labels changed

Before this study the four repos had 653 labeled findings and adhere's eval
95 labeled pairs. The arms reported 121 findings at 0.8 without a label on
the four repos, and scored 50 pairs above 0.7 without one on adhere's eval.
All 171 were labeled: 57 real, 51 false, and 13 debatable findings, and 14
real, 21 false, and 15 debatable pairs. Each score before and after:

| arm                      | adhere's eval: hard AUC | caught / wrong at 0.8 | pairs above 0.7 without a label, before | four repos: AUC, judge | real / false at 0.8              | findings at 0.8 without a label, before |
| ------------------------ | ----------------------- | --------------------- | --------------------------------------- | ---------------------- | -------------------------------- | --------------------------------------- |
| gemini-decision-2        | 0.961 → 0.958           | 25 / 0 → 30 / 0       | 14                                      | 0.889 → 0.862          | 194 / 38 (84%) → 222 / 45 (83%)  | 36                                      |
| pplx-decider-v1.3        | 0.989 → 0.960           | 22 / 0 → 25 / 1       | 9                                       | 0.869 → 0.838          | 191 / 37 (84%) → 208 / 40 (84%)  | 21                                      |
| bison-1                  | 0.940 → 0.906           | 22 / 0 → 26 / 1       | 15                                      | 0.863 → 0.830          | 227 / 69 (77%) → 257 / 78 (77%)  | 49                                      |
| drex-max                 | 0.929 → 0.891           | 23 / 0 → 26 / 0       | 8                                       | 0.869 → 0.826          | 132 / 20 (87%) → 139 / 22 (86%)  | 10                                      |
| drex-max-v2              | 0.942 → 0.908           | 22 / 0 → 23 / 0       | 4                                       | 0.858 → 0.823          | 150 / 27 (85%) → 165 / 30 (85%)  | 20                                      |
| pplx-decider-v1.2        | 0.954 → 0.919           | 22 / 0 → 24 / 0       | 3                                       | 0.842 → 0.808          | 172 / 37 (82%) → 188 / 40 (82%)  | 21                                      |
| d1.3-ultra               | 0.966 → 0.939           | 20 / 0 → 22 / 0       | 4                                       | 0.837 → 0.804          | 86 / 12 (88%) → 87 / 12 (88%)    | 1                                       |
| d1-ultra                 | 0.951 → 0.935           | 21 / 0 → 23 / 0       | 3                                       | 0.831 → 0.795          | 74 / 7 (91%) → 74 / 7 (91%)      | 0                                       |
| mammoth-1                | 0.956 → 0.919           | 22 / 0 → 26 / 1       | 14                                      | 0.828 → 0.777          | 172 / 60 (74%) → 185 / 71 (72%)  | 27                                      |
| microsoft-decision-1.1   | 0.915 → 0.884           | 26 / 0 → 31 / 1       | 21                                      | 0.824 → 0.769          | 205 / 83 (71%) → 229 / 108 (68%) | 54                                      |
| **jev**                  | 0.955 → 0.905           | 22 / 0 → 25 / 2       | 15                                      | 0.808 → 0.766          | 130 / 37 (78%) → 131 / 37 (78%)  | 2                                       |
| nemotron-3.5-decision-8b | 0.949 → 0.915           | 16 / 0 → 18 / 0       | 3                                       | 0.759 → 0.718          | 46 / 9 (84%) → 46 / 9 (84%)      | 0                                       |
| d1.2                     | 0.881 → 0.838           | 10 / 0 → 10 / 0       | 0                                       | 0.746 → 0.706          | 29 / 6 (83%) → 29 / 12 (71%)     | 6                                       |
| elephant-1               | 0.827 → 0.754           | 21 / 7 → 21 / 10      | 10                                      | 0.736 → 0.705          | 65 / 22 (75%) → 68 / 27 (72%)    | 8                                       |

### Two runs of the same requests

Ten arms ran twice with the provider asking the same way, so their two runs
show how much each model's answers move between identical requests. Both
runs are scored with the current labels. An answer moved when its
probability differs at all.

| arm                    | adhere's eval: answers that moved | by at most | hard AUC, each run | four repos: answers that moved | by at most | AUC, judge, each run | real / false at 0.8, each run |
| ---------------------- | --------------------------------- | ---------- | ------------------ | ------------------------------ | ---------- | -------------------- | ----------------------------- |
| d1.2                   | 1,802 of 1,808                    | 0.27       | 0.843, 0.838       | 13,554 of 13,584               | 0.59       | 0.720, 0.706         | 20 / 10, 29 / 12              |
| **jev**                | 952 of 1,808                      | 0.16       | 0.909, 0.905       | 7,519 of 13,584                | 0.22       | 0.763, 0.766         | 136 / 39, 131 / 37            |
| mammoth-1              | 208 of 1,744                      | 0.07       | 0.919, 0.919       | 2,687 of 13,383                | 0.11       | 0.777, 0.777         | 185 / 71, 185 / 71            |
| pplx-decider-v1.3      | 32 of 1,808                       | 0.03       | 0.959, 0.960       | 0 of 13,584                    | –          | 0.838, 0.838         | 208 / 40, 208 / 40            |
| microsoft-decision-1.1 | 16 of 1,808                       | 0.14       | 0.884, 0.884       | 0 of 13,584                    | –          | 0.769, 0.769         | 229 / 108, 229 / 108          |
| pplx-decider-v1.2      | 0 of 1,808                        | –          | 0.919, 0.919       | 48 of 13,584                   | 0.25       | 0.808, 0.808         | 189 / 40, 188 / 40            |
| gemini-decision-2      | 0 of 1,808                        | –          | 0.958, 0.958       | 13 of 13,584                   | under 0.01 | 0.862, 0.862         | 222 / 45, 222 / 45            |
| d1.3-ultra             | 0 of 1,808                        | –          | 0.939, 0.939       | 0 of 13,584                    | –          | 0.804, 0.804         | 87 / 12, 87 / 12              |
| d1-ultra               | 0 of 1,808                        | –          | 0.935, 0.935       | 0 of 13,584                    | –          | 0.795, 0.795         | 74 / 7, 74 / 7                |
| elephant-1             | 0 of 1,744                        | –          | 0.754, 0.754       | 0 of 13,383                    | –          | 0.705, 0.705         | 68 / 27, 68 / 27              |

Gemini's 13 differ in the eighth decimal place. Decider v1.3's 32 are every
answer of 2 of the 113 requests, Microsoft's 16 every answer of one, and
Decider v1.2's 48 every answer of one of the 313. Jev's median move was 0.01
on both suites, and d1.2's the same. In locating, Jev chose another section
for 5 of 174 findings and d1.2 for 13 of 176; the other eight chose the same
sections. Bison, both Drex arms, and Nemotron have one run that counts.

### Each arm against Jev

Each arm's AUC less Jev's, on the pairs both answered, with a 95% interval:
the pairs resampled 2,000 times, real and false apart, and both arms scored
on each resample. It treats pairs as independent, which findings in one file
or of one rule are not, so it runs narrow. Arms are in the index's order.

| arm                      | index rank | adhere's eval: hard AUC, lead over Jev | four repos: AUC, judge, lead over Jev |
| ------------------------ | ---------- | -------------------------------------- | ------------------------------------- |
| gemini-decision-2        | 2          | +0.054 (+0.012 to +0.103)              | +0.096 (+0.068 to +0.124)             |
| drex-max-v2              | 4          | -0.006 (-0.036 to +0.023)              | +0.051 (+0.025 to +0.078)             |
| d1.3-ultra               | 5          | +0.035 (+0.004 to +0.072)              | +0.038 (+0.014 to +0.065)             |
| bison-1                  | 6          | +0.001 (-0.049 to +0.050)              | +0.065 (+0.041 to +0.088)             |
| drex-max                 | 7 or 10    | -0.024 (-0.064 to +0.018)              | +0.053 (+0.028 to +0.078)             |
| mammoth-1                | 13         | +0.005 (-0.036 to +0.051)              | +0.005 (-0.017 to +0.027)             |
| d1-ultra                 | 14         | +0.030 (-0.019 to +0.083)              | +0.029 (+0.004 to +0.056)             |
| pplx-decider-v1.3        | 15         | +0.055 (+0.013 to +0.102)              | +0.072 (+0.047 to +0.096)             |
| pplx-decider-v1.2        | 16         | +0.014 (-0.020 to +0.055)              | +0.042 (+0.016 to +0.070)             |
| d1.2                     | 17         | -0.067 (-0.128 to -0.012)              | -0.060 (-0.088 to -0.030)             |
| microsoft-decision-1.1   | 19         | -0.020 (-0.074 to +0.027)              | +0.003 (-0.023 to +0.029)             |
| elephant-1               | 21         | -0.160 (-0.249 to -0.075)              | -0.068 (-0.099 to -0.038)             |
| nemotron-3.5-decision-8b | 22         | +0.011 (-0.032 to +0.054)              | -0.048 (-0.078 to -0.019)             |

And where each arm's probabilities sit against Jev's: the lowest score each
would have to report, on the four repos, to report at most 37 false
findings, as Jev does at 0.8, and the real findings it reports there. Bison's
scores come in steps, and its next step down reports 38 false. Below 0.8 a
few findings have no label, at most 6 of an arm's here.

| arm                      | lowest score reported | real / false there |
| ------------------------ | --------------------- | ------------------ |
| pplx-decider-v1.3        | 0.81                  | 205 / 37           |
| gemini-decision-2        | 0.85                  | 193 / 37           |
| pplx-decider-v1.2        | 0.81                  | 185 / 37           |
| drex-max-v2              | 0.72                  | 181 / 37           |
| drex-max                 | 0.68                  | 173 / 37           |
| bison-1                  | 0.94                  | 156 / 31           |
| d1.3-ultra               | 0.66                  | 149 / 37           |
| mammoth-1                | 0.88                  | 143 / 37           |
| d1-ultra                 | 0.62                  | 140 / 37           |
| **jev**                  | 0.81                  | 131 / 37           |
| microsoft-decision-1.1   | 0.97                  | 127 / 37           |
| nemotron-3.5-decision-8b | 0.11                  | 94 / 37            |
| elephant-1               | 0.72                  | 93 / 37            |
| d1.2                     | 0.49                  | 82 / 36            |

## What we learned

- **The index's order carries over in part.** On the four repos 10 of the 13
  have a higher AUC than Jev's 0.766. Eight lead with their whole interval
  above zero: Gemini Decision 2, Decider v1.3, Bison, both Drex arms, Decider
  v1.2, d1.3-ultra, and d1-ultra, the last barely. Mammoth, at 0.005 on the
  files both answered, and Microsoft, at 0.003, cannot be told from Jev,
  whose own two runs differ by 0.003. Nemotron, d1.2, and Elephant trail it.
  On adhere's eval 9 of the 13 have a higher hard AUC in the table, but its
  143 scored pairs separate few: Gemini, Decider v1.3, and barely d1.3-ultra
  lead, d1.2 and Elephant trail, and the other eight cannot be told from
  Jev. Over the 14 arms, Spearman's rank correlation of the index score with
  AUC is 0.77 on the four repos and 0.51 on adhere's eval, whichever Drex Max
  `drex-max` is. Decider v1.3 is 15th on
  the index and first or second on both suites; Drex Max v2, 4th, and Bison,
  6th, are not ahead of Jev on adhere's eval.
- **Gemini Decision 2 and the two Deciders report more real findings than
  Jev at higher precision.** At 0.8 on the four repos Gemini reports 222
  real to 45 false (83%), Decider v1.3 208 to 40 (84%), and Decider v1.2 188
  to 40 (82%), against Jev's 131 to 37 (78%). The Drex arms do too on the
  files they read: Drex Max v2 165 to 30 (85%) and Drex Max 139 to 22 (86%),
  where Jev reports 128 to 37. Bison reports the most real, 257, at 77%. On
  adhere's eval at 0.8 Gemini catches 30 with none wrong and Microsoft 31
  with 1, against Jev's 25 with 2; the others are within the 1 or 2 that two
  runs of Jev differ by.
- **Jev is the fastest, by 3 to 73 times, and mid-priced.** Its median file
  on the four repos took 119 ms. Gemini's took 459 ms, the Deciders' 563 and
  567, Drex Max v2's 1,534, Drex Max's 3,393, and Bison's 8,690. Per 1,000
  files judged, Jev cost $0.64, Gemini $1.50, Decider v1.2 $0.28, Drex Max v2
  $0.99, and Drex Max $1.13. The others' times include two more hops than
  Jev's. The index lists Elephant at 79 ms a task, Nemotron at 98, and
  Mammoth at 106, beside Jev's 92; on adhere's requests their medians were
  406, 6,575, and 586 ms.
- **A threshold of 0.8 means something else to each model.** Between 0.7
  and 0.9 Jev's labeled findings on the four repos fall from 265 to 57, and
  d1.2's from 63 to 12. Microsoft's fall from 372 to 268, Drex Max v2's from
  226 to 158, and Bison's from 392 to 253. At 0.9 Microsoft reports 185 real
  to 83 false, about what Jev reports at 0.7, 185 to 80. To report Jev's 37
  false findings, Microsoft would cut at 0.97, Mammoth at 0.88, and Gemini at
  0.85; the Deciders at 0.81, as Jev; Drex Max v2 at 0.72, d1.3-ultra at
  0.66, d1.2 at 0.49, and Nemotron at 0.11. At that cut 9 of the 13 report
  more real findings than Jev's 131, Decider v1.3 the most, 205.
- **Every model but Nemotron and Elephant locates as well as Jev, with a
  longer underline.** The other eleven put the lines on the violation for
  93% to 98% of findings, to Jev's 94%; Jev's own two runs gave 93% and 94%.
  Jev underlines 1 line at the median, and they 3 to 6. Elephant is at 86%.
- **Nemotron does not locate with adhere's section question, and reads the
  file once per question.** It put 41% of the 176 findings in the section
  that holds the violation. It chose the first section for 119 of them,
  where the first section holds the violation in 38. Five of its misses,
  replayed six ways each, came back the same through the provider and
  straight from the model, so it is the model on adhere's question: the
  section choice offers bare keys with no text, and given each key its
  section's first line, outside what adhere sends, Nemotron chose right in
  three of the five. It read 29,798,132 input tokens on the four repos, where
  the others read 4.3 to 5.7 million, and cost $1.25 to Jev's $0.20.
- **Small contexts cost files, and tokens.** Mammoth and Elephant, at 16,384
  tokens, skipped 4 of the 64 files of `src/` and 7 of the 313 on the four
  repos, which hold 20 of the 713 labeled findings. The Drex arms, reading
  10,240 tokens of a file, skipped 4 and 10, which hold 31. The 32,768 of
  d1-ultra and Microsoft skipped none. Packing a file's questions into
  several calls sends the file again: Mammoth and Elephant read 5,701,864
  tokens for 306 files, where Gemini read 4,700,287 for 313.
- **Three routes limit their rate.** Bison answers 429 "Rate limit exceeded"
  to a quarter or more of its calls whatever the load, with no header naming
  a limit; sent again, every request was answered, at a median of 8.7 seconds
  a file. Drex Max answered 429 "Model busy" at 48 calls in flight. Nemotron
  answers one call after another, and 429 under load. OpenRouter's free
  routes share 1,000 requests a day across all free models, and a Nemotron
  run on its free route lost every request to that.
- **Jev is not the only model that varies.** [`providers.md`](providers.md)
  found that only Jev did: it changed 7,827 of 13,584 answers by at most
  0.17, and its AUC by 0.003. Here Jev changed 7,519 of 13,584 by at most
  0.22, and its AUC by 0.003. d1.2 changed 13,554 by up to 0.59, its AUC by
  0.014, and what it reports at 0.8 from 20 real and 10 false to 29 and 12.
  Mammoth changed 2,687 of 13,383 by up to 0.11, and its AUC not at all.
  d1.3-ultra, d1-ultra, and Elephant gave the same answers twice on both
  suites, and Gemini, both Deciders, and Microsoft but for a request or two.
- **The new labels lowered every arm's score and left their order.** On the
  four repos every AUC fell, by 0.027 for Gemini to 0.055 for Microsoft, and
  Jev's by 0.042, from 0.808 to 0.766. The order is the same but for Drex
  Max, from second to fourth, and Jev is 11th of 14 both times. On adhere's
  eval every hard AUC fell, by 0.003 for Gemini to 0.073 for Elephant, and
  Jev's by 0.050, which took it from 5th to 10th. Before the labels, 54 of
  Microsoft's findings at 0.8 had none, 49 of Bison's, 36 of Gemini's, and 2
  of Jev's. With them, d1.2's precision at 0.8 went from 83% to 71%,
  Microsoft's from 71% to 68%, and Mammoth's from 74% to 72%; Gemini's,
  Bison's, the Deciders', and Jev's held within a point.

## Not yet decided

- The 171 labels added for this study were drafted by agents that read each
  rule and the file, without being told which model flagged the pair or how
  strongly, and are not yet reviewed by a person.
- Each arm has one run that counts. Jev, d1.2, and Mammoth vary between
  runs, and Bison, the Drex arms, and Nemotron were not run twice the same
  way, so small differences among them are not settled.
- The rules and their wording were written and tuned against Jev's answers,
  so every other model is asked questions worded for Jev, at a threshold set
  for Jev.
- Nine models above Jev could not be reached, the index's first and third
  among them, and which Drex Max `drex-max` is, is not known.
- What locating costs is not recorded, nor what Decider v1.3 costs off the
  free route.

## Decided

adhere gains an `openrouter` provider, in `src/providers/openrouter.ts`,
which sends adhere's questions to OpenRouter's Decisions API, so a config
can name any of these models. It is tested with Gemini Decision 2 and
Decider v1.3, the two that did best here.
