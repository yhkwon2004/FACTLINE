/**
 * Verifies text written by a language model against the record it was given.
 *
 * A generative model can state things the record never said. Before a reply
 * reaches the user this module checks every quotation, amount, calendar date
 * and participant in it against the source text, and removes sentences that
 * pronounce on legal liability. What cannot be found is reported, not hidden.
 */
import { findMentions } from "./mentions";
import { AMOUNT_SOURCE } from "./relations";
import { splitSentences } from "./text";

export type GroundingIssue = {
  type: "quote" | "amount" | "date" | "name" | "legal-conclusion";
  text: string;
};
export type GroundingReport = {
  grounded: boolean;
  /** Share of checked items that were found in the sources. 1 when nothing needed checking. */
  score: number;
  checked: number;
  issues: GroundingIssue[];
};

const squash = (text: string) =>
  text.normalize("NFC").replace(/[“”„‟"'‘’‚‛「」『』`]/g, "").replace(/\s+/g, "").toLowerCase();

const DIGIT_WORDS: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
const UNITS: Record<string, number> = { 십: 10, 백: 100, 천: 1000 };
const BIG_UNITS: Record<string, number> = { 만: 1e4, 억: 1e8 };

/** "5만 5천", "삼십만", "1억 2천만", "70,000" → won. */
export function parseWon(expression: string): number | null {
  const text = expression.replace(/원$/, "").replace(/[\s,]/g, "");
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return Math.round(parseFloat(text));
  let total = 0;
  let section = 0;
  let number = "";
  const flush = (unit = 1) => {
    if (number) {
      section += parseFloat(number) * unit;
      number = "";
    } else if (unit > 1) section += unit;
  };
  for (const char of text) {
    if (/[\d.]/.test(char)) number += char;
    else if (char in DIGIT_WORDS) number = String(DIGIT_WORDS[char]);
    else if (char in UNITS) flush(UNITS[char]);
    else if (char in BIG_UNITS) {
      flush();
      total += (section || 1) * BIG_UNITS[char];
      section = 0;
    } else return null;
  }
  flush();
  const value = total + section;
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

const AMOUNT = new RegExp(AMOUNT_SOURCE, "g");

export function amountsIn(text: string) {
  const values = new Map<number, string>();
  for (const match of text.matchAll(AMOUNT)) {
    const value = parseWon(match[0]);
    if (value !== null && !values.has(value)) values.set(value, match[0].trim());
  }
  return values;
}

/** Month-day pairs written in any of the usual ways. */
export function datesIn(text: string) {
  const days = new Map<string, string>();
  const add = (month: string, day: string, raw: string) => {
    const key = +month + "-" + +day;
    if (+month >= 1 && +month <= 12 && +day >= 1 && +day <= 31 && !days.has(key)) days.set(key, raw);
  };
  for (const m of text.matchAll(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) add(m[1], m[2], m[0]);
  for (const m of text.matchAll(/20\d{2}\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/g)) add(m[1], m[2], m[0]);
  return days;
}

const QUOTED = /「([^」]{6,300})」|『([^』]{6,300})』|“([^”]{6,300})”|‘([^’]{6,300})’|"([^"\n]{6,300})"/g;

const CONCLUSION = [
  /(?:사기|횡령|배임|폭행|상해|협박|모욕|명예훼손|스토킹|절도|강요|공갈|성희롱|성추행|괴롭힘)\s*(?:죄|행위)?(?:에|가|이|로|으로)?\s*(?:해당(?:합니다|해요|됩니다|돼요|한다)|성립(?:합니다|해요|됩니다|돼요|한다)|인정(?:됩니다|돼요|된다)|맞습니다|맞아요)/,
  /(?:유죄|무죄|위법|불법|합법|범죄)\s*(?:입니다|이에요|예요|이다|임이\s*분명|가\s*분명|이\s*명백|가\s*명백)/,
  /(?:처벌|형사\s*처벌|징역|벌금)\s*(?:을|를|이|가)?\s*(?:받습니다|받아요|받게\s*됩니다|받을\s*것입니다|받을\s*거예요|대상입니다|가능합니다)/,
  /(?:승소|패소)\s*(?:합니다|할\s*것입니다|할\s*거예요|할\s*수\s*있습니다|가능성이\s*(?:높|큽))/,
  /(?:손해배상|위자료)\s*(?:을|를)?\s*(?:받을\s*수\s*있습니다|청구하면\s*됩니다|받게\s*됩니다)/,
  /(?:고소|고발|신고|소송)\s*(?:을|를)?\s*(?:하세요|하십시오|하셔야\s*합니다|해야\s*합니다|하는\s*것이\s*좋습니다|하시길)/,
];
const HEDGE = /단정|판단할\s*수\s*없|알\s*수\s*없|확정(?:할|하지)|확인이\s*필요|여부|인지는|일\s*수도|전문가|변호사|상담(?:에서|을|기관)|않습니다|아닙니다|없습니다/;

export const LEGAL_CONCLUSION_NOTICE =
  "(법적 책임을 판단하는 문장은 표시하지 않았어요. 요건과 사건 당시 법령은 전문가와 확인해 주세요.)";

/** Drop sentences that decide liability; the product never does that. */
export function removeLegalConclusions(answer: string) {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const line of answer.split("\n")) {
    const sentences = splitSentences(line);
    if (!sentences.length) {
      kept.push(line);
      continue;
    }
    const parts: string[] = [];
    for (const sentence of sentences) {
      if (CONCLUSION.some((pattern) => pattern.test(sentence.text)) && !HEDGE.test(sentence.text)) removed.push(sentence.text);
      else parts.push(sentence.text);
    }
    if (parts.length) kept.push(parts.join(" "));
  }
  return { text: kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), removed };
}

