import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { Prices } from "#loops/baseten/protocol.ts";
import { Schema } from "effect";
import { afterEach, describe, expect, it, onTestFinished } from "vite-plus/test";

const loops = join(process.cwd(), "test", "loops", "baseten");
const fixture = join(loops, "run.ts");
/** The `uv` shim and the score command. */
const standIns = join(loops, "bin");
/** Bun's own binary, not a launcher that needs PATH: one run has nothing on its PATH. */
const bun = execFileSync("bun", ["-e", "console.log(process.execPath)"], {
  encoding: "utf8",
}).trim();

const trainJob = {
  mode: "train",
  model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
  system: "Answer with complete code in fenced code blocks.",
  prompts: [
    { id: "a", text: "Write a function that adds two numbers." },
    { id: "b", text: "Write a function that adds two numbers, typed." },
  ],
  steps: 2,
  batch: 1,
  groupSize: 3,
  maxTokens: 256,
  maxSeqLen: 8192,
  learningRate: 0.00002,
  rank: 8,
  maxUsd: 1,
  score: [join(standIns, "score")],
  cleanup: { runs: [], samplers: [] },
};

interface Call {
  readonly method: string;
  readonly args: Record<string, unknown>;
}

let directory: string;
const log = () => join(directory, "calls.jsonl");

/** What the stand-in SDK was asked so far. */
const calls = async (): Promise<ReadonlyArray<Call>> =>
  existsSync(log())
    ? (await readFile(log(), "utf8"))
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as Call)
    : [];

const methods = async () => (await calls()).map((call) => call.method);

/** Starts the fixture on a job, in a directory of its own, with the stand-ins in place of uv and the SDK. */
const start = async (job: object, env: Record<string, string> = {}) => {
  directory = await mkdtemp(join(tmpdir(), "adhere-loops-"));
  const child = spawn(bun, [fixture, JSON.stringify({ ...job, cwd: directory })], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PATH: `${standIns}${delimiter}${process.env.PATH}`,
      PYTHONPATH: join(loops, "stand-in"),
      // Keeps `__pycache__` out of the checkout.
      PYTHONDONTWRITEBYTECODE: "1",
      XDG_DATA_HOME: join(directory, "data"),
      BASETEN_LOOPS_STAND_IN_LOG: log(),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const done = new Promise<{
    code: number | null;
    events: ReadonlyArray<Record<string, unknown>>;
    stderr: string;
  }>((resolve) =>
    child.on("close", (code) =>
      resolve({
        code,
        events: stdout
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => JSON.parse(line) as Record<string, unknown>),
        stderr,
      }),
    ),
  );
  return { child, done };
};

const run = async (job: object, env: Record<string, string> = {}) => (await start(job, env)).done;

const names = (events: ReadonlyArray<Record<string, unknown>>) =>
  events.map((event) => event["event"]);

const deactivatedRun = { method: "deactivate_run", args: { run_id: "fake-run" } };

afterEach(() => rm(directory, { recursive: true, force: true }));

