import {
  AdhereConfig as AdhereConfigSchema,
  CONFIG_FILES,
  ConfigUnavailable,
  declaresNativeReads,
  decodeConfig,
  type Loaded,
  type Flags,
  type Preset,
  presetsOf,
  type ResolvedConfig,
  resolveConfig,
  RULES_DIRECTORY,
  typeAwareOf,
  typeOf,
} from "#config.ts";
import { type PresetName, presetOf, presets, wholePresetOf } from "#presets.ts";
import {
  applicableRules,
  globalRuleSet,
  loadAdhereRuleSet,
  loadRuleDirectory,
  materializeRules,
  type RuleSet,
  shownId,
  withOverrides,
} from "#rules.ts";
import { adhereConfigDirectory } from "#services/Credentials.ts";
import { workspaceDependentsOf, workspacePackagesOf } from "#workspaces.ts";
import { Context, Effect, FileSystem, Layer, Option, Path, Record } from "effect";

export class AdhereConfig extends Context.Service<AdhereConfig, ResolvedConfig>()(
  "@drkmttr/adhere/services/AdhereConfig",
) {}

export const loadConfigFile = Effect.fn("AdhereConfig.load")(function* (file: string) {
  const path = yield* Path.Path;
  const url = yield* path.toFileUrl(file).pipe(Effect.orDie);
  const loaded = yield* Effect.tryPromise({
    try: () => import(url.href) as Promise<{ readonly default?: unknown }>,
    catch: (cause) =>
      ConfigUnavailable.make({
        message: `Could not load ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
      }),
  });
  return yield* decodeConfig(loaded.default).pipe(
    Effect.mapError((problem) =>
      ConfigUnavailable.make({ message: `${file}: ${problem.message}` }),
    ),
  );
});

export const loadPreset = Effect.fn("AdhereConfig.loadPreset")(function* (
  name: PresetName,
  base: string,
) {
  const { topic, ...preset } = presetOf(name);
  const all = yield* materializeRules(preset.rules, base);
  const rules =
    topic === undefined ? all : Record.filter(all, (_, id) => id.startsWith(`${topic}/`));
  return [name, { ...preset, rules } satisfies Loaded<Preset>] as const;
});

/** Locate the optional config without loading rules or presets. */
export const findConfigFile = Effect.fn("AdhereConfig.find")(function* (cwd: string) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const found = yield* Effect.filter(CONFIG_FILES, (file) =>
    fs
      .exists(path.join(cwd, file))
      .pipe(Effect.mapError((problem) => ConfigUnavailable.make({ message: problem.message }))),
  );
  if (found.length > 1) {
    return yield* ConfigUnavailable.make({
      message: `More than one config file: ${found.join(", ")}. Keep one.`,
    });
  }
  return found[0];
});

/** Every rule of every built-in preset, by the id a report names it with. */
const everyPresetRule = Effect.fn("AdhereConfig.everyPresetRule")(function* (base: string) {
  const loaded = yield* Effect.forEach(Object.entries(presets), ([name, preset]) =>
    Effect.map(materializeRules(preset.rules, base), (rules) =>
      Object.keys(rules).map((id) => `${name}/${id}`),
    ),
  );
  return new Set(loaded.flat());
});

const rulesIfPresent = Effect.fn("AdhereConfig.rulesIfPresent")(function* (
  directory: string,
  cwd: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const exists = yield* fs
    .exists(directory)
    .pipe(Effect.mapError((error) => ConfigUnavailable.make({ message: error.message })));
  return exists ? yield* loadRuleDirectory(directory, cwd) : [];
});

/** Root rules replace defaults. Nested rules still win only inside their own subtree. */
const personalDefaults = (
  personal: RuleSet,
  project: RuleSet,
  cwd: string,
  both: boolean,
): RuleSet => {
  if (personal.length === 0) return [];
  // Presets use bare ids for judging but qualified ids in reports and overrides.
  const conflicts = new Set<string>();
  for (const entry of project) {
    if (!both && entry.scope !== cwd) continue;
    conflicts.add(entry.id);
    if (entry.preset) conflicts.add(shownId(entry));
  }
  const names = new Set(personal.map(({ id }) => id));
  return personal.flatMap((entry) => {
    let id = entry.id;
    if (conflicts.has(id)) {
      if (!both) return [];
      do {
        id = `user/${id}`;
      } while (conflicts.has(id) || names.has(id));
      names.add(id);
    }
    return [{ ...entry, id, personal: true as const }];
  });
};

/**
 * The config file in the working directory (one of `CONFIG_FILES`) with the
 * command-line flags applied. Personal rules, project rules or a preset are
 * each enough to run without a config file.
 */
export const AdhereConfigLive = (flags: Flags) =>
  Layer.effect(AdhereConfig)(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const cwd = path.resolve();
      const configFile = yield* findConfigFile(cwd);
      const hasPreset = flags.presets !== undefined && flags.presets.length > 0;
      const config: typeof AdhereConfigSchema.Type =
        configFile === undefined
          ? yield* decodeConfig({})
          : yield* loadConfigFile(path.join(cwd, configFile));
      const home = yield* Effect.option(adhereConfigDirectory(path));
      const personal = Option.isSome(home)
        ? yield* rulesIfPresent(path.join(home.value, "rules"), cwd)
        : [];
      // A user hook fires on every tool call, including outside a repository.
      // Without a config, read only the rules at the session root, not an arbitrary tree.
      const projectEntries: RuleSet =
        config.rules !== undefined
          ? globalRuleSet(yield* materializeRules(config.rules, cwd), cwd)
          : flags.hook && configFile === undefined
            ? yield* rulesIfPresent(path.join(cwd, RULES_DIRECTORY), cwd)
            : yield* loadAdhereRuleSet(cwd);
      if (
        !flags.hook &&
        !flags.transcript &&
        configFile === undefined &&
        !projectEntries.length &&
        !personal.length &&
        !hasPreset
      ) {
        return yield* ConfigUnavailable.make({
          message: `Nothing to audit against: no config file (${CONFIG_FILES.join(", ")}), personal rules, rules in ${RULES_DIRECTORY}/, or --preset. Pass --preset effect to use the built-in rules.`,
        });
      }
      const loadedPresets = yield* Effect.forEach(presetsOf(config, flags), (name) =>
        loadPreset(name, cwd),
      ).pipe(Effect.map(Record.fromEntries));
      // A bundled rule that declares the compiler's native reads is left out
      // unless this run enables them; a project's own rule stays and warns.
      const registry = typeAwareOf(config, flags)
        ? loadedPresets
        : Record.map(loadedPresets, (preset) => ({
            ...preset,
            rules: Record.filter(preset.rules, (rule) => !declaresNativeReads(rule)),
          }));
      const presetEntries = Object.entries(registry).flatMap(([name, preset]) =>
        globalRuleSet(preset.rules, cwd).map((entry) => ({
          ...entry,
          preset: wholePresetOf(name as PresetName),
        })),
      );
      const project = [...presetEntries, ...projectEntries];
      const defaults = personalDefaults(personal, project, cwd, flags.both === true);
      const entries = [...defaults, ...project];
      const rules = applicableRules(cwd, [...defaults, ...projectEntries]);
      const resolved = resolveConfig({ ...config, rules }, flags, registry);
      yield* Effect.logDebug(
        `config: ${configFile ?? "no config file"}; presets ${Object.keys(registry).join(", ") || "none"}; ${presetEntries.length} preset, ${projectEntries.length} project and ${defaults.length} personal rules; model ${resolved.model}, threshold ${resolved.threshold}${resolved.rpm === undefined ? "" : `, at most ${resolved.rpm} requests a minute`}`,
      );
      const overrides = config.overrides ?? {};
      const loaded = new Set(entries.map(shownId));
      const elsewhere = Object.keys(overrides).filter((id) => !loaded.has(id));
      if (elsewhere.length > 0) {
        // A rule of a preset this run leaves out, or skips without type awareness,
        // may be overridden; one no rule has is a typo.
        const every = yield* everyPresetRule(cwd);
        const unknown = elsewhere.filter((id) => !every.has(id));
        if (unknown.length > 0) {
          return yield* ConfigUnavailable.make({
            message: `overrides names ${unknown.join(", ")}, which is no preset, project or personal rule. A preset's rule is named with its preset first, as in alchemy/providers/idempotent-delete.`,
          });
        }
      }
      const scopedRules = yield* withOverrides(entries, overrides);
      for (const entry of scopedRules) {
        const missing = (entry.rule.reads ?? []).filter((read) => !resolved.reads.includes(read));
        if (missing.length === 0) continue;
        const workspaceMissing = missing.filter(
          (read) => read === "workspacePackages" || read === "dependents",
        );
        const nativeMissing = missing.filter((read) => read === "symbols" || read === "references");
        const enable = [
          ...(workspaceMissing.length === 0
            ? []
            : [
                `add ${workspaceMissing.map((read) => `"${read}"`).join(", ")} to the config's reads`,
              ]),
          ...(nativeMissing.length === 0 ? [] : ["enable typeAware: true (or pass --type-aware)"]),
        ].join(" and ");
        yield* Effect.logWarning(
          `${shownId(entry)} declares reads ${missing.join(", ")}, which this run does not enable; the rule may be less accurate until enabled. ${enable}.`,
        );
      }
      // A rule's names are what say which files it is about, wherever it is shared: one
      // without them is sent every file the walk lists, prose and data included.
      // A nested rule set can hold an id its parent also has: name it once.
      const unnamed = new Set(
        scopedRules
          .filter(
            (entry) =>
              typeOf(entry.rule) === "code" && (entry.rule.include?.names ?? []).length === 0,
          )
          .map(shownId),
      );
      if (unnamed.size > 0) {
        yield* Effect.logWarning(
          `Rules that do not name the files they apply to judge every kind of file: ${[...unnamed].join(", ")}. Add include.names to each, as in include: {"names": ["*.ts", "*.tsx"]}, or ["*"] for every kind of file.`,
        );
      }
      // Read on every run so workspace edits are seen, but only when the config enables this context.
      const dependents = !flags.hook && resolved.reads.includes("dependents");
      const workspacePackages =
        !flags.hook && (dependents || resolved.reads.includes("workspacePackages"))
          ? yield* workspacePackagesOf(cwd)
          : undefined;
      const workspaceDependents =
        dependents && workspacePackages !== undefined
          ? yield* workspaceDependentsOf(cwd, workspacePackages)
          : undefined;
      return AdhereConfig.of({
        ...resolved,
        scopedRules,
        ...(workspacePackages === undefined ? {} : { workspacePackages }),
        ...(workspaceDependents === undefined ? {} : { workspaceDependents }),
      });
    }),
  );
