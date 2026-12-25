import { describe, expect, it } from "vite-plus/test";
import { codeBlocksOf, rewardOf } from "../src/loops/reward.ts";

const counts = Array.from({ length: 51 }, (_, findings) => findings);

describe("rewardOf", () => {
  it("never scores more findings higher", () => {
    for (const hasCode of [true, false]) {
      for (const findings of counts) {
        expect(rewardOf({ findings: findings + 1, hasCode })).toBeLessThanOrEqual(
          rewardOf({ findings, hasCode }),
        );
      }
    }
  });

  it("gives the top score only to code without findings", () => {
    expect(rewardOf({ findings: 0, hasCode: true })).toBe(1);
    for (const findings of counts) {
      expect(rewardOf({ findings, hasCode: false })).toBeLessThan(1);
    }
  });

  it("scores any answer with code above any answer without", () => {
    const lowestWithCode = Math.min(
      ...counts.map((findings) => rewardOf({ findings, hasCode: true })),
    );
    const highestWithout = Math.max(
      ...counts.map((findings) => rewardOf({ findings, hasCode: false })),
    );
    expect(lowestWithCode).toBeGreaterThan(highestWithout);
  });
});

describe("codeBlocksOf", () => {
  it("takes each tagged block as a file of its language", () => {
    const answer = [
      "Here is the client:",
      "```ts",
      "const port = 3000;",
      "```",
      "and its script:",
      "```Python title=run.py",
      "port = 3000",
      "```",
    ].join("\n");
    expect(codeBlocksOf(answer)).toEqual([
      { extension: "ts", lines: ["const port = 3000;"] },
      { extension: "py", lines: ["port = 3000"] },
    ]);
  });

  it("reads untagged blocks, unknown tags and indented code as prose", () => {
    const answer = [
      "```",
      "const a = 1;",
      "```",
      "```mermaid",
      "graph TD",
      "```",
      "```constructor",
      "class A {}",
      "```",
      "",
      "    ```ts",
      "    const b = 2;",
      "    ```",
    ].join("\n");
    expect(codeBlocksOf(answer)).toEqual([]);
  });

  it("takes a block inside a numbered list item, without the item's indentation", () => {
    const answer = [
      "1. Start the server:",
      "",
      "   ```ts",
      "   if (ready) {",
      "     listen(3000);",
      "   }",
      "   ```",
      "",
      "2. Then call it:",
      "   ```sh",
      "   curl localhost:3000",
      "   ```",
    ].join("\n");
    expect(codeBlocksOf(answer)).toEqual([
      { extension: "ts", lines: ["if (ready) {", "  listen(3000);", "}"] },
      { extension: "sh", lines: ["curl localhost:3000"] },
    ]);
  });

  it("reads tilde fences, and closes a block only at its own marker", () => {
    const answer = ["~~~~js", "const fence = '```';", "~~~", "const b = 2;", "~~~~", "after"].join(
      "\n",
    );
    expect(codeBlocksOf(answer)).toEqual([
      { extension: "js", lines: ["const fence = '```';", "~~~", "const b = 2;"] },
    ]);
  });

  it("keeps a final block the answer never closes", () => {
    expect(codeBlocksOf("```go\npackage main\nfunc main() {}")).toEqual([
      { extension: "go", lines: ["package main", "func main() {}"] },
    ]);
  });

  it("does not count a block of blank lines as code", () => {
    expect(codeBlocksOf("```ts\n\n   \n```")).toEqual([]);
  });
});
