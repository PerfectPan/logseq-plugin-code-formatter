import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { findChromeBinary, runBrowserScenario } from "./browser-harness";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST = path.join(ROOT, "dist");
const CHROME_BIN = findChromeBinary();

function findLegacyPrettierChunkName(): string {
  const assetsDir = path.join(DIST, "assets");
  const jsFiles = fs.readdirSync(assetsDir).filter((name) => name.endsWith(".js"));
  let largest = "";
  let largestSize = -1;
  for (const file of jsFiles) {
    const size = fs.statSync(path.join(assetsDir, file)).size;
    if (size > largestSize) {
      largestSize = size;
      largest = file;
    }
  }
  return largest;
}

describe("build artifact and browser iframe E2E", () => {
  it("builds relative entry HTML, 8 valid browser WASM assets, and compact release zip", () => {
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production" };
    delete cleanEnv.VITEST;
    execFileSync("pnpm", ["run", "build"], { cwd: ROOT, stdio: "pipe", env: cleanEnv });

    const indexPath = path.join(DIST, "index.html");
    expect(fs.existsSync(indexPath)).toBe(true);
    const html = fs.readFileSync(indexPath, "utf8");
    expect(html).toMatch(/src="\.\/assets\/[^"]+\.js"/);

    const assetsDir = path.join(DIST, "assets");
    const wasmFiles = fs.readdirSync(assetsDir).filter((name) => name.endsWith(".wasm"));
    expect(wasmFiles).toHaveLength(8);
    expect(wasmFiles.some((name) => name.includes("component"))).toBe(false);

    for (const file of wasmFiles) {
      const bytes = fs.readFileSync(path.join(assetsDir, file));
      expect(WebAssembly.validate(bytes)).toBe(true);
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "logseq-code-fmt-"));
    const zipPath = path.join(tmpDir, "plugin.zip");
    try {
      execFileSync("zip", ["-9", "-qq", "-r", zipPath, "dist", "icon.svg", "README.md", "LICENSE", "package.json"], {
        cwd: ROOT
      });

      const stat = fs.statSync(zipPath);
      expect(stat.size).toBeLessThan(4.8 * 1024 * 1024);

      const entries = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).trim().split("\n");
      expect(entries).toContain("dist/index.html");
      expect(entries).toContain("icon.svg");
      expect(entries).toContain("package.json");
      expect(entries).toContain("LICENSE");
      expect(entries).toContain("README.md");
      expect(entries.some((entry) => entry.includes("usage.gif"))).toBe(false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);

  it.skipIf(!CHROME_BIN)(
    "isolates OG legacy (zero WASM) and v2 DB (zero Prettier, real WASM fetch) in headless Chrome iframe",
    async () => {
      if (!fs.existsSync(path.join(DIST, "index.html"))) {
        const cleanEnv: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production" };
        delete cleanEnv.VITEST;
        execFileSync("pnpm", ["run", "build"], { cwd: ROOT, stdio: "pipe", env: cleanEnv });
      }
      const legacyChunk = findLegacyPrettierChunkName();

      const og = await runBrowserScenario(CHROME_BIN!, DIST, "og");
      expect(og.ok ? "ok" : og.error).toBe("ok");
      expect(og.consoleErrors).toEqual([]);
      expect(og.requestedPaths.some((p) => p.endsWith(".wasm"))).toBe(false);
      expect(og.requestedPaths.some((p) => p.includes(legacyChunk))).toBe(true);
      expect(og.updates).toEqual([
        { uuid: "og-js", content: "\u200B```js\nconst a = 1;\n\n```" },
        { uuid: "og-js", content: "```js\nconst a = 1;\n\n```" }
      ]);

      const v2 = await runBrowserScenario(CHROME_BIN!, DIST, "v2");
      expect(
        v2.ok
          ? "ok"
          : `${v2.error} cmds=${JSON.stringify(v2.registeredCommands)} errs=${JSON.stringify(v2.consoleErrors)}`
      ).toBe("ok");
      expect(v2.consoleErrors).toEqual([]);
      expect(v2.requestedPaths.some((p) => p.includes(legacyChunk))).toBe(false);
      expect(v2.requestedPaths.some((p) => p.includes("web_fmt_bg") && p.endsWith(".wasm"))).toBe(true);
      expect(v2.requestedPaths.some((p) => p.includes("ruff_fmt_bg") && p.endsWith(".wasm"))).toBe(true);
      expect(v2.requestedPaths.some((p) => p.includes("sql_fmt_bg") && p.endsWith(".wasm"))).toBe(true);
      expect(v2.updates).toEqual([
        { uuid: "v2-js", content: "const x = 1;" },
        { uuid: "v2-py", content: "def f(a, b):\n    return a + b" },
        {
          uuid: "v2-clj",
          content: "[:find ?b\n :where\n   [?b :block/title ?t]]"
        },
        { uuid: "v2-sql", content: "SELECT\n  [a+b]\nFROM\n  [Order Items]" },
        { uuid: "v2-edit", content: "const e = 1;" },
        { uuid: "v2-batch", content: "const b = 2;" }
      ]);
      expect(v2.toasts.some((t) => t.status === "error" && t.message.includes("clojure"))).toBe(true);
      expect(v2.toasts.some((t) => t.status === "error" && t.message.includes("toml"))).toBe(true);
      expect(v2.toasts.some((t) => t.status === "warning" && t.message.includes("whitespace"))).toBe(true);
    },
    90_000
  );
});
