/**
 * Participant detection without a morphological analyser.
 *
 * Korean marks who did what to whom with particles, so a participant is a
 * word that (1) carries a case particle and (2) looks like something that can
 * act: a masked alias, a personal name, a role noun, a pronoun or an
 * organisation. Common nouns are rejected with a stop list plus the frequent
 * vocabulary of the bundled legal corpus, where real names never occur.
 */
import { hasFinal, isHangul } from "./hangul";
import {
  FIRST_PERSON, HONORIFICS, NAME_SYLLABLES, ORGANIZATION_SUFFIX, PRONOUNS, ROLE_NOUNS, SURNAMES,
} from "./lexicon";
import { looksVerbal, tokenize, type Eojeol, type Role } from "./text";
import { GIVEN_NAMES, isCommonWord } from "./vocabulary";

export type Mention = {
  /** Verbatim substring of the sentence. */
  text: string;
  start: number;
  end: number;
  particle: string;
  role: Role;
  kind: "person" | "organization";
  ambiguous: boolean;
  firstPerson: boolean;
};

export type MentionContext = {
  /** Names the user already confirmed for this case; they need no further evidence. */
  knownNames?: ReadonlySet<string>;
};

const MASKED = /^인물Q*[A-Z]\d*$/;
const LATIN = /^[A-Za-z][A-Za-z0-9·._-]{0,24}$/;
const DEMONSTRATIVE = new Set(["그", "이", "저", "그런", "어떤", "한"]);
const GENERIC_PERSON = new Set(
  "사람 남자 여자 애 분 친구 놈 년 학생 직원 아이 선배 후배 선생님 선생 아저씨 아주머니 아줌마 할머니 할아버지 손님 동료 형 누나 언니 오빠".split(" "),
);
const NOT_HONORIFIC = new Set(
  "아저씨 아가씨 날씨 솜씨 말씨 글씨 마음씨 맵시 불씨 하나님 하느님 임금님 달님 해님 스님 주인님 도련님 마님".split(" "),
);
const KIN_HONORIFIC = new Set("형님 누님 따님 아드님 사모님 고객님 회원님 어르신 사부님 부모님 손님".split(" "));
const GENERIC_ORGANIZATION = /^(?:회사|학교|센터|팀|기관|은행|병원|학원|가게|매장|본사|업체|카페|식당|편의점|마트|사무실|사무소|부동산)$/;

type Found = { surface: string; kind: Mention["kind"]; ambiguous: boolean; firstPerson?: boolean };

