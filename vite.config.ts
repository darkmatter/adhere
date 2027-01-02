import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // CLI fixtures must never import a contributor's personal RULE.ts files.
    env: { XDG_CONFIG_HOME: join(tmpdir(), `adhere-test-${crypto.randomUUID()}`) },
    // One test can start the CLI several times, which takes over 5 seconds on a busy CI runner.
    testTimeout: 20_000,
  },
  staged: {
    "*": "vp check --fix",
  },
});
