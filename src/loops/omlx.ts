/**
 * oMLX, a server for models on a Mac with Apple silicon, as the host of a
 * tuned model. It trains nothing: it serves models from disk, and a LoRA
 * adapter as a profile of its base model, named `<model>:<profile>`.
 */
import type { AnswersOf, AnswersRequest, Target } from "#loops/answers.ts";
import type { Prompt } from "#loops/prompts.ts";
import { LoopsUnavailable } from "#loops/unavailable.ts";
import { Credentials } from "#services/Credentials.ts";
import { Effect, Result, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

/** Two models one oMLX server serves, by the ids it lists them under. */
export const OmlxModels = Schema.TaggedStruct("omlx", {
  /** The server's OpenAI-compatible address, such as `http://127.0.0.1:8000/v1`. */
  url: Schema.String,
  base: Schema.String,
  tuned: Schema.String,
});
export interface OmlxModels extends Schema.Schema.Type<typeof OmlxModels> {}

const Listed = Schema.Struct({ data: Schema.Array(Schema.Struct({ id: Schema.String })) });
const Completed = Schema.Struct({
  // oMLX leaves `content` out of an empty answer, as when a model spent every token before it.
  choices: Schema.NonEmptyArray(
    Schema.Struct({ message: Schema.Struct({ content: Schema.optionalKey(Schema.String) }) }),
  ),
});
const Refused = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });

/** Requests in flight at once: what oMLX batches by default. A server refuses more than it can queue. */
const ASKED_AT_ONCE = 8;

const unavailable = (message: string) => LoopsUnavailable.make({ message });

/**
 * Sends one request and decodes what comes back. The body says whether it was
 * refused, not the status: after two seconds of work oMLX answers 200 and
 * keeps the connection open with spaces, so a later failure is an `error` in
 * the body of a 200.
 */
const send = Effect.fn("loops.omlx.send")(function* <A>(
  url: string,
  request: HttpClientRequest.HttpClientRequest,
  answered: Schema.Codec<A, unknown>,
) {
  // No failure yet: a server can be set to take requests without a key.
  const key = yield* Effect.result((yield* Credentials).key("omlx"));
  const { status, body } = yield* HttpClient.execute(
    Result.isSuccess(key) ? HttpClientRequest.bearerToken(request, key.success) : request,
  ).pipe(
    Effect.flatMap((response) =>
      response.text.pipe(Effect.map((body) => ({ status: response.status, body }))),
    ),
    Effect.mapError((problem) =>
      unavailable(
        `No answer from an oMLX server at ${url}: ${problem.message}. Start it with \`omlx start\`, or pass its address to \`adhere loops use --url\`.`,
      ),
    ),
  );
  if (status === 401) {
    if (Result.isFailure(key)) return yield* key.failure;
    return yield* unavailable(
      `The oMLX server at ${url} refused the API key. Run \`adhere login\` to save the right one, or set OMLX_API_KEY.`,
    );
  }
  const decoded = yield* Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.Union([answered, Refused])),
  )(body).pipe(
    Effect.mapError(() =>
      unavailable(
        `${url} answered HTTP ${status} with something oMLX does not send: ${body.trim().slice(0, 200)}. Its address ends in /v1.`,
      ),
    ),
  );
  if (Schema.is(Refused)(decoded)) {
    return yield* unavailable(`The oMLX server at ${url} refused: ${decoded.error.message}`);
  }
  return decoded;
});

/**
 * Fails unless the server lists each model. A server set to fall back to its
 * default model answers for one it does not have, and says nothing of it.
 */
export const requireServed = Effect.fn("loops.omlx.requireServed")(function* (
  url: string,
  models: ReadonlyArray<string>,
) {
  const { data } = yield* send(url, HttpClientRequest.get(`${url}/models`), Listed);
  const served = new Set(data.map(({ id }) => id));
  const missing = models.filter((model) => !served.has(model));
  if (missing.length > 0) {
    return yield* unavailable(
      `The oMLX server at ${url} does not serve ${missing.join(" or ")}. It serves: ${[...served].join(", ") || "no model"}.`,
    );
  }
});

/** One answer, sampled with the settings the server keeps for the model. */
const complete = Effect.fn("loops.omlx.complete")(function* (
  { url, ...models }: OmlxModels,
  { system, maxTokens }: AnswersRequest,
  target: Target,
  prompt: Prompt,
) {
  const { choices } = yield* send(
    url,
    HttpClientRequest.post(`${url}/chat/completions`).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        model: models[target],
        messages: [
          { role: "system", content: system },
          { role: "user", content: prompt.text },
        ],
        max_tokens: maxTokens,
        // Or oMLX offers the model the tools of the MCP servers it has.
        tool_choice: "none",
        // As Baseten samples: the tokens are for the answer.
        chat_template_kwargs: { enable_thinking: false },
      }),
    ),
    Completed,
  );
  return choices[0].message.content ?? "";
});

/** Answers with models an oMLX server serves. It bills nothing, so no spend limit refuses it. */
export const omlxAnswers: AnswersOf<OmlxModels, Credentials | HttpClient.HttpClient> = (
  models,
  request,
) =>
  Stream.unwrap(
    requireServed(
      models.url,
      request.targets.map((target) => models[target]),
    ).pipe(
      Effect.as(
        Stream.fromIterable(
          request.targets.flatMap((target) =>
            request.prompts.map((prompt) => ({ target, prompt })),
          ),
        ).pipe(
          Stream.mapEffect(({ target, prompt }) =>
            // Together, since oMLX batches them: they share the prompt it reads once.
            Effect.forEach(
              Array.from({ length: request.samples }, (_, index) => index),
              (index) =>
                complete(models, request, target, prompt).pipe(
                  Effect.map((text) => ({ target, promptId: prompt.id, index, text, spentUsd: 0 })),
                ),
              { concurrency: ASKED_AT_ONCE },
            ),
          ),
          Stream.flattenIterable,
        ),
      ),
    ),
  );
