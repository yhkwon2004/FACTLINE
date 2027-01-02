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
  COMPOUND_SURNAMES, FIRST_PERSON, HONORIFICS, NAME_SYLLABLES, ORGANIZATION_SUFFIX, PRONOUNS, ROLE_NOUNS, SURNAMES,
} from "./lexicon";
import { looksVerbal, splitJosa, tokenize, type Eojeol, type Role } from "./text";
import { GIVEN_NAMES, isCommonWord, isVerbalWord } from "./vocabulary";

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
  /** Where the particle starts when an honorific stands between: 김민수 씨가, 김민수씨가. */
  through?: number;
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
/** What pupils call a teacher, with the subject or the place before it: 담임쌤, 수학쌤, 학원쌤. */
const TEACHER = /^[가-힣]{1,4}쌤$/;
const KIN_HONORIFIC = new Set("형님 누님 따님 아드님 사모님 고객님 회원님 어르신 사부님 부모님 손님".split(" "));
const GENERIC_ORGANIZATION = /^(?:회사|학교|센터|팀|기관|은행|병원|학원|가게|매장|본사|업체|카페|식당|편의점|마트|사무실|사무소|부동산)$/;
/** Words that make the next noun the speaker's: 제 동생, 내 가방, 저희 아이, 우리 엄마. */
const OWNER_WORDS = new Set(["제", "내", "저희", "우리"]);
/** Generic person nouns that are something else after 제 or 내: 제 분 (my anger, my share). */
const NOT_AFTER_OWNER = new Set(["분", "놈", "년"]);
/** Words for other people that own things: 남의 우산, 누군가의 지갑. */
const OTHER_PEOPLE = new Set(["남", "타인", "누군가", "누구", "아무", "다른이"]);
/**
 * Nouns after which 내 means "within", besides organisations (회사 내) and periods: a
 * building, room or vehicle (교실 내, 아파트 내, 버스 내), a scope (범위 내) or a group or
 * online space (학급 내, 단톡방 내).
 */
const WITHIN = new RegExp(
  "(?:기간|기한|범위|" +
    "건물|단지|구역|시설|부서|조직|업계|가정|집단|그룹|학급|단체|직장|공간|현장|" +
    "교실|강의실|복도|운동장|급식실|화장실|체육관|도서관|기숙사|숙소|가게|매장|상가|백화점|아파트|빌라|오피스텔|빌딩|" +
    "주차장|엘리베이터|버스|지하철|열차|기차|택시|차량|비행기|병실|병동|교내|사내|관내|구내|원내|" +
    "단톡방|단체방|대화방|채팅방|게시판|커뮤니티|" +
    "부대|분대|소대|중대|내무반|생활관|동아리|동호회|모임|학과|학부|학년|연구실|실험실)$",
);
/** Short nouns of the same kind, as whole words so that 절반 and 초반 are not among them: 같은 반 내, 3반 내, 차 내. */
const WITHIN_WHOLE = /^(?:\d*반|\d*조|차)$/;
/**
 * What one gives off or musters with 내다. 내 right after it is that verb (화를 내 박시후를
 * 울렸어요, 용기를 내 말했어요), not the speaker. Things one pays are left out: 돈을 내 계좌로
 * 보냈어요 is the speaker's account.
 */
const EMITTED = /^(?:화|용기|짜증|성질|신경질|소리|큰소리|고함|시간|짬|틈|힘|기운|역정|욕심|심술|속도|결론|사고|소문|티|생색|엄두|흉내|사표|사직서)$/;
/**
 * Numerals that count time. 달 and 해 take the native ones (한 달, 여섯 달, 몇 해): 이 달 is this
 * month. 년 takes the Sino-Korean ones (삼 년, 몇 년): a year of four digits is a date (2024년).
 */
