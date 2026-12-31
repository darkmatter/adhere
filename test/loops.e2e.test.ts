import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vite-plus/test";

const execFileAsync = promisify(execFile);
const main = join(process.cwd(), "src/main.ts");
/** The `uv` shim, which runs the trainer with python3, and the stand-in `baseten.loops` package. */
const standIns = join(process.cwd(), "test/loops");
const { TYPESAFE_API_KEY: _key, ...keyless } = process.env;

/** The stand-in model's answer without a finding, which is all a tuned adapter gives. */
const CLEAN_CODE = "export const add = (a: number, b: number): number => a + b;";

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

interface Call {
  readonly method: string;
  readonly args: Record<string, unknown>;
}

const made: Array<string> = [];
afterAll(() =>
  Promise.all(made.splice(0).map((path) => rm(path, { recursive: true, force: true }))),
);

/**
 * A project with one code rule and the local judge, and a store and temp
 * directory of its own. `env` is added to the environment of its commands.
 */
const project = async (env: Readonly<Record<string, string>> = {}) => {
  const root = await mkdtemp(join(tmpdir(), "adhere-loops-e2e-"));
  const temp = await mkdtemp(join(tmpdir(), "adhere-loops-e2e-temp-"));
  made.push(root, temp);
  await mkdir(join(root, ".adhere/rules/types/no-any"), { recursive: true });
  await writeFile(join(root, ".adhere/rules/types/no-any/RULE.md"), rule);
  await writeFile(join(root, ".adhere/config.ts"), config);
  let runs = 0;

  /**
   * `adhere <args>` in the project with `input` on stdin, no judge key, a
   * stand-in Baseten key, and the stand-ins in place of uv and the Loops SDK.
   * `calls` is what that one command asked of the SDK.
   */
  const adhere = async (input: string, ...args: ReadonlyArray<string>) => {
    const log = join(temp, `calls-${runs++}.jsonl`);
    const running = execFileAsync("bun", [main, ...args], {
      cwd: root,
      env: {
        ...keyless,
        TMPDIR: temp,
        XDG_CONFIG_HOME: join(root, "config"),
        XDG_DATA_HOME: join(temp, "data"),
        PATH: `${join(standIns, "bin")}${delimiter}${process.env.PATH}`,
        PYTHONPATH: join(standIns, "stand-in"),
        // Keeps `__pycache__` out of the checkout.
        PYTHONDONTWRITEBYTECODE: "1",
        BASETEN_API_KEY: "stand-in",
        BASETEN_LOOPS_STAND_IN_LOG: log,
        ...env,
      },
    });
    running.child.stdin?.end(input);
    const result = await running.then(
      (output) => ({ ...output, code: 0 }),
      (error: { readonly stdout: string; readonly stderr: string; readonly code: number }) => error,
    );
    const calls: ReadonlyArray<Call> = (await readFile(log, "utf8").catch(() => ""))
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Call);
    return { ...result, calls };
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

const methodsOf = (calls: ReadonlyArray<Call>, ...methods: ReadonlyArray<string>) =>
  calls.filter((call) => methods.includes(call.method));

/** The advantage each answer of a training call was given, in the order the answers were sampled. */
const advantagesOf = (call: Call | undefined): ReadonlyArray<number> =>
  (
    (call?.args["data"] ?? []) as ReadonlyArray<{
      readonly loss_fn_inputs: { readonly advantages: { readonly data: ReadonlyArray<number> } };
    }>
  ).map((datum) => datum.loss_fn_inputs.advantages.data.at(-1) ?? 0);

/** The different user prompts a command put to the model's chat template, sorted. */
const promptsOf = (calls: ReadonlyArray<Call>): ReadonlyArray<string> =>
  [
    ...new Set(
      methodsOf(calls, "apply_chat_template").flatMap((call) => {
        // The stand-in logs the messages as the trainer passed them.
        const conversation = call.args["conversation"] as ReadonlyArray<{
          readonly role: string;
          readonly content: string;
        }>;
        return conversation
          .filter((message) => message.role === "user")
          .map((message) => message.content);
      }),
    ),
  ].toSorted();

const deactivatedRun: Call = { method: "deactivate_run", args: { run_id: "fake-run" } };

describe("adhere loops", () => {
  it("trains on captured prompts, answers with the adapter, compares it with the base model, and refuses a run past the spend limit", async () => {
    const { adhere, turn, kept } = await project();
    const prompts = [
      "Write a TypeScript function that adds two numbers.",
      "Write a TypeScript function that parses a port number.",
    ];
    for (const [index, prompt] of prompts.entries()) await turn(`session-${index}`, prompt);

    // Two steps of one prompt, three answers each: the stand-in's clean, `: any` and no-code answers.
    const train = (...flags: ReadonlyArray<string>) =>
      adhere(
        "",
        "loops",
        "train",
        "--yes",
        "--steps",
        "2",
        "--batch",
        "1",
        "--group-size",
        "3",
        "--held-out",
        "1",
        ...flags,
      );
    const trained = await train("--max-usd", "1");
    expect(trained.stderr).toContain("Step 2 of 2");
    expect(trained.code).toBe(0);
    const passes = methodsOf(trained.calls, "forward_backward");
    expect(passes.map((call) => call.args["loss_fn"])).toEqual(["cispo", "cispo"]);
    for (const pass of passes) {
      const [clean = 0, , noCode = 0] = advantagesOf(pass);
      expect(advantagesOf(pass)).toHaveLength(3);
      expect(clean).toBeGreaterThan(0);
      expect(noCode).toBeLessThan(0);
    }
    expect(methodsOf(trained.calls, "optim_step")).toHaveLength(2);
    expect(trained.calls).toContainEqual(deactivatedRun);
    const adapter = await kept("adapter.json");
    expect(JSON.parse(adapter)).toMatchObject({
      runId: "fake-run",
      adapter: "bt://loops:fake-run/sampler_weights/step-2",
      steps: 2,
    });
    const heldOut = (await kept("held-out.jsonl"))
      .trim()
      .split("\n")
      .map((line) => {
        const prompt: { readonly text: string } = JSON.parse(line);
        return prompt.text;
      });
    expect(heldOut).toHaveLength(1);
    expect(prompts).toContain(heldOut[0]);
    // Training saw the other prompt and never the held-out one, or the comparison would mean nothing.
    expect(promptsOf(trained.calls)).toEqual(prompts.filter((prompt) => !heldOut.includes(prompt)));

    const asked = await adhere("", "loops", "ask", "Write a function that adds two numbers.");
    expect(asked.stdout).toContain(CLEAN_CODE);
    expect(asked.code).toBe(0);

    // One held-out prompt, three answers from each model.
    const compared = await adhere("", "loops", "compare", "--json");
    expect(compared.code).toBe(0);
    expect(promptsOf(compared.calls)).toEqual(heldOut);
    const comparison = JSON.parse(compared.stdout);
    expect(comparison).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-2",
      prompts: 1,
      samples: 3,
      base: { answers: 3, unscored: 0, findings: 1, withCode: 2 },
      tuned: { answers: 3, unscored: 0, findings: 0, withCode: 3 },
      tunedAllCode: true,
    });
    expect(comparison.tuned.findings).toBeLessThan(comparison.base.findings);
    expect(
      comparison.answers
        .filter((answer: { readonly target: string }) => answer.target === "tuned")
        .map((answer: { readonly text: string }) => answer.text.includes(CLEAN_CODE)),
    ).toEqual([true, true, true]);
    expect(
      methodsOf(compared.calls, "create_sampling_client").map((call) => call.args["scope"]),
    ).toEqual(["serverless", "serverless"]);
    // Each sampler is stopped after its answers, and again by the cleanup that ends every job.
    expect(
      new Set(
        methodsOf(compared.calls, "deactivate_sampler").map((call) => call.args["sampler_id"]),
      ),
    ).toEqual(new Set(["fake-sampler-1", "fake-sampler-2"]));

    // Under the cost of one step: nothing trains, the run is stopped, and the saved adapter stays.
    const refused = await train("--max-usd", "0.000001");
    expect(refused.stderr).toContain("spend limit");
    expect(refused.code).toBe(1);
    expect(methodsOf(refused.calls, "forward_backward", "optim_step")).toEqual([]);
    expect(refused.calls).toContainEqual(deactivatedRun);
    expect(await kept("adapter.json")).toBe(adapter);
  }, 60_000);

  it("keeps the record of a left-over run when deactivating it fails", async () => {
    const { adhere, turn, loops, kept } = await project({
      BASETEN_LOOPS_STAND_IN_FAIL: "deactivate_run",
    });
    // The hook's turn makes the project's folder in the store.
    await turn("one", "Write a TypeScript function that adds two numbers.");
    await mkdir(await loops(), { recursive: true });
    // What a killed command left: a process id no system gives out, and the run it started.
    await writeFile(
      join(await loops(), "active.json"),
      `${JSON.stringify({ pid: 2 ** 31 - 1, runs: ["left-over-run"], samplers: [] })}\n`,
    );

    const failed = await adhere("", "loops", "train", "--yes", "--held-out", "0");
    expect(failed.stderr).toContain("may still be active and billing");
    expect(failed.code).toBe(1);
    expect(JSON.parse(await kept("active.json"))).toMatchObject({
      runs: ["left-over-run"],
      samplers: [],
    });
  }, 30_000);
});
