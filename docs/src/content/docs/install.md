---
title: "Install"
---

The standalone executable needs neither Node nor Bun and runs inside or outside
a repo. It does not include the TypeScript compiler, so use the
[npm package](#npm-package) for [type-aware audits](/adhere/state-hooks/#what-the-model-reads).

## Homebrew (macOS and Linux)

On arm64 or x64, add the tap from adhere's own repository, then install:

```sh
brew tap darkmatter/adhere https://github.com/darkmatter/adhere.git
brew install darkmatter/adhere/adhere
```

To update:

```sh
brew upgrade darkmatter/adhere/adhere
```

## Shell installer (macOS and Linux)

The [install script](https://github.com/darkmatter/adhere/blob/main/scripts/install.sh)
downloads your platform's executable from the
[latest release](https://github.com/darkmatter/adhere/releases/latest):

```sh
curl -fsSL https://github.com/darkmatter/adhere/raw/main/scripts/install.sh | sh
```

Run it again to update. It installs to `~/.local/bin`; add that directory to
your `PATH` if your shell can't find `adhere`.

To install a specific release instead of the latest, set `ADHERE_VERSION` to
its tag:

```sh
curl -fsSL https://github.com/darkmatter/adhere/raw/main/scripts/install.sh | ADHERE_VERSION=v0.27.0 sh
```

## Windows x64

Download `adhere-Windows-x86_64.exe` from the
[latest release](https://github.com/darkmatter/adhere/releases/latest).
To update, replace the executable with the new download.

## npm package

To pin adhere's version in a repo, so the team and CI run the same one, add it
as a dev dependency and run it from the package:

```sh
bun add -d @drkmttr/adhere
bun run adhere lint
```

With npm or pnpm, add it the same way and run `npm exec adhere` or
`pnpm exec adhere`. The package is `@drkmttr/adhere`: `adhere` on npm is an
unrelated package.

- By default, adhere sends each file it judges to TypeSafe AI's Jev at
  `api.typesafe.ai`, with what it [reads](/adhere/state-hooks/#what-the-model-reads)
  beside it, authenticated with a TypeSafe AI API key. A config can name
  [another model](/adhere/providers/) to ask instead.

## uv, for `adhere loops`

[`adhere loops`](/adhere/tune-a-model/) runs a Python script to train a model at
Baseten and to ask it, with [uv](https://docs.astral.sh/uv/) 0.6.8 or later,
which must be on your `PATH`. uv installs the script's Python and packages
itself. A [model on oMLX](/adhere/tuned-model-on-omlx/) does not need it, and no
other command does.

## Login

```sh
adhere login             # asks which key to add, then for the key, masking what you type
adhere login < key.txt   # saves a TypeSafe AI key read from stdin, without asking
adhere logout            # deletes a saved key, asking which when more than one is saved
```

- The key is saved to `~/.config/adhere/credentials.json`, or under
  `$XDG_CONFIG_HOME` when that is set, readable only by you. An OpenAI key
  and an OpenRouter key are saved beside the TypeSafe AI one, for a config
  whose provider is `openai()` or `openrouter()`; see
  [Providers](/adhere/providers/). A Baseten key and an oMLX key are saved
  there too, for `adhere loops` with a model
  [at Baseten](/adhere/tune-a-model/) or
  [on oMLX](/adhere/tuned-model-on-omlx/).
- An OpenAI, OpenRouter, Baseten or oMLX key is added at the `adhere login`
  prompt, or passed as `OPENAI_API_KEY`, `OPENROUTER_API_KEY`,
  `BASETEN_API_KEY` or `OMLX_API_KEY`.
  With several keys saved, `adhere logout` needs a terminal to ask which to
  delete: without one, it stops and deletes nothing.
- `TYPESAFE_API_KEY`, when set, takes precedence over the saved key, so CI can
  pass a key without a login. `OPENAI_API_KEY` does the same for the saved
  OpenAI key, `OPENROUTER_API_KEY` for the saved OpenRouter key,
  `BASETEN_API_KEY` for the saved Baseten key, and `OMLX_API_KEY` for the saved
  oMLX key.
- The key is read only when a request is about to be sent. A run that the
  cache answers in full needs no key and no network.
