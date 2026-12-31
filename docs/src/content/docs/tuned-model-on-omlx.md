---
title: "Run a tuned model on oMLX"
---

[oMLX](https://github.com/jundot/omlx) serves models on a Mac with Apple
silicon. `adhere loops use` tells adhere about two of them: a tuned model, and
the model it was tuned from. Then `adhere loops ask` and
`adhere loops compare` run on your oMLX server, as they do at Baseten for an
adapter from [`adhere loops train`](/adhere/tune-a-model/).

oMLX runs models and does not train them. `adhere loops train` trains at
Baseten, and adhere has no command that moves its adapter to your Mac. So
bring a tuned model that you already have, such as a LoRA adapter trained with
[mlx-lm](https://github.com/ml-explore/mlx-lm) or in PEFT format.

## Before you start

You need:

- **An oMLX server** that serves both models. It can run on this machine or on
  another one you can reach.
- **Prompts in the project's history**, at least one of 40 characters. See
  [Get prompts](/adhere/tune-a-model/#get-prompts).
- **The rule judge's key**, saved with
  [`adhere login`](/adhere/install/#login), and the project's rules.
- **The server's API key**, if it asks for one. Run `adhere login` and choose
  the oMLX key, or set `OMLX_API_KEY`.

You do not need a Baseten key or uv.

### Serve a LoRA adapter

oMLX serves an adapter as a profile of its base model, under an id of its own:

1. Put the adapter's folder, the one with `adapter_config.json`, in one of
   oMLX's model folders.
2. In the settings of the base model, choose the adapter and save the settings
   as a profile. oMLX lists only the adapters that fit the model.
3. In that profile, turn on **Expose as model**, and leave the base model
   itself without the adapter.

oMLX then lists the profile as `<model>:<profile>`, beside the model. To see
the ids your server lists:

```sh
curl -H "Authorization: Bearer $OMLX_API_KEY" http://127.0.0.1:8000/v1/models
```

A tuned model that is merged into its weights needs none of this: it is a model
like any other.

## Use it

```sh
adhere loops use --base Qwen3-8B-4bit --tuned Qwen3-8B-4bit:adhere
```

adhere checks that the server lists both ids and that the rule judge can score
an answer. It sends the server no prompt. It then records both models and the
prompts to compare them on, and prints the file they are in.

A project has one tuned model. `adhere loops use` replaces the one it had, and
so does `adhere loops train`. When `use` replaces another model it prints that
model's name, because the record no longer holds it.

| Flag           | Default                    | What it sets                                             |
| -------------- | -------------------------- | -------------------------------------------------------- |
| `--base`       |                            | The model before tuning, by the id the server lists.     |
| `--tuned`      |                            | The tuned model, by the id the server lists.             |
| `--url`        | `http://127.0.0.1:8000/v1` | The server's address, which ends in `/v1`.               |
| `--max-tokens` | `1024`                     | The most tokens one answer may have.                     |
| `--held-out`   | `30`                       | How many of the project's prompts to compare on.         |
| `--preset`     |                            | The [presets](/adhere/presets/) that score, with config. |
| `--type`       | `code`                     | How an answer is scored: `code` or `transcript`.         |

## Ask and compare

```sh
adhere loops ask "Write a retry helper"
adhere loops compare
```

Both work as [Ask the tuned model](/adhere/tune-a-model/#ask-the-tuned-model)
and [Compare with the untuned model](/adhere/tune-a-model/#compare-with-the-untuned-model)
describe, and the table reads the same way. What differs on oMLX:

- **It costs nothing to run the models.** The metered spend is 0, and
  `--max-usd` has nothing to limit. The rule judge still charges for every
  answer `compare` scores: 180 with the defaults.
- **The server's own settings sample the answers.** Temperature and the like
  come from the settings oMLX keeps for each model and profile. Keep them the
  same for both, or the table compares the settings too. adhere sets only the
  most tokens an answer may have, and turns thinking and tools off.
- **adhere cannot know what the model was trained on.** The held-out prompts of
  a model from `adhere loops train` were never trained on. Here they are 30
  prompts of your history, and the same ones each time. If the tuned model
  learned from them, it looks better than it is.

## What leaves your machine

- **Prompts go to the address in `--url`.** With the default that is this
  machine. With another address they leave it, unencrypted when the address
  starts with `http://`. `adhere loops use` prints how many `compare` will
  send, and where. Prompts can hold secrets.
- **Answers go to the rule judge**, as they do for a model at Baseten. With
  `--type transcript` the held-out prompts go there too. To keep everything on
  your Mac, name a local judge in the config: see
  [Providers](/adhere/providers/).

## When it fails

- **"does not serve"**: the server does not list that id. The message says what
  it does list. adhere checks this before every run, because an oMLX server can
  be set to answer for a model it does not have with its default model.
- **"No oMLX API key"** or **"refused the API key"**: save the server's key with
  `adhere login`, or set `OMLX_API_KEY`.
- **"something oMLX does not send"**: the address is probably missing its
  `/v1`.
- **"No answer from an oMLX server"**: nothing listens at that address. Start
  the server, or pass its port in `--url`.

When the server fails on one answer, `compare` stops and prints no table, since
totals over some of the answers would mislead.
