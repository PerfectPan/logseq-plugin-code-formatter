import { languageMap } from "./language-map";

type SupportedLanguage = keyof typeof languageMap;
type BlockInfo =
  | { isCodeBlock: false }
  | { isCodeBlock: true; meta: { language: SupportedLanguage | "unsupported"; code: string } };

function isSupported(language: string): language is SupportedLanguage {
  return Object.hasOwn(languageMap, language);
}

export function getBlockInfo(content: string): BlockInfo {
  const lines = content.split("\n");
  const language = lines[0]?.match(/^```([a-zA-Z]*)/)?.[1]?.toLocaleLowerCase();
  if (lines.length < 3 || language === undefined || !lines.at(-1)?.startsWith("```")) {
    return { isCodeBlock: false };
  }
  return {
    isCodeBlock: true,
    meta: { language: isSupported(language) ? language : "unsupported", code: lines.slice(1, -1).join("\n") }
  };
}