const NATIVE = "(?:\\d+|[한두세네석넉]|다섯|여섯|일곱|여덟|아홉|열|열한|열두|스무|한두|두세|서너|두어|몇|여러)";
const SINO = "(?:\\d+|[일이삼사오육칠팔구십백]+|몇|수|여러)";
/** A count and its unit, with a space between them or none: 여섯 달, 다섯달, 몇 개월, 3개월, 삼 년, 30초. */
const COUNTED = new RegExp(
  `^(?:${NATIVE}\\s?(?:달|해)|(?:${NATIVE}|${SINO})\\s?(?:시간|주일|개월|주|초)|(?:\\d{1,3}|[일이삼사오육칠팔구십백]+|몇|수)\\s?년)$`,
);
/** A span of time with its own name: 하루, 며칠, 일주일, 반년. */
const NAMED_SPAN = /^(?:하루|이틀|사흘|나흘|닷새|엿새|이레|여드레|아흐레|열흘|보름|며칠|수일|일주일|반년)$/;
/** Words that make the next number a date or a clock time: 3월 5일, 지난 5일, 오는 5일, 3시 10분. */
const POINT_BEFORE = /^(?:\d+월|\d+시|지난|이번|다음|오는|지난달|이번달|다음달|이달)$/;

/**
 * Does the word at `index` name a span of time, after which 내 is "within" (일주일 내, 3일 내,
 * 한 달 내, 여섯 달 내, 몇 개월 내, 2년 내)? A point in time is not one: after 지난달, 이번 달,
 * 3월 5일, 3시 10분 or 2024년, 내 is "my" (지난달 내 동생을 때렸어요).
 */
function isPeriod(tokens: Eojeol[], index: number) {
  const word = tokens[index]?.text ?? "";
  const previous = tokens[index - 1];
  if (NAMED_SPAN.test(word) || COUNTED.test(word)) return true;
  // The count written apart: 여섯 달, 몇 개월, 삼 년.
  if (previous && !previous.josa && COUNTED.test(previous.text + " " + word)) return true;
  // 3일 and 10분 are spans unless a month, an hour or 지난 makes them a date or a time.
  return /^\d+(?:일|분)$/.test(word) && !POINT_BEFORE.test(previous?.text ?? "");
}

/**
 * 씨 before these verbs may be a seed: 도라지 씨를 심었어요, 박 씨를 뿌렸어요. Not 심기 (mood),
 * 뿌리 (root) or a name with the surname 심 (심은경, 심자윤, 심다인).
 */
const PLANTING =
  /^(?:심(?:었|으[면려니러며세셨시]|어(?:$|[요서도야라놓두봤줬주보버])|고(?:$|[서는도요])|은(?:$|데)|을(?:$|[게까래때지거])|는(?:$|[다데지])|자(?:$|고|마자)|다(?:$|[가고니]))|뿌(?:렸|려|리[고는며면자지]|린)|파종|발아|틔(?:우|웠|워))/;
/**
 * Honorifics that may stand apart from a name: "김민수 씨가", "민수 님이", "이서준 군이",
 * "박하은 양을". Before 군 and 양 the word must be a listed name (소화제 양 is an amount,
 * UN 군 an army).
 */
const SEPARATE_HONORIFIC = new Set(["씨", "님", "군", "양"]);
/**
 * 내게 before 하다, 되다 or 만들다 is 내다 with -게: "밥값을 내게 했어요", "벌금을 내게 됐어요".
 * Right after something to pay (an object), any word that begins like those verbs counts
 * (돼버렸어요, 하겠다고, 되더라고요), at the cost of "돈을 내게 함부로 던졌어요". Elsewhere only
 * whole forms do, so 내게 before 함부로, 함께, 되게, 됨됨이 or 돼지 stays "to me".
 */
const MAKE_STEM = /^(?:하|한|할|함|해|했|합|되|된|될|됨|돼|됐|됩|만들|만드|시키|시킨|시킬|시켜|시켰)/;
const MAKE_VERB =
  /^(?:하(?:[고기는니며면여지]|였)|한(?:다|대|데|$)|할(?:게|래|까|거|$)|함$|했|해(?:서|요|야|도|라|$)|합니|되(?:[고기는니며면어었지]|$)|됐|돼(?:서|요|야|도|라|$)|된(?:다|대|$)|될(?:게|까|거|$)|됨$|됩니|만들|만드|시키|시킨|시킬|시켜|시켰)/;

type Found = { surface: string; kind: Mention["kind"]; ambiguous: boolean; firstPerson?: boolean; titled?: boolean };

/** Surname and given name of a word: 김|민수, and 남궁|민 for a two-syllable surname. */
function surnameSplits(word: string) {
  const splits: Array<{ surname: string; given: string }> = [];
  if (word.length >= 3 && COMPOUND_SURNAMES.has(word.slice(0, 2))) splits.push({ surname: word.slice(0, 2), given: word.slice(2) });
  if (SURNAMES.has(word[0])) splits.push({ surname: word[0], given: word.slice(1) });
  return splits;
}

