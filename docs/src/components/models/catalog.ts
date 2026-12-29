// The models adhere's studies measured, as a config names them. Figures come from studies.ts.
import { december, october, type Figures, type Study } from "./studies.ts";

export const providers = {
  jev: "TypeSafe AI",
  openai: "OpenAI",
  cloudflare: "Cloudflare",
  openrouter: "OpenRouter",
} as const;

export type ProviderId = keyof typeof providers;

interface Entry {
  readonly name: string;
  readonly maker: string;
  readonly provider: ProviderId;
  /** The model as its provider names it. */
  readonly slug: string;
  /** The model's row in its study's tables. */
  readonly arm: string;
  readonly badge?: string;
  readonly note: string;
}

export interface Model extends Entry {
  readonly id: string;
  readonly config: string;
  readonly figures: Figures;
}

const saved = (key: string) => `// Asks with ${key}, or the key
// \`adhere login\` saved.`;

const configs: Record<ProviderId, (slug: string) => string> = {
  jev: () => `import { defineConfig } from "@drkmttr/adhere";

// Jev is the default, so it needs no provider.
${saved("TYPESAFE_API_KEY")}
export default defineConfig({});`,
  openai: () => `import { defineConfig, openai } from "@drkmttr/adhere";

${saved("OPENAI_API_KEY")}
export default defineConfig({
  provider: openai(),
});`,
  cloudflare: (slug) => `import { cloudflare, defineConfig } from "@drkmttr/adhere";

export default defineConfig({
  provider: cloudflare({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    apiToken: process.env.CLOUDFLARE_API_TOKEN ?? "",
    model: "${slug}",
  }),
});`,
  openrouter: (slug) => `import { defineConfig, openrouter } from "@drkmttr/adhere";

${saved("OPENROUTER_API_KEY")}
export default defineConfig({
  provider: openrouter({
    model: "${slug}",
  }),
});`,
};

const measured = (study: Study, entries: ReadonlyArray<Entry>) => ({
  study,
  models: entries.map((entry): Model => ({
    ...entry,
    id: entry.arm === "jev" ? entry.slug : entry.arm,
    config: configs[entry.provider](entry.slug),
    figures: study.figures(entry.arm),
  })),
});

