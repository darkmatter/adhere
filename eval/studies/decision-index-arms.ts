/**
 * The decision-index study's arms: Jev, beside the decision models OpenRouter
 * lists, reached through the omp auth gateway. Every arm asks adhere's
 * questions as adhere sends them. `decision-index.ts` and
 * `decision-index-repos.ts` run the arms `chosen` gives them.
 *
 * Importing this asks nothing and reads no environment variable. An arm reads
 * its own when it is chosen:
 *
 * - `jev`: none here. The harness asks Jev with adhere's saved key, or
 *   `TYPESAFE_API_KEY`.
 * - Every other arm: `OMP_AUTH_GATEWAY_URL` and `OMP_AUTH_GATEWAY_TOKEN`.
 *
 * The gateway's provider answers, beside what adhere reads, the US dollars
 * its request cost: the harness's `Costed`.
 */
import { isNote, withoutComments } from "#comments.ts";
import { decoded, failed, post } from "#providers/post.ts";
import {
  ContextOverflow,
  type Provider,
  type Question,
  withoutSingleChoices,
} from "#providers/provider.ts";
import {
  answersOf,
  requestOf,
  SystemOneAnswered,
  systemOneQuestionOf,
} from "#providers/systemOne.ts";
import { judgeBody, tokensOf } from "#services/Jev.ts";
import { Schema } from "effect";
import { setTimeout as sleep } from "node:timers/promises";
import type { Arm, Ask, Costed } from "../harness.ts";

/** As `adhere lint` asks: without the file's comments, but its `@adhere` notes. */
const asSent: Ask = (model, lines, rules) =>
  judgeBody(model, withoutComments(lines, isNote), rules);

/** An environment variable an arm needs, read when the arm is chosen: a run of other arms does without it. */
const env = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
};

/**
 * How each model said, on 2026-12-16, that a request was over its context,
 * with a 400 or a 422: Gemini "exceeds the maximum number of tokens", Liquid
 * "over the model's input limit", Baseten "exceeding max_len", Perplexity
 * "exceeding maximum context length", and Nemotron "exceed
 * max_num_batched_tokens". Microsoft says it by a 413 alone. Drex refuses no
 * request for its length, as `ARMS` says.
 */
const OVER_CONTEXT = /input limit|exceed\w* (the )?max/i;

/**
 * The questions a gateway call holds at most: Nemotron's API takes no more.
 * Liquid's takes 128, and the others took 200. Drex's takes 16, which its
 * arms say.
 */
const QUESTIONS_PER_CALL = 64;

/**
 * How long after an `ask` began its calls are sent again when a model answers
 * 429, and the pause before each. Baseten's and Drex's 429 names no limit and
 * no time to wait, and comes some two seconds after the call.
 *
 * The window bounds when the last resend starts, one pause after its end at
 * the latest, which leaves that resend about ten of the 30 seconds adhere
 * gives an attempt. It does not bound when the `ask` ends: a send takes what
 * the model takes, and a call waiting its turn under `inFlight` is first sent
 * whenever that comes. When an `ask` runs past the 30 seconds, or its last
 * resend is answered 429 too, adhere sends the whole `ask` again, up to three
 * times. In the study's run on the four repos, 2 of Bison's 313 requests took
 * over 30 seconds in all, the longest 40.7.
 */
const RETRY_FOR = 20_000;
const RETRY_PAUSE = 500;

/** What a gateway model takes, where that is less than the others take. */
interface Limits {
  /** The questions one call holds. */
  readonly questions?: number;
  /** The options one call holds, a `noul` counting two and a `choice` its own. */
  readonly options?: number;
  /** The calls in flight at once, over every `ask` of the arm. */
  readonly inFlight?: number;
  /**
   * The tokens of state each question reads. Of a longer state the model
   * reads a part, without saying so, so the arm skips the file.
   */
  readonly state?: number;
}

/** Runs each task it is given once fewer than `limit` of them are running, in the order they came. */
const limited = (limit: number) => {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <A>(task: () => Promise<A>): Promise<A> => {
    // A task that ends hands its place to the one waiting longest, so no newcomer takes it first.
    if (running < limit) {
      running += 1;
    } else {
      const { promise, resolve } = Promise.withResolvers<void>();
      waiting.push(resolve);
      await promise;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next === undefined) running -= 1;
      else next();
    }
  };
};