describe("runLoops", () => {
  it("trains, reports the adapter and stops the run", async () => {
    const { code, events } = await run(trainJob);
    expect(names(events)).toEqual(["run", "step", "step", "result", "stopped"]);
    expect(events[0]).toMatchObject({
      runId: "fake-run",
      prices: { prefill: 0.15, sample: 0.6, train: 1.2 },
    });
    expect(events[1]).toMatchObject({ step: 1, usable: 1, answers: 3, withCode: 2 });
    expect(events[3]).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-2",
      steps: 2,
      expiresAt: "2027-01-20T00:00:00+00:00",
    });
    expect(events[3]?.["spentUsd"]).toBeGreaterThan(0);
    expect(events[4]).toEqual({ event: "stopped", runs: ["fake-run"], samplers: [] });
    expect(code).toBe(0);
    const made = await calls();
    const passes = made.filter((call) => call.method === "forward_backward");
    expect(passes.map((call) => call.args["loss_fn"])).toEqual(["cispo", "cispo"]);
    expect(made.filter((call) => call.method === "optim_step")).toHaveLength(2);
    expect(made.at(-1)).toEqual(deactivatedRun);
  });

  it("keeps the adapter of the steps applied when later answers all score alike", async () => {
    const { code, events } = await run(
      { ...trainJob, steps: 3 },
      { BASETEN_LOOPS_STAND_IN_ALIKE_AFTER: "1" },
    );
    expect(names(events)).toEqual(["run", "step", "result", "stopped"]);
    expect(events[2]).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-1",
      steps: 1,
    });
    expect(code).toBe(0);
  });

  it("keeps the adapter of the finished steps when a later step fails", async () => {
    // The third step is applied but its checkpoint is not saved, so the adapter is the second's.
    const { code, events, stderr } = await run(
      { ...trainJob, steps: 4 },
      {
        BASETEN_LOOPS_STAND_IN_FAIL: "save_weights_and_get_sampling_client",
        BASETEN_LOOPS_STAND_IN_FAIL_AFTER: "3",
      },
    );
    expect(names(events)).toEqual(["run", "step", "step", "result", "stopped"]);
    expect(events[3]).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-2",
      steps: 2,
    });
    expect(events[4]).toEqual({ event: "stopped", runs: ["fake-run"], samplers: [] });
    expect(code).toBe(0);
    // One line that says what failed, after how many steps, and that the adapter is kept.
    expect(stderr).toMatch(
      /after 2 of 4 steps.*kept.*stand-in failure in save_weights_and_get_sampling_client/,
    );
    expect((await calls()).at(-1)).toEqual(deactivatedRun);
  });

  it("reports the adapter without an expiry when the expiry cannot be read", async () => {
    const { code, events, stderr } = await run(trainJob, {
      BASETEN_LOOPS_STAND_IN_FAIL: "get_checkpoint",
    });
    expect(names(events)).toEqual(["run", "step", "step", "result", "stopped"]);
    expect(events[3]).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-2",
      steps: 2,
      expiresAt: null,
    });
    expect(code).toBe(0);
    expect(stderr).toMatch(/expiry could not be read.*stand-in failure in get_checkpoint/);
  });

  it("keeps the step the spend limit allowed and stops at the one it refuses", async () => {
    const job = { ...trainJob, prompts: trainJob.prompts.slice(0, 1) };
    // One step first, to read what the limit is made of: the prices and the prompt's tokens.
    const probe = await run({ ...job, steps: 1 });
    const prices = Schema.decodeUnknownSync(Prices)(probe.events[0]?.["prices"]);
    const sampled = (await calls()).find((call) => call.method === "sample");
    const prompt = Schema.decodeUnknownSync(Schema.Struct({ chunks: Schema.Array(Schema.Int) }))(
      sampled?.args["prompt"],
    ).chunks.length;
    await rm(directory, { recursive: true });
    // What every step spends at least: its prefill.
    const prefill = (job.groupSize * prompt * prices.prefill) / 1_000_000;
    // What a step spends at most: answers of full length, each trained on with its prompt.
    const worst =
      prefill +
      (job.groupSize * (job.maxTokens * prices.sample + (prompt + job.maxTokens) * prices.train)) /
        1_000_000;
    // Room for one whole step, and after it for less than another.
    const maxUsd = worst + prefill / 2;
    const { code, events } = await run({ ...job, maxUsd });
    expect(names(events)).toEqual(["run", "step", "limit", "result", "stopped"]);
    expect(events[2]).toMatchObject({ maxUsd });
    expect(events[3]).toMatchObject({
      adapter: "bt://loops:fake-run/sampler_weights/step-1",
      steps: 1,
    });
    expect(code).toBe(0);
  });

  it("stops before sampling when one step could pass the spend limit", async () => {
    const { code, events, stderr } = await run({ ...trainJob, maxUsd: 0.000001 });
    expect(names(events)).toEqual(["run", "limit", "error", "stopped"]);
    expect(events[1]).toMatchObject({ spentUsd: 0, maxUsd: 0.000001 });
    expect(code).toBe(1);
    expect(stderr).toContain("spend limit");
    const made = await methods();
    expect(made).not.toContain("sample");
    expect(made).not.toContain("forward_backward");
    expect(made.at(-1)).toBe("deactivate_run");
  });

  it("fails the stream with the SDK's error and stops the run", async () => {
    const { code, events, stderr } = await run(trainJob, {
      BASETEN_LOOPS_STAND_IN_FAIL: "forward_backward",
    });
    const message = "RuntimeError: stand-in failure in forward_backward";
    expect(names(events)).toEqual(["run", "error", "stopped"]);
    expect(events[1]).toEqual({ event: "error", message });
    expect(code).toBe(1);
    expect(stderr).toContain(message);
    const made = await calls();
    expect(made.map((call) => call.method)).not.toContain("optim_step");
    expect(made.at(-1)).toEqual(deactivatedRun);
  });

  it("stops the run when it is interrupted in the middle of a call", async () => {
    const { child, done } = await start(trainJob, {
      BASETEN_LOOPS_STAND_IN_HANG: "forward_backward",
    });
    const script = join(directory, "data", "adhere", "loops", "adhere_loops.py");
    // The stand-in hangs for ever, so no ending of this test may leave it running, a timeout
    // included.
    onTestFinished(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        // As a user would, so that the fixture stops the script.
        child.kill("SIGINT");
        // A real timer: the wait is for a real process, which no fake clock moves.
        const lastResort = setTimeout(() => child.kill("SIGKILL"), 5_000);
        await exited;
        clearTimeout(lastResort);
      }
      // The script is in a process group of its own, so it can outlive the fixture however
      // the fixture ended. Nothing matches when the fixture stopped it.
      spawnSync("pkill", ["-KILL", "-f", script]);
    });
    await expect.poll(methods, { timeout: 20_000 }).toContain("forward_backward");
    child.kill("SIGINT");
    const { events } = await done;
    expect(names(events)).not.toContain("result");
    const made = await calls();
    expect(made.map((call) => call.method)).not.toContain("optim_step");
    expect(made.at(-1)).toEqual(deactivatedRun);
  }, 30_000);

  it("names uv when uv is not on PATH", async () => {
    const { code, events, stderr } = await run(trainJob, { PATH: "" });
    expect(events).toEqual([]);
    expect(code).toBe(1);
    expect(stderr).toContain("uv");
    expect(await calls()).toEqual([]);
  });
});
