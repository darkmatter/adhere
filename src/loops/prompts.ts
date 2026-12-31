import { sha256 } from "#services/AuditCache.ts";
import { listTranscriptHistory } from "#workflows/transcript-runs.ts";
import { Effect, Schema } from "effect";

/** One prompt a user sent a coding agent. `id` is 12 hex characters of the trimmed text's hash. */
export const Prompt = Schema.Struct({ id: Schema.String, text: Schema.String });
export interface Prompt extends Schema.Schema.Type<typeof Prompt> {}

/** What every answer is asked under, in training and after it: a one-shot answer has no tools. */
export const SYSTEM =
  "You are a coding assistant without tools or repository access. Answer with complete code in fenced code blocks that name their language.";

/** Shorter prompts, such as "yes" or "continue", ask for no code a rule could judge. */
export const MIN_PROMPT_LENGTH = 40;

/**
 * The prompts the project's transcript history at `store` keeps, each once,
 * trimmed, without those under `MIN_PROMPT_LENGTH` characters. A prompt the
 * history cut in the middle is kept with its cut mark.
 */
export const capturedPrompts = Effect.fn("loops.capturedPrompts")(function* (store: string) {
  const prompts = new Map<string, Prompt>();
  for (const kept of yield* listTranscriptHistory(store)) {
    const text = kept.prompt?.trim() ?? "";
    if (text.length < MIN_PROMPT_LENGTH) continue;
    const id = (yield* sha256(text)).slice(0, 12);
    prompts.set(id, { id, text });
  }
  return [...prompts.values()] as ReadonlyArray<Prompt>;
});

/**
 * The first `heldOut` prompts in id order are held out and the rest train.
 * An id is a hash of the text, so the order does not follow time or topic,
 * and the same prompts always split the same way.
 */
export const splitPrompts = (
  prompts: ReadonlyArray<Prompt>,
  heldOut: number,
): { readonly heldOut: ReadonlyArray<Prompt>; readonly train: ReadonlyArray<Prompt> } => {
  const ordered = prompts.toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { heldOut: ordered.slice(0, heldOut), train: ordered.slice(heldOut) };
};
