import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import packageJson from "../package.json";
import { afterEach, describe, expect, it } from "vite-plus/test";

const execFileAsync = promisify(execFile);
const main = join(process.cwd(), "src", "main.ts");

describe("cli", () => {
  it("reports the package version, marked as source when run from it", async () => {
    const { stderr, stdout } = await execFileAsync("bun", ["src/main.ts", "--version"], {
      cwd: process.cwd(),
    });

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe(`adhere v${packageJson.version} (source)`);
  });

  it("prints help listing every command when run bare", async () => {
    const { stdout } = await execFileAsync("bun", [main], { cwd: process.cwd() });
    const subcommands = stdout.slice(stdout.indexOf("SUBCOMMANDS"), stdout.indexOf("EXAMPLES"));

    for (const name of [
      "lint",
      "validate",
      "init",
      "postinstall",
      "list",
      "install",
      "hooks",
      "login",
      "logout",
      "skill",
      "rules",
      "transcripts",
      "loops",
    ]) {
      expect(subcommands).toMatch(new RegExp(`^  ${name} `, "m"));
    }
  });

  it("documents file-based limits and rejects negative file counts", async () => {
    const { stdout } = await execFileAsync("bun", [main, "lint", "--help"], {
      cwd: process.cwd(),
    });
    expect(stdout).toContain("--type-aware");
    expect(stdout).toContain("files needing requests");
    expect(stdout).toContain("A file can send multiple requests");
    const refused = await execFileAsync("bun", [main, "lint", "--limit", "-1"], {
      cwd: process.cwd(),
    }).then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    expect(`${refused?.stdout}${refused?.stderr}`).toContain(
      "--limit is a number of files, 0 or more, not -1.",
    );
  });

  it("prints the reference skill, or with setup or fix, the one for setting up or fixing findings", async () => {
    const print = async (...args: ReadonlyArray<string>) =>
      (await execFileAsync("bun", [main, "skill", ...args], { cwd: process.cwd() })).stdout;
    expect(await print()).toMatch(/^---\nname: adhere\n/);
    expect(await print("docs")).toBe(await print());
    expect(await print("setup")).toMatch(/^---\nname: adhere-setup\n/);
    expect(await print("fix")).toMatch(/^---\nname: adhere-fix\n/);
  });

  it("validates a single rule without asking Jev, and says how its wording differs from the tips", async () => {
    const root = join(tmpdir(), `adhere-validate-${Date.now()}`);
    await mkdir(join(root, ".adhere", "rules", "ports"), { recursive: true });
    await writeFile(
      join(root, ".adhere", "rules", "ports", "RULE.md"),
      '---\ndescription: A port is a branded integer.\n---\n\nconst Port = Schema.Int.pipe(Schema.brand("Port"))\n',
      "utf8",
    );

    // It exits 0: the tips are advice, and one rule has nothing to contradict.
    const { stdout } = await execFileAsync("bun", [main, "validate"], { cwd: root });

    expect(stdout).toBe(
      [
        "1 rule loaded.",
        "1 rule is not worded as the rule writing tips recommend:",
        "  ports (.adhere/rules/ports/RULE.md)",
        '    The description does not say "must", though the rule has a must example.',
        "    The rule has no never example. Rules with one example of each kind judge best.",
        "Rule writing tips: https://dm.sh/adhere/writing-good-rules/#rule-writing-tips",
        "1 rule has fewer than 10 answers from lint yet, which asks as it judges files.",
        "No contradictions found among configured rules.",
        "",
      ].join("\n"),
    );
  });

  /** `adhere <args>` with `input` piped to stdin and config kept under `configHome`. */
  const piped = (args: ReadonlyArray<string>, input: string, configHome: string) => {
    const running = execFileAsync("bun", [main, ...args], {
      env: { ...process.env, XDG_CONFIG_HOME: configHome },
    });
    running.child.stdin?.end(input);
    return running;
  };

  it("saves a key piped to login, readable only by the user, and logout deletes it", async () => {
    const configHome = join(tmpdir(), `adhere-login-${Date.now()}`);
    const file = join(configHome, "adhere", "credentials.json");

    const login = await piped(["login"], "tsk_test\n", configHome);
    expect(login.stdout).toBe(`Saved the API key to ${file}.\n`);
    expect(await readFile(file, "utf8")).toBe('{"apiKey":"tsk_test"}\n');
    expect((await stat(file)).mode & 0o777).toBe(0o600);

    const logout = await piped(["logout"], "", configHome);
    expect(logout.stdout).toBe(`Deleted the API key saved in ${file}.\n`);
    const again = await piped(["logout"], "", configHome);
    expect(again.stdout).toBe(`No API key is saved in ${file}.\n`);
  });

  it("refuses a piped logout with two keys saved, naming a terminal, and deletes neither", async () => {
    const configHome = join(tmpdir(), `adhere-logout-two-${Date.now()}`);
    const file = join(configHome, "adhere", "credentials.json");
    const saved = '{"apiKey":"tsk_test","openaiApiKey":"sk-test"}\n';
    await mkdir(join(configHome, "adhere"), { recursive: true });
    await writeFile(file, saved, "utf8");

    const refused = await piped(["logout"], "", configHome).then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    // The runtime logs a refusal to stdout or stderr, depending on where each leads.
    expect(`${refused?.stdout}${refused?.stderr}`).toContain(
      "Run `adhere logout` in a terminal to choose which key to delete.",
    );
    expect(await readFile(file, "utf8")).toBe(saved);
  });

  it("deletes the only saved key on a piped logout, whichever it is, and says which", async () => {
    const configHome = join(tmpdir(), `adhere-logout-one-${Date.now()}`);
    const file = join(configHome, "adhere", "credentials.json");
    await mkdir(join(configHome, "adhere"), { recursive: true });
    await writeFile(file, '{"openrouterApiKey":"sk-or-test"}\n', "utf8");

    const logout = await piped(["logout"], "", configHome);
    expect(logout.stdout).toBe(`Deleted the OpenRouter API key saved in ${file}.\n`);
    await expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a piped key that is not one word, and saves nothing", async () => {
    const configHome = join(tmpdir(), `adhere-login-refused-${Date.now()}`);

    const refused = await piped(["login"], "tsk one\n", configHome).then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    // The runtime logs a refusal to stdout or stderr, depending on where each leads.
    expect(`${refused?.stdout}${refused?.stderr}`).toContain(
      "An API key is one word, with no spaces or line breaks.",
    );
    await expect(stat(join(configHome, "adhere", "credentials.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("asks Jev to compare rules that share files, and refuses without an API key", async () => {
    const root = join(tmpdir(), `adhere-validate-key-${Date.now()}`);
    for (const name of ["ports", "secrets"]) {
      await mkdir(join(root, ".adhere", "rules", name), { recursive: true });
      await writeFile(
        join(root, ".adhere", "rules", name, "RULE.md"),
        `---\ndescription: Rule about ${name}.\n---\n\n${name}()\n`,
        "utf8",
      );
    }
    // No key from the environment, and none saved where a config directory would hold one.
    const { TYPESAFE_API_KEY: _key, ...env } = process.env;

    const refused = await execFileAsync("bun", [main, "validate"], {
      cwd: root,
      env: { ...env, XDG_CONFIG_HOME: join(root, "config") },
    }).then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    expect(`${refused?.stdout}${refused?.stderr}`).toContain("TYPESAFE_API_KEY");
  });

  /** Directories the install fixture makes, removed after each case. */
  const installRoots: Array<string> = [];
  afterEach(async () => {
    await Promise.all(
      installRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
    );
  });

  it("loads personal rules without a config and separates mixed judgments by owner", async () => {
    const home = await mkdtemp(join(tmpdir(), "adhere-personal-"));
    installRoots.push(home);
    const cwd = join(home, "repo");
    const personal = join(home, ".config/adhere/rules/ports");
    await mkdir(personal, { recursive: true });
    await mkdir(cwd);
    await writeFile(join(cwd, "a.ts"), "export const port = 42;\n");
    await writeFile(
      join(personal, "RULE.md"),
      '---\ndescription: Ports must be branded.\ninclude: {"names": ["*.ts"]}\n---\n\nconst port = Port(42);\n',
    );
    const { TYPESAFE_API_KEY: _key, XDG_CONFIG_HOME: _config, ...env } = process.env;
    const cache = join(home, "cache");
    const run = (...args: string[]) =>
      execFileAsync("bun", [main, ...args], {
        cwd,
        env: { ...env, HOME: home, XDG_CACHE_HOME: cache },
      });
    expect((await run("validate")).stdout).toContain("1 rule loaded.");
    expect((await run("lint", "--limit", "0")).stderr).toContain("1 file and 1 rule:");
    expect(await readdir(cwd)).toEqual(["a.ts"]);

    const config = join(cwd, "adhere.config.ts");
    await writeFile(
      config,
      `export default {
        reads: [],
        rules: { ports: { description: "Use a port range.", must: "Port.range(1, 42)", include: { names: ["a.ts"] } } },
        provider: { model: "local", ask: async (_, questions) => ({
          answers: Object.fromEntries(questions.map(({ id }) => [id, id === "user/ports" ? 0.22 : 0.11])),
        }) },
      };`,
    );
    const shared = join(cwd, ".adhere/cache/files");
    const scores = async (directory: string) =>
      Object.values<{ probability: number }>(
        JSON.parse(await readFile(join(directory, (await readdir(directory))[0] ?? ""), "utf8"))
          .answers,
      ).map(({ probability }) => probability);
    await run("lint", "--filter", "a.ts");
    expect(await scores(shared)).toEqual([0.11]);
    await expect(stat(join(cache, "adhere"))).rejects.toMatchObject({ code: "ENOENT" });
    await run("lint", "--filter", "a.ts", "--both");
    const project = createHash("sha256").update(cwd).digest("hex");
    expect(await scores(join(cache, "adhere", project, "files"))).toEqual([0.22]);
    expect(await readdir(shared)).toHaveLength(1);
    expect(await scores(shared)).toEqual([0.11]);
  }, 30_000);

  /**
   * A source repo whose `.adhere/` names instruction files and rules, and a
   * root to install them into, with `adhere` run there. git reads github.com
   * as the source, so nothing is fetched.
   */
  const installFixture = async () => {
    const source = await mkdtemp(join(tmpdir(), "adhere-install-source-"));
    const root = await mkdtemp(join(tmpdir(), "adhere-install-"));
    installRoots.push(source, root);
    const rules = join(source, ".adhere", "rules");
    const instructions = join(source, ".adhere", "instructions");
    for (const directory of ["data/ports", "data/columns", "style/small", "instructions/known"]) {
      await mkdir(join(rules, directory), { recursive: true });
    }
    await mkdir(join(instructions, "security"), { recursive: true });
    await mkdir(join(source, ".adhere", "cache"), { recursive: true });
    const ports = "---\ndescription: A port must be branded.\n---\n\nconst Port = 1\n";
    const workflow = "Start with a plan.\n";
    const hardening = "Do not trust input.\n";
    await writeFile(join(rules, "data", "ports", "RULE.md"), ports, "utf8");
    // Listing a RULE.ts would run it, so list names it without a description.
    await writeFile(
      join(rules, "data", "columns", "RULE.ts"),
      'throw new Error("list and install never run a rule");\n',
      "utf8",
    );
    await writeFile(
      join(rules, "data", "columns", "schema.ts"),
      "export const schema = 1;\n",
      "utf8",
    );
    await writeFile(
      join(rules, "style", "small", "RULE.md"),
      "---\ndescription: A file should be small.\n---\n\nx\n",
      "utf8",
    );
    // A rule topic named instructions stays a rule topic, never the instruction files.
    await writeFile(
      join(rules, "instructions", "known", "RULE.md"),
      "---\ndescription: A rule under a topic named instructions.\n---\n\nx\n",
      "utf8",
    );
    await writeFile(join(instructions, "00-workflow.md"), workflow, "utf8");
    await writeFile(join(instructions, "security", "hardening.md"), hardening, "utf8");
    await writeFile(join(source, ".adhere", "cache", "stale.md"), "not a rule\n", "utf8");
    const git = (...args: ReadonlyArray<string>) => execFileAsync("git", args, { cwd: source });
    await git("init", "--quiet");
    await git("add", "-A");
    await git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "--quiet", "-m", "rules");
    await git("branch", "pinned");
    // Bash can read .bashrc when these are set, writing shell startup output
    // into the local upload-pack's Git protocol.
    const { SSH_CLIENT: _sshClient, SSH2_CLIENT: _ssh2Client, ...localEnv } = process.env;
    // git reads github.com as the local repo, so nothing is fetched.
    const env = {
      ...localEnv,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.file://${source}.insteadOf`,
      GIT_CONFIG_VALUE_0: "https://github.com/acme/rules.git",
    };
    const adhereRaw = (...args: ReadonlyArray<string>) =>
      execFileAsync("bun", [main, ...args], { cwd: root, env });
    const adhere = async (...args: ReadonlyArray<string>) => (await adhereRaw(...args)).stdout;
    const refused = (...args: ReadonlyArray<string>) =>
      adhereRaw(...args).then(
        () => undefined,
        (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) =>
          error,
      );
    return { adhere, hardening, ports, refused, root, workflow };
  };

  it("lists another repo's rules, and names a RULE.ts without running it", async () => {
    const { adhere } = await installFixture();
    const listed = (entries: ReadonlyArray<readonly [string, string]>) => {
      const width = Math.max(...entries.map(([id]) => id.length));
      return `${entries.map(([id, description]) => `${id.padEnd(width)}  ${description}`).join("\n")}\n`;
    };

    expect(await adhere("list", "acme/rules")).toBe(
      listed([
        ["data/columns", "(TypeScript, which list does not run)"],
        ["data/ports", "A port must be branded."],
        ["instructions/known", "A rule under a topic named instructions."],
        ["style/small", "A file should be small."],
      ]),
    );
  });

  it("asks for a choice when there is no terminal, saying what --all would copy", async () => {
    const { refused } = await installFixture();

    // A bare repo or a topic needs a choice, and says what --all would copy without a terminal.
    const bare = await refused("install", "acme/rules");
    expect(bare?.code).toBe(1);
    expect(`${bare?.stdout}${bare?.stderr}`).toContain("no terminal to choose from");
    expect(`${bare?.stdout}${bare?.stderr}`).toContain("instructions/00-workflow.md");
    expect(`${bare?.stdout}${bare?.stderr}`).toContain("--all");
    const topic = await refused("install", "acme/rules/data");
    expect(topic?.code).toBe(1);
    expect(`${topic?.stdout}${topic?.stderr}`).toContain(
      "Pass --all to copy every match (data/columns, data/ports), or name one rule exactly",
    );
    // A pin stays in the suggested exact install, so it is not lost by copy-paste.
    const pinned = await refused("install", "acme/rules#pinned");
    expect(pinned?.code).toBe(1);
    expect(`${pinned?.stdout}${pinned?.stderr}`).toContain(
      "adhere install acme/rules#pinned: no terminal to choose from",
    );
    expect(`${pinned?.stdout}${pinned?.stderr}`).toContain("as in acme/rules/data/columns#pinned");
  });

  it("copies the instructions and rules a source names, whole and with their helpers", async () => {
    const { adhere, hardening, ports, root, workflow } = await installFixture();
    const rulesInstalled = ".adhere/rules/acme/rules";
    const instructionsInstalled = ".adhere/instructions/acme/rules";

    // An exact rule copies without a terminal, and without instruction files.
    expect(await adhere("install", "acme/rules/data/ports")).toBe(
      `created: ${rulesInstalled}/data/ports/\nskipped: none\n`,
    );
    // A topic with --all copies its rules, and only them.
    expect(await adhere("install", "--all", "acme/rules/data")).toBe(
      `created: ${rulesInstalled}/data/columns/\nskipped: ${rulesInstalled}/data/ports/\n`,
    );
    expect(await adhere("install", "--all", "acme/rules/instructions")).toBe(
      `created: ${rulesInstalled}/instructions/known/\nskipped: none\n`,
    );
    // A bare repo with --all copies instruction files first, then the rules left.
    expect(await adhere("install", "--all", "acme/rules")).toBe(
      `${[
        `created: ${instructionsInstalled}/00-workflow.md, ${instructionsInstalled}/security/hardening.md, ${rulesInstalled}/style/small/`,
        `skipped: ${rulesInstalled}/data/columns/, ${rulesInstalled}/data/ports/, ${rulesInstalled}/instructions/known/`,
      ].join("\n")}\n`,
    );
    expect(await readFile(join(root, rulesInstalled, "data", "ports", "RULE.md"), "utf8")).toBe(
      ports,
    );
    expect(await readFile(join(root, instructionsInstalled, "00-workflow.md"), "utf8")).toBe(
      workflow,
    );
    expect(
      await readFile(join(root, instructionsInstalled, "security", "hardening.md"), "utf8"),
    ).toBe(hardening);
    // A rule's directory comes whole, with the helpers its RULE.ts imports.
    expect((await readdir(join(root, rulesInstalled, "data", "columns"))).sort()).toEqual([
      "RULE.ts",
      "schema.ts",
    ]);
    expect((await readdir(join(root, rulesInstalled))).sort()).toEqual([
      "data",
      "instructions",
      "style",
    ]);
  });

  it("skips what is there until --force replaces it", async () => {
    const { adhere, ports, root } = await installFixture();
    const rulesInstalled = ".adhere/rules/acme/rules";
    // An exact install, as the case above does, so the rule is there to skip.
    await adhere("install", "acme/rules/data/ports");

    // What is there is skipped, until --force replaces it.
    const copiedPorts = join(root, rulesInstalled, "data", "ports", "RULE.md");
    await writeFile(copiedPorts, "Local edit\n", "utf8");
    expect(await adhere("install", "--all", "acme/rules/data/ports")).toBe(
      `created: none\nskipped: ${rulesInstalled}/data/ports/\n`,
    );
    expect(await readFile(copiedPorts, "utf8")).toBe("Local edit\n");
    expect(await adhere("install", "--all", "--force", "acme/rules/data/ports")).toBe(
      `created: ${rulesInstalled}/data/ports/\nskipped: none\n`,
    );
    expect(await readFile(copiedPorts, "utf8")).toBe(ports);
  });

  it("removes the temporary clone directory when cloning fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "adhere-failed-clone-"));
    const temporary = join(root, "temporary");
    await mkdir(temporary);
    const { SSH_CLIENT: _sshClient, SSH2_CLIENT: _ssh2Client, ...localEnv } = process.env;
    const refused = await execFileAsync("bun", [main, "install", "acme/missing"], {
      cwd: root,
      env: {
        ...localEnv,
        TMPDIR: temporary,
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `url.file://${join(root, "missing")}.insteadOf`,
        GIT_CONFIG_VALUE_0: "https://github.com/acme/missing.git",
      },
    }).then(
      () => undefined,
      (error: { readonly code: number; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    expect(refused?.stderr).toContain("Could not clone acme/missing");
    expect(await readdir(temporary)).toEqual([]);
  });

  it("keeps defaults compiler-free without config or tsconfig and infers context only with --type-aware", async () => {
    const root = await mkdtemp(join(tmpdir(), "adhere-default-reads-"));
    const { TYPESAFE_API_KEY: _key, ...env } = process.env;
    const options = {
      cwd: root,
      env: { ...env, XDG_CONFIG_HOME: join(root, "config") },
      timeout: 20_000,
    };
    const source = "export const port = 3000;\n";
    const capturedFile = join(root, ".adhere", "inferred-state.json");
    try {
      await mkdir(join(root, ".adhere", "rules", "ports"), { recursive: true });
      await writeFile(join(root, "server.ts"), source, "utf8");
      await writeFile(
        join(root, ".adhere", "rules", "ports", "RULE.ts"),
        `export default {
          description: "A port must be named.",
          must: "const port = PORT;",
          include: { names: ["*.ts"] },
          appendState: async (state, file, bun) => {
            await bun.write(${JSON.stringify(capturedFile)}, JSON.stringify(state));
            return {};
          },
        };\n`,
        "utf8",
      );
      const planned = await execFileAsync("bun", [main, "lint", "--limit", "0"], {
        ...options,
        env: {
          ...options.env,
          ADHERE_TYPESCRIPT_PACKAGE: join(root, "missing-compiler", "package.json"),
        },
      });
      expect(planned.stderr.split("\n")[0]).toBe("1 file and 1 rule: 1 check.");
      await expect(stat(capturedFile)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(join(root, "tsconfig.json"))).rejects.toMatchObject({ code: "ENOENT" });

      const refused = await execFileAsync("bun", [main, "lint"], {
        ...options,
        env: {
          ...options.env,
          ADHERE_TYPESCRIPT_PACKAGE: join(root, "missing-compiler", "package.json"),
        },
      }).then(
        () => undefined,
        (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) =>
          error,
      );
      expect(refused?.code).toBe(1);
      expect(`${refused?.stdout}${refused?.stderr}`).toContain("TYPESAFE_API_KEY");
      expect(`${refused?.stdout}${refused?.stderr}`).not.toMatch(/reinstall|add a root tsconfig/i);
      expect(refused?.stderr.split("\n")[0]).toBe("1 file and 1 rule: 1 check.");
      const state: Readonly<Record<string, unknown>> = JSON.parse(
        await readFile(capturedFile, "utf8"),
      );
      expect(state).toMatchObject({
        code: { "1": source },
        workspacePackages: {},
      });
      expect(state).not.toHaveProperty("symbols");
      expect(state).not.toHaveProperty("references");
      const optedIn = await execFileAsync("bun", [main, "lint", "--type-aware"], options).then(
        () => undefined,
        (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) =>
          error,
      );
      expect(optedIn?.code).toBe(1);
      expect(`${optedIn?.stdout}${optedIn?.stderr}`).toContain("TYPESAFE_API_KEY");
      expect(JSON.parse(await readFile(capturedFile, "utf8"))).toMatchObject({
        code: { "1": source },
        workspacePackages: {},
        symbols: { port: "```typescript\n3000\n```" },
        references: {},
      });
      await expect(stat(join(root, ".adhere", "config.ts"))).rejects.toMatchObject({
        code: "ENOENT",
      });
      await expect(stat(join(root, "tsconfig.json"))).rejects.toMatchObject({ code: "ENOENT" });

      await writeFile(
        join(root, ".adhere", "config.ts"),
        "export default { reads: [] };\n",
        "utf8",
      );
      const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], options);
      expect(stderr.split("\n")[0]).toBe("1 file and 1 rule: 1 check.");
      await expect(stat(join(root, "tsconfig.json"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([
    {
      policy: "default",
      reads: undefined,
      typeAware: undefined,
      flag: false,
      native: false,
      workspace: true,
    },
    {
      policy: "code-only",
      reads: [],
      typeAware: false,
      flag: false,
      native: false,
      workspace: false,
    },
    {
      policy: "legacy native names without opt-in",
      reads: ["symbols", "references"],
      typeAware: undefined,
      flag: false,
      native: false,
      workspace: false,
    },
    {
      policy: "config opt-in with empty reads and absent flag",
      reads: [],
      typeAware: true,
      flag: false,
      native: true,
      workspace: false,
    },
    {
      policy: "flag opt-in overrides config false",
      reads: ["workspacePackages"],
      typeAware: false,
      flag: true,
      native: true,
      workspace: true,
    },
  ])(
    "prepares $policy context for a request hook before refusing an absent API key",
    async ({ reads, typeAware, flag, native, workspace }) => {
      const root = await mkdtemp(join(tmpdir(), "adhere-default-context-"));
      const { TYPESAFE_API_KEY: _key, ...env } = process.env;
      const library = "export const value = 1;\n";
      const caller = 'import { value } from "orders-core";\nconsole.log(value);\n';
      const capturedFile = join(root, "request-state.json");
      try {
        for (const directory of [".adhere", "packages/orders"]) {
          await mkdir(join(root, directory), { recursive: true });
        }
        const files: Readonly<Record<string, string>> = {
          "packages/orders/library.ts": library,
          "packages/orders/caller.ts": caller,
          "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
          "packages/orders/package.json": JSON.stringify({
            name: "orders-core",
            exports: "./library.ts",
          }),
          ...(native
            ? {
                "tsconfig.json": JSON.stringify({
                  compilerOptions: {
                    target: "ES2022",
                    module: "ESNext",
                    moduleResolution: "Bundler",
                    types: [],
                  },
                  files: ["packages/orders/library.ts", "packages/orders/caller.ts"],
                }),
              }
            : {}),
          ".adhere/config.ts": `export default {
          ${reads === undefined ? "" : `reads: ${JSON.stringify(reads)},`}
          ${typeAware === undefined ? "" : `typeAware: ${typeAware},`}
          rules: {
            named: {
              description: "A value must be named.",
              must: "export const value = VALUE;",
              include: { names: ["*.ts"] },
              appendState: async (state, file, bun) => {
                await bun.write(${JSON.stringify(capturedFile)}, JSON.stringify({ state, file }));
                return {};
              },
            },
          },
        };\n`,
        };
        for (const [file, text] of Object.entries(files)) {
          await writeFile(join(root, file), text, "utf8");
        }
        const planning = await execFileAsync(
          "bun",
          [main, "lint", "--limit", "0", "--filter", "packages/orders/caller.ts"],
          {
            cwd: root,
            env: {
              ...env,
              XDG_CONFIG_HOME: join(root, "config"),
              ADHERE_TYPESCRIPT_PACKAGE: join(root, "missing-compiler", "package.json"),
            },
            timeout: 20_000,
          },
        );
        expect(planning.stderr.split("\n")[0]).toBe(
          "1 file matching the filter and 1 rule: 1 check.",
        );
        await expect(stat(capturedFile)).rejects.toMatchObject({ code: "ENOENT" });

        // Only execution runs the hook; isolated missing credentials prevent HTTP.
        const refused = await execFileAsync(
          "bun",
          [
            main,
            "lint",
            "--filter",
            "packages/orders/caller.ts",
            ...(flag ? ["--type-aware"] : []),
          ],
          {
            cwd: root,
            env: {
              ...env,
              XDG_CONFIG_HOME: join(root, "config"),
              ...(native
                ? {}
                : { ADHERE_TYPESCRIPT_PACKAGE: join(root, "missing-compiler", "package.json") }),
            },
            timeout: 20_000,
          },
        ).then(
          () => undefined,
          (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) =>
            error,
        );
        expect(refused?.code).toBe(1);
        expect(`${refused?.stdout}${refused?.stderr}`).toContain("TYPESAFE_API_KEY");
        const captured: {
          readonly state: Readonly<Record<string, unknown>>;
          readonly file: { readonly path: string; readonly contents: string };
        } = JSON.parse(await readFile(capturedFile, "utf8"));
        expect(captured.file).toEqual({
          path: join(root, "packages/orders/caller.ts"),
          contents: caller,
        });
        expect(captured.state.code).toEqual({ "1": caller });
        if (workspace) {
          expect(captured.state.workspacePackages).toMatchObject({
            "orders-core": "packages/orders",
          });
        } else expect(captured.state).not.toHaveProperty("workspacePackages");
        if (native) {
          expect(captured.state).toMatchObject({
            __comment: expect.stringContaining("code"),
            code: { "1": caller },
            symbols: {
              __comment: expect.stringContaining("types"),
              value: "```typescript\n1\n```",
            },
            references: {
              __comment: expect.stringContaining("declaration"),
              "value:packages/orders/library.ts": library.trimEnd(),
            },
          });
        } else {
          expect(captured.state).not.toHaveProperty("symbols");
          expect(captured.state).not.toHaveProperty("references");
          if (!workspace) expect(captured.state).toEqual({ code: { "1": caller } });
          await expect(stat(join(root, "tsconfig.json"))).rejects.toMatchObject({ code: "ENOENT" });
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it("takes several presets, repeated or separated by commas, and refuses an unknown one", async () => {
    const root = join(tmpdir(), `adhere-presets-${Date.now()}`);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "index.ts"), "export const x = 1;\n", "utf8");
    await writeFile(join(root, "adhere.config.ts"), "export default { reads: [] };\n", "utf8");
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const plan = (...presets: ReadonlyArray<string>) =>
      execFileAsync("bun", [main, "lint", ...presets, "--limit", "0"], { cwd: root }).then(
        ({ stderr }) => stderr,
        ({ stderr }: { readonly stderr: string }) => stderr,
      );
    // Built-in rules may warn about declared reads before the plan summary, so read the summary itself.
    const count = (stderr: string) => {
      const summary = stderr.split("\n").find((line) => /^\d+ files? and \d+ rules?:/.test(line));
      return Number(/(\d+) rules?/.exec(summary ?? "")?.[1]);
    };

    const effect = count(await plan("--preset", "effect"));
    const alchemy = count(await plan("--preset", "alchemy"));
    const both = count(await plan("--preset", "effect,alchemy"));
    expect(effect).toBeGreaterThan(0);
    expect(alchemy).toBeGreaterThan(0);
    expect(Number.isNaN(both)).toBe(false);
    expect(count(await plan("--preset", "effect", "--preset", "alchemy"))).toBe(both);
    expect(count(await plan("--preset", "alchemy, effect"))).toBe(both);
    expect(both).toBe(effect + alchemy);

    const refused = await execFileAsync("bun", [main, "lint", "--preset", "effect,vue"], {
      cwd: root,
    }).then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    expect(`${refused?.stdout}${refused?.stderr}`).toContain("(not vue)");
  });

  it("leaves bundled rules that need type awareness out of a run without it, and takes them back on opt-in", async () => {
    const root = join(tmpdir(), `adhere-bundled-type-aware-${Date.now()}`);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "index.ts"), "export const x = 1;\n", "utf8");
    const config = (text: string) => writeFile(join(root, "adhere.config.ts"), text, "utf8");
    await config("export default {};\n");
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const plan = async (preset: string, flags: ReadonlyArray<string> = []) => {
      const { stderr } = await execFileAsync(
        "bun",
        [main, "lint", "--preset", preset, "--limit", "0", ...flags],
        { cwd: root },
      );
      const summary = stderr.split("\n").find((line) => /^\d+ files? and \d+ rules?:/.test(line));
      return { stderr, rules: Number(/(\d+) rules?/.exec(summary ?? "")?.[1]) };
    };

    const effectOff = await plan("effect");
    const effectOn = await plan("effect", ["--type-aware"]);
    // effect/data/brand-meaningful-primitives and effect/data/variants-are-tagged-unions.
    expect(effectOn.rules - effectOff.rules).toBe(2);
    // alchemy/runtime/bind-tag-not-implementation and typescript/types/derive-dont-restate.
    expect((await plan("alchemy", ["--type-aware"])).rules - (await plan("alchemy")).rules).toBe(1);
    expect(
      (await plan("typescript", ["--type-aware"])).rules - (await plan("typescript")).rules,
    ).toBe(1);
    // A bundled rule is skipped quietly; a project's own rule is what warns.
    expect(effectOff.stderr).not.toContain("may be less accurate");
    expect(effectOn.stderr).not.toContain("may be less accurate");

    // The config's opt-in enables them, and the command-line flag replaces the config's false.
    await config("export default { typeAware: true };\n");
    expect((await plan("effect")).rules).toBe(effectOn.rules);
    await config("export default { typeAware: false };\n");
    expect((await plan("effect")).rules).toBe(effectOff.rules);
    expect((await plan("effect", ["--type-aware"])).rules).toBe(effectOn.rules);

    // Naming a skipped bundled rule in overrides is still the name of a preset rule.
    await config(
      `export default { overrides: {
        "effect/data/brand-meaningful-primitives": "off",
        "typescript/types/derive-dont-restate": "error",
      } };\n`,
    );
    expect((await plan("effect")).rules).toBe(effectOff.rules);
  }, 30_000);

  it("turns a preset rule off by its id, takes a rule of a preset the run leaves out, and refuses one no rule has", async () => {
    const root = join(tmpdir(), `adhere-overrides-${Date.now()}`);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, "index.ts"), "export const x = 1;\n", "utf8");
    await writeFile(join(root, "adhere.config.ts"), "export default { reads: [] };\n", "utf8");
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const lint = () =>
      execFileAsync("bun", [main, "lint", "--preset", "effect", "--limit", "0"], { cwd: root });
    const rules = async () => {
      const { stderr } = await lint();
      const summary = stderr.split("\n").find((line) => /^\d+ files? and \d+ rules?:/.test(line));
      return Number(/(\d+) rules?/.exec(summary ?? "")?.[1]);
    };
    const config = (overrides: string) =>
      writeFile(
        join(root, "adhere.config.ts"),
        `export default { reads: [], overrides: ${overrides} };\n`,
        "utf8",
      );

    const all = await rules();
    expect(Number.isNaN(all)).toBe(false);
    await config(
      '{ "effect/basics/gen-for-sequencing": "off", "alchemy/providers/idempotent-delete": "warning" }',
    );
    expect(await rules()).toBe(all - 1);

    await config('{ "effect/basics/no-such-rule": "off" }');
    const refused = await lint().then(
      () => undefined,
      (error: { readonly code: number; readonly stdout: string; readonly stderr: string }) => error,
    );
    expect(refused?.code).toBe(1);
    expect(`${refused?.stdout}${refused?.stderr}`).toContain(
      "overrides names effect/basics/no-such-rule, which is no preset, project or personal rule.",
    );
  });

  it("never reads a file the config excludes", async () => {
    const root = join(tmpdir(), `adhere-exclude-${Date.now()}`);
    for (const directory of [".adhere/rules/named", "src", "gen"]) {
      await mkdir(join(root, directory), { recursive: true });
    }
    const files: Readonly<Record<string, string>> = {
      "src/a.ts": "export const a = 1;\n",
      "gen/b.ts": "export const b = 1;\n",
      "adhere.config.ts": 'export default { reads: [], exclude: ["gen/**"] };\n',
      ".adhere/rules/named/RULE.md":
        '---\ndescription: A constant must be named.\ninclude: {"names": ["*.ts"]}\n---\n\nexport const named = 1;\n',
    };
    for (const [file, text] of Object.entries(files)) {
      await writeFile(join(root, file), text, "utf8");
    }
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
    expect(stderr.split("\n")[0]).toBe("1 file and 1 rule: 1 check.");
  });

  it("warns once when a rule declares reads the run does not enable, and stays quiet when they are enabled or off", async () => {
    const root = join(tmpdir(), `adhere-declared-reads-${Date.now()}`);
    const ruleFile = join(root, ".adhere", "rules", "demo", "RULE.md");
    const configFile = join(root, "adhere.config.ts");
    const config = (text: string) => writeFile(configFile, text, "utf8");
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const lint = (flags: ReadonlyArray<string> = []) =>
      execFileAsync("bun", [main, "lint", "--limit", "0", ...flags], { cwd: root });
    try {
      await mkdir(join(root, ".adhere", "rules", "demo"), { recursive: true });
      await writeFile(join(root, "src.ts"), "export const demo = 1;\n", "utf8");
      await writeFile(ruleFile, '---\ndescription: demo\nreads: ["dependents"]\n---\n\ndemo()\n');

      await config("export default { reads: [] };\n");
      const missing = await lint();
      expect(missing.stderr).toContain(
        'demo declares reads dependents, which this run does not enable; the rule may be less accurate until enabled. add "dependents" to the config\'s reads.',
      );
      expect(missing.stderr.match(/may be less accurate until enabled/g)).toHaveLength(1);

      await config('export default { reads: ["dependents"] };\n');
      expect((await lint()).stderr).not.toContain("may be less accurate");

      await config('export default { reads: [], overrides: { demo: "off" } };\n');
      expect((await lint()).stderr).not.toContain("may be less accurate");

      // Naming a native read in the config does not enable type awareness; only typeAware does.
      await writeFile(ruleFile, '---\ndescription: demo\nreads: ["symbols"]\n---\n\ndemo()\n');
      await config('export default { reads: ["symbols"] };\n');
      expect((await lint()).stderr).toContain("enable typeAware: true (or pass --type-aware)");
      expect((await lint(["--type-aware"])).stderr).not.toContain("may be less accurate");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("warns once, in one line, naming every rule that does not say which files it applies to", async () => {
    const root = join(tmpdir(), `adhere-unnamed-rules-${Date.now()}`);
    const rule = async (id: string, frontMatter: ReadonlyArray<string>) => {
      await mkdir(join(root, ".adhere", "rules", id), { recursive: true });
      await writeFile(
        join(root, ".adhere", "rules", id, "RULE.md"),
        `---\n${["description: demo", ...frontMatter].join("\n")}\n---\n\ndemo()\n`,
        "utf8",
      );
    };
    const named = 'include: {"names": ["*.ts"]}';
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const warnings = async () => {
      const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
      return stderr.split("\n").filter((line) => line.includes("do not name the files"));
    };
    try {
      await mkdir(root, { recursive: true });
      await writeFile(join(root, "src.ts"), "export const demo = 1;\n", "utf8");
      await writeFile(
        join(root, "adhere.config.ts"),
        'export default { reads: [], overrides: { "style/off": "off" } };\n',
        "utf8",
      );
      await rule("style/unnamed", []);
      // Paths say where in this repository, not which files: the rule still judges every kind.
      await rule("data/ports", ['include: {"paths": ["src/**"]}']);
      await rule("style/named", [named]);
      await rule("style/off", []);
      await rule("agent/no-skips", ["type: transcript"]);

      const [warning, ...others] = await warnings();
      expect(others).toEqual([]);
      const ids = /every kind of file: (.*)\. Add include\.names/.exec(warning ?? "")?.[1];
      expect(ids?.split(", ").sort()).toEqual(["data/ports", "style/unnamed"]);

      await rule("style/unnamed", [named]);
      await rule("data/ports", ['include: {"names": ["*"], "paths": ["src/**"]}']);
      expect(await warnings()).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("takes dot-named files for a rule that names every file", async () => {
    const root = join(tmpdir(), `adhere-every-file-${Date.now()}`);
    try {
      await mkdir(join(root, ".adhere", "rules", "every"), { recursive: true });
      await writeFile(join(root, "src.ts"), "export const demo = 1;\n", "utf8");
      await writeFile(join(root, ".gitlab-ci.yml"), "stages: [test]\n", "utf8");
      await writeFile(join(root, "adhere.config.ts"), "export default { reads: [] };\n", "utf8");
      await writeFile(
        join(root, ".adhere", "rules", "every", "RULE.md"),
        '---\ndescription: demo\ninclude: {"names": ["*"]}\n---\n\ndemo()\n',
        "utf8",
      );
      // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
      const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
      expect(stderr.split("\n")[0]).toBe("2 files and 1 rule: 2 checks.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("judges a preset rule only where an override's paths say this repository applies it", async () => {
    const root = join(tmpdir(), `adhere-override-paths-${Date.now()}`);
    const checks = async (overrides: string) => {
      await writeFile(
        join(root, "adhere.config.ts"),
        `export default { reads: [], presets: ["security"], overrides: ${overrides} };\n`,
        "utf8",
      );
      // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
      const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
      return Number(/(\d+) checks/.exec(stderr)?.[1]);
    };
    try {
      for (const directory of ["src/api", "src/web"]) {
        await mkdir(join(root, directory), { recursive: true });
        await writeFile(join(root, directory, "a.ts"), "export const demo = 1;\n", "utf8");
      }
      const everywhere = await checks("{}");
      expect(everywhere).toBeGreaterThan(1);
      // One rule left off one of the two files is one check fewer.
      expect(await checks('{ "security/parameterized-queries": { paths: ["src/api/**"] } }')).toBe(
        everywhere - 1,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("reads a rule written in TypeScript with the package's defineRule, and not the config beside it", async () => {
    const root = join(tmpdir(), `adhere-ts-rule-${Date.now()}`);
    for (const directory of [".adhere/rules/ports", "src"]) {
      await mkdir(join(root, directory), { recursive: true });
    }
    const files: Readonly<Record<string, string>> = {
      "src/a.ts": "export const port = 3000;\n",
      ".adhere/config.ts":
        'import { defineConfig } from "@drkmttr/adhere";\n\nexport default defineConfig({ reads: [] });\n',
      ".adhere/rules/ports/RULE.ts": [
        'import { defineRule } from "@drkmttr/adhere";',
        "",
        "export default defineRule({",
        '  description: "A port must be a branded integer.",',
        '  must: "const port = Port.make(3000);",',
        '  include: { names: ["*.ts"] },',
        "  appendState: (state) => ({ sections: Object.keys(state.code).length }),",
        "});",
        "",
      ].join("\n"),
    };
    for (const [file, text] of Object.entries(files)) {
      await writeFile(join(root, file), text, "utf8");
    }
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const { stderr } = await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
    expect(stderr.split("\n")[0]).toBe("1 file and 1 rule: 1 check.");
  });

  it("judges tests only by a rule about tests", async () => {
    const root = join(tmpdir(), `adhere-tests-${Date.now()}`);
    for (const directory of [".adhere/rules/named", "src", "test"]) {
      await mkdir(join(root, directory), { recursive: true });
    }
    const files: Readonly<Record<string, string>> = {
      "src/a.ts": "export const a = 1;\n",
      "src/a.test.ts": "export const t = 1;\n",
      "test/helper.ts": "export const h = 1;\n",
      "adhere.config.ts": "export default { reads: [] };\n",
      ".adhere/rules/named/RULE.md":
        '---\ndescription: A constant must be named.\ninclude: {"names": ["*.ts"]}\n---\n\nexport const named = 1;\n',
    };
    for (const [file, text] of Object.entries(files)) {
      await writeFile(join(root, file), text, "utf8");
    }
    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    const plan = () =>
      execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root }).then(
        ({ stderr }) => stderr.split("\n")[0],
        ({ stderr }: { readonly stderr: string }) => stderr.split("\n")[0],
      );

    // src/a.ts alone: no rule judges tests.
    expect(await plan()).toBe("1 file and 1 rule: 1 check.");
    await mkdir(join(root, ".adhere", "rules", "tests"), { recursive: true });
    await writeFile(
      join(root, ".adhere", "rules", "tests", "RULE.md"),
      '---\ndescription: A test must be named.\ntests: only\ninclude: {"names": ["*.ts"]}\n---\n\nexport const named = 1;\n',
      "utf8",
    );
    // Now the two tests as well, each judged only by the rule on tests.
    expect(await plan()).toBe("3 files and 2 rules: 3 checks.");
  });

  it("prunes the cache after a run that read every file, keeping other rules' answers, and not after a filtered one", async () => {
    const root = join(tmpdir(), `adhere-prune-${Date.now()}`);
    const cache = join(root, ".adhere", "cache");
    await mkdir(join(cache, "files"), { recursive: true });
    await mkdir(join(root, ".adhere", "rules", "ports"), { recursive: true });
    await writeFile(join(root, "adhere.config.ts"), "export default { reads: [] };\n", "utf8");
    await writeFile(
      join(root, ".adhere", "rules", "ports", "RULE.md"),
      '---\ndescription: A port must be a branded integer.\n---\n\nconst Port = Schema.Int.pipe(Schema.brand("Port"))\n',
      "utf8",
    );
    const source = "export const port = 3000;\n";
    await writeFile(join(root, "server.ts"), source, "utf8");
    // An answer about server.ts as it is, to a rule this run does not have, as another preset leaves.
    const hash = createHash("sha256").update(source).digest("hex");
    await writeFile(
      join(cache, "files", `${hash}.fedcba9876543210.json`),
      '{\n  "answers": {\n    "another-rule": {\n      "probability": 0.9\n    }\n  }\n}\n',
      "utf8",
    );
    // Answers about content no file has, and a file from the layout before content keys.
    const stale = join(cache, "files", `${"0".repeat(64)}.0123456789abcdef.json`);
    const old = join(cache, "f".repeat(64));
    await writeFile(stale, '{\n  "answers": {}\n}\n', "utf8");
    await writeFile(old, "{}", "utf8");
    const exists = (file: string) =>
      stat(file).then(
        () => true,
        () => false,
      );

    // --limit 0 plans the run and judges nothing, so nothing is sent to Jev.
    await execFileAsync("bun", [main, "lint", "--limit", "0", "--filter", "*.ts"], { cwd: root });
    expect([await exists(stale), await exists(old)]).toEqual([true, true]);

    await execFileAsync("bun", [main, "lint", "--limit", "0"], { cwd: root });
    expect([await exists(stale), await exists(old)]).toEqual([false, false]);
    const kept = (await readdir(join(cache, "files"))).filter((name) =>
      name.startsWith(`${hash}.`),
    );
    const texts = await Promise.all(
      kept.map((name) => readFile(join(cache, "files", name), "utf8")),
    );
    expect(texts).toEqual([expect.stringContaining('"another-rule"')]);
  });
});
