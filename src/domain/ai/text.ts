/**
 * Offset-preserving segmentation for Korean text.
 *
 * Every unit keeps its UTF-16 position in the source so that anything the
 * engine reports can be highlighted in, and verified against, the original.
 */
import { decompose, hasFinal, hasTenseFinal, isHangulSyllable } from "./hangul";

export type Span = { start: number; end: number };
export type Sentence = Span & { text: string };

export type Role = "subject" | "dative" | "source" | "object" | "comitative" | "genitive" | "locative";
export type Eojeol = Span & {
  /** Surface without surrounding punctuation. */
  text: string;
  /** `text` without its particle. */
  stem: string;
  josa: string;
  role: Role | null;
};

const CLOSERS = new Set(Array.from("\"'”’)]}>」』"));
const TERMINATORS = new Set(Array.from(".!?…。！？"));

/** Polite or declarative endings that close a spoken sentence even without punctuation. */
const SPOKEN_END =
  /(?:니다|니까|[어아에예해세네]요|거든요|는데요|군요|지요|죠|[했었았였겠]다|[가-힣][어아]요|했어|였어|었어|았어)$/;
const NOT_AN_ENDING = /(?:필요|중요|주요|개요|수요|소요|동요|가요|민요|강요|긴요)$/;

function digitsBefore(text: string, index: number) {
  let at = index - 1;
  while (at >= 0 && text[at] >= "0" && text[at] <= "9") at--;
  const digits = index - 1 - at;
  // "18." inside "2026. 11. 18." or a numbered list item, not the end of a statement.
  return digits > 0 && digits <= 4 && (at < 0 || /\s|[.(]/.test(text[at]));
}

function pushTrimmed(out: Sentence[], text: string, start: number, end: number) {
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  if (end > start) out.push({ start, end, text: text.slice(start, end) });
}

/** Split an unpunctuated transcript line at spoken sentence endings. */
function splitSpoken(out: Sentence[], text: string, start: number, end: number) {
  const segment = text.slice(start, end);
  if (segment.length < 40 || /[.!?…]/.test(segment.slice(0, -1))) {
    pushTrimmed(out, text, start, end);
    return;
  }
  let from = start;
  const word = /\S+/g;
  for (let match = word.exec(segment); match; match = word.exec(segment)) {
    const stop = start + match.index + match[0].length;
    const core = match[0].replace(/[,;:~]+$/, "");
    if (
      stop < end &&
      stop - from >= 12 &&
      SPOKEN_END.test(core) &&
      !NOT_AN_ENDING.test(core)
    ) {
      pushTrimmed(out, text, from, stop);
      from = stop;
    }
  }
  pushTrimmed(out, text, from, end);
}

/**
 * What goes on after a quoted sentence and belongs to it: "너 죽을래?" 라고 했어요, "돈 갚아." 라며 소리쳤어요.
 * Right after a quotation mark "그러면서" and "이렇게" do too, and after a bare question a closing "그랬어요".
 */
const REPORTS = /^\s+이?라(?:고|며|면서|는|던|더라)/;
const REPORTS_QUOTE = /^\s+(?:그랬|그러(?:면서|더|길래|는|고)|했(?:어|습|다|는데|거든)|하(?:면서|더|길래|며|고\s)|(?:이|그)(?:렇게|런)\s|는\s)/;
const REPORTS_QUESTION = /^\s+(?:그랬(?:어요?|습니다|거든요|는데요)|(?:그러|하)더라고요?)[.!~ㅠㅜ\s]*$/;
function goesOnReporting(text: string, mark: string, end: number) {
  const rest = text.slice(end, end + 24).split(/[\r\n]/)[0];
  return REPORTS.test(rest) || (/["'”’」』]/.test(text[end - 1]) && REPORTS_QUOTE.test(rest)) || (/[?？]/.test(mark) && end + rest.length === text.length && REPORTS_QUESTION.test(rest));
}

const QUOTED_QUESTION = /["“][^"“”\n]*["”]|['‘][^'‘’\n]*['’]|[?？]+[!.~]*\s*(?=이?라(?:고|며|면서|는|던|더라)|그랬|그러(?:더|면서)|하(?:더라|면서))/g;
/** The text without the questions it only quotes: in quotation marks, or with "라고 했어요" after them. */
export const withoutQuotedQuestions = (text: string) => text.replace(QUOTED_QUESTION, (quoted) => quoted.replace(/[?？]/g, " "));

export function splitSentences(text: string, limit = Infinity): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  for (let i = 0; i < text.length && out.length < limit; i++) {
    const char = text[i];
    if (char === "\n" || char === "\r") {
      splitSpoken(out, text, start, i);
      start = i + 1;
      continue;
    }
    if (!TERMINATORS.has(char)) continue;
    let end = i + 1;
    while (end < text.length && TERMINATORS.has(text[end])) end++;
    while (end < text.length && CLOSERS.has(text[end])) end++;
    if (end < text.length && !/\s/.test(text[end])) continue;
    if (char === "." && end === i + 1 && digitsBefore(text, i) && end < text.length) continue;
    if (goesOnReporting(text, char, end)) continue;
    pushTrimmed(out, text, start, end);
    start = end;
    i = end - 1;
  }
  if (out.length < limit) splitSpoken(out, text, start, text.length);
  return out.slice(0, limit === Infinity ? undefined : limit);
}

// ---------------------------------------------------------------------------
// Particles
// ---------------------------------------------------------------------------

type JosaRule = { form: string; role: Role | null; after?: "final" | "open" };
const rule = (forms: string, role: Role | null, after?: "final" | "open"): JosaRule[] =>
  forms.split(" ").map((form) => ({ form, role, after }));

/** Auxiliary particles that may follow a case particle: 에게는, 한테도, 께서만. */
const TRAILERS = ["는", "도", "만", "까지", "조차", "마저", "부터"];

const BASE_RULES: JosaRule[] = [
  ...rule("에게서 한테서 으로부터 로부터", "source"),
  ...rule("에게 한테 께 더러", "dative"),
  ...rule("께서", "subject"),
  ...rule("은 이", "subject", "final"),
  ...rule("는 가", "subject", "open"),
  ...rule("을", "object", "final"),
  ...rule("를", "object", "open"),
  ...rule("과 이랑", "comitative", "final"),
  ...rule("와 랑", "comitative", "open"),
  ...rule("하고", "comitative"),
  ...rule("의", "genitive"),
  ...rule("에", "locative"),
  ...rule("에서 에서는 에서도 으로 로 으로서 로서 으로써 로써 부터 까지 처럼 보다 마다 조차 밖에 이나 나 이든 든 이며 이라고 라고 이라는 라는 이라 도 만 뿐 이야 야 요", null),
];

const RULES: JosaRule[] = [
  ...BASE_RULES.filter((r) => r.role && r.role !== "genitive" && r.form.length > 1).flatMap((r) =>
    TRAILERS.map((t) => ({ ...r, form: r.form + t })),
  ),
  ...BASE_RULES,
].sort((a, b) => b.form.length - a.form.length);

const LEADING = /^[\s"'“”‘’([{<「『·\-–—]+/;
const TRAILING = /[\s"'“”‘’)\]}>」』.,!?…:;~·]+$/;

export function splitJosa(word: string): { stem: string; josa: string; role: Role | null; agrees: boolean } {
  let fallback: { stem: string; josa: string; role: Role | null; agrees: boolean } | null = null;
  for (const candidate of RULES) {
    if (word.length <= candidate.form.length || !word.endsWith(candidate.form)) continue;
    const stem = word.slice(0, -candidate.form.length);
    const lastChar = stem.slice(-1);
    // Particles attach to words, not to punctuation or the middle of a number.
    if (!/[가-힣A-Za-z0-9)]/.test(lastChar)) continue;
    const closed = isHangulSyllable(lastChar) ? hasFinal(stem) : /[0-9A-Za-z]/.test(lastChar) ? null : false;
    const agrees =
      !candidate.after || closed === null || (candidate.after === "final") === closed ||
      // ㄹ-final nouns take 로, not 으로.
      (candidate.form.startsWith("로") && decompose(lastChar)?.final === "ㄹ");
    const found = { stem, josa: candidate.form, role: candidate.role, agrees };
    if (agrees) return found;
    fallback ??= found;
  }
  return fallback ?? { stem: word, josa: "", role: null, agrees: true };
}

export function tokenize(sentence: string, offset = 0): Eojeol[] {
  const out: Eojeol[] = [];
  const word = /\S+/g;
  for (let match = word.exec(sentence); match; match = word.exec(sentence)) {
    const raw = match[0];
    const lead = raw.match(LEADING)?.[0].length ?? 0;
    const trail = raw.slice(lead).match(TRAILING)?.[0].length ?? 0;
    const text = raw.slice(lead, raw.length - trail);
    if (!text) continue;
    const start = offset + match.index + lead;
    const { stem, josa, role } = splitJosa(text);
    out.push({ start, end: start + text.length, text, stem, josa, role });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Predicates and content terms
// ---------------------------------------------------------------------------

const VERBAL_TAIL =
  /(?:[했었았였겠]|하[고며면지는여]|한다|된다|됐다|합니다|됩니다|습니다|입니다|이다|이에요|예요|해요|해서|하려|하자|하니|하던|시켰|당했|드렸|줬|왔|갔|봤|났|렸|졌|쳤|켰|썼|냈|뒀|랐|었어|았어)/;

/** Heuristic predicate test for an eojeol when no dictionary says otherwise. */
export function looksVerbal(eojeol: string) {
  if (!eojeol || !isHangulSyllable(eojeol[0])) return false;
  if (Array.from(eojeol).some(hasTenseFinal)) return true;
  return VERBAL_TAIL.test(eojeol);
}

/**
 * Retrieval tokens: particle-stripped words plus overlapping Hangul bigrams.
 * Bigrams make matching robust to conjugation and compounding without a
 * morphological dictionary ("송금했다" still shares 송금 with "송금한").
 */
export function retrievalTokens(text: string) {
  const out: string[] = [];
  for (const eojeol of tokenize(text.toLowerCase())) {
    const base = eojeol.josa && eojeol.stem.length >= 2 ? eojeol.stem : eojeol.text;
    const word = base.replace(/[^가-힣a-z0-9]/g, "");
    if (!word) continue;
    if (/^[a-z0-9]+$/.test(word)) {
      if (word.length >= 2) out.push(word);
      continue;
    }
    if (word.length >= 2 && word.length <= 8) out.push(word);
    const hangul = word.replace(/[^가-힣]/g, "");
    for (let i = 0; i + 2 <= hangul.length; i++) out.push("#" + hangul.slice(i, i + 2));
  }
  return out;
}

export function characterMix(text: string) {
  const mix: Record<string, number> = {};
  for (const char of text) {
    if (/\s/.test(char)) continue;
    const key = /[가-힣]/.test(char) ? "ko" : /[A-Za-z]/.test(char) ? "en" : /\d/.test(char) ? "number" : "other";
    mix[key] = (mix[key] ?? 0) + 1;
  }
  return mix;
}

export function sentenceLanguage(sentence: string) {
  const mix = characterMix(sentence);
  const letters = (mix.ko ?? 0) + (mix.en ?? 0);
  if (!letters) return { language: "unknown", score: 0 };
  const ko = (mix.ko ?? 0) / letters;
  return ko >= 0.5
    ? { language: "ko", score: Math.round(ko * 1000) / 1000 }
    : { language: "en", score: Math.round((1 - ko) * 1000) / 1000 };
}
