import { SAVED_KEYS } from "#providers/provider.ts";
import { Config, Context, Effect, FileSystem, Layer, Option, Path, Redacted, Schema } from "effect";

/** No key to send, or the saved key cannot be read or written. */
export class CredentialsUnavailable extends Schema.TaggedError<CredentialsUnavailable>()(
  "CredentialsUnavailable",
  { message: Schema.String },
) {}

/** An API key is one word: a space or a second line is a bad paste. */
const ApiKey = Schema.String.pipe(Schema.check(Schema.isPattern(/^\S+$/)));

/**
 * Every key `adhere login` saves, in the order it offers them: those a
 * provider asks the rule judge with, then those `adhere loops` asks a model's
 * host with.
 */
export const KEY_NAMES = [...SAVED_KEYS, "baseten", "omlx"] as const;
export type KeyName = (typeof KEY_NAMES)[number];

/** What `adhere login` saves: each key once it was added. */
class SavedCredentials extends Schema.Class<SavedCredentials>("SavedCredentials")({
  apiKey: Schema.optionalKey(Schema.RedactedFromValue(ApiKey)),
  openaiApiKey: Schema.optionalKey(Schema.RedactedFromValue(ApiKey)),
  openrouterApiKey: Schema.optionalKey(Schema.RedactedFromValue(ApiKey)),
  basetenApiKey: Schema.optionalKey(Schema.RedactedFromValue(ApiKey)),
  omlxApiKey: Schema.optionalKey(Schema.RedactedFromValue(ApiKey)),
}) {}

const SavedCredentialsJson = Schema.fromJsonString(SavedCredentials);

/** The saved keys, by name. */
type Saved = Partial<Record<KeyName, Redacted.Redacted<string>>>;

/**
 * Each key: the variable that wins over the saved one, how `adhere login`
 * asks for it and names it, and what a run says when there is none, or when
 * the file holds none.
 */
export const KEYS = {
  typesafe: {
    variable: "TYPESAFE_API_KEY",
    label: "TypeSafe AI API key",
    said: "API key",
    missing: "No TypeSafe AI API key. Run `adhere login` to save one, or set TYPESAFE_API_KEY.",
    absent: (file: string) => `${file} holds no API key. Run \`adhere login\` to save one again.`,
  },
  openai: {
    variable: "OPENAI_API_KEY",
    label: "OpenAI API key",
    said: "OpenAI API key",
    missing: "No OpenAI API key. Run `adhere login` to save one, or set OPENAI_API_KEY.",
    absent: (file: string) => `${file} holds no OpenAI API key. Run \`adhere login\` to save one.`,
  },
  openrouter: {
    variable: "OPENROUTER_API_KEY",
    label: "OpenRouter API key",
    said: "OpenRouter API key",
    missing: "No OpenRouter API key. Run `adhere login` to save one, or set OPENROUTER_API_KEY.",
    absent: (file: string) =>
      `${file} holds no OpenRouter API key. Run \`adhere login\` to save one.`,
  },
  baseten: {
    variable: "BASETEN_API_KEY",
    label: "Baseten API key",
    said: "Baseten API key",
    missing: "No Baseten API key. Run `adhere login` to save one, or set BASETEN_API_KEY.",
    absent: (file: string) => `${file} holds no Baseten API key. Run \`adhere login\` to save one.`,
  },
  omlx: {
    variable: "OMLX_API_KEY",
    label: "oMLX API key",
    said: "oMLX API key",
    missing: "No oMLX API key. Run `adhere login` to save one, or set OMLX_API_KEY.",
    absent: (file: string) => `${file} holds no oMLX API key. Run \`adhere login\` to save one.`,
  },
} as const satisfies Record<KeyName, unknown>;

/** The API keys adhere asks with: where a request gets one, and where `adhere login` keeps them. */
export class Credentials extends Context.Service<
  Credentials,
  {
    /** `name`'s key: its variable, such as `TYPESAFE_API_KEY`, when set, otherwise the one `adhere login` saved. */
    readonly key: (
      name: KeyName,
    ) => Effect.Effect<Redacted.Redacted<string>, CredentialsUnavailable>;
    /** Where the saved keys live, whether or not there are any. */
    readonly file: Effect.Effect<string, CredentialsUnavailable>;
    /** Which keys are saved, by name, in the order of `KEY_NAMES`: none without a file. Never the keys themselves. */
    readonly saved: Effect.Effect<ReadonlyArray<KeyName>, CredentialsUnavailable>;
    /** Saves `name`'s key for later runs, beside the others, readable only by the user. */
    readonly save: (
      name: KeyName,
      apiKey: Redacted.Redacted<string>,
    ) => Effect.Effect<void, CredentialsUnavailable>;
    /** Deletes `name`'s saved key, and the file with no key left in it. False when there was none. */
    readonly remove: (name: KeyName) => Effect.Effect<boolean, CredentialsUnavailable>;
  }
>()("@drkmttr/adhere/services/Credentials") {}

const refused = (message: string) => CredentialsUnavailable.make({ message });

/** `$XDG_CONFIG_HOME/adhere`, or `~/.config/adhere` without it, on every platform: where adhere keeps a user's own files. */
export const adhereConfigDirectory = (path: Path.Path) =>
  Config.NonEmptyString("XDG_CONFIG_HOME").pipe(
    Config.orElse(() =>
      Config.NonEmptyString("HOME").pipe(
        Config.orElse(() => Config.NonEmptyString("USERPROFILE")),
        Config.map((home) => path.join(home, ".config")),
      ),
    ),
    Config.map((configHome) => path.join(configHome, "adhere")),
  );