/** By study, since each labeled its own findings, and by AUC within one. */
export const groups = [
  measured(december, [
    {
      name: "Gemini Decision 2",
      maker: "Google",
      provider: "openrouter",
      slug: "google/gemini-decision-2",
      arm: "gemini-decision-2",
      badge: "recommended",
      note: "Reports more real findings than Jev, and a larger share of what it reports is real.",
    },
    {
      name: "Decider v1.3",
      maker: "Perplexity",
      provider: "openrouter",
      slug: "perplexity/pplx-decider-v1.3:free",
      arm: "pplx-decider-v1.3",
      badge: "recommended",
      note: "OpenRouter serves it on its free route alone, which reports no cost and takes 20 requests a minute, and 50 or 1,000 a day by the credits you have bought.",
    },
    {
      name: "Bison",
      maker: "Baseten",
      provider: "openrouter",
      slug: "baseten/bison-1",
      arm: "bison-1",
      note: "Finds the most, and takes the longest: OpenRouter refused a quarter of its calls or more as over its rate limit. It takes 512 options in a request, two to a yes or no question. A request with more stops the run.",
    },
    {
      name: "Drex Max",
      maker: "Nace.AI",
      provider: "openrouter",
      slug: "nace-ai/drex-max",
      arm: "drex-max",
      note: "Takes 16 questions in a request, and one with more stops the run. It reads only part of a file over 10,240 tokens, without saying so, so the study left those out.",
    },
    {
      name: "Drex Max v2",
      maker: "Nace.AI",
      provider: "openrouter",
      slug: "nace-ai/drex-max-v2",
      arm: "drex-max-v2",
      note: "Takes 16 questions in a request, and one with more stops the run. It reads only part of a file over 10,240 tokens, without saying so, so the study left those out.",
    },
    {
      name: "Decider v1.2",
      maker: "Perplexity",
      provider: "openrouter",
      slug: "perplexity/pplx-decider-v1.2",
      arm: "pplx-decider-v1.2",
      note: "Ahead of Jev on these repos, at less than half its cost.",
    },
    {
      name: "d1.3-ultra",
      maker: "Liquid AI",
      provider: "openrouter",
      slug: "liquid/d1.3-ultra",
      arm: "d1.3-ultra",
      note: "Its scores run low, so it reports little at 0.8, and most of that is real. It takes 128 questions in a request, and one with more stops the run.",
    },
    {
      name: "d1-ultra",
      maker: "Liquid AI",
      provider: "openrouter",
      slug: "liquid/d1-ultra",
      arm: "d1-ultra",
      note: "Its scores run low, so it reports little at 0.8, and most of that is real. It takes 128 questions in a request, and one with more stops the run.",
    },
    {
      name: "Mammoth",
      maker: "Baseten",
      provider: "openrouter",
      slug: "baseten/mammoth-1",
      arm: "mammoth-1",
      note: "A file over its 16,000 tokens stops the run, where adhere would skip it, and the study left those out. A request with more than 512 options, two to a yes or no question, stops it too.",
    },
    {
      name: "Microsoft-Decision-1.1",
      maker: "Microsoft",
      provider: "openrouter",
      slug: "microsoft/microsoft-decision-1.1",
      arm: "microsoft-decision-1.1",
      note: "Its scores run high, so at 0.8 it reports more false findings than any other in its study. It takes 255 questions in a request, and one with more stops the run.",
    },
    {
      name: "Jev 1.14",
      maker: "TypeSafe AI",
      provider: "jev",
      slug: "jev-1.14.0",
      arm: "jev",
      badge: "default",
      note: "The fastest model in both studies. adhere's rules and its threshold were written against Jev's answers.",
    },
    {
      name: "Nemotron 3.5 Decision",
      maker: "NVIDIA",
      provider: "openrouter",
      slug: "nvidia/nemotron-3.5-decision-8b",
      arm: "nemotron-3.5-decision-8b",
      note: "Reads the file again for each question, which makes it the most expensive here, and points at the wrong lines for most findings. It takes 64 questions in a request, and one with more stops the run.",
    },
    {
      name: "d1.2",
      maker: "Liquid AI",
      provider: "openrouter",
      slug: "liquid/d1.2",
      arm: "d1.2",
      note: "Behind Jev on both suites, and of the ten models asked twice, its answers moved the most. It takes 128 questions in a request, and one with more stops the run.",
    },
    {
      name: "Elephant",
      maker: "Baseten",
      provider: "openrouter",
      slug: "baseten/elephant-1",
      arm: "elephant-1",
      note: "Behind Jev on both suites. A file over its 16,000 tokens stops the run, where adhere would skip it, and the study left those out. A request with more than 512 options, two to a yes or no question, stops it too.",
    },
  ]),
  measured(october, [
    {
      name: "gpt-6-luna",
      maker: "OpenAI",
      provider: "openai",
      slug: "gpt-6-luna",
      arm: "gpt-6-luna",
      note: "Ranks findings on these repos as well as Jev did, but its scores run high, and a higher threshold barely thins what it reports.",
    },
    {
      name: "Jev 1.13",
      maker: "TypeSafe AI",
      provider: "jev",
      slug: "jev-1.13.0",
      arm: "jev",
      note: "The Jev of that week, to read the other three against. adhere asks the latest one.",
    },
    {
      name: "clef",
      maker: "Cloudflare",
      provider: "cloudflare",
      slug: "clef",
      arm: "clef",
      note: "The most precise of the four, and the slowest. It finds about half of what Jev does. A file that takes it to 64,000 tokens is skipped.",
    },
    {
      name: "clef-flash",
      maker: "Cloudflare",
      provider: "cloudflare",
      slug: "clef-flash",
      arm: "clef-flash",
      note: "Does not do this job: nearly all of what it reports is false. A file that takes it to 24,000 tokens is skipped.",
    },
  ]),
];

/** Any other model OpenRouter serves: adhere asks it, and has no figures for it. */
export const unmeasured = {
  id: "unmeasured",
  name: "Any other on OpenRouter",
  provider: "openrouter",
  config: configs.openrouter("maker/model"),
} as const;
