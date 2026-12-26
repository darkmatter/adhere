# services/operations-belong-to-services

Exported functions that each yield the database client break the rule. A
service whose layer takes the client once follows it, and so does a program
that puts services of the application together.

```ts breaks
import { Effect } from "effect";
import { SqlClient } from "effect/unstable/sql";
import { decodeInvoice, type InvoiceId } from "./Invoice.ts";

export const findInvoice = Effect.fn("findInvoice")(function* (id: InvoiceId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT * FROM invoices WHERE id = ${id}`;
  return yield* decodeInvoice(id, rows);
});

export const markPaid = Effect.fn("markPaid")(function* (id: InvoiceId) {
  const sql = yield* SqlClient.SqlClient;
  yield* findInvoice(id);
  yield* sql`UPDATE invoices SET paid = 1 WHERE id = ${id}`;
});
```

```ts follows
import { Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/unstable/sql";
import { decodeInvoice, type Invoice, type InvoiceId, type InvoiceNotFound } from "./Invoice.ts";

export class InvoiceStore extends Context.Service<
  InvoiceStore,
  { readonly find: (id: InvoiceId) => Effect.Effect<Invoice, InvoiceNotFound> }
>()("@app/InvoiceStore") {}

export const InvoiceStoreLive = Layer.effect(
  InvoiceStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return InvoiceStore.of({
      find: Effect.fn("InvoiceStore.find")(function* (id: InvoiceId) {
        const rows = yield* sql`SELECT * FROM invoices WHERE id = ${id}`;
        return yield* decodeInvoice(id, rows);
      }),
    });
  }),
);
```

```ts follows
import { Effect } from "effect";
import type { InvoiceId } from "./Invoice.ts";
import { InvoiceStore } from "./InvoiceStore.ts";
import { Mailer } from "./Mailer.ts";

export const sendReceipt = Effect.fn("sendReceipt")(function* (id: InvoiceId) {
  const invoices = yield* InvoiceStore;
  const mailer = yield* Mailer;
  const invoice = yield* invoices.find(id);
  yield* mailer.send({ to: invoice.email, subject: `Receipt ${invoice.number}` });
});
```
