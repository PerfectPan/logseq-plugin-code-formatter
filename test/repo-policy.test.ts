import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { checkReadmePolicy } from "@perfectpan/lint-config/readme-policy";
import { checkUnknownData } from "@perfectpan/lint-config/unknown-data";
import { checkViteConfigPolicy } from "@perfectpan/lint-config/vite-config-policy";
import { marked } from "marked";
import { expect, it } from "vite-plus/test";
import manifest from "../package.json";

it("uses the shared Vite+ formatting and lint policies", async () => {
  const { problems } = await checkViteConfigPolicy({
    root: process.cwd(),
    configs: { "vite.config.ts": { fmt: true, lint: true } }
  });
  expect(problems).toEqual([]);
});

it("checks the structure of both READMEs", () => {
  const { problems } = checkReadmePolicy({ root: process.cwd(), requireTranslation: true });
  expect(problems).toEqual([]);
});

it("handles unknown data without exemptions", async () => {
  const { problems, exempted } = await checkUnknownData({ tsconfigs: ["tsconfig.json"] });
  expect(problems).toEqual([]);
  expect(exempted).toBe(0);
}, 30_000);

it("pins each direct dependency to an exact version or the shared policy tag", () => {
  for (const [name, spec] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (name === "@perfectpan/lint-config") {
      expect(spec).toMatch(/^github:PerfectPan\/lint-config#v\d+\.\d+\.\d+$/);
    } else {
      expect(spec).toMatch(/^(?:npm:(?:@[\w.-]+\/)?[\w.-]+@)?\d+\.\d+\.\d+(?:-[\w.-]+)?$/);
    }
  }
});

it("resolves local Markdown links and images", () => {
  const broken: string[] = [];
  for (const file of globSync(["*.md", "docs/**/*.md"], { exclude: ["docs/plans/0000-template.md"] })) {
    const tokens = marked.lexer(readFileSync(file, "utf8"));
    void marked.walkTokens(tokens, (token) => {
      if (token.type !== "link" && token.type !== "image") {
        return;
      }
      const href: string = token.href;
      if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) {
        return;
      }
      const [path] = href.split(/[?#]/);
      if (path) {
        const base = path.startsWith("/") ? "." : dirname(file);
        const target = resolve(base, decodeURIComponent(path.replace(/^\//, "")));
        if (!existsSync(target)) {
          broken.push(`${file} -> ${href}`);
        }
      }
    });
  }
  expect(broken).toEqual([]);
});
