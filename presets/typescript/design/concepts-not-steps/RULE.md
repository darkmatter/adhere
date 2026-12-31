---
description: A module should define one concept, a type and operations that take and return that type or other modules' types so that any flow can compose them, and should not hold one step of a particular flow, which its own code shows by taking a context object named for or imported from that flow, returning that context with fields added, or calling the flow's next step itself.
level: warning
include: {"names": ["*.ts", "*.tsx", "*.mts", "*.cts"]}
---

A step works only where one flow calls it, so a second flow that needs the
same work has to copy it or reach into the first flow's files. The rule judges
what a file holds, not its name or its directory, and only what the file
itself shows. Who imports a module and how callers use its results are not
in the file, so a function is a step only when its own parameters, return
value, or calls show the coupling to one flow. When they do not, the rule
does not apply.

These are not steps: a workflow that composes concept modules into one
complete operation, an entry point such as a route handler or a CLI command, a
React component, and a parameter typed as another module's concept. Returning
a type the module defines is not by itself a sign of a step, even when a flow
passes the result straight to another operation, but it does not cancel a
sign the function shows, such as a parameter of a flow's context type.

## Should

```ts
// order.ts: a type and the operations on it, usable from any flow.
export interface Order {
  readonly lines: ReadonlyArray<Line>;
  readonly percentOff: number;
}

export const fromCart = (cart: Cart): Order => ({ lines: cart.items, percentOff: 0 });

export const applyCoupon = (order: Order, coupon: Coupon): Order => ({
  ...order,
  percentOff: coupon.percentOff,
});

export const total = (order: Order): number =>
  order.lines.reduce((sum, line) => sum + line.price * line.quantity, 0) *
  (1 - order.percentOff / 100);

// checkout.ts: one complete operation that composes the modules.
export const checkout = async (cart: Cart, coupon: Coupon, card: Card) => {
  const order = Order.applyCoupon(Order.fromCart(cart), coupon);
  const charge = await Payment.charge(card, Order.total(order));
  return Receipt.send(order, charge);
};
```

## Should not

```ts
// checkout/charge.ts: the charge part of checking out a cart.
import type { CheckoutContext } from "../checkout";
import { sendReceiptStep } from "./receipt";

export const chargeStep = async (ctx: CheckoutContext) => {
  const amount = ctx.subtotal * (1 - ctx.coupon.percentOff / 100);
  const charge = await ctx.gateway.charge(ctx.card, amount);
  return sendReceiptStep({ ...ctx, charge });
};
```
