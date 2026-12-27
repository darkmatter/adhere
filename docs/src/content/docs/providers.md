---
title: "Providers"
---

adhere asks TypeSafe AI's Jev by default. A provider asks another decision model
instead. adhere exports one for each model
[the providers study](https://github.com/darkmatter/adhere/blob/main/eval/studies/providers.md) measured,
and one for the models on [OpenRouter](#openrouter):

```ts
import { defineConfig, openai } from "@drkmttr/adhere";

// Asks with OPENAI_API_KEY, or the key `adhere login` saved.
export default defineConfig({ provider: openai() });
```

| Provider     | Asks                                                            | Options                          |
| ------------ | --------------------------------------------------------------- | -------------------------------- |
| `jev`        | TypeSafe AI's Jev, `jev-latest` by default                      | `apiKey`, `model`                |
| `openai`     | OpenAI's `gpt-6-luna`, on its Decisions API                     | `apiKey`, `model`                |
| `cloudflare` | Cloudflare's `clef`, by default, or `clef-flash`, on Workers AI | `accountId`, `apiToken`, `model` |
| `openrouter` | The model `model` names, on OpenRouter's Decisions API          | `apiKey`, `model`                |

- Without an `apiKey`, `jev`, `openai`, and `openrouter` ask with the key from
  [Login](/adhere/install/#login). `adhere login` saves none for `cloudflare`:
  the config passes it its own.
- Each provider also takes `fetch`, the function that sends its requests.
- Clef cuts a request too long for it short rather than refuse it, so
  `cloudflare` skips a file whose request reaches clef's limit: 64,000 tokens,
  or 24,000 for clef-flash.

## OpenRouter

`openrouter` asks a decision model on
[OpenRouter's Decisions API](https://openrouter.ai/docs/guides/features/decisions).
It needs `model`, the model's OpenRouter slug:

```ts
import { defineConfig, openrouter } from "@drkmttr/adhere";

// Asks with OPENROUTER_API_KEY, or the key `adhere login` saved.
export default defineConfig({
  provider: openrouter({ model: "google/gemini-decision-2" }),
});
```

It is tested with the two models that judged adhere's findings best in
[the decision-index study](https://github.com/darkmatter/adhere/blob/main/eval/studies/decision-index.md),
both better than Jev:

| Model                      | Slug                                |
| -------------------------- | ----------------------------------- |
| Google's Gemini Decision 2 | `google/gemini-decision-2`          |
| Perplexity's Decider v1.3  | `perplexity/pplx-decider-v1.3:free` |

- OpenRouter serves Decider v1.3 on its free route alone. On 2026-12-17,
  `perplexity/pplx-decider-v1.3` had no endpoint, and
  `~perplexity/pplx-decider-latest`, which is paid, answered as Decider v1.2.
- OpenRouter [limits](https://openrouter.ai/docs/api_reference/limits) a slug
  ending in `:free`, counting every free model together: 20 requests a minute,
  and 1,000 a day, or 50 a day for an account that has bought fewer than 10
  credits. A lint run sends at least one request for each file it judges, and
  one or more for each file with a finding.
- Both models take 262,144 tokens, and `openrouter` skips a file whose request
  they refuse as longer.

Any other slug gets the same requests, and the two above are the ones to use.
On 2026-12-17 the study's eleven other models were each asked adhere's eval
through `openrouter`: 114 files, 16 questions to a request.

- Nine answered every request: `liquid/d1.3-ultra`, `liquid/d1-ultra`,
  `liquid/d1.2`, `baseten/bison-1`, `perplexity/pplx-decider-v1.2`,
  `microsoft/microsoft-decision-1.1`, `nvidia/nemotron-3.5-decision-8b`,
  `nace-ai/drex-max-v2`, and `nace-ai/drex-max`.
- `baseten/mammoth-1` and `baseten/elephant-1` each refused one file as over
  their 16,000 tokens, with a 422 that `openrouter` does not read as over the
  context. A lint run stops there, where it would skip the file.
- All but Decider v1.2, which took 257, take fewer questions in a request
  than the 1,000 `openrouter` splits at, and refuse more with a 422, which
  stops the run: the Drex models 16, Nemotron 64, Liquid's three 128,
  Microsoft's 255, and Baseten's three 512 options, a yes or no question
  counting two. A lint run with more rules than the eval's 16, or one
  locating a finding in a long file, sends more.
- The Drex models answer about a file over 10,240 tokens from a part of it,
  without saying so, as the study found.

<details>
<summary>Writing a provider</summary>

A provider is a model's name, and an `ask` that answers adhere's questions
about a state:

```ts
import { defineConfig, type Provider, RequestFailed } from "@drkmttr/adhere";

const mine: Provider = {
  model: "my-decision-model",
  ask: async (state, questions, { signal }) => {
    const response = await fetch("https://decisions.example.com/v1/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, questions }),
      signal,
    });
    if (!response.ok) {
      throw new RequestFailed(`My model answered HTTP ${response.status}`, response.status);
    }
    return { answers: await response.json() };
  },
};

export default defineConfig({ provider: mine });
```

- `state` is the file's code by section under `code`, beside what adhere read
  for it.
- Each question has an `id`, the `question` as adhere phrases it, and the
  `fields` it names in backticks, such as `rule`, `must`, and `never`. A
  `noul` asks whether something holds. A `choice` asks for the key of one of
  its `options`. Its `options` can hold just one entry.
- `ask` returns `{ answers }`: by id, a `noul`'s probability from 0 to 1, or a
  `choice`'s key. An id left out goes unanswered: its rule is not reported, and
  is asked again on the next run.
- A rejection stops the run, but for three errors adhere exports:
  `ContextOverflow` gets one retry without `references` when that map is
  present; if the request still overflows, the file is skipped.
  `RequestBlocked` reports it blocked, and `RequestFailed` is tried again, up
  to three times, when its `status` is 0, for no answer, or a 408, 429, or 5xx.
- adhere paces calls with `--rpm`, aborts `signal` after 30 seconds, and splits
  requests to fit Jev's 64,000 tokens. A model that takes less splits further
  in its `ask`.
- `model` replaces the config's `model`. The cache keeps answers by it, so a
  new model is asked again.
- A provider that sets `savedKey` to `"typesafe"`, `"openai"`, or
  `"openrouter"` gets that key as `apiKey`.
- The executable resolves no packages besides `@drkmttr/adhere`, so an `ask`
  uses `fetch` rather than an SDK.

</details>