/** `$XDG_DATA_HOME/adhere`, or `~/.local/share/adhere` without it, on every platform: where adhere keeps persistent user-local data such as transcript history. */
export const adhereDataDirectory = (path: Path.Path) =>
  Config.NonEmptyString("XDG_DATA_HOME").pipe(
    Config.orElse(() =>
      Config.NonEmptyString("HOME").pipe(
        Config.orElse(() => Config.NonEmptyString("USERPROFILE")),
        Config.map((home) => path.join(home, ".local", "share")),
      ),
    ),
    Config.map((dataHome) => path.join(dataHome, "adhere")),
  );

/**
 * The keys live in `$XDG_CONFIG_HOME/adhere/credentials.json`, or under
 * `~/.config` without it, on every platform. The file is written whole to a
 * temporary file created readable only by the user, then renamed over the
 * old one, so no reader sees half a key or a key with looser permissions.
 */
export const CredentialsLive = Layer.effect(Credentials)(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const file = adhereConfigDirectory(path).pipe(
      Config.map((directory) => path.join(directory, "credentials.json")),
      Effect.mapError(() =>
        refused("No home directory to keep the API key in: set HOME or XDG_CONFIG_HOME."),
      ),
    );

    /**
     * The keys the file holds, or nothing when there is no file. A file that
     * does not read as keys refuses, so nothing writes over what it holds.
     */
    const savedIn = Effect.fn("Credentials.savedIn")(function* (target: string) {
      const text = yield* Effect.gen(function* () {
        return (yield* fs.exists(target)) ? yield* fs.readFileString(target) : undefined;
      }).pipe(Effect.mapError((problem) => refused(`Cannot read ${target}: ${problem.message}`)));
      if (text === undefined) return undefined;
      const { apiKey, openaiApiKey, openrouterApiKey, basetenApiKey, omlxApiKey } =
        yield* Schema.decodeUnknownEffect(SavedCredentialsJson)(text).pipe(
          Effect.mapError(() =>
            refused(
              `${target} does not hold keys as \`adhere login\` saves them. Fix it, or delete it and run \`adhere login\` again.`,
            ),
          ),
        );
      return {
        ...(apiKey === undefined ? {} : { typesafe: apiKey }),
        ...(openaiApiKey === undefined ? {} : { openai: openaiApiKey }),
        ...(openrouterApiKey === undefined ? {} : { openrouter: openrouterApiKey }),
        ...(basetenApiKey === undefined ? {} : { baseten: basetenApiKey }),
        ...(omlxApiKey === undefined ? {} : { omlx: omlxApiKey }),
      } satisfies Saved;
    });

    /** Writes the keys whole, as the layer's comment says; the file goes when none is left. */
    const write = Effect.fn("Credentials.write")(function* (target: string, saved: Saved) {
      const temporary = `${target}.tmp`;
      const json = yield* Schema.encodeEffect(SavedCredentialsJson)(
        new SavedCredentials({
          ...(saved.typesafe === undefined ? {} : { apiKey: saved.typesafe }),
          ...(saved.openai === undefined ? {} : { openaiApiKey: saved.openai }),
          ...(saved.openrouter === undefined ? {} : { openrouterApiKey: saved.openrouter }),
          ...(saved.baseten === undefined ? {} : { basetenApiKey: saved.baseten }),
          ...(saved.omlx === undefined ? {} : { omlxApiKey: saved.omlx }),
        }),
      ).pipe(Effect.orDie);
      yield* Effect.gen(function* () {
        if (KEY_NAMES.every((name) => saved[name] === undefined)) {
          return yield* fs.remove(target, { force: true });
        }
        yield* fs.makeDirectory(path.dirname(target), { recursive: true, mode: 0o700 });
        // A mode applies only when a file is created: never reuse a leftover.
        yield* fs.remove(temporary, { force: true });
        yield* fs.writeFileString(temporary, `${json}\n`, { mode: 0o600 });
        yield* fs.rename(temporary, target);
      }).pipe(Effect.mapError((problem) => refused(`Cannot save ${target}: ${problem.message}`)));
    });

    // Read when a request needs the key, not before: a cached run needs none.
    const key = Effect.fn("Credentials.key")(function* (name: KeyName) {
      const { variable, missing, absent } = KEYS[name];
      const fromEnvironment = yield* Config.option(Config.Redacted(variable)).pipe(
        Effect.mapError((problem) => refused(`Cannot read ${variable}: ${problem.message}`)),
      );
      if (Option.isSome(fromEnvironment)) return fromEnvironment.value;
      const target = yield* file;
      const saved = yield* savedIn(target);
      if (saved === undefined) return yield* refused(missing);
      return saved[name] ?? (yield* refused(absent(target)));
    });

    const savedNames = Effect.gen(function* () {
      const held: Saved = (yield* savedIn(yield* file)) ?? {};
      return KEY_NAMES.filter((name) => held[name] !== undefined);
    });

    const save = Effect.fn("Credentials.save")(function* (
      name: KeyName,
      apiKey: Redacted.Redacted<string>,
    ) {
      yield* Schema.decodeUnknownEffect(ApiKey)(Redacted.value(apiKey)).pipe(
        Effect.mapError(() => refused("An API key is one word, with no spaces or line breaks.")),
      );
      const target = yield* file;
      yield* write(target, { ...(yield* savedIn(target)), [name]: apiKey });
    });

    const remove = Effect.fn("Credentials.remove")(function* (name: KeyName) {
      const target = yield* file;
      const rest: Saved = { ...(yield* savedIn(target)) };
      if (rest[name] === undefined) return false;
      delete rest[name];
      yield* write(target, rest);
      return true;
    });

    return Credentials.of({ key, file, saved: savedNames, save, remove });
  }),
);
