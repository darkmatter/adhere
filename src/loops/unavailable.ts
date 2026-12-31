import { Schema } from "effect";

/**
 * An `adhere loops` command cannot do what was asked. The message says why
 * and, where there is one, what to do. Every cause is one of three kinds:
 *
 * - The command cannot begin here: the project has too few prompts or no
 *   tuned model, there is no terminal to confirm in, or a record adhere keeps
 *   cannot be read.
 * - The host cannot be asked: uv is missing for Baseten's script, no oMLX
 *   server answers, or the server does not serve the model.
 * - The host did not finish: it refused, failed, or was interrupted.
 */
export class LoopsUnavailable extends Schema.TaggedError<LoopsUnavailable>()("LoopsUnavailable", {
  message: Schema.String,
}) {}
