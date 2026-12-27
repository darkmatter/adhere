---
description: A test of Effect code should replace what the code depends on by providing another layer, and should not replace it by patching a module or a global, as vi.mock, vi.stubGlobal, and an assignment to globalThis do.
tests: only
include: {"names": ["*.ts", "*.tsx", "*.mts", "*.cts"], "content": ["from\\s+[\"'](?:effect|@effect)[\"'/]"]}
---

A layer that stands in for a service is checked against the service's type. A
patched module is found by its path, so the test breaks when a file moves, and
goes on passing when the code it stands in for changes.

These do not break the rule:

- A service provided with `Effect.provideService` or `Layer.succeed`, which
  replaces a service and patches nothing.
- A mock function, such as `vi.fn()`, inside a layer or passed as an argument.
- A patch of a library or a global in the test of the one service that wraps
  it, since no layer stands between them.

## Should

```ts
const layerAnswering = (quotes: ReadonlyArray<Quote>) =>
  Rates.layer.pipe(
    Layer.provide(Layer.succeed(RatesClient, { latest: () => Effect.succeed(quotes) })),
  );

it.effect("converts at the listed rate", () =>
  Effect.gen(function* () {
    const rates = yield* Rates;
    const converted = yield* rates.convert(Money.usd(10), "EUR");
    assert.deepStrictEqual(converted, Money.eur(9));
  }).pipe(Effect.provide(layerAnswering([{ currency: "EUR", rate: 0.9 }]))),
);
```

## Should not

```ts
vi.mock("./rates-client.ts", () => ({
  latest: () => Effect.succeed([{ currency: "EUR", rate: 0.9 }]),
}));

it.effect("converts at the listed rate", () =>
  Effect.gen(function* () {
    const converted = yield* convert(Money.usd(10), "EUR");
    assert.deepStrictEqual(converted, Money.eur(9));
  }),
);
```
