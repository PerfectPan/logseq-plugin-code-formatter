import { type LegacyLanguage, legacyLanguageMap } from "./languages";

export interface LegacyBlockInfo {
  isCodeBlock: boolean;
  meta?: {
    language: LegacyLanguage | "unsupported";
    code: string;
  };
}

function isLegacyLanguage(value: string): value is LegacyLanguage {
  return Object.hasOwn(legacyLanguageMap, value);
}

export function getLegacyBlockInfo(content: string): LegacyBlockInfo {
  const lines = content.split("\n");
  const first = lines[0];
  const last = lines.at(-1);
  if (lines.length > 2 && first !== undefined && last !== undefined) {
    const match = first.match(/^```([a-zA-Z]*)/);
    if (match?.[1] !== undefined && last.startsWith("```")) {
      const language = match[1].toLocaleLowerCase();
      if (isLegacyLanguage(language)) {
        return {
          isCodeBlock: true,
          meta: {
            language,
            code: lines.slice(1, lines.length - 1).join("\n")
          }
        };
      }
      return {
        isCodeBlock: true,
        meta: {
          language: "unsupported",
          code: lines.slice(1, lines.length - 1).join("\n")
        }
      };
    }
  }
  return {
    isCodeBlock: false
  };
}