export function verifyGrounding(answer: string, sources: string[]): GroundingReport {
  const source = sources.join("\n");
  const flat = squash(source);
  const issues: GroundingIssue[] = [];
  let checked = 0;

  for (const match of answer.matchAll(QUOTED)) {
    const quoted = (match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]).trim();
    checked++;
    // A quotation may drop the final full stop or an ellipsis, nothing else.
    const needle = squash(quoted.replace(/[.…]+$/, ""));
    if (needle.length >= 4 && !flat.includes(needle)) issues.push({ type: "quote", text: quoted });
  }

  const known = amountsIn(source);
  for (const [value, raw] of amountsIn(answer)) {
    checked++;
    if (!known.has(value)) issues.push({ type: "amount", text: raw });
  }

  const days = datesIn(source);
  for (const [key, raw] of datesIn(answer)) {
    checked++;
    if (!days.has(key)) issues.push({ type: "date", text: raw });
  }

  const names = new Set<string>();
  for (const alias of answer.match(/인물Q*[A-Z]\d*/g) ?? []) names.add(alias);
  // Two-syllable words are too often ordinary nouns to accuse the model over.
  for (const sentence of splitSentences(answer, 60))
    for (const mention of findMentions(sentence.text))
      if (mention.kind === "person" && !mention.ambiguous && mention.text.length >= 3 && !/\s/.test(mention.text))
        names.add(mention.text);
  for (const name of names) {
    checked++;
    if (!flat.includes(squash(name))) issues.push({ type: "name", text: name });
  }

  for (const sentence of splitSentences(answer, 80))
    if (CONCLUSION.some((pattern) => pattern.test(sentence.text)) && !HEDGE.test(sentence.text))
      issues.push({ type: "legal-conclusion", text: sentence.text });

  const failures = issues.filter((issue) => issue.type !== "legal-conclusion").length;
  return {
    grounded: issues.length === 0,
    score: checked ? Math.round(((checked - failures) / checked) * 1000) / 1000 : 1,
    checked,
    issues,
  };
}

/** Remove legal conclusions, then report what else is not backed by the sources. */
export function guardAnswer(answer: string, sources: string[]) {
  const { text, removed } = removeLegalConclusions(answer);
  const verification = verifyGrounding(text, sources);
  return {
    answer: removed.length ? (text ? text + "\n\n" : "") + LEGAL_CONCLUSION_NOTICE : text,
    verification: {
      ...verification,
      removedLegalConclusions: removed.length,
    },
  };
}
