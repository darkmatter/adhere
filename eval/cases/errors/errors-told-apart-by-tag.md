# errors/errors-told-apart-by-tag

A chain of `instanceof` checks over typed errors breaks the rule, and so does
a check of a message's text. A record keyed by tag follows it, and so does an
`instanceof` check that turns an unknown cause into a typed error.

```ts breaks
import { HttpServerResponse } from "effect/unstable/http";
import { type BillingError, InvoiceNotFound, InvoiceSettled } from "./errors.ts";

export const toResponse = (error: BillingError) => {
  if (error instanceof InvoiceNotFound) return HttpServerResponse.text(error.message, { status: 404 });
  if (error instanceof InvoiceSettled) return HttpServerResponse.text(error.message, { status: 409 });
  return HttpServerResponse.text("unavailable", { status: 503 });
};
```

```ts breaks
import { Effect } from "effect";
import { Flags, type FlagsUnavailable } from "./Flags.ts";

const notBound = (error: FlagsUnavailable) => error.message === "no FLAGS binding here";

export const flags = Flags.binding.pipe(
  Effect.catchIf(notBound, () => Effect.succeed(null)),
);
```

```ts follows
import { HttpServerResponse } from "effect/unstable/http";
import type { BillingError } from "./errors.ts";

const STATUS: { readonly [Tag in BillingError["_tag"]]: number } = {
  InvoiceNotFound: 404,
  InvoiceSettled: 409,
  StoreUnavailable: 503,
};

export const toResponse = (error: BillingError) =>
  HttpServerResponse.text(error.message, { status: STATUS[error._tag] });
```

```ts follows
import { Effect, Schema } from "effect";
import { type Charge, stripe } from "./stripe.ts";

class ChargeFailed extends Schema.TaggedError<ChargeFailed>()("ChargeFailed", {
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

export const charge = (amount: number): Effect.Effect<Charge, ChargeFailed> =>
  Effect.tryPromise({
    try: () => stripe.charges.create({ amount, currency: "usd" }),
    catch: (cause) =>
      new ChargeFailed({ message: cause instanceof Error ? cause.message : "charge failed", cause }),
  });
```
