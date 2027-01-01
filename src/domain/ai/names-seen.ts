/**
 * The names an encoder that has read a whole text took for someone's own (whole-text.ts), as words the reader may go by: 재종형 구본해가
 * 빈정거렸다, 간밤에 경서가 노트북을 덮었다. It tells them by what is said around them, where no list has them and nothing else in the clause
 * says that they are a person.
 */
import { hasFinal } from "./hangul";
import { PRONOUNS } from "./lexicon";
import { wordClass } from "./names";
import { personKind } from "./people";
import type { Sentence } from "./text";
import { tokenize } from "./text";
import { namesSeen, type WholeText } from "./whole-text";

/** What a name is made of: 구본해, 규민, 응우옌. Not one letter alone, nor more than a name has. */
const NAME = /^[가-힣]{2,5}$/;
/** What only a name takes, or someone: 하늘이가, 하늘이랑, 하늘한테, 하늘 씨. */
const ONLY_ON_A_NAME = /^(?:이(?:가|는|를|랑|한테|에게|도|의|네|야)|한테|에게|께| ?씨(?![가-힣])| ?씨(?:가|는|를|와|도|의|랑|한테|에게)| ?님)/;
/** 천둥이 쳤다, 전화가 왔다: what comes or does something without being anyone. */
const DOES_BY_ITSELF = /^(?:천둥|번개|벼락|태풍|바람|파도|소나기|폭우|우박|안개|지진|햇살|햇빛|달빛|시선|오한|소문|소리|전화|문자|알림|버스|택시|기차|강아지|고양이)$/;
/** How sure the encoder has to be of a word of every day with nothing on it that says so. */
const SURELY_A_NAME = 0.97;
/** The names of a text, and where each of its sentences has them. */
export type Seen = { names: Set<string>; places: Map<string, Array<{ start: number; end: number }>> };
export function namesFrom(sentences: readonly Pick<Sentence, "text" | "start" | "end">[], whole: WholeText | null | undefined, least?: number): Seen {
  const out: Seen = { names: new Set(), places: new Map() };
  if (!whole) return out;
  const seen = namesSeen(whole, least);
  for (const { text, start, end } of sentences) {
    const here = seen.filter((name) => name.start >= start && name.end <= end);
    if (!here.length) continue;
    const tokens = tokenize(text), places: Array<{ start: number; end: number }> = [];
    for (const name of here) {
      const from = name.start - start, token = tokens.find((t) => t.start <= from && from < t.end);
      // 은결이가 may be one piece from 이 on: what the word takes is no part of the name.
      let word = token ? text.slice(from, Math.min(name.end - start, token.start + token.stem.length)) : "";
      if (word.length > 2 && word.endsWith("이") && hasFinal(word.at(-2)!)) word = word.slice(0, -1);
      if (!NAME.test(word) || personKind(word) !== null || PRONOUNS.has(word)) continue;
      // 하늘이 맑아서, 천둥이 쳤다: a word of every day is someone where what it takes says so (하늘이가, 하늘이한테), and elsewhere only where the reader, told that
      // it may be a name here, finds them doing something.
      const ordinary = /^(?:everyday|dictionary|wordlike)$/.test(wordClass(word)), marked = ONLY_ON_A_NAME.test(text.slice(from + word.length));
      if (ordinary && !marked && (name.sure < SURELY_A_NAME || DOES_BY_ITSELF.test(word))) continue;
      out.names.add(word);
      if (!ordinary || marked) places.push({ start: from, end: from + word.length });
    }
    if (places.length) out.places.set(text, places);
  }
  return out;
}
