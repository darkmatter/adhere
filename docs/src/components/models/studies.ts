// What adhere's studies measured, read from their result tables at build time, so the picker
// can't drift from them. A table or column that is gone fails the build.
import decisionIndex from "../../../../eval/studies/decision-index.md?raw";
import providers from "../../../../eval/studies/providers.md?raw";

const blob = "https://github.com/darkmatter/adhere/blob/main/eval/studies";

/** One model's figures in one study, on the four repos unless they say otherwise. */
export interface Figures {
  /** How often a real finding scores above a false one, 0 to 1. */
  readonly auc: number;
  /** Real and false findings reported at a threshold of 0.8. */
  readonly real: number;
  readonly false: number;
  /** The share of the study's real findings it reports at 0.8, 0 to 1. */
  readonly found: number;
  /** The share of what it reports at 0.8 that is real, 0 to 1. */
  readonly precision: number;
  /** The share of findings whose lines it points at, 0 to 1. */
  readonly located: number;
  /** Milliseconds to judge a file. */
  readonly median: number;
  readonly p95: number;
  /** Dollars to judge the four repos. Null where the route reports none. */
  readonly cost: number | null;
  /** How many of the files it judged, where that is not all: `303 of 313`. */
  readonly partial: string | null;
  /** AUC on adhere's own eval. */
  readonly evalAuc: number;
}

export interface Study {
  readonly when: string;
  readonly href: string;
  /** Labeled findings the figures are counted over. */
  readonly labeled: { readonly real: number; readonly false: number };
  readonly figures: (arm: string) => Figures;
}

type Row = ReadonlyMap<string, string>;

const cells = (line: string) =>
  line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.replaceAll("**", "").trim());

const under = (markdown: string, heading: string) => {
  const from = markdown.indexOf(`\n### ${heading}\n`);
  if (from === -1) throw new Error(`The study has no section "${heading}"`);
  return markdown.slice(from);
};

/** The first table under a heading: each row by its first cell, then by its column's head. */
const tableUnder = (markdown: string, heading: string) => {
  const lines = under(markdown, heading).split("\n");
  const start = lines.findIndex((line) => line.startsWith("|"));
  const end = lines.findIndex((line, at) => at > start && !line.startsWith("|"));
  const [head, , ...body] = lines.slice(start, end).map(cells);
  return new Map<string, Row>(
    body.map((row) => [row[0], new Map(head.map((column, at) => [column, row[at]]))]),
  );
};

const cell = (table: ReadonlyMap<string, Row>, arm: string, column: string) => {
  const found = table.get(arm)?.get(column);
  if (found === undefined) throw new Error(`The study has no "${column}" for ${arm}`);
  return found;
};

/** The numbers in a cell: `222 / 45 (83%)` is 222, 45 and 83. */
const numbers = (text: string) => {
  const found = text.replaceAll(",", "").match(/\d+(\.\d+)?/g);
  if (found === null) throw new Error(`"${text}" holds no number`);
  return found.map(Number);
};

/** Where the two studies' tables differ. */
interface Columns {
  readonly when: string;
  readonly href: string;
  readonly auc: string;
  /** The heading over the table that holds time and cost. */
  readonly spent: string;
}

const study = (markdown: string, { when, href, auc, spent }: Columns): Study => {
  const judging = tableUnder(markdown, "Four repos: judging");
  const locating = tableUnder(markdown, "Four repos: locating");
  const spending = tableUnder(markdown, spent);
  const own = tableUnder(markdown, "adhere's eval");
  const labels = under(markdown, "Four repos: judging").match(/(\d+) real, (\d+) false/);
  if (labels === null) throw new Error(`${href} does not say how many findings are labeled`);
  const labeled = { real: Number(labels[1]), false: Number(labels[2]) };

  return {
    when,
    href,
    labeled,
    figures: (arm) => {
      const [real, wrong, share] = numbers(cell(judging, arm, "at 0.8"));
      const [median, p95] = numbers(cell(spending, arm, "median / p95 ms"));
      const cost = cell(spending, arm, "cost");
      const answered = spending.get(arm)?.get("files answered") ?? "";
      const [judged, files] = answered === "" ? [0, 0] : numbers(answered);
      return {
        auc: Number(cell(judging, arm, auc)),
        real,
        false: wrong,
        found: real / labeled.real,
        precision: share / 100,
        located: numbers(cell(locating, arm, "lines hold the violation"))[0] / 100,
        median,
        p95,
        cost: cost === "–" ? null : numbers(cost)[0],
        partial: judged === files ? null : answered,
        evalAuc: Number(cell(own, arm, "hard AUC")),
      };
    },
  };
};

export const december = study(decisionIndex, {
  when: "December 16 and 17, 2026",
  href: `${blob}/decision-index.md#four-repos-judging`,
  auc: "AUC, judge",
  spent: "Four repos: what judging cost",
});

export const october = study(providers, {
  when: "October 7, 2026",
  href: `${blob}/providers.md#four-repos-judging`,
  auc: "AUC",
  spent: "Four repos: judging",
});