/** Does a bare Hangul word read as a personal name? */
export function looksLikeName(word: string) {
  if (!isHangul(word) || word.length < 2 || word.length > 4) return false;
  if (GIVEN_NAMES.has(word)) return true;
  if (isCommonWord(word) || ROLE_NOUNS.has(word) || PRONOUNS.has(word) || looksVerbal(word)) return false;
  if (word.length === 2) return Array.from(word).every((c) => NAME_SYLLABLES.has(c));
  return surnameSplits(word).some(
    ({ given }) =>
      GIVEN_NAMES.has(given) ||
      (Array.from(given).every((c) => NAME_SYLLABLES.has(c)) && (given.length === 1 || !isCommonWord(given))),
  );
}

/** A surname and name syllables, whatever the given part also means: 김지하, 김보석. */
function surnameAndSyllables(word: string) {
  if (!isHangul(word) || word.length > 4 || isCommonWord(word) || looksVerbal(word)) return false;
  return surnameSplits(word).some(({ given }) => given.length >= 2 && Array.from(given).every((c) => NAME_SYLLABLES.has(c)));
}

/** A listed given name, a surname before one, an alias or a name the user confirmed. */
function isListedName(word: string, context: MentionContext) {
  return (
    MASKED.test(word) || !!context.knownNames?.has(word) || GIVEN_NAMES.has(word) ||
    (looksLikeName(word) && surnameSplits(word).some(({ given }) => GIVEN_NAMES.has(given)))
  );
}

/**
 * A name backed by more than its syllables: a listed name or a Latin one. 안경, 우산 and
 * 목도리 pass `looksLikeName` on their syllables alone.
 */
function isStrongName(word: string, context: MentionContext) {
  return LATIN.test(word) || isListedName(word, context);
}

/** Does the bare word at `index` make the next noun the speaker's (제 팔, 내 가방, 우리 아이)? */
export function isOwnerWord(tokens: Eojeol[], index: number) {
  const token = tokens[index];
  if (!token || token.josa || !OWNER_WORDS.has(token.text)) return false;
  const previous = tokens[index - 1];
  // 회사 내 괴롭힘, 교실 내, 같은 반 내, 일주일 내: "within" after a place, group or span of time.
  if (
    token.text === "내" && previous && !previous.josa &&
    (ORGANIZATION_SUFFIX.test(previous.text) || WITHIN.test(previous.text) || WITHIN_WHOLE.test(previous.text) ||
      isPeriod(tokens, index - 1))
  )
    return false;
  // 화를 내, 용기를 내: the verb 내다 after what one gives off.
  if (token.text === "내" && previous?.role === "object" && EMITTED.test(previous.stem)) return false;
  // 제 3자, 제 삼자, 제 2회: an ordinal prefix.
  return !(token.text === "제" && /^(?:\d|삼자)/.test(tokens[index + 1]?.text ?? ""));
}

/** A bare word that names or points at a person: 친구, 아이, 그분, 김민수. */
export function isPersonWord(word: string, context: MentionContext = {}) {
  return (
    ROLE_NOUNS.has(word) || GENERIC_PERSON.has(word) || KIN_HONORIFIC.has(word) || TEACHER.test(word) || PRONOUNS.has(word) ||
    isStrongName(word, context)
  );
}

/**
 * The name before an honorific written apart: "김민수 씨" → 김민수. A letter alone ("A 씨",
 * "B 군") is a label and keeps the honorific, and so is a surname alone before 씨 ("김 씨",
 * "남궁 씨"), unless it is also a pronoun: "제 씨를" is my seeds. Two-syllable words need to
 * be listed names, since 국화 씨 or 장미 씨 are seeds, and so does every word before 군 and
 * 양, which also follow amounts and armies (소화제 양, UN 군). "하나 님" is 하나님. A longer
 * word is a name by its shape, also when its given part is an everyday word (김지하 씨), as
 * it is with the honorific attached (김지하씨).
 */