/** System One's answers as the gateway gives them: with what the call cost, unless the model is free. */
const GatewayAnswered = Schema.fromJsonString(
  Schema.Struct({
    ...SystemOneAnswered.fields,
    usage: Schema.optionalKey(
      Schema.Struct({ input_tokens: Schema.Finite, cost: Schema.optionalKey(Schema.Finite) }),
    ),
  }),
);

/**
 * A decision model behind the omp auth gateway, which takes System One as Jev
 * does and passes it to the model `selector` names. `context` is the tokens
 * the model takes, and `limits` what else it takes less of than the others.
 *
 * The questions go in as few calls as hold them, sent together: each call the
 * state with the questions that fit beside it in three quarters of the
 * context, by `tokensOf`. That estimate ran high for these models on
 * TypeScript, which they read at 3.4 to 3.6 bytes a token; the quarter is for
 * text that packs more tokens into its bytes, for what a model wraps around
 * each question, and for limits under a page's context, as Baseten's 16,000
 * of 16,384. A question with no room beside the state is over the context
 * before anything is sent. The questions go under their places in a call:
 * Gemini takes ids of letters, digits, `_` and `-`, where adhere's hold `/`
 * and `:`. A choice of one option is answered by it, unasked.
 *
 * A call a model answers 429 is sent again, for `RETRY_FOR` after its `ask`
 * began: the harness asks about eight files at once, and adhere's own three
 * retries of the whole `ask` lost a quarter of Bison's requests.
 */
const gateway = (
  selector: string,
  context: number,
  {
    questions: perCall = QUESTIONS_PER_CALL,
    options: optionsPerCall = Infinity,
    inFlight = Infinity,
    state: stateRead = Infinity,
  }: Limits = {},
): Provider => {
  const url = `${env("OMP_AUTH_GATEWAY_URL")}/v1/systemone`;
  const token = env("OMP_AUTH_GATEWAY_TOKEN");
  const flown = limited(inFlight);
  return {
    model: selector,
    ask: async (state, questions, { signal }): Promise<Costed> => {
      const until = performance.now() + RETRY_FOR;
      const overflow = () => new ContextOverflow(`The request is over ${selector}'s context`);
      // `tokensOf` runs high, so a state that passes is one the model reads in full.
      if (tokensOf(state) > stateRead) throw overflow();
      const { answers, asked } = withoutSingleChoices(questions);
      const room = Math.floor(context * 0.75) - tokensOf(state);
      const calls: Array<{ readonly questions: Array<Question>; tokens: number; options: number }> =
        [];
      for (const question of asked) {
        const tokens = tokensOf(systemOneQuestionOf(question));
        if (tokens > room) throw overflow();
        const options = question.type === "choice" ? Object.keys(question.options).length : 2;
        const last = calls.at(-1);
        if (
          last !== undefined &&
          last.questions.length < perCall &&
          last.tokens + tokens <= room &&
          last.options + options <= optionsPerCall
        ) {
          last.questions.push(question);
          last.tokens += tokens;
          last.options += options;
        } else {
          calls.push({ questions: [question], tokens, options });
        }
      }
      const sent = await Promise.all(
        calls.map((call) =>
          flown(async () => {
            const once = () =>
              post(
                selector,
                url,
                { Authorization: `Bearer ${token}` },
                requestOf(
                  selector,
                  state,
                  call.questions.map((question, place) => ({ ...question, id: `q${place}` })),
                ),
                signal,
              );
            let answered = await once();
            while (answered.response.status === 429 && performance.now() < until) {
              await sleep(RETRY_PAUSE, undefined, { signal });
              answered = await once();
            }
            const { response, text } = answered;
            // Other statuses that happen to hold the words, such as a timeout's, are failures.
            if (
              response.status === 413 ||
              ([400, 422].includes(response.status) && OVER_CONTEXT.test(text))
            ) {
              throw overflow();
            }
            if (!response.ok) throw failed(selector, response, text);
            return { questions: call.questions, reply: decoded(selector, GatewayAnswered, text) };
          }),
        ),
      );
      for (const { questions: called, reply } of sent) {
        const answered = answersOf(reply.answers);
        called.forEach((question, place) => {
          const answer = answered[`q${place}`];
          if (answer !== undefined) answers[question.id] = answer;
        });
      }
      const costs = sent.flatMap(({ reply }) =>
        reply.usage?.cost === undefined ? [] : [reply.usage.cost],
      );
      return {
        answers,
        inputTokens: sent.reduce((sum, { reply }) => sum + (reply.usage?.input_tokens ?? 0), 0),
        model: sent[0]?.reply.model,
        // A free model's replies give no cost, and then this gives none: the harness sums what it is told.
        cost: costs.length === 0 ? undefined : costs.reduce((sum, cost) => sum + cost, 0),
      };
    },
  };
};

