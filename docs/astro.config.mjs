import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightLinksValidator from "starlight-links-validator";

export default defineConfig({
  // Canonical URL: dm.sh/adhere proxies the GitHub Pages build (darkmatter/web).
  site: "https://dm.sh",
  base: "/adhere",
  integrations: [
    starlight({
      plugins: [starlightLinksValidator()],
      title: "adhere",
      description: "A linter for non-deterministic rules.",
      favicon: "/favicon.svg",
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/darkmatter/adhere" }],
      editLink: { baseUrl: "https://github.com/darkmatter/adhere/edit/main/docs/" },
      customCss: ["./src/styles/darkmatter.css"],
      // darkmatter is dark-only: pin the theme and drop the picker.
      components: {
        ThemeProvider: "./src/components/ThemeProvider.astro",
        ThemeSelect: "./src/components/ThemeSelect.astro",
      },
      expressiveCode: {
        themes: ["github-dark-default"],
        // Flat frames to match the borderless page chrome.
        styleOverrides: {
          borderWidth: "0px",
          borderRadius: "0.5rem",
          codeBackground: "var(--dm-card)",
          frames: {
            frameBoxShadowCssValue: "none",
            editorTabBarBackground: "var(--dm-card)",
            editorActiveTabBackground: "var(--dm-card)",
            editorActiveTabIndicatorTopColor: "transparent",
            editorTabBarBorderBottomColor: "transparent",
            terminalBackground: "var(--dm-card)",
            terminalTitlebarBackground: "var(--dm-card)",
            terminalTitlebarBorderBottomColor: "transparent",
            terminalTitlebarDotsOpacity: "0",
            inlineButtonBorder: "transparent",
          },
        },
      },
      sidebar: [
        { label: "Introduction", link: "/" },
        { label: "Install", slug: "install" },
        { label: "Getting started", slug: "getting-started" },
        {
          label: "Rules",
          items: [
            "rule-format",
            "writing-good-rules",
            "generate-rules",
            "install-rules",
            "presets",
          ],
        },
        {
          label: "Usage",
          items: ["reading-the-report", "config", "running-lint", "checking-transcripts"],
        },
        { label: "Validate & improve rules", items: ["validating-rules", "live-evals"] },
        {
          label: "Advanced features",
          items: [
            "state-hooks",
            "providers",
            "comments-and-suppressions",
            "tune-a-model",
            "tuned-model-on-omlx",
          ],
        },
        { label: "Agent skills", slug: "agent-skills" },
        {
          label: "Reference",
          items: ["reference/commands", "reference/config-file", "cache", "how-a-file-is-judged"],
        },
        { label: "Compose your AGENTS.md", slug: "compose-agents-md" },
      ],
    }),
  ],
});