function nameBeforeHonorific(word: string, title: string, context: MentionContext): Found | null {
  if (/^[A-Z]$/.test(word)) return { surface: "", kind: "person", ambiguous: true };
  if (title === "님" && word === "하나") return null;
  if (title === "군" || title === "양")
    return isListedName(word, context) ? { surface: word, kind: "person", ambiguous: false } : null;
  const surname = word.length === 1 && SURNAMES.has(word) && !PRONOUNS.has(word);
  if (title === "씨" && (surname || /^[가-힣]{1,2}모$/.test(word))) return { surface: "", kind: "person", ambiguous: true };
  if (title === "씨" && COMPOUND_SURNAMES.has(word) && !GIVEN_NAMES.has(word)) return { surface: "", kind: "person", ambiguous: true };
  if (isStrongName(word, context) || (word.length >= 3 && (looksLikeName(word) || surnameAndSyllables(word))))
    return { surface: word, kind: "person", ambiguous: false };
  return null;
}

/**
 * Is the 씨 at `index` a seed: the object of a verb of planting (도라지 씨를 심었어요, 박 씨를
 * 뿌렸어요)? A seed is planted, not the one who plants or the one sprayed, so 씨 with any other
 * particle is a person's (김민수 씨가 물을 뿌렸어요, 김민수 씨한테), and so is 씨 after a listed
 * or confirmed name or an alias (김민수 씨를 회사에 심어 놓았어요). The planting verb must come
 * before any other verb or object: with another object, that is what was planted or sprayed
 * (김 씨를 향해 물을 뿌렸어요).
 */
