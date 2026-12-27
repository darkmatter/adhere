# basics/repeat-with-a-schedule

A loop that sleeps between checks until a deadline breaks the rule. The same
wait as a repeated effect with a schedule follows it, and so does a loop over
the pages of an API, which waits for nothing.

```ts breaks
import { Clock, Effect } from "effect";
import { Jobs, type JobId } from "./Jobs.ts";

export const settled = Effect.fnUntraced(function* (job: JobId, seconds: number) {
  const jobs = yield* Jobs;
  const until = (yield* Clock.currentTimeMillis) + seconds * 1_000;
  let status = yield* jobs.status(job);
  while (status.isRunning && (yield* Clock.currentTimeMillis) < until) {
    yield* Effect.sleep("1 second");
    status = yield* jobs.status(job);
  }
  return status;
});
```

```ts follows
import { type Duration, Effect, Schedule } from "effect";
import { Jobs, type JobId } from "./Jobs.ts";

export const settled = Effect.fnUntraced(function* (job: JobId, wait: Duration.Input) {
  const jobs = yield* Jobs;
  return yield* jobs.status(job).pipe(
    Effect.repeat({
      while: ({ isRunning }) => isRunning,
      schedule: Schedule.spaced("1 second").pipe(Schedule.upTo({ duration: wait })),
    }),
  );
});
```

```ts follows
import { Effect } from "effect";
import { Invoices, type Invoice } from "./Invoices.ts";

export const allInvoices = Effect.fnUntraced(function* () {
  const invoices = yield* Invoices;
  const found: Array<Invoice> = [];
  let cursor: string | undefined;
  do {
    const page = yield* invoices.page(cursor);
    found.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return found;
});
```
