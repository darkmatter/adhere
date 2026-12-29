# testing/tests-swap-layers

A test that patches the module its code imports breaks the rule. The same test
with a layer in the client's place follows it, and so does a test that
provides one service with `Effect.provideService`, which patches nothing.

```ts breaks
import { assert, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { convert } from "../src/convert.ts";
import { Money } from "../src/Money.ts";

vi.mock("../src/rates-client.ts", () => ({
  latest: () => Effect.succeed([{ currency: "EUR", rate: 0.9 }]),
}));

it.effect("converts at the listed rate", () =>
  Effect.gen(function* () {
    const converted = yield* convert(Money.usd(10), "EUR");
    assert.deepStrictEqual(converted, Money.eur(9));
  }),
);
```

```ts follows
import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Money } from "../src/Money.ts";
import { Rates } from "../src/Rates.ts";
import { RatesClient } from "../src/RatesClient.ts";

const RatesTest = Rates.layer.pipe(
  Layer.provide(
    Layer.succeed(RatesClient, {
      latest: () => Effect.succeed([{ currency: "EUR", rate: 0.9 }]),
    }),
  ),
);

it.effect("converts at the listed rate", () =>
  Effect.gen(function* () {
    const rates = yield* Rates;
    const converted = yield* rates.convert(Money.usd(10), "EUR");
    assert.deepStrictEqual(converted, Money.eur(9));
  }).pipe(Effect.provide(RatesTest)),
);
```

```ts follows
import { assert, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { Mailer } from "../src/Mailer.ts";
import { sendReceipt } from "../src/receipts.ts";

it.effect("sends one receipt", () =>
  Effect.gen(function* () {
    const send = vi.fn(() => Effect.void);
    yield* sendReceipt("inv_1").pipe(Effect.provideService(Mailer, { send }));
    assert.strictEqual(send.mock.calls.length, 1);
  }),
);
```
