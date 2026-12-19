import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // CLI fixtures must never import a contributor's personal RULE.ts files.
    env: { XDG_CONFIG_HOME: join(tmpdir(), `adhere-test-${crypto.randomUUID()}`) },
  },
  staged: {
    "*": "vp check --fix",
  },
});
