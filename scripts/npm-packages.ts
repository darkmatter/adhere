/**
 * The npm packages that carry the compiled executable, one per platform. Each
 * is an optional dependency of `@drkmttr/adhere` limited by `os` and `cpu`, so
 * an install fetches only its own machine's, and `bin/adhere.js` runs it.
 * TypeScript's JavaScript SDK is bundled in the executable; each platform
 * package depends on Microsoft's matching native compiler and sibling .d.ts
 * files rather than embedding or copying them. The launcher resolves that
 * dependency for semantic reads. Each npm package includes the bundled SDK's
 * licenses and notices. The publish job also attaches each executable to the
 * GitHub release, from which adhere installs without Node.
 *
 *   bun scripts/npm-packages.ts build     compile every platform into dist/npm/, with a copy in dist/release/
 *   bun scripts/npm-packages.ts pin       list them in package.json at its version
 *   bun scripts/npm-packages.ts homebrew  update Formula/adhere.rb to the given stable vX.Y.Z tag
 *
 * Only the publish job runs `pin`. The committed package.json leaves them out
 * because a version is not on npm until that job has published it.
 */
import packageJson from "../package.json";
import { $ } from "bun";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

process.chdir(new URL("../", import.meta.url).pathname);

/**
 * `os` and `cpu` are Node's `process.platform` and `process.arch`, which the
 * launcher names the package from. `release` names the copy on the GitHub
 * release as `uname -s` and `uname -m` print the platform, so a shell, as in
 * scripts/install.sh, fetches its own as `adhere-$(uname -s)-$(uname -m)`.
 * Windows, with no `uname`, is named to match.
 */
const platforms = [
  { os: "darwin", cpu: "arm64", target: "bun-darwin-arm64", release: "adhere-Darwin-arm64" },
  { os: "darwin", cpu: "x64", target: "bun-darwin-x64", release: "adhere-Darwin-x86_64" },
  { os: "linux", cpu: "arm64", target: "bun-linux-arm64", release: "adhere-Linux-aarch64" },
  { os: "linux", cpu: "x64", target: "bun-linux-x64", release: "adhere-Linux-x86_64" },
  { os: "win32", cpu: "x64", target: "bun-windows-x64", release: "adhere-Windows-x86_64.exe" },
] as const;

type Platform = (typeof platforms)[number];

const packageName = ({ os, cpu }: Platform) => `${packageJson.name}-${os}-${cpu}`;

const writeJson = (path: string, value: unknown) =>
  Bun.write(path, `${JSON.stringify(value, null, 2)}\n`);

const build = async () => {
  const sdkDirectory = dirname(createRequire(import.meta.url).resolve("typescript/package.json"));
  // Preserve the installed SDK's actual notices, including its vendored JSON-RPC license.
  const notices = (
    await Promise.all(
      ["LICENSE", "NOTICE.txt", "vendor/vscode-jsonrpc/License.txt"].map(
        async (path) => `typescript/${path}\n\n${await Bun.file(join(sdkDirectory, path)).text()}`,
      ),
    )
  ).join("\n\n");
  await mkdir("dist/release", { recursive: true });
  await copyFile("LICENSE", "dist/release/LICENSE");
  await Bun.write("dist/release/THIRD_PARTY_NOTICES.txt", `${notices}\n`);
  for (const platform of platforms) {
    const directory = `dist/npm/${platform.os}-${platform.cpu}`;
    const executable = platform.os === "win32" ? "adhere.exe" : "adhere";
    await rm(directory, { recursive: true, force: true });
    await $`bun build --compile --minify --sourcemap --target=${platform.target} src/main.ts --asset ./presets --outfile ${directory}/bin/${executable}`;
    // The executable is a copy of the software, so it carries the license.
    await copyFile("LICENSE", `${directory}/LICENSE`);
    await Bun.write(`${directory}/THIRD_PARTY_NOTICES.txt`, `${notices}\n`);
    await copyFile(`${directory}/bin/${executable}`, `dist/release/${platform.release}`);
    await writeJson(`${directory}/package.json`, {
      name: packageName(platform),
      version: packageJson.version,
      description: `The adhere executable for ${platform.os}-${platform.cpu}, with a native TypeScript compiler dependency for semantic reads. Install ${packageJson.name}, which depends on it.`,
      license: packageJson.license,
      repository: packageJson.repository,
      os: [platform.os],
      cpu: [platform.cpu],
      dependencies: {
        [`@typescript/typescript-${platform.os}-${platform.cpu}`]:
          packageJson.devDependencies.typescript,
      },
      files: [`bin/${executable}`, "THIRD_PARTY_NOTICES.txt"],
      preferUnplugged: true,
      publishConfig: packageJson.publishConfig,
    });
  }
};

