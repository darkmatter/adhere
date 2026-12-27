/**
 * OpenRouter's Decisions API, which passes a System One request to the model
 * a slug names. adhere's questions go as Jev's provider sends them, but for
 * three differences, each Google's Gemini Decision's: question keys of
 * letters, digits, `_` and `-`, where adhere's ids hold `/` and `:`, no
 * `choice` of fewer than two options, and at most 1,000 questions to a
 * request. So the questions go in chunks of 1,000, each under its place in
 * its chunk, and a choice of one option is answered by it, unasked. A
 * question a model refuses comes back with neither a probability nor a key,
 * and goes unanswered.
 *
 * It is tested with the two models that judged adhere's findings best in
 * the decision-index study, both better than Jev: google/gemini-decision-2
 * and perplexity/pplx-decider-v1.3:free. On 2026-12-17 both refused a request
 * too long for them with a 400 that names their limit, 262,144 tokens, which
 * skips the file. Decider took 1,024 questions in a request. adhere's own
 * requests pass 1,000 only at their worst: locating the findings of rules a
 * few characters long, in a file of over a hundred sections of two short
 * lines each.
 */
import { decoded, failed, post } from "#providers/post.ts";
import { ContextOverflow, type Provider, withoutSingleChoices } from "#providers/provider.ts";
import { answersOf, requestOf, SystemOneAnswered } from "#providers/systemOne.ts";
import { Schema } from "effect";

const DECISIONS = "https://openrouter.ai/api/v1/decisions";
const QUESTIONS_PER_REQUEST = 1_000;

const Answer = Schema.fromJsonString(SystemOneAnswered);

/**
 * What a 400 says of a request over the model's context: Gemini's "The input
 * token count exceeds the maximum number of tokens allowed (262144)", and
 * Decider's "exceeding maximum context length (262144)". Another 400, such as
 * one for a question the model does not take, is a failure.
 */
const OVER_CONTEXT = /exceed(s|ing) (the )?maximum (number of tokens|context length)/;

/** What `openrouter` takes: the key and the model to ask with it, and what sends the requests. */
export interface OpenRouterOptions {
  /** An OpenRouter API key. Defaults to `OPENROUTER_API_KEY`, or the key `adhere login` saved. */
  readonly apiKey?: string;
  /** The model to ask, by its OpenRouter slug, such as "google/gemini-decision-2". */
  readonly model: string;
  /** What sends the requests. Defaults to `fetch`. */
  readonly fetch?: typeof globalThis.fetch;
}

/** A provider that asks the decision model `model` names on OpenRouter. */
export const openrouter = ({ apiKey, model, fetch }: OpenRouterOptions): Provider => ({
  model,
  ...(apiKey === undefined ? { savedKey: "openrouter" as const } : {}),
  ask: async (state, questions, { apiKey: saved, signal }) => {
    const key = apiKey ?? saved;
    if (key === undefined) throw new Error(`No OpenRouter API key to ask ${model} with`);
    const { answers, asked } = withoutSingleChoices(questions);
    const chunks = Array.from({ length: Math.ceil(asked.length / QUESTIONS_PER_REQUEST) }, (_, n) =>
      asked.slice(n * QUESTIONS_PER_REQUEST, (n + 1) * QUESTIONS_PER_REQUEST),
    );
    const ran = await Promise.all(
      chunks.map(async (chunk) => {
        const { response, text } = await post(
          "OpenRouter",
          DECISIONS,
          { Authorization: `Bearer ${key}` },
          requestOf(
            model,
            state,
            chunk.map((question, place) => ({ ...question, id: `q${place}` })),
          ),
          signal,
          fetch,
        );
        if (response.status === 400 && OVER_CONTEXT.test(text)) {
          throw new ContextOverflow(`The request is over ${model}'s context`);
        }
        if (!response.ok) throw failed("OpenRouter", response, text);
        return { chunk, answered: decoded("OpenRouter", Answer, text) };
      }),
    );
    for (const { chunk, answered } of ran) {
      const byPlace = answersOf(answered.answers);
      chunk.forEach((question, place) => {
        const answer = byPlace[`q${place}`];
        if (answer !== undefined) answers[question.id] = answer;
      });
    }
    return {
      answers,
      inputTokens: ran.reduce((sum, { answered }) => sum + (answered.usage?.input_tokens ?? 0), 0),
      model: ran[0]?.answered.model,
    };
  },
});
