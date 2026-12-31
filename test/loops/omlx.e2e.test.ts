import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { project } from "./project.ts";

const BASE = "Qwen4.1-8B-MLX-4bit";
/** How oMLX lists a LoRA adapter: the model, then the profile that loads it. */
const TUNED = `${BASE}:adhere`;
const KEY = "stand-in-key";

const code = (source: string) => `Here it is.\n\n\`\`\`ts\n${source}\n\`\`\`\n`;
const CLEAN = code("export const add = (a: number, b: number): number => a + b;");
/** What each model answers, in turn. The local judge flags `: any`, and oMLX leaves an empty answer out. */
const ANSWERS: Readonly<Record<string, ReadonlyArray<string | undefined>>> = {
  [BASE]: [CLEAN, code("export const add = (a: any, b: any) => a + b;"), undefined],
  [TUNED]: [CLEAN],
};

interface Asked {
  readonly route: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: {
    readonly model: string;
    readonly messages: ReadonlyArray<{ readonly role: string; readonly content: string }>;
  };
}

const failure = (message: string, type: string) =>
  JSON.stringify({ error: { message, type, param: null, code: null } });

/**
 * Stands in for an oMLX server: its routes, its bodies and its status codes,
 * as omlx/server.py of 0.8.10 has them. It wants `KEY`. An answer comes after
 * the spaces oMLX sends while it works, and so does `fails`, the message of a
 * failure it only finds out then: the status is 200 by that time.
 */
const omlx = async ({ fails }: { readonly fails?: string } = {}) => {
  const asked: Array<Asked> = [];
  let answered = 0;
  const server = createServer(async (request, response) => {
    const route = `${request.method} ${request.url}`;
    const sent = await text(request);
    const send = (status: number, body: string) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body);
    };
    asked.push({ route, headers: request.headers, body: sent === "" ? null : JSON.parse(sent) });
    const known = route === "GET /v1/models" || route === "POST /v1/chat/completions";
    if (!known) return send(404, '{"detail":"Not Found"}');
    if (request.headers.authorization !== `Bearer ${KEY}`) {
      return send(401, failure("Invalid API key", "authentication_error"));
    }
    if (request.method === "GET") {
      const data = Object.keys(ANSWERS).map((id) => ({ id, object: "model", owned_by: "omlx" }));
      return send(200, JSON.stringify({ object: "list", data }));
    }
    const { model } = JSON.parse(sent);
    const answers = ANSWERS[model] ?? [];
    const content = answers[answered++ % answers.length];
    const message = { role: "assistant", content };
    send(
      200,
      `   ${
        fails === undefined
          ? JSON.stringify({
              object: "chat.completion",
              model,
              choices: [{ index: 0, message, finish_reason: "stop" }],
            })
          : failure(fails, "server_error")
      }`,
    );
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  onTestFinished(() => void server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, url: `${origin}/v1`, asked };
};

const PROMPT = "Write a TypeScript function that adds two numbers.";