const pin = () =>
  writeJson("package.json", {
    ...packageJson,
    optionalDependencies: Object.fromEntries(
      platforms.map((platform) => [packageName(platform), packageJson.version]),
    ),
  });

// The formula ships only the Unix binaries and the two notice files; the
// Windows build stays npm-only.
const homebrewAssets = [
  ...platforms.filter((platform) => platform.os !== "win32").map((platform) => platform.release),
  "LICENSE",
  "THIRD_PARTY_NOTICES.txt",
];

const compareVersions = (a: string, b: string) => {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
};

const sha256 = async (path: string) => {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(path).stream()) hash.update(chunk);
  return hash.digest("hex");
};

const homebrew = async (tag: string, releaseDirectory: string, formulaPath: string) => {
  if (!/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag)) {
    throw new Error(`Homebrew only tracks stable vX.Y.Z releases, not ${tag}.`);
  }
  const version = tag.slice(1);
  const formula = await readFile(formulaPath, "utf8");
  const current = /^  version "([0-9]+(?:\.[0-9]+)*)"$/m.exec(formula)?.[1];
  if (current === undefined) throw new Error(`No version found in ${formulaPath}.`);
  // A rerun may rebuild the same version's assets (refresh their hashes), but
  // an older tag must never downgrade the formula.
  if (compareVersions(current, version) > 0) return;

  // Hash every asset before writing, so a missing one leaves the formula as is.
  const digests = new Map<string, string>();
  for (const asset of homebrewAssets) {
    digests.set(
      asset,
      await sha256(join(releaseDirectory, asset)).catch((error: unknown) => {
        throw new Error(`Missing release asset ${asset}: ${(error as Error).message}`);
      }),
    );
  }

  let updated = formula.replace(/^  version "[0-9]+(?:\.[0-9]+)*"$/m, `  version "${version}"`);
  for (const [asset, digest] of digests) {
    const pattern = new RegExp(`(url "[^"]*/${asset}"[^\\n]*\\n\\s*sha256 ")[0-9a-f]{64}(")`);
    if (!pattern.test(updated)) throw new Error(`No download for ${asset} in ${formulaPath}.`);
    updated = updated.replace(pattern, `$1${digest}$2`);
  }
  if (updated !== formula) await writeFile(formulaPath, updated);
};

const command = Bun.argv[2];
if (command === "build") await build();
else if (command === "pin") await pin();
else if (command === "homebrew") {
  const [tag, releaseDirectory = "dist/release", formulaPath = "Formula/adhere.rb"] =
    Bun.argv.slice(3);
  if (tag === undefined || Bun.argv.length > 6) {
    console.error(
      "usage: bun scripts/npm-packages.ts homebrew vX.Y.Z [releaseDirectory] [formulaPath]",
    );
    process.exit(2);
  }
  await homebrew(tag, releaseDirectory, formulaPath);
} else {
  console.error("usage: bun scripts/npm-packages.ts build|pin|homebrew vX.Y.Z");
  process.exit(2);
}