/** Does a bare Hangul word read as a personal name? */
export function looksLikeName(word: string) {
  if (!isHangul(word) || word.length < 2 || word.length > 4) return false;
  if (GIVEN_NAMES.has(word)) return true;
  if (isCommonWord(word) || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  const chars = Array.from(word);
  if (word.length === 2) return chars.every((c) => NAME_SYLLABLES.has(c));
  if (!SURNAMES.has(chars[0])) return false;
  const given = word.slice(1);
  if (GIVEN_NAMES.has(given)) return true;
  return Array.from(given).every((c) => NAME_SYLLABLES.has(c)) && (given.length === 1 || !isCommonWord(given));
}

function stripHonorific(stem: string) {
  if (NOT_HONORIFIC.has(stem)) return null;
  for (const title of HONORIFICS) {
    if (stem.length > title.length && stem.endsWith(title))
      return { base: stem.slice(0, -title.length), title };
  }
  return null;
}

function classify(stem: string, context: MentionContext): Found | null {
  if (!stem) return null;
  if (MASKED.test(stem)) return { surface: stem, kind: "person", ambiguous: false };
  if (context.knownNames?.has(stem)) return { surface: stem, kind: "person", ambiguous: false };
  if (LATIN.test(stem)) return { surface: stem, kind: "person", ambiguous: stem.length === 1 };
  if (!/^[가-힣A-Za-z0-9·]+$/.test(stem)) return null;
  if (PRONOUNS.has(stem))
    return { surface: stem, kind: "person", ambiguous: true, firstPerson: FIRST_PERSON.has(stem) };
  if (ROLE_NOUNS.has(stem) || KIN_HONORIFIC.has(stem))
    return { surface: stem, kind: "person", ambiguous: true };
  if (ORGANIZATION_SUFFIX.test(stem))
    return { surface: stem, kind: "organization", ambiguous: GENERIC_ORGANIZATION.test(stem) };

  if (isHangul(stem)) {
    // 서연이가, 지훈이는: the linking 이 after a closed given name.
    if (stem.length === 3 && stem.endsWith("이")) {
      const base = stem.slice(0, 2);
      if (context.knownNames?.has(base)) return { surface: base, kind: "person", ambiguous: false };
      if (hasFinal(base) && (GIVEN_NAMES.has(base) || (Array.from(base).every((c) => NAME_SYLLABLES.has(c)) && !isCommonWord(base))))
        return { surface: base, kind: "person", ambiguous: false };
    }
    if (looksLikeName(stem)) return { surface: stem, kind: "person", ambiguous: false };
  }

  const titled = stripHonorific(stem);
  if (titled) {
    const { base, title } = titled;
    // "A씨", "김씨", "김모씨": a label rather than an identity.
    if (/^[A-Z]$/.test(base) || (base.length === 1 && SURNAMES.has(base)) || /^[가-힣]{1,2}모$/.test(base))
      return { surface: stem, kind: "person", ambiguous: true };
    if (MASKED.test(base) || LATIN.test(base) || context.knownNames?.has(base))
      return { surface: base, kind: "person", ambiguous: false };
    if (ROLE_NOUNS.has(base)) return { surface: stem, kind: "person", ambiguous: true };
    if (isHangul(base) && base.length >= 2 && base.length <= 4 && !isCommonWord(base) && !looksVerbal(base)) {
      // An honorific is strong evidence: "하람 씨", "솔 님" need no further test.
      if (title === "씨" || title === "님" || looksLikeName(base) || SURNAMES.has(base[0]))
        return { surface: base, kind: "person", ambiguous: false };
    }
  }
  return null;
}

const PARTICLE_BASE: Array<[RegExp, string]> = [
  [/^(?:에게서|한테서|으로부터|로부터)/, "에게서"],
  [/^에게/, "에게"],
  [/^한테/, "한테"],
  [/^께서/, "께서"],
  [/^께/, "께"],
  [/^더러/, "에게"],
  [/^이랑|^랑|^하고/, "와"],
];
const baseParticle = (josa: string) => PARTICLE_BASE.find(([pattern]) => pattern.test(josa))?.[1] ?? josa;

function isNameToken(token: Eojeol, context: MentionContext) {
  const word = token.josa === "이" || token.josa === "의" ? token.stem : token.josa ? "" : token.text;
  if (!word) return false;
  return (
    MASKED.test(word) ||
    !!context.knownNames?.has(word) ||
    looksLikeName(word) ||
    (word.length === 3 && word.endsWith("이") && looksLikeName(word.slice(0, 2)))
  );
}

export function findMentions(
  sentence: string,
  tokens: Eojeol[] = tokenize(sentence),
  context: MentionContext = {},
): Mention[] {
  const found: Mention[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token.role) continue;
    const previous = tokens[i - 1];
    let entity = classify(token.stem, context);
    let start = token.start;

    if (previous && ROLE_NOUNS.has(token.stem)) {
      const lead = previous.text;
      if (!previous.josa && DEMONSTRATIVE.has(lead) && GENERIC_PERSON.has(token.stem)) {
        // "그 친구가": a demonstrative plus a generic person noun.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (!previous.josa && lead.length === 1 && SURNAMES.has(lead)) {
        // "김 팀장이": a surname with a title.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
      } else if (isNameToken(previous, context)) {
        // "박서준 대리가", "지훈이 엄마가", "민수의 누나가": the role belongs to the named person.
        start = previous.start;
        entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: false };
        const last = found.at(-1);
        if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
      }
    } else if (previous && !previous.josa && DEMONSTRATIVE.has(previous.text) && GENERIC_PERSON.has(token.stem)) {
      // "그 사람이", "이 분이".
      start = previous.start;
      entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
    }
    if (!entity) continue;
    const offset = start === token.start ? token.stem.indexOf(entity.surface) : 0;
    if (offset < 0) continue;
    const begin = start + offset;
    found.push({
      text: entity.surface,
      start: begin,
      end: begin + entity.surface.length,
      particle: baseParticle(token.josa),
      role: token.role,
      kind: entity.kind,
      ambiguous: entity.ambiguous,
      firstPerson: entity.firstPerson ?? false,
    });
  }
  return found;
}

/** Names worth offering for masking before text leaves the device. */
export function suggestNames(text: string, limit = 40) {
  const names = new Set<string>();
  for (const line of text.split(/\n/)) {
    for (const mention of findMentions(line))
      if (mention.kind === "person" && !mention.ambiguous && !MASKED.test(mention.text))
        for (const part of mention.text.split(/\s+/))
          if (!ROLE_NOUNS.has(part) && part.length >= 2) names.add(part.replace(/[이의]$/, (m) => (looksLikeName(part) ? m : "")));
    if (names.size >= limit) break;
  }
  return [...names].slice(0, limit);
}
