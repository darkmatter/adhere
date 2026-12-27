import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vite-plus/test";

const execFileAsync = promisify(execFile);
const script = join(process.cwd(), "scripts/npm-packages.ts");

const assets = [
  "adhere-Darwin-arm64",
  "adhere-Darwin-x86_64",
  "adhere-Linux-aarch64",
  "adhere-Linux-x86_64",
  "LICENSE",
  "THIRD_PARTY_NOTICES.txt",
];

const digest = (content: string) => createHash("sha256").update(content).digest("hex");

const formula = (version: string, hashes: Record<string, string>) => {
  const blocks = assets
    .map(
      (asset) => `      url "https://example.test/v#{version}/${asset}", using: :nounzip
      sha256 "${hashes[asset] ?? "0".repeat(64)}"`,
    )
    .join("\n");
  return `class Adhere < Formula
  version "${version}"

${blocks}
end
`;
};

let directory: string;

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const fixture = async (version: string, contents: Record<string, string>) => {
  directory = await mkdtemp(join(tmpdir(), "adhere-homebrew-"));
  const releaseDirectory = join(directory, "release");
  await mkdir(releaseDirectory);
  for (const asset of assets) {
    if (contents[asset] !== undefined) {
      await writeFile(join(releaseDirectory, asset), contents[asset]);
    }
  }
  const formulaPath = join(directory, "adhere.rb");
  await writeFile(formulaPath, formula(version, {}));
  return { formulaPath, releaseDirectory };
};

const run = async (tag: string, releaseDirectory: string, formulaPath: string) => {
  try {
    await execFileAsync("bun", [script, "homebrew", tag, releaseDirectory, formulaPath]);
    return 0;
  } catch (error) {
    return error instanceof Error && "code" in error && typeof error.code === "number"
      ? error.code
      : 1;
  }
};

const contents = (suffix: string) =>
  Object.fromEntries(assets.map((asset) => [asset, `${asset}:${suffix}`]));

describe("npm-packages homebrew", () => {
  it("updates the version and every digest", async () => {
    const { formulaPath, releaseDirectory } = await fixture("0.25.0", contents("new"));
    expect(await run("v0.26.0", releaseDirectory, formulaPath)).toBe(0);
    const updated = await readFile(formulaPath, "utf8");
    expect(updated).toContain('version "0.26.0"');
    for (const asset of assets) {
      expect(updated).toContain(`sha256 "${digest(`${asset}:new`)}"`);
    }
  });

  it("refreshes digests on a same-version retry", async () => {
    const { formulaPath, releaseDirectory } = await fixture("0.26.0", contents("rebuilt"));
    expect(await run("v0.26.0", releaseDirectory, formulaPath)).toBe(0);
    const updated = await readFile(formulaPath, "utf8");
    expect(updated).toContain('version "0.26.0"');
    for (const asset of assets) {
      expect(updated).toContain(`sha256 "${digest(`${asset}:rebuilt`)}"`);
    }
  });

  it("never downgrades the formula", async () => {
    const { formulaPath, releaseDirectory } = await fixture("0.27.0", contents("new"));
    const before = await readFile(formulaPath, "utf8");
    expect(await run("v0.26.0", releaseDirectory, formulaPath)).toBe(0);
    expect(await readFile(formulaPath, "utf8")).toBe(before);
  });

  it("fails without writing when an asset is missing", async () => {
    const { formulaPath, releaseDirectory } = await fixture("0.25.0", contents("new"));
    await rm(join(releaseDirectory, "adhere-Linux-x86_64"));
    const before = await readFile(formulaPath, "utf8");
    expect(await run("v0.26.0", releaseDirectory, formulaPath)).not.toBe(0);
    expect(await readFile(formulaPath, "utf8")).toBe(before);
  });

  it("rejects non-stable tags without writing", async () => {
    const { formulaPath, releaseDirectory } = await fixture("0.26.0", contents("new"));
    const before = await readFile(formulaPath, "utf8");
    expect(await run("v0.27.0-beta.1", releaseDirectory, formulaPath)).not.toBe(0);
    expect(await readFile(formulaPath, "utf8")).toBe(before);
  });
});
