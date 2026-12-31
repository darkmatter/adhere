import { fromMarkdown } from "mdast-util-from-markdown";
import type { Nodes } from "mdast";

/** One fenced block of an answer that names a language a file extension is known for. */
export interface CodeBlock {
  /** The file extension its fence tag stands for, without the dot. */
  readonly extension: string;
  readonly lines: ReadonlyArray<string>;
}

/** The file extension each fence tag stands for. A block with any other tag, or none, is prose. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  mjs: "mjs",
  cjs: "cjs",
  py: "py",
  python: "py",
  go: "go",
  rs: "rs",
  rust: "rs",
  java: "java",
  rb: "rb",
  ruby: "rb",
  sh: "sh",
  bash: "sh",
};

/**
 * The code blocks of a model's answer, read as Markdown, whose fence names a
 * known language tag: in order, wherever they are, such as in a list item,
 * without the indentation of what holds them. A block of blank lines is not
 * code.
 */
export const codeBlocksOf = (answer: string): ReadonlyArray<CodeBlock> => {
  const blocks: Array<CodeBlock> = [];
  const collect = (node: Nodes): void => {
    if (node.type === "code") {
      const tag = node.lang?.toLowerCase() ?? "";
      // Only the table's own tags: `constructor` is a key of every object.
      if (Object.hasOwn(EXTENSIONS, tag) && node.value.trim() !== "") {
        blocks.push({ extension: EXTENSIONS[tag]!, lines: node.value.split(/\r?\n/) });
      }
    } else if ("children" in node) for (const child of node.children) collect(child);
  };
  collect(fromMarkdown(answer));
  return blocks;
};

/**
 * An answer's reward, 0 to 1: more findings never score higher, and an answer
 * without code scores 0, below any answer with code.
 */
export const rewardOf = (input: { readonly findings: number; readonly hasCode: boolean }): number =>
  input.hasCode ? 1 / (1 + input.findings) : 0;
