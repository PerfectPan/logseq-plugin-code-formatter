import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { expect, it } from "vite-plus/test";
import manifest from "../package.json";

it("builds the iframe and packages it with the configured release command", () => {
  const config: { branches: string[]; plugins: (string | [string, { prepareCmd: string }])[] } = createRequire(
    import.meta.url
  )("../release.config.cjs");
  expect(config.branches).toEqual(["master"]);
  const exec = config.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "@semantic-release/exec");
  expect.assert(Array.isArray(exec));
  const command = exec[1].prepareCmd;
  expect(command).toMatch(/\bREADME\.md\b/);
  expect(command).not.toContain("readme.md");

  const staging = mkdtempSync(join(tmpdir(), "logseq-release-"));
  try {
    const env = { ...process.env };
    delete env.VITEST;
    execFileSync("vp", ["build", "--outDir", join(staging, "dist")], { env, stdio: "pipe" });
    const html = readFileSync(join(staging, manifest.main), "utf8");
    const scriptPath = html.match(/<script\b[^>]*\bsrc="(\.\/assets\/[^"?#]+\.js)"/)?.[1];
    expect.assert(scriptPath);
    expect(existsSync(join(staging, "dist", scriptPath))).toBe(true);
    for (const file of ["README.md", "assets", "LICENSE", "package.json"]) {
      cpSync(file, join(staging, file), { recursive: true });
    }
    for (const dir of ["node_modules", ".git"]) {
      mkdirSync(join(staging, dir));
      writeFileSync(join(staging, dir, "sentinel"), "excluded");
    }
    execFileSync("sh", ["-c", command.replace("${nextRelease.version}", manifest.version)], { cwd: staging });
    const entries = execFileSync("unzip", ["-Z1", `${manifest.name}-${manifest.version}.zip`], {
      cwd: staging,
      encoding: "utf8"
    })
      .trim()
      .split("\n");
    expect(entries).toEqual(
      expect.arrayContaining([
        "dist/index.html",
        `dist/${scriptPath.slice(2)}`,
        "README.md",
        "LICENSE",
        "package.json",
        "assets/usage.gif"
      ])
    );
    expect(entries.some((path) => /(^|\/)(node_modules|\.git)(\/|$)/.test(path))).toBe(false);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}, 30_000);
