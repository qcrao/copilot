// src/utils/languageDetect.ts

/**
 * Detect the dominant language of user-written text for scripts that can be
 * identified reliably from characters alone. Returns undefined for
 * Latin-script or mixed text, where the language cannot be told apart cheaply.
 */
export function detectScriptLanguage(text: string): string | undefined {
  if (!text) return undefined;
  // Ignore Roam references and URLs, which often contain other-language titles.
  const cleaned = text
    .replace(/\(\([^)]*\)\)/g, " ")
    .replace(/\[\[[^\]]*\]\]/g, " ")
    .replace(/https?:\/\/\S+/g, " ");

  const count = (re: RegExp) => (cleaned.match(re) || []).length;
  const kana = count(/[\u3040-\u30ff]/g);
  const hangul = count(/[\uac00-\ud7af\u1100-\u11ff]/g);
  const han = count(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  const cyrillic = count(/[Ѐ-ӿ]/g);
  const arabic = count(/[؀-ۿ]/g);
  const latin = count(/[A-Za-z]/g);

  const candidates: Array<[string, number]> = [
    // Japanese text mixes kana with kanji; any meaningful kana means Japanese.
    ["Japanese", kana > 0 && kana * 5 >= han ? kana + han : 0],
    ["Korean", hangul],
    ["Chinese", kana > 0 && kana * 5 >= han ? 0 : han],
    ["Russian", cyrillic],
    ["Arabic", arabic],
  ];
  const [language, score] = candidates.reduce((best, c) => (c[1] > best[1] ? c : best));
  if (score === 0) return undefined;

  // CJK characters carry roughly one word each; Latin letters ~5 per word.
  const isCjk = language === "Chinese" || language === "Japanese" || language === "Korean";
  const weighted = isCjk ? score * 3 : score;
  return weighted >= latin ? language : undefined;
}