describe("adhere loops on an oMLX server", () => {
  it("records two served models without sending a prompt, answers with the tuned one, and compares both", async () => {
    const server = await omlx();
    const { adhere, turn, kept } = await project({ OMLX_API_KEY: KEY });
    await turn("one", PROMPT);

    const used = await adhere(
      "",
      "loops",
      "use",
      "--url",
      `${server.url}/`,
      "--base",
      BASE,
      "--tuned",
      TUNED,
    );
    expect(used.stderr).toBe("");
    expect(used.code).toBe(0);
    expect(used.stdout).toContain(`Tuned model: ${TUNED}`);
    expect(used.stdout).toContain(`1 held out, which adhere loops compare sends to ${server.url}`);
    expect(server.asked.map(({ route }) => route)).toEqual(["GET /v1/models"]);
    expect(JSON.parse(await kept("tuned.json"))).toMatchObject({
      models: { _tag: "omlx", url: server.url, base: BASE, tuned: TUNED },
      heldOut: [{ text: PROMPT }],
    });

    server.asked.length = 0;
    const asked = await adhere("", "loops", "ask", "Add two numbers.");
    expect(asked).toMatchObject({ code: 0, stdout: `${CLEAN}\n`, stderr: "" });
    expect(server.asked.at(-1)?.body).toMatchObject({
      model: TUNED,
      messages: [{ role: "system" }, { role: "user", content: "Add two numbers." }],
      max_tokens: 1024,
      tool_choice: "none",
      chat_template_kwargs: { enable_thinking: false },
    });

    server.asked.length = 0;
    const compared = await adhere("", "loops", "compare", "--json");
    expect(compared.stderr).toBe("");
    expect(compared.code).toBe(0);
    expect(JSON.parse(compared.stdout)).toMatchObject({
      models: { base: BASE, tuned: TUNED },
      prompts: 1,
      samples: 3,
      base: { answers: 3, unscored: 0, findings: 1, withCode: 2 },
      tuned: { answers: 3, unscored: 0, findings: 0, withCode: 3 },
      tunedAllCode: true,
      spentUsd: 0,
    });
    const completions = server.asked.filter(({ route }) => route.startsWith("POST"));
    expect(completions.map(({ body }) => [body.model, body.messages.at(-1)?.content])).toEqual([
      ...Array.from({ length: 3 }, () => [BASE, PROMPT]),
      ...Array.from({ length: 3 }, () => [TUNED, PROMPT]),
    ]);
  }, 60_000);

  it("refuses a model the server does not serve, one model twice, a wrong or missing key, and a wrong address, and records nothing", async () => {
    const server = await omlx();
    const { adhere, turn, kept } = await project({ OMLX_API_KEY: KEY });
    const wrongKey = await project({ OMLX_API_KEY: "another-key" });
    const keyless = await project();
    await turn("one", PROMPT);
    await wrongKey.turn("one", PROMPT);
    await keyless.turn("one", PROMPT);
    const flags = ["loops", "use", "--base", BASE, "--tuned"];

    const unserved = await adhere("", ...flags, `${BASE}:other`, "--url", server.url);
    expect(unserved.stderr).toContain(
      `does not serve ${BASE}:other. It serves: ${BASE}, ${TUNED}.`,
    );
    const refused = await wrongKey.adhere("", ...flags, TUNED, "--url", server.url);
    expect(refused.stderr).toContain("refused the API key");
    const unkeyed = await keyless.adhere("", ...flags, TUNED, "--url", server.url);
    expect(unkeyed.stderr).toContain("No oMLX API key. Run `adhere login`");
    const same = await adhere("", ...flags, BASE, "--url", server.url);
    expect(same.stderr).toContain(`both name ${BASE}`);
    const misplaced = await adhere("", ...flags, TUNED, "--url", server.origin);
    expect(misplaced.stderr).toContain("Its address ends in /v1.");
    for (const { code } of [unserved, refused, unkeyed, same, misplaced]) expect(code).toBe(1);
    await expect(kept("tuned.json")).rejects.toThrow("ENOENT");
  }, 60_000);

  it("says which tuned model it replaced", async () => {
    const server = await omlx();
    const { adhere, turn } = await project({ OMLX_API_KEY: KEY });
    await turn("one", PROMPT);
    const use = (base: string, tuned: string) =>
      adhere("", "loops", "use", "--url", server.url, "--base", base, "--tuned", tuned);
    expect((await use(BASE, TUNED)).stdout).not.toContain("Replaced");
    expect((await use(TUNED, BASE)).stdout).toContain(`Replaced: ${TUNED}`);
  }, 60_000);

  it("fails the comparison when the server fails after its answer began", async () => {
    const server = await omlx({ fails: "Model ran out of memory" });
    const { adhere, turn } = await project({ OMLX_API_KEY: KEY });
    await turn("one", PROMPT);
    const used = await adhere(
      "",
      "loops",
      "use",
      "--url",
      server.url,
      "--base",
      BASE,
      "--tuned",
      TUNED,
    );
    expect(used.code).toBe(0);

    const compared = await adhere("", "loops", "compare", "--json");
    expect(compared.stderr).toContain("refused: Model ran out of memory");
    expect(compared).toMatchObject({ code: 1, stdout: "" });
  }, 60_000);
});
