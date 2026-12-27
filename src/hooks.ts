import { Config, Console, Effect, FileSystem, Option, Path, Schema } from "effect";

const agents = {
  claude: { directory: ".claude", variable: "CLAUDE_CONFIG_DIR", file: "settings.json" },
  codex: { directory: ".codex", variable: "CODEX_HOME", file: "hooks.json" },
};

type Agent = keyof typeof agents;
type Scope = "project" | { readonly user: ReadonlyArray<string> };

// Validate without decoding away unrelated settings, matcher fields or other handler types.
const isSettings = Schema.is(
  Schema.Struct({
    hooks: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        Schema.Array(
          Schema.Struct({
            matcher: Schema.optionalKey(Schema.String),
            hooks: Schema.mutable(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
          }),
        ),
      ),
    ),
  }),
);

class HooksUnavailable extends Schema.TaggedError<HooksUnavailable>()("HooksUnavailable", {
  message: Schema.String,
}) {}

const args = "lint --type transcript --hook";
// Recognize older unmarked installs; their filenames are fixed, not the current config search path.
const legacyGuard =
  "[ -f .adhere/config.ts ] || [ -f adhere.config.ts ] || [ -f .adhere.config.ts ] || exit 0; ";

const updatedSettings = (agent: Agent, scope: Scope, target: string, text: string, both = false) =>
  Effect.gen(function* () {
    const parsed = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(text);
    if (Option.isNone(parsed) || !isSettings(parsed.value)) {
      return yield* new HooksUnavailable({
        message: `Invalid JSON or hook settings in ${target}. Fix the file and try again.`,
      });
    }
    const settings = parsed.value;
    const hooks = { ...settings.hooks };
    const root =
      agent === "claude"
        ? '"$CLAUDE_PROJECT_DIR"'
        : '"$(git rev-parse --show-toplevel 2>/dev/null || pwd)"';
    const prefix = `cd ${root} || exit 1; `;
    const hookArgs = both ? `${args} --both` : args;
    const projectCommand = `cd ${root} && adhere ${hookArgs}`;
    const variants = [args, `${args} --both`];
    const command =
      scope === "project"
        ? projectCommand
        : `${prefix}${scope.user.map((part) => `'${part.replaceAll("'", "'\\''")}'`).join(" ")} ${hookArgs} # adhere`;
    const events = ["UserPromptSubmit", "PostToolUse", "Stop", "SubagentStop"];
    if (agent === "claude") events.push("PostToolUseFailure");
    let changed = false;
    for (const event of events) {
      const groups = hooks[event] ?? [];
      const installed = groups.some((group) => {
        if (group.matcher && group.matcher !== "*") return false;
        return group.hooks.some((hook, index) => {
          const current = hook.command;
          if (hook.type !== "command" || typeof current !== "string") return false;
          if (current === command) return true;
          // Refresh only the standard generated command; a manual variant with
          // extra flags (e.g. --deny-warnings) is preserved and still counts as installed.
          const isManaged = variants.some(
            (variant) =>
              current === `cd ${root} && adhere ${variant}` ||
              (scope !== "project" &&
                (current === `adhere ${variant}` ||
                  current === `${prefix}${legacyGuard}adhere ${variant}` ||
                  (current.startsWith(prefix) && current.endsWith(` ${variant} # adhere`)))),
          );
          if (isManaged) {
            group.hooks[index] = { ...hook, command };
            changed = true;
            return true;
          }
          return current.includes(`adhere ${args}`);
        });
      });
      if (installed) continue;
      hooks[event] = [...groups, { hooks: [{ type: "command", command }] }];
      changed = true;
    }
    return changed ? `${JSON.stringify({ ...settings, hooks }, null, 2)}\n` : undefined;
  });

const userDirectory = (agent: Agent, path: Path.Path) => {
  const { variable, directory } = agents[agent];
  return Config.NonEmptyString(variable).pipe(
    Config.orElse(() =>
      Config.NonEmptyString("HOME").pipe(
        Config.orElse(() => Config.NonEmptyString("USERPROFILE")),
        Config.map((home) => path.join(home, directory)),
      ),
    ),
    Effect.mapError(
      () => new HooksUnavailable({ message: `Set HOME or ${variable} to install user hooks.` }),
    ),
  );
};

/** Check all selected files before changing any. Keep other handlers and their order intact. */
export const installHooks = Effect.fn("hooks.install")(function* (
  selected: ReadonlyArray<Agent>,
  scope: Scope,
  project: string,
  both = false,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const changes = yield* Effect.forEach(selected, (agent) =>
    Effect.gen(function* () {
      const { directory, file } = agents[agent];
      const folder =
        scope === "project" ? path.join(project, directory) : yield* userDirectory(agent, path);
      const target = path.join(folder, file);
      if (scope === "project") {
        const user = yield* Effect.option(userDirectory(agent, path));
        const parent = yield* fs
          .lstat(folder)
          .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)));
        if (
          parent?.type === "SymbolicLink" ||
          (Option.isSome(user) && path.resolve(user.value) === folder)
        ) {
          return yield* new HooksUnavailable({
            message: `Cannot isolate project hooks in ${folder}. Run from the project root.`,
          });
        }
      }
      const existing = yield* fs
        .lstat(target)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)));
      if (existing && existing.type !== "File") {
        return yield* new HooksUnavailable({ message: `Not a regular file: ${target}` });
      }
      const text = existing ? yield* fs.readFileString(target) : "{}";
      const content = yield* updatedSettings(agent, scope, target, text, both);
      return { target, folder, mode: existing ? existing.mode & 0o777 : 0o600, content };
    }),
  );
  for (const { target, folder, mode, content } of changes) {
    if (content === undefined) {
      yield* Console.log(`Already installed in ${target}`);
      continue;
    }
    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
    const temp = yield* fs.makeTempDirectoryScoped({ directory: folder, prefix: ".adhere-" });
    const file = path.join(temp, "settings");
    yield* fs.writeFileString(file, content, { mode });
    yield* fs.rename(file, target);
    yield* Console.log(`Installed transcript hooks in ${target}`);
  }
}, Effect.scoped);