function plantedSeed(tokens: Eojeol[], index: number, base: string, context: MentionContext) {
  if (tokens[index].role !== "object" || LATIN.test(base) || isListedName(base, context)) return false;
  for (let i = index + 1; i < tokens.length; i++) {
    if (PLANTING.test(tokens[i].text)) return true;
    if (isVerbalWord(tokens[i].text) || tokens[i].role === "object") return false;
  }
  return false;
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
  if (ROLE_NOUNS.has(stem) || KIN_HONORIFIC.has(stem) || TEACHER.test(stem))
    return { surface: stem, kind: "person", ambiguous: true };
  if (ORGANIZATION_SUFFIX.test(stem))
    return { surface: stem, kind: "organization", ambiguous: GENERIC_ORGANIZATION.test(stem) };

  if (isHangul(stem)) {
    // 서연이가, 지훈이는: the linking 이 after a closed given name, unless the word itself
    // ends in 이 (정강이를 is a shin, not 정강).
    if (stem.length === 3 && stem.endsWith("이") && !isCommonWord(stem)) {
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
      return { surface: base, kind: "person", ambiguous: false, titled: true };
    if (ROLE_NOUNS.has(base)) return { surface: stem, kind: "person", ambiguous: true };
    if (isHangul(base) && base.length >= 2 && base.length <= 4 && !isCommonWord(base) && !looksVerbal(base)) {
      // An honorific is strong evidence: "하람 씨", "솔 님" need no further test.
      if (title === "씨" || title === "님" || looksLikeName(base) || SURNAMES.has(base[0]))
        return { surface: base, kind: "person", ambiguous: false, titled: true };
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
    // 제게, 내게: 저에게 and 나에게 run together, which no particle rule splits. 내게 before a
    // form of 하다, 되다 or 만들다 is a verb instead: "밥값을 내게 했어요" (내다).
    const contracted = /^([제내])게(?:는|도|만)?$/.exec(token.text);
    const after = tokens[i + 1]?.text ?? "";
    const pays = contracted?.[1] === "내" && (MAKE_VERB.test(after) || (tokens[i - 1]?.role === "object" && MAKE_STEM.test(after)));
    if (contracted && !pays) {
      found.push({
        text: contracted[1], start: token.start, end: token.start + 1, particle: "게", role: "dative",
        kind: "person", ambiguous: true, firstPerson: true,
      });
      continue;
    }
    if (!token.role) continue;
    const previous = tokens[i - 1];
    let entity = classify(token.stem, context);
    let start = token.start;
    // The bare word before this one, when it carries no particle of its own.
    const lead = previous && !previous.josa ? previous.text : "";
    const joinPrevious = (ambiguous: boolean) => {
      start = previous.start;
      entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous };
      // A possessor already taken on its own ("민수의", "저의") becomes part of this mention.
      const last = found.at(-1);
      if (last && last.start >= previous.start && last.end <= previous.end) found.pop();
    };

    if (previous && (ROLE_NOUNS.has(token.stem) || GENERIC_PERSON.has(token.stem))) {
      if (lead && DEMONSTRATIVE.has(lead) && GENERIC_PERSON.has(token.stem)) {
        // "그 친구가", "그 사람이", "이 분이": a demonstrative plus a generic person noun.
        joinPrevious(true);
      } else if (
        (isOwnerWord(tokens, i - 1) || (previous.josa === "의" && FIRST_PERSON.has(previous.stem))) &&
        !NOT_AFTER_OWNER.has(token.stem)
      ) {
        // "제 동생이", "저희 아이의", "저의 친구가": someone the speaker is close to.
        joinPrevious(true);
      } else if (
        ROLE_NOUNS.has(token.stem) &&
        ((lead.length === 1 && SURNAMES.has(lead)) || (COMPOUND_SURNAMES.has(lead) && !GIVEN_NAMES.has(lead)))
      ) {
        // "김 팀장이", "남궁 과장이": a surname with a title.
        joinPrevious(true);
      } else if (
        (ROLE_NOUNS.has(token.stem) || (previous.josa === "의" && !NOT_AFTER_OWNER.has(token.stem))) &&
        isNameToken(previous, context)
      ) {
        // "박서준 대리가", "지훈이 엄마가", "민수의 누나가", "민수의 아이가": the role belongs to the named person.
        joinPrevious(false);
      }
    } else if (previous && SEPARATE_HONORIFIC.has(token.stem)) {
      // "김민수 씨가", "김 씨한테", "민수 님이": the name is the word before the honorific,
      // taken whole when its end only looks like a particle (이하은, 김하나).
      const whole = !previous.josa || !splitJosa(previous.text).agrees || isStrongName(previous.text, context);
      const seed = token.stem === "씨" && plantedSeed(tokens, i, previous.text, context);
      const named = whole && !seed ? nameBeforeHonorific(previous.text, token.stem, context) : null;
      if (named) {
        // Drops a mention read from the misleading end ("김지" of 김지은) along the way.
        joinPrevious(true);
        if (named.surface) entity = { ...named, titled: true };
        // "김 모 씨", "남궁 모 씨": the surname written apart belongs to the label.
        const surname = tokens[i - 2];
        if (
          token.stem === "씨" && previous.text === "모" && surname && !surname.josa &&
          ((surname.text.length === 1 && SURNAMES.has(surname.text)) || COMPOUND_SURNAMES.has(surname.text))
        ) {
          start = surname.start;
          entity = { surface: sentence.slice(start, token.start + token.stem.length), kind: "person", ambiguous: true };
        }
      }
    } else if (
      entity?.kind === "person" && !entity.ambiguous && entity.surface === token.stem && token.role !== "subject" &&
      ((isOwnerWord(tokens, i - 1) &&
        (previous.text === "제" || (previous.text === "내" && (token.stem.length === 2 || !tokens[i - 2] || !!tokens[i - 2].josa)))) ||
        (previous?.role === "genitive" && token.stem.length === 2 &&
          (isCommonWord(previous.text) || isPersonWord(previous.stem, context) || OTHER_PEOPLE.has(previous.stem) ||
            found.some((m) => m.kind === "person" && m.start < previous.end && m.end > previous.start)))) &&
      !isStrongName(token.stem, context)
    ) {
      // "김도현의 시계를", "남의 화분을", "제 지갑을": a thing someone owns, read as a name only
      // by its syllables. 우리 and 저희 often go before a child's name ("우리 시후를") and a group
      // before a member's ("같은 반의 지오에게"), so only 제, 내 and a person's 의 count (also 남의,
      // 다른 사람의), besides a noun that only ends like 의. A subject stays a person ("옆 반의
      // 하율이 …"), and so does a longer name after 의 or after 내 that follows a bare word, where
      // 내 may be "within" (이번 주 내 박시후를). Everyday things such as 안경 and 우산 are in the
      // common-word list and never names.
      entity = null;
    } else if (entity && stripHonorific(token.stem)?.title === "씨" && plantedSeed(tokens, i, stripHonorific(token.stem)!.base, context)) {
      // "봉선화씨를 심었어요", "박씨를 뿌렸어요": a seed.
      entity = null;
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
      ...(entity.titled ? { through: token.start + token.stem.length } : {}),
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
          if (!ROLE_NOUNS.has(part) && !GENERIC_PERSON.has(part) && part.length >= 2)
            names.add(part.replace(/[이의]$/, (m) => (looksLikeName(part) ? m : "")));
    if (names.size >= limit) break;
  }
  return [...names].slice(0, limit);
}