/**
 * The arms, in the order the report lists them: each its name, and what
 * builds its provider once the arm is chosen. `jev` has none: the harness
 * asks Jev with adhere's saved key. A gateway model is beside the context its
 * page gives, and what else it takes less of, as measured on 2026-12-16.
 *
 * - Drex's API takes 16 questions in one call. Drex refuses no request for
 *   its length: of a state over 10,240 tokens by its own count, each question
 *   reads a part, and the reply counts what the call's questions read
 *   between them, so it does not tell. Both models read a 35,117-byte state
 *   in full, which Drex Max v2 counted as 10,603 tokens with four short
 *   questions, and a 35,659-byte one in part. They read TypeScript at 3.3 to
 *   4 bytes a token, so the arms skip some states Drex would read in full.
 * - Baseten's models take 512 options in one request, and refuse more.
 * - Bison answers 429 to a quarter of its calls whatever is sent, one small
 *   call every four seconds too, and to more the more are in flight: of 40
 *   calls, to 12 with one in flight and to 26 with eight, which still got
 *   the most answered, 1.5 a second.
 * - Drex Max answered every call with up to 32 in flight, slower from 16 on,
 *   and 429 to 12 of 96 with 48.
 * - Nemotron's paid route reads the state once for each question, and
 *   answers one call after another, some 100,000 tokens a second on
 *   2026-12-17: 40 questions about a 300-line file were 130,000 tokens and
 *   1.1 seconds, and 48 about a 1,133-line one 637,000 and 7.5. Of eight of
 *   the first sent together, the last came back after 8 to 9 seconds whether
 *   eight, four, two or one were in flight. So one is in flight at a time:
 *   more would only wait at the model, which answers 429 when busy. The free
 *   route shares 1,000 requests a day with every free model, fewer than the
 *   study sends.
 */
const ARMS: ReadonlyArray<readonly [name: string, provider?: () => Provider]> = [
  ["jev"],
  ["gemini-decision-2", () => gateway("openrouter/google/gemini-decision-2", 262_144)],
  [
    "drex-max-v2",
    () => gateway("openrouter/nace-ai/drex-max-v2", 262_144, { questions: 16, state: 10_240 }),
  ],
  [
    "drex-max",
    () =>
      gateway("openrouter/nace-ai/drex-max", 262_144, {
        questions: 16,
        state: 10_240,
        inFlight: 8,
      }),
  ],
  ["d1.3-ultra", () => gateway("openrouter/liquid/d1.3-ultra", 65_536)],
  ["d1-ultra", () => gateway("openrouter/liquid/d1-ultra", 32_768)],
  ["d1.2", () => gateway("openrouter/liquid/d1.2", 65_536)],
  ["bison-1", () => gateway("openrouter/baseten/bison-1", 135_168, { options: 512, inFlight: 8 })],
  ["mammoth-1", () => gateway("openrouter/baseten/mammoth-1", 16_384, { options: 512 })],
  ["elephant-1", () => gateway("openrouter/baseten/elephant-1", 16_384, { options: 512 })],
  ["pplx-decider-v1.3", () => gateway("openrouter/perplexity/pplx-decider-v1.3:free", 262_144)],
  ["pplx-decider-v1.2", () => gateway("openrouter/perplexity/pplx-decider-v1.2", 262_144)],
  ["microsoft-decision-1.1", () => gateway("openrouter/microsoft/microsoft-decision-1.1", 32_768)],
  [
    "nemotron-3.5-decision-8b",
    () => gateway("openrouter/nvidia/nemotron-3.5-decision-8b", 131_072, { inFlight: 1 }),
  ],
];

/**
 * The arms `names` name, in the table's order, or every arm when it names
 * none. A name that is no arm's is an error that lists the arms, and so is an
 * environment variable a chosen arm needs and does not find.
 */
export const chosen = (names: ReadonlyArray<string>): ReadonlyArray<Arm> => {
  const unknown = names.filter((name) => !ARMS.some(([arm]) => arm === name));
  if (unknown.length > 0) {
    throw new Error(
      `No arm named ${unknown.join(", ")}: the arms are ${ARMS.map(([arm]) => arm).join(", ")}`,
    );
  }
  return ARMS.filter(([name]) => names.length === 0 || names.includes(name)).map(
    ([name, provider]): Arm =>
      provider === undefined ? [name, asSent] : [name, asSent, provider()],
  );
};
