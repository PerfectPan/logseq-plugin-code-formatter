import { knip } from "@perfectpan/lint-config/knip";
import type { KnipConfig } from "knip";

export default {
  ...knip,
  ignoreDependencies: [
    // Knip excludes semantic-release's default plugins from discovery; release.config.cjs uses these pins.
    "@semantic-release/commit-analyzer",
    "@semantic-release/github",
    "@semantic-release/npm",
    "@semantic-release/release-notes-generator",
    // The legacy Logseq plugin resolves its Vite types through the Vite+ core alias.
    "vite"
  ],
  entry: ["src/main.ts!", "src/**/*.test.ts", "test/**/*.test.ts"],
  project: ["src/**/*.ts!", "test/**/*.ts", "scripts/**/*.mjs"]
} satisfies KnipConfig;
