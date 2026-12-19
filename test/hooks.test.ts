import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { ConfigProvider, Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { installHooks } from "../src/hooks.ts";
import { realFileSystem } from "./audit.fixtures.ts";

const exec = promisify(execFile);

describe("transcript hook installation", () => {
  let root: string;
  let home: string;
  let claude: string;
  let codex: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "adhere hooks-")));
    home = join(root, "home");
    claude = join(root, ".claude/settings.json");
    codex = join(root, ".codex/hooks.json");
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const install = (scope: "project" | { user: string[] }, both = false) =>
    Effect.runPromise(
      installHooks(["claude", "codex"], scope, root, both).pipe(
        Effect.provide(realFileSystem),
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({ HOME: home, CODEX_HOME: join(home, "custom") }),
          ),
        ),
      ),
    );

  it("merges missing events once, retaining unrelated settings and filtered handlers", async () => {
    const existing = {
      matcher: "Edit",
      hooks: [{ type: "command", command: "check", timeout: 30 }],
    };
    const permissions = { allow: ["Read"] };
    await mkdir(join(root, ".claude"));
    await writeFile(
      claude,
      JSON.stringify({ permissions, hooks: { PostToolUse: [existing], PreToolUse: [existing] } }),
    );
    await install("project");
    const first = await readFile(claude, "utf8");
    const group = {
      hooks: [
        {
          type: "command",
          command: 'cd "$CLAUDE_PROJECT_DIR" && adhere lint --type transcript --hook',
        },
      ],
    };
    expect(JSON.parse(first)).toEqual({
      permissions,
      hooks: {
        PreToolUse: [existing],
        PostToolUse: [existing, group],
        PostToolUseFailure: [group],
        UserPromptSubmit: [group],
        Stop: [group],
        SubagentStop: [group],
      },
    });
    const other = await readFile(codex, "utf8");
    expect(Object.keys(JSON.parse(other).hooks).sort()).toEqual([
      "PostToolUse",
      "Stop",
      "SubagentStop",
      "UserPromptSubmit",
    ]);
    await install("project");
    expect(await readFile(claude, "utf8")).toBe(first);
    expect(await readFile(codex, "utf8")).toBe(other);
    expect(existsSync(home)).toBe(false);
  });

  it("keeps manual Codex commands and their flags while adding --both to new events", async () => {
    const command = 'cd "$(git rev-parse --show-toplevel)" && adhere lint --type transcript --hook';
    const tool = { hooks: [{ type: "command", command }] };
    const stop = { hooks: [{ type: "command", command: `${command} --deny-warnings` }] };
    await mkdir(join(root, ".codex"));
    await writeFile(codex, JSON.stringify({ hooks: { PostToolUse: [tool], Stop: [stop] } }));
    await install("project", true);
    const { hooks } = JSON.parse(await readFile(codex, "utf8"));
    expect(hooks.PostToolUse).toEqual([tool]);
    expect(hooks.Stop).toEqual([stop]);
    expect(hooks.UserPromptSubmit).toEqual([
      {
        hooks: [
          {
            type: "command",
            command:
              'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" && adhere lint --type transcript --hook --both',
          },
        ],
      },
    ]);
  });

  it("refreshes the project command when --both is toggled", async () => {
    await install("project");
    let hooks = JSON.parse(await readFile(codex, "utf8")).hooks;
    const base = hooks.Stop[0].hooks[0].command;
    expect(base).toBe(
      'cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" && adhere lint --type transcript --hook',
    );
    await install("project", true);
    hooks = JSON.parse(await readFile(codex, "utf8")).hooks;
    expect(hooks.Stop).toHaveLength(1);
    expect(hooks.Stop[0].hooks[0].command).toBe(`${base} --both`);
    await install("project");
    hooks = JSON.parse(await readFile(codex, "utf8")).hooks;
    expect(hooks.Stop).toHaveLength(1);
    expect(hooks.Stop[0].hooks[0].command).toBe(base);
  });

  it.each(["{", "[]", '{"hooks":{"Stop":{}}}'])(
    "refuses %s before changing either file",
    async (text) => {
      await mkdir(join(root, ".codex"));
      await writeFile(codex, text);
      await expect(install("project")).rejects.toThrow(codex);
      expect(await readFile(codex, "utf8")).toBe(text);
      expect(existsSync(claude)).toBe(false);
    },
  );

  it("does not install a project hook through a link to user settings", async () => {
    await mkdir(home);
    await symlink(home, join(root, ".claude"), "dir");
    await expect(install("project")).rejects.toThrow("Cannot isolate project hooks");
    expect(existsSync(join(home, "settings.json"))).toBe(false);
  });

  it("runs pinned user hooks without a config, from the project root or outside Git", async () => {
    const executable = join(root, "Adhere's bin $1", "adhere");
    await mkdir(join(root, "Adhere's bin $1"));
    const source = join(root, "Adhere's source $2.ts");
    await writeFile(executable, '#!/bin/sh\nprintf "%s\\n" "$PWD" "$@"\n', { mode: 0o700 });
    await install({ user: [join(root, "old", "adhere")] }, true);
    await install({ user: [executable, source] }, true);
    expect(existsSync(claude) || existsSync(codex)).toBe(false);
    const nested = join(root, "nested");
    await mkdir(nested);
    const files = [join(home, ".claude/settings.json"), join(home, "custom/hooks.json")];
    const commands = await Promise.all(
      files.map(async (file): Promise<string> => {
        const { hooks } = JSON.parse(await readFile(file, "utf8"));
        expect(hooks.Stop).toHaveLength(1);
        expect(hooks.Stop[0].hooks).toHaveLength(1);
        return hooks.Stop[0].hooks[0].command;
      }),
    );
    const run = (command: string, project: string) =>
      exec("sh", ["-c", command], {
        cwd: nested,
        env: { ...process.env, CLAUDE_PROJECT_DIR: project, GIT_CEILING_DIRECTORIES: root },
      });
    for (const command of commands) {
      expect((await run(command, nested)).stdout).toBe(
        `${nested}\n${source}\nlint\n--type\ntranscript\n--hook\n--both\n`,
      );
    }
    await exec("git", ["init", "-q"], { cwd: root });
    for (const command of commands) {
      const { stdout } = await exec("sh", ["-c", command], {
        cwd: nested,
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      });
      expect(stdout).toBe(`${root}\n${source}\nlint\n--type\ntranscript\n--hook\n--both\n`);
    }
  });

  it("replaces old guarded user hooks in place while retaining unrelated settings", async () => {
    const file = join(home, ".claude/settings.json");
    const args = "lint --type transcript --hook";
    const legacy =
      'cd "$CLAUDE_PROJECT_DIR" || exit 1; [ -f .adhere/config.ts ] || [ -f adhere.config.ts ] || [ -f .adhere.config.ts ] || exit 0; ';
    const other = { type: "command", command: "echo done" };
    const commands = [
      legacy + `'/old/adhere' ${args} # adhere`,
      legacy + `adhere ${args} --both`,
      `cd "$CLAUDE_PROJECT_DIR" || exit 1; '/old/adhere' ${args} --both # adhere`,
    ];
    const events = ["Stop", "SubagentStop", "PostToolUse"];
    const settings = {
      permissions: { allow: ["Read"] },
      hooks: Object.fromEntries(
        events.map((event, i) => [
          event,
          [{ hooks: [other, { type: "command", command: commands[i], timeout: 60 }] }],
        ]),
      ),
    };
    await mkdir(join(home, ".claude"), { recursive: true });
    await writeFile(file, JSON.stringify(settings));
    await install({ user: ["/new/adhere"] }, true);
    const first = await readFile(file, "utf8");
    const { hooks, permissions } = JSON.parse(first);
    expect(permissions).toEqual(settings.permissions);
    for (const event of events) {
      expect(hooks[event]).toEqual([
        {
          hooks: [
            other,
            {
              type: "command",
              command: `cd "$CLAUDE_PROJECT_DIR" || exit 1; '/new/adhere' ${args} --both # adhere`,
              timeout: 60,
            },
          ],
        },
      ]);
    }
    await install({ user: ["/new/adhere"] }, true);
    expect(await readFile(file, "utf8")).toBe(first);
    await install({ user: ["/new/adhere"] });
  });
});
