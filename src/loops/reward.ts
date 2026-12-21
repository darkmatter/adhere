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

/** A fence's opening line: its marker, three or more backticks or tildes, then the info string. */
const OPENING = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * The fenced code blocks of a model's answer whose first info word is a known
 * language tag, in order. A block closes at a line of its own marker, at least
 * as long; one never closed runs to the answer's end. A block of blank lines
 * is not code.
 */
export const codeBlocksOf = (answer: string): ReadonlyArray<CodeBlock> => {
  const blocks: Array<CodeBlock> = [];
  let open: { readonly closing: RegExp; readonly tag: string; lines: Array<string> } | undefined;
  const close = () => {
    const extension = open === undefined ? undefined : EXTENSIONS[open.tag];
    if (open !== undefined && extension !== undefined && open.lines.some((line) => line.trim())) {
      blocks.push({ extension, lines: open.lines });
    }
    open = undefined;
  };
  for (const line of answer.split(/\r?\n/)) {
    if (open !== undefined) {
      if (open.closing.test(line)) close();
      else open.lines.push(line);
      continue;
    }
    const [, marker, info] = OPENING.exec(line) ?? [];
    // Backticks in the info string make the line inline code, not a fence.
    if (marker === undefined || info === undefined) continue;
    if (marker.startsWith("`") && info.includes("`")) continue;
    open = {
      closing: new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`),
      tag: (info.trim().split(/\s+/)[0] ?? "").toLowerCase(),
      lines: [],
    };
  }
  close();
  return blocks;
};

/**
 * An answer's reward, 0 to 1: more findings never score higher, and an answer
 * without code scores 0, below any answer with code.
 */
export const rewardOf = (input: { readonly findings: number; readonly hasCode: boolean }): number =>
  input.hasCode ? 1 / (1 + input.findings) : 0;
