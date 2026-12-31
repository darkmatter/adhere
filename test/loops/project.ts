import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect } from "vite-plus/test";

const execFileAsync = promisify(execFile);
const main = join(process.cwd(), "src/main.ts");
/** No key of the developer's own reaches a command here. */
const {
  TYPESAFE_API_KEY: _judge,
  BASETEN_API_KEY: _baseten,
  OMLX_API_KEY: _omlx,
  ...keyless
} = process.env;

/** A local judge in place of Jev: it flags code that holds `: any`, on the line that does. */
const config = `export default {
  reads: [],
  provider: {
    model: "loops-test",
    ask: async (state, questions) => {
      const flagged = Object.entries(state.code ?? {}).find(([, text]) => String(text).includes(": any"));
      return {
        answers: Object.fromEntries(
          questions.map((question) => {
            if (question.type !== "choice") {
              return [question.id, question.id.startsWith("sufficient:") ? 0.9 : flagged ? 0.95 : 0.05];
            }
            const options = Object.keys(question.options);
            const line = options.find((option) => String(question.options[option]).includes(": any"));
            return [question.id, (/^(start|end):/.test(question.id) ? line : flagged?.[0]) ?? options[0]];
          }),
        ),
      };
    },
  },
};
`;

const rule =
  '---\ndescription: A value is never typed any.\ninclude: {"names": ["*.ts"]}\n---\n\n## Never\n\n```ts\nconst port: any = 3000;\n```\n';

const made: Array<string> = [];
afterAll(() =>
  Promise.all(made.splice(0).map((path) => rm(path, { recursive: true, force: true }))),
);

/** A new directory, removed after the file's tests. */
export const directory = async () => {
  const path = await mkdtemp(join(tmpdir(), "adhere-loops-e2e-"));
  made.push(path);
  return path;
};

/**
 * A project for the `adhere loops` tests, with one code rule and the local
 * judge, and a store and temp directory of its own. `env` is added to the
 * environment of its commands.
 */
export const project = async (env: Readonly<Record<string, string>> = {}) => {
  const root = await directory();
  const temp = await directory();
  await mkdir(join(root, ".adhere/rules/types/no-any"), { recursive: true });
  await writeFile(join(root, ".adhere/rules/types/no-any/RULE.md"), rule);
  await writeFile(join(root, ".adhere/config.ts"), config);

  /** `adhere <args>` in the project, with `input` on stdin. */
  const adhere = async (input: string, ...args: ReadonlyArray<string>) => {
    const running = execFileAsync("bun", [main, ...args], {
      cwd: root,
      env: {
        ...keyless,
        TMPDIR: temp,
        XDG_CONFIG_HOME: join(root, "config"),
        XDG_DATA_HOME: join(temp, "data"),
        ...env,
      },
    });
    running.child.stdin?.end(input);
    return running.then(
      (output) => ({ ...output, code: 0 }),
      (error: { readonly stdout: string; readonly stderr: string; readonly code: number }) => error,
    );
  };

  /** One finished agent turn that began with `prompt`, as Claude Code and Codex report it to the hook. */
  const turn = async (session: string, prompt: string) => {
    for (const event of [
      { hook_event_name: "UserPromptSubmit", prompt },
      { hook_event_name: "Stop", last_assistant_message: "Done." },
    ]) {
      const answered = await adhere(
        JSON.stringify({ session_id: session, transcript_path: "/dev/null", cwd: root, ...event }),
        "lint",
        "--type",
        "transcript",
        "--hook",
      );
      expect(answered).toMatchObject({ code: 0, stdout: "" });
    }
  };

  /** Where `adhere loops` keeps its files for the project: the one project folder of the store, then `loops/`. */
  const loops = async () => {
    const transcripts = join(temp, "data/adhere/transcripts");
    const [folder = ""] = await readdir(transcripts);
    return join(transcripts, folder, "loops");
  };

  /** One file `adhere loops` keeps for the project. */
  const kept = async (name: string) => readFile(join(await loops(), name), "utf8");

  return { adhere, turn, loops, kept };
};
