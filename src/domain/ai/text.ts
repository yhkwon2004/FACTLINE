/**
 * Offset-preserving segmentation for Korean text.
 *
 * Every unit keeps its UTF-16 position in the source so that anything the
 * engine reports can be highlighted in, and verified against, the original.
 */
import { isSavedChatLine } from "./chat";
import { compose, decompose, hasFinal, hasTenseFinal, isHangulSyllable } from "./hangul";
import { hidesName, jamoInName, jamoLetter, NUMBERED, onlyMarks } from "./hidden-names";
import { FIRST_PERSON, ROLE_NOUNS, SURNAMES, isKnownVerb } from "./lexicon";
import { isGluedText, isOrdinaryWord, spacingContext, wordStarts, type SpacingContext } from "./spacing";
import { headOf, isGivenName, isListedNoun } from "./spacing-lattice";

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
  /** '내 마누라를 … 고발합니다'라고: a quotation mark opens before the word, or closes after it or inside it. */
  opensQuote?: true;
  closesQuote?: true;
  /**
   * '로하'가: the word in quotation marks has its particle written on after the closing mark, and the quotation is the
   * word alone. '사랑해서 남주나'는: it ends a quotation of more words, or one whose opening mark is not in the text.
   */
  quoted?: "alone" | "end";
  /** 오빠예요?: a question mark comes after the word. */
  asks?: true;
  /** "나가"라고, read as 나가라고: the last of the words someone said, with the ending it is told with (quoted-words.ts). */
  told?: true;
  /** 나가 of 나가라고, read of "나가"라고; 너 of 나, read of "너 같은 건"이라고 저한테: the word as it was said. */
  was?: string;
  /** "나 맞았어"라고, read as 자기 맞았다고: 나 between the marks is whoever says so, and 너 the one who writes where it is said to them. */
  said?: "self" | "me";
  /** 내 of "내 가방 찢었어"라고: whose something is, and not who does something. */
  whose?: true;
  /** 맞았어요 of 저는 경찰서에 갔어요. "박지훈한테 맞았어요"라고 말했어요: who says the words that end here, as far as the text tells. */
  by?: "me" | "other";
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
 * 했어요.안나가면가만안둔대요: in text typed without spaces one sentence ends and the next starts with no space between.
 * The mark stands between two syllables and after a word of two syllables or more, so 초.중.고 is not cut.
 */
function gluedEnd(text: string, at: number, end: number) {
  if (CLOSERS.has(text[end - 1]) || !isHangulSyllable(text[end] ?? "")) return false;
  let syllables = 0;
  for (let k = at - 1; k >= 0 && isHangulSyllable(text[k]); k--) syllables++;
  return syllables >= 2;
}

/** “꺼져!” 하고 소리쳤어요, "왜?" 물었어요: after a quotation, words that go on with the sentence it stands in. */
const AFTER_QUOTATION =
  /^\s+(?:이?라고|하고|하며|하면서|이?라며|하는|하던|하더니|하자|하길래|하니까|소리|외치|외쳤|물었|물어|말했|말하|했|욕|중얼|속삭|대답|답했|따졌|쏘아)/;

const MARKS_IN_PAIRS: Record<string, string> = { "“": "”", "‘": "’", "「": "」", "『": "』" };
/** 라고, 하면서, 고: written on to the closing mark, by which someone says what stands before it. */
const SAID_ON = /^(?:이?라(?:고|며|면서|는|던|네)|하(?:고|며|면서|는|던|더니|자|시|셨)|(?:고|며|면서|는)(?=\s))/;
/** How much of a quotation is left to be said for it to stand whole. */
const QUOTED_AT_MOST = 120;
/**
 * 어머님이 “이걸 음식이라고 했니? 개도 안 먹겠다”라고 하셨어요: whether the mark at `at` only ends one of the sentences someone is quoted for, so that all of
 * them stay with who says them. Not where the quotation is long, runs over a line, or is said by no one after it.
 */
function endsWithinWords(text: string, start: number, at: number, end: number): boolean {
  let closes = "";
  for (let k = start; k < at; k++) {
    const mark = text[k];
    if (closes) { if (mark === closes) closes = ""; }
    else if (MARKS_IN_PAIRS[mark]) closes = MARKS_IN_PAIRS[mark];
    else if ((mark === '"' || mark === "'") && (k === start || /[\s(,.…:]/.test(text[k - 1]))) closes = mark;
  }
  const shut = closes ? text.indexOf(closes, at) : -1;
  if (shut < end || shut - at > QUOTED_AT_MOST || /[\r\n]/.test(text.slice(at, shut))) return false;
  const after = text.slice(shut + 1, shut + 16);
  return SAID_ON.test(after) || AFTER_QUOTATION.test(after);
}

/** 때림, 던짐, 잡아당겨, 했어, 한대: what a message may end in. */
const MESSAGE_END = /[어아여해겨려져쳐워와돼래대네지다요]$/;
/** 민지가, 은채는, 나 , 근데, 오늘: how the next one begins. Not 하면서, 이라고 함, 이럼, which go on with it. */
const NEXT_MESSAGE = /^\s+(?!(?:이?라고|이?래|이럼|이러|하면서|하며|하고|함|그랬|그러|거리))(?:[가-힣]{1,8}(?:이|가|은|는|께서|도|랑|이랑|들이|들은)\s|(?:나|난|내가|내|저|제가|저는|우리|걔|걔가|쟤|근데|그래서|그런데|그리고|글구|결국|방금|아까|어제|오늘|지금|그러고|그랬더니|담임|쌤|엄마|아빠|언니|오빠|누나|형|동생|남편|팀장|사장)[\s가-힣])/;
/** Whether the word before `at`, on which tears or laughter hang up to `end`, is the last of a message. */
function endsAMessage(text: string, start: number, at: number, end: number): boolean {
  if (!/\s/.test(text[end] ?? "") || (text.slice(start, at).match(/["“”‘’「」『』]/g) ?? []).length % 2 || !NEXT_MESSAGE.test(text.slice(end, end + 14))) return false;
  const word = /[가-힣]+$/.exec(text.slice(start, at))?.[0] ?? "";
  const tail = word.length > 1 ? decompose(word[word.length - 1]) : null;
  // 때림, 던짐, 욕함: of a verb, though the lists have some of them as a noun.
  if (tail?.final === "ㅁ" && (/(?:함|됨|했음|었음|았음|렸음|졌음)$/.test(word) || isKnownVerb(word.slice(0, -1) + compose(tail.initial, tail.vowel, "ㄴ")))) return true;
  return !!tail && !isListedNoun(word) && !isGivenName(word) && (MESSAGE_END.test(word) || tail.final === "ㅁ");
}
/** The sentences of a text. `whole` keeps a quotation of several sentences in the one that says who said it. */
export function splitSentences(text: string, limit = Infinity, whole = true): Sentence[] {
  const out: Sentence[] = [];
  let start = 0;
  for (let i = 0; i < text.length && out.length < limit; i++) {
    // [채율] [오후 3:15] 야. 너 죽을래?: a line a messenger saved is one message of one person, kept whole.
    if (i === start && (i === 0 || text[i - 1] === "\n" || text[i - 1] === "\r")) {
      const stop = text.slice(i).search(/[\r\n]/);
      const end = stop < 0 ? text.length : i + stop;
      if (isSavedChatLine(text.slice(i, end))) {
        pushTrimmed(out, text, i, end);
        start = end;
        i = end - 1;
        continue;
      }
    }
    const char = text[i];
    // 현우가 나 때림ㅠ 민지가 말려줌: tears or laughter on the last word of a message end it, where another begins.
    if (whole && /[ㅋㅎㅠㅜ]/.test(char) && i > start) {
      let end = i + 1;
      while (end < text.length && /[ㅋㅎㅠㅜㄷ;~]/.test(text[end])) end++;
      if (endsAMessage(text, start, i, end)) { pushTrimmed(out, text, start, end); start = end; i = end - 1; continue; }
      i = end - 1;
      continue;
    }
    if (char === "\n" || char === "\r") {
      splitSpoken(out, text, start, i);
      start = i + 1;
      continue;
    }
    if (!TERMINATORS.has(char)) continue;
    let end = i + 1;
    while (end < text.length && TERMINATORS.has(text[end])) end++;
    while (end < text.length && CLOSERS.has(text[end])) end++;
    if (end < text.length && !/\s/.test(text[end]) && !gluedEnd(text, i, end)) continue;
    if (whole && endsWithinWords(text, start, i, end)) continue;
    // 로하가 “꺼져!” 하고 소리쳤어요: the quotation stays in the sentence that says who said it.
    if (/["”'’」』]/.test(text.slice(i, end)) && /["“'‘「『]/.test(text.slice(start, i)) && AFTER_QUOTATION.test(text.slice(end))) continue;
    if (char === "." && end === i + 1 && digitsBefore(text, i) && end < text.length) continue;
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

/** Auxiliary particles that may follow a case particle: 에게는, 한테도, 께서만, 이랑은. */
const TRAILERS = ["는", "은", "도", "만", "까지", "조차", "마저", "부터"];

/** 한텐, 에겐, 께선, 하곤: as people say 한테는, 에게는, 께서는 and 하고는, the 는 drawn into the particle. */
const BASE_RULES: JosaRule[] = [
  // 로하한태, 해솔이한태서: 한테 and 한테서 as people often mistype them.
  ...rule("에게서 한테서 으로부터 로부터 에게선 한테선 한태서", "source"),
  ...rule("에게 한테 께 더러 에겐 한텐 한태", "dative"),
  // 엄마한테다가, 친구한테다, 선생님께는, 엄마껜: with 다가 as people speak, and 는, 도 or 만 after the one-syllable 께.
  ...rule("한테다가 한테다 에게다가 에게다 께는 께도 께만 께까지 껜", "dative"),
  ...rule("께서 께선", "subject"),
  ...rule("은 이", "subject", "final"),
  ...rule("는 가", "subject", "open"),
  ...rule("을", "object", "final"),
  ...rule("를", "object", "open"),
  ...rule("과 이랑", "comitative", "final"),
  ...rule("와 랑", "comitative", "open"),
  // 지원이와의 통화, 민수와의 관계: the 의 after 와 makes the one it is with what the noun after it is of.
  ...rule("과의 이랑의", "genitive", "final"),
  ...rule("와의 랑의", "genitive", "open"),
  ...rule("하고 하곤", "comitative"),
  ...rule("의", "genitive"),
  ...rule("에", "locative"),
  // 회사에다가, 경찰에다, 인사팀엔: 에 as people say it with 다가, and 에는 drawn together.
  ...rule("에다가 에다 엔", "locative"),
  // 김민수까지도, 로하조차도, 해솔마저도: 도 or 는 after a particle that already stands in for the case.
  ...rule("까지도 조차도 마저도 부터도 까지는 부터는 까지만 만은", null),
  // 약속대로, 예정대로는, 시킨대로만: see takesDaero for the words it is written on to.
  ...rule("대로 대로는 대로도 대로만", null),
  // 헤어진 뒤로는, 사람으로는, 김민수로도: 는, 도 or 만 after 로, not a word that ends in 로 (도로는, 과로도).
  ...rule("로는 으로는 로도 으로도 로만 으로만 로선 으로선 로서는 으로서는", null),
  ...rule("에서 에서는 에서도 에선 으로 로 으로서 로서 으로써 로써 부터 까지 처럼 보다 보단 만큼 마다 조차 마저 밖에 이나 나 이든 든 이며 이라고 라고 이라는 라는 이라도 라도 이야말로 야말로 이나마 나마 이라 도 만 뿐 이야 야 요 는커녕 은커녕 커녕", null),
];

const RULES: JosaRule[] = [
  ...BASE_RULES.filter((r) => r.role && r.role !== "genitive" && r.form.length > 1).flatMap((r) =>
    TRAILERS.map((t) => ({ ...r, form: r.form + t })),
  ),
  ...BASE_RULES,
].sort((a, b) => b.form.length - a.form.length);

const LEADING = /^[\s"'“”‘’([{<「『·\-–—]+/;
const TRAILING = /[\s"'“”‘’)\]}>」』.,!?…:;：；~·]+$/;

/** A word as written between spaces, without the quotes, brackets and marks around it; `lead` is what was cut before. */
export function bareWord(raw: string): { text: string; lead: number } {
  const lead = raw.match(LEADING)?.[0].length ?? 0;
  const trail = raw.slice(lead).match(TRAILING)?.[0].length ?? 0;
  return { text: raw.slice(lead, raw.length - trail), lead };
}

/** Adverbs that end like a noun with 이 but are whole words: 같이 is "together", not 같 + 이. */
const ADVERBS = new Set("같이 다같이 똑같이 많이 없이 굳이 깨끗이 가까이 일일이 틈틈이 곰곰이 번번이 낱낱이 버젓이 반듯이 지긋이 일찍이 새로이 고이 헛되이".split(" "));

/** 애, 걔, 너, 형, 딸, and 씨 or 님 written apart: words of one syllable people put 랑, 와 or 과 after (애랑은, 딸과는, 박지훈 씨와는). */
const ONE_SYLLABLE_WITH = new Set(Array.from("애걔얘쟤너나저형딸분놈씨님군양쌤샘"));

/**
 * 친구랑은, 로하랑도, 애랑은, 엄마와는, 사장님과는: 랑, 와 or 과 and an auxiliary particle, which the rules take for a word
 * that ends in 랑, 와 or 과 and its 은. Not 사랑은, 화랑도, 신랑은 or 결과는, where the word is a word or 랑 stands after a
 * single syllable. So is 학교에는, 관리실에도, 이번에만: 에 and the same particles, not a subject 학교에.
 */
function withAuxiliary(found: { stem: string; josa: string; role: Role | null; agrees: boolean }) {
  const { stem, josa } = found;
  if (/^(?:는|도|만)$/.test(josa) && /^[가-힣A-Za-z0-9]+에$/.test(stem) && stem.length >= 2 && !isOrdinaryWord(stem)) return { stem: stem.slice(0, -1), josa: "에" + josa, role: "locative" as Role, agrees: true };
  const last = stem.slice(-1), word = stem.slice(0, -1);
  if (!TRAILERS.includes(josa) || !/[랑와과]/.test(last) || !word || !isHangulSyllable(word.slice(-1)) || hasFinal(word) !== (last === "과")) return found;
  if (isOrdinaryWord(stem) || (word.length < 2 && !ONE_SYLLABLE_WITH.has(word))) return found;
  return { stem: word, josa: last + josa, role: "comitative" as Role, agrees: true };
}

export function splitJosa(word: string): { stem: string; josa: string; role: Role | null; agrees: boolean } {
  const found = splitOnce(word);
  return found.josa ? withAuxiliary(found) : found;
}

/**
 * 누나, 그야말로, 그나마: words whose last syllables are also a particle (나, 야말로, 나마), never cut. 나가 is the verb (얼른
 * 나가, 옷 입고 나가): the speaker as a subject is 내가. 하는 is the verb before a noun (하는 소리, 하는 말).
 */
const WHOLE_WORDS = new Set([
  "누나", "그야말로", "그나마", "이나마", "나가", "하는", "같은",
  "그대로", "이대로", "저대로", "제대로", "멋대로", "제멋대로", "맘대로", "마음대로", "그런대로",
]);
/** 말대로, 법대로, 뜻대로: the words of one syllable 대로 is written on to. */
const ONE_SYLLABLE_DAERO = new Set(Array.from("말법뜻"));
/**
 * 약속대로, 예정대로, 하라는대로, 말한대로: is the 대로 after `stem` the particle, "as (promised, planned)"? After a word of
 * the dictionary or a verb before a noun, unless the word goes on to 대 (무한대로, 상대로). In 김영대로 it is the end of a
 * name and its 로.
 */
const takesDaero = (stem: string) =>
  stem.length === 1 ? ONE_SYLLABLE_DAERO.has(stem) : !isOrdinaryWord(stem + "대") && (isOrdinaryWord(stem) || /(?:는|던|한|된|킨|본|은)$/.test(stem));
/** 공부하는, 운동하는: a noun of the dictionary and 하는, the verb before a noun, not a word and its 는. */
const doingBeforeNoun = (word: string) => word.endsWith("하는") && word.length >= 4 && isOrdinaryWord(word.slice(0, -2));

/**
 * 모르는 사람, 때리는 남편, 찾아오는 애들: a verb before the noun it describes, not a word and its 는. Read by the word
 * lattice, and only where the dictionary has no word that the 는 could stand on (비는, 나는, 이는 stay as they are).
 * 채이라는 친구, 하자는 말: a name or words that someone says, not a verb of the one described. The stem fills the word
 * up to the 는, so that 주아는 and 하니는 are not read as 주 or 하 and an ending.
 */
function verbBeforeNoun(word: string): boolean {
  if (word.length < 3 || !/^[가-힣]+는$/.test(word) || /[라자냐]는$/.test(word) || isOrdinaryWord(word.slice(0, -1))) return false;
  const verb = headOf(Array.from(word));
  return verb?.kind === "v" && verb.joint === word.length - 1;
}

/** 먹, 놀, 보: verbs of one syllable people go on from with 다가 (먹다가, 보다가). */
const ONE_SYLLABLE_VERBS = new Set(Array.from("하되가오자먹놀보서울웃살타사주쓰읽듣찾걷뛰앉씻입벗열닫켜끄자졸쉬눕돕묻팔갚빌받치차밀잡들알모없나지쏘싸뺏때"));
/** 보, 하, 가, 주: a syllable that is the stem of a verb by itself (보는, 하는, 가는 are the verb, not a word and its 는). */
export const isOneSyllableVerb = (syllable: string) => ONE_SYLLABLE_VERBS.has(syllable);
/**
 * 들어왔다가, 했다가, 가려다가, 공부하다가, 보다가: a verb that goes on to something else (다가), not a word and its 가.
 * Not 바다가 or 소다가: a word of the dictionary ending in 다 keeps its 가, unless a verb of one syllable comes before
 * the 다 (보다가 is "while watching").
 */
function goesOnWithDaga(word: string): boolean {
  const found = /^([가-힣]+)다가(?:는|도|요)?$/.exec(word);
  if (!found) return false;
  const verb = found[1], last = verb.slice(-1);
  if (decompose(last)?.final === "ㅆ" || /(?:려|하)$/.test(verb)) return true;
  if (verb.length === 1) return ONE_SYLLABLE_VERBS.has(verb);
  return !isOrdinaryWord(verb + "다") && /(?:리|우|오|나|가|르|니|키|이|히|기|주|시|지|치|끼|꾸|수|추|두|무|쿠|어)$/.test(verb);
}

/**
 * 왔다는 얘기, 하겠다는 말, 온다는 소문, 싫어한다는 걸: a verb in the form that quotes it before a noun, not a word and its
 * 는. After 았, 었 or 겠 no noun ends in 다, and none ends in 한다, 된다 or 는다. Any other word with ㄴ before the 다
 * (온다는, 돌아온다는, 떠난다는) is read so where the word lattice reads a verb in it and the dictionary has no such word:
 * 판다 is the panda as well.
 */
function quotedBeforeNoun(word: string): boolean {
  if (word.length < 3 || !word.endsWith("다는")) return false;
  const before = word[word.length - 3];
  if (hasTenseFinal(before)) return true;
  if (word.length >= 4 && /[한된는]/.test(before)) return true;
  const parts = decompose(before);
  if (parts?.final !== "ㄴ" || word === "판다는") return false;
  if (word.length === 3 && ONE_SYLLABLE_VERBS.has(compose(parts.initial, parts.vowel))) return true;
  const quoted = word.slice(0, -1);
  return !isOrdinaryWord(quoted) && headOf(Array.from(quoted))?.kind === "v";
}

/** 왔다는 → 왔다, 온다는 → 온다: the verb that a word quotes before a noun, or null for any other word. */
export const quotedVerb = (word: string) => (quotedBeforeNoun(word) ? word.slice(0, -1) : null);

/** 예요 of 김민수예요, 라고 of 김민수 씨라고: what the last word of whoever is named goes on with after `end`, past a title. */
export const afterName = (token: Eojeol, end: number) => token.text.slice(Math.max(0, end - token.start)).replace(/^(?:씨|님)/, "");

function splitOnce(word: string): { stem: string; josa: string; role: Role | null; agrees: boolean } {
  if (ADVERBS.has(word) || WHOLE_WORDS.has(word) || goesOnWithDaga(word) || doingBeforeNoun(word) || verbBeforeNoun(word) || quotedBeforeNoun(word)) return { stem: word, josa: "", role: null, agrees: true };
  let fallback: { stem: string; josa: string; role: Role | null; agrees: boolean } | null = null;
  for (const candidate of RULES) {
    if (word.length <= candidate.form.length || !word.endsWith(candidate.form)) continue;
    const stem = word.slice(0, -candidate.form.length);
    // 함께는: the 께 is of the word, unless a word for someone stands before it (씨께서, 님께, 형께서). 5만엔, 천엔: money, not 에는.
    if (candidate.form.startsWith("께") && stem.length < 2 && !/^[씨님분형]$/.test(stem)) continue;
    if (candidate.form === "엔" && (stem.length < 2 ? !/[밤낮집앞뒤옆안밖속끝곳때전후날땅]/.test(stem) : /[0-9천만백억]$/.test(stem) || isOrdinaryWord(word))) continue;
    // 도로는, 경로도, 과로만: the 로 belongs to the word when the dictionary has the word with it.
    if (/^으?로./.test(candidate.form) && isOrdinaryWord(stem + candidate.form.slice(0, candidate.form.indexOf("로") + 1))) continue;
    if (candidate.form.startsWith("대로") && !takesDaero(stem)) continue;
    // 한태, mistyped for 한테, after a word of two syllables or 걔, 나 and their like. Not 김한태, a name, nor 무례한태도,
    // an adjective and 태도 written together.
    if (candidate.form.startsWith("한태") && ((stem.length < 2 && !ONE_SYLLABLE_WITH.has(stem)) || (candidate.form === "한태도" && isOrdinaryWord(stem)))) continue;
    const lastChar = stem.slice(-1);
    // Particles attach to words, not to punctuation or the middle of a number.
    // 김○○이, 이**가, ○○○은: marks for the syllables of a name, which either form of a particle follows.
    const hidden = !isHangulSyllable(lastChar) && (hidesName(stem) || onlyMarks(stem) || jamoLetter(stem));
    if (!hidden && !/[가-힣A-Za-z0-9)]/.test(lastChar)) continue;
    const closed = isHangulSyllable(lastChar) ? hasFinal(stem) : hidden || /[0-9A-Za-z]/.test(lastChar) ? null : false;
    const agrees =
      !candidate.after || closed === null || (candidate.after === "final") === closed ||
      // ㄹ-final nouns take 로, not 으로.
      (candidate.form.startsWith("로") && decompose(lastChar)?.final === "ㄹ");
    // 한태 is read as the 한테 it was meant for; the word as written stays as it was.
    const josa = candidate.form.startsWith("한태") ? "한테" + candidate.form.slice(2) : candidate.form;
    const found = { stem, josa, role: candidate.role, agrees };
    if (agrees) return found;
    // 사과, 아이, 마을, 작가, 평가: a word whose last syllable is a particle that does not fit the syllable before it (과,
    // 을 and 이 follow a closed syllable, 가 an open one) is the word itself when the dictionary has it, not a slip. Not
    // 지은 or 나은, given names that are verbs before a noun as well (새로 지은 집), which the readers of names put
    // back together where a name stands.
    if (candidate.form !== "은" && isOrdinaryWord(word)) continue;
    // 윗마을, 늦가을, 생선구이: such a word with a word or a syllable before it, written as one.
    if (candidate.form !== "은" && word.length >= 3 && (isOrdinaryWord(word.slice(-2)) || (word.length >= 4 && isOrdinaryWord(word.slice(-3))))) continue;
    fallback ??= found;
  }
  return fallback ?? { stem: word, josa: "", role: null, agrees: true };
}

const OPENERS = new Set(Array.from("“‘「『"));
const BREAKS = new Set(Array.from(",.!?…~:：;"));
const LIST_MARKS = new Set(Array.from("·ㆍ・/&+"));
/** →, ←, ↔, ⇒: arrows people write between who or where in a chain. */
const ARROWS = new Set(Array.from("→←↔⇒⇔⟶⟵⟷➔➜➝➞"));
const isJamo = (code: number) => code >= 0x3131 && code <= 0x318e;
/** An emoji or a symbol drawn as one (with its variation selector, joiner or skin tone), not a letter or a mark. */
const isPicture = (code: number) =>
  (code >= 0x1f000 && code <= 0x1faff) || (code >= 0x2600 && code <= 0x27bf) || (code >= 0x2b00 && code <= 0x2bff) ||
  code === 0xfe0f || code === 0x200d || code === 0x20e3;

/**
 * The pieces of what is written between two spaces that are read as words apart: 저한테“넌왜, 했어ㅋㅋ일부러, 강민선배,
 * 태윤선배가, 뺐어요😡. Where spaces are left out, a quote that opens, a comma or an end mark before a syllable still
 * parts two words, and a run of jamo (ㅋㅋ, ㅠㅠ) or of emoji is a piece of its own. A closing quote does not part
 * the words around it (“…냐”라고 is one word as written). Offsets are in UTF-16 units from the start of `chunk`.
 */
export function piecesOf(chunk: string): Array<{ text: string; at: number }> {
  // 김ㅇㅇ이, ㄱ씨가: small jamo that stand for a name are no piece of their own.
  if (jamoInName(chunk)) return [{ text: chunk, at: 0 }];
  const out: Array<{ text: string; at: number }> = [];
  let from = 0;
  const cut = (to: number) => {
    if (to > from) out.push({ text: chunk.slice(from, to), at: from });
    from = to;
  };
  const kindAt = (at: number) => {
    const code = chunk.codePointAt(at) ?? 0;
    return isJamo(code) ? "jamo" : isPicture(code) ? "picture" : "";
  };
  for (let i = 0; i < chunk.length; ) {
    // 로하·해솔·채율이, 로하/해솔, 로하&해솔: a mark between two syllables with no space parts two words of a list.
    if (LIST_MARKS.has(chunk[i]) && i > from && isHangulSyllable(chunk[i - 1]) && isHangulSyllable(chunk[i + 1] ?? "")) {
      cut(i);
      from = ++i;
      continue;
    }
    const kind = kindAt(i);
    if (kind) {
      cut(i);
      let end = i;
      while (end < chunk.length && kindAt(end) === kind) end += (chunk.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
      cut(end);
      i = end;
      continue;
    }
    // 로하→나, 나->해솔, 민찬⇒나: an arrow written between two words with no space is a piece of its own, as it is when
    // spaced (로하 → 나).
    const arrow = ARROWS.has(chunk[i]) ? 1 : /^[-=]>/.test(chunk.slice(i, i + 2)) ? 2 : 0;
    if (arrow && i > from && /[가-힣A-Za-z0-9)]/.test(chunk[i - 1]) && /[가-힣A-Za-z0-9(]/.test(chunk[i + arrow] ?? "")) {
      cut(i);
      cut(i + arrow);
      i += arrow;
      continue;
    }
    if (OPENERS.has(chunk[i]) && i > from && isHangulSyllable(chunk[i - 1])) {
      cut(i);
      i++;
      continue;
    }
    if (BREAKS.has(chunk[i]) && i > from && isHangulSyllable(chunk[i - 1])) {
      let end = i + 1;
      while (end < chunk.length && BREAKS.has(chunk[end])) end++;
      // 초.중.고: a period after one syllable joins letters of one word, as gluedEnd has it.
      const joins = chunk.slice(i, end) === "." && !(i - 2 >= from && isHangulSyllable(chunk[i - 2]));
      if (end < chunk.length && isHangulSyllable(chunk[end]) && !joins) cut(end);
      i = end;
      continue;
    }
    i++;
  }
  cut(chunk.length);
  return out;
}

const OPENING_QUOTE = /["'“‘「『]/;
const CLOSING_QUOTE = /["'”’」』]/;
/** 고발합니다'라고, 싫어"라며: a quotation that closes inside the word, before what tells it was said. */
const CLOSES_INSIDE = /[가-힣?!.~]["'”’」』](?:이?라|하|고|며|면서|는|란)/;

/** 선배(로하)한테: a cut the spacing model would make inside brackets, or right at them, which belong to the word. */
function withinBrackets(word: string, cut: number): boolean {
  const open = word.lastIndexOf("(", cut - 1);
  if (open < 0) return false;
  const close = word.indexOf(")", open);
  return close < 0 || close >= cut - 1;
}

/**
 * 이슬이야말로, 민수한테서: a cut the spacing model would make inside the particle a word ends in, or right before it,
 * which leaves the particle, or a piece of it (말로 of 야말로), standing as a word.
 */
function joinParticles(word: string, cuts: number[]): number[] {
  const kept: number[] = [];
  for (let k = 0; k < cuts.length; k++) {
    const from = kept.length ? kept[kept.length - 1] : 0;
    const merged = word.slice(from, k + 1 < cuts.length ? cuts[k + 1] : word.length);
    const { stem, josa, agrees } = splitJosa(merged);
    if ((josa.length >= 2 || /^[껜엔]$/.test(josa)) && agrees && stem.length >= 1 && from + stem.length <= cuts[k]) continue;
    kept.push(cuts[k]);
  }
  return kept;
}

/** 유포했다|더라고요, 온다|던데요, 부르래|더라: 더라, 던데 and their like never stand as a word, so a cut before one is none. Not 때렸다|더군다나. */
const beforeEnding = (word: string, cut: number) => /[다라냐자래대]$/.test(word.slice(0, cut)) && /^(?:더라|던데|더군(?!다나)|더니|더구나|던가|던걸)/.test(word.slice(cut));

/** @로하님한테, @김로하님: a word tagged with @ that is only a handle, a title and a particle, which the spacing model would cut. */
const TAGGED_WORD = /^@[가-힣]{2,4}(?:님|씨|쌤)?(?:은|는|이|가|을|를|아|야|도|만|한테|한텐|에게|께|께서|의|랑|이랑|이나|나|요|이요|까지|부터)?$/;

/**
 * 로|하라는, 은|우가: a cut that would leave a particle standing alone at the start of a word, which no word does. Where
 * the text has long words the spacing model cuts more, and a name that begins as a particle does (로하, 은우) is cut.
 */
const LONE_PARTICLE = /^(?:로|으로|를|을|에|에게|의|는|은|랑|께|한테)$/;

/** 새빛초등학교, 가람아파트, 해오름유치원: a name of its own and what kind of place it is. */
const NAMED_PLACE =
  /^([가-힣]{2,4})(?:(?:여자)?(?:초등|중|고등|대)학교|여중|여고|유치원|어린이집|경찰서|파출소|지구대|소방서|우체국|요양원|요양병원|병원|의원|한의원|치과|아파트|빌라|오피스텔|빌딩|맨션|상가|교회|성당|학원|도서관|복지관|주민센터|복지센터|마트|부동산|산업|건설|전자|물산|상사|식품|유통|물류)$/;
/**
 * 새빛초등학교에서, 가람아파트에: in a text that has its spaces, a place written as one word whose name no list has is one
 * word, though the spacing model would cut it (새빛|초등|학교, 가람아|파트). Not 채율이병원에서 or 제가학원에서, where who
 * acts has lost the space after it, nor a word the dictionary has before the place, which the model weighs. In a text of
 * long words (새빛초등학교에서 연락했어요 as much as one without its spaces) the name must not end as a particle would.
 */
function namesPlace(word: string, context: SpacingContext) {
  const name = NAMED_PLACE.exec(splitJosa(word).stem)?.[1];
  // 제가다닌초등학교, 다니던학원: a verb before the place, not its name.
  if (!name || isOrdinaryWord(name) || looksVerbal(name) || /^(?:제가|내가|저는|나는|우리|저희)|[^가-힣]|(?:던|는)$/.test(name)) return false;
  const { stem, role } = splitJosa(name);
  return !role || (!isGluedText(context) && !(FIRST_PERSON.has(stem) || ROLE_NOUNS.has(stem) || isGivenName(stem) || (stem.endsWith("이") && isGivenName(stem.slice(0, -1)))));
}

/** @로|하님한테물어봐, @서은|님께서: a cut inside the handle of a word tagged with @, or right before its title. */
const insideHandle = (word: string, cut: number) => word.startsWith("@") && (cut <= 2 || /^(?:님|씨|쌤)/.test(word.slice(cut)));

/**
 * 로하갘ㅋㅋ, 로핰ㅋㅋ, 해솔이돟ㅎㅎ: ㅋ or ㅎ typed right after a word lands on its last syllable as a final, and the laugh
 * goes on after it. The word is read without that final; as written it stays as it was.
 */
function withoutLaughFinal(text: string, after: string) {
  const jamo = decompose(text.at(-1) ?? "");
  if (text.length < 2 || !jamo || !after || jamo.final !== after[0] || !/^[ㅋㅎ]$/.test(jamo.final)) return text;
  return text.slice(0, -1) + compose(jamo.initial, jamo.vowel);
}

/** '로하'가, “해솔”이, ‘채율’한테: a word in quotation marks, with its particle written on after the closing mark. */
const QUOTED_THEN_PARTICLE = /^([가-힣]{1,6})["'”’」』]([가-힣]{1,4})$/;
/** 라고, 하고, 라며: what follows the words someone said, as well as a name ('로하'라고 불러요). */
const QUOTING = /^(?:이?라고|하고|고|이?라며|하며|이?라면서|하면서|이?라는|이?란|이?라던|하던|이?래|이?라길래|하길래|이?라니까|하니까)$/;
/** 싫어, 그만해, 꺼져: how what someone says ends, before the mark that closes it. */
const SAID_END = /(?:다|요|냐|니|까|죠|해|했|래|네|어|게|자|걸|데|군|져|워|봐|와|줘|마|고|며)$/;
/**
 * '로하'가 저를 때렸어요, “해솔”이 그랬어요: the word inside the marks is the stem, and what follows the closing mark its
 * particle, as if no mark stood between. Not '그만해'라고 or “싫어”라며: words said, then what quotes them.
 */
function quotedWord(text: string): { stem: string; josa: string; role: Role | null; agrees: boolean } | null {
  const found = QUOTED_THEN_PARTICLE.exec(text);
  if (!found) return null;
  const [, word, particle] = found;
  if (QUOTING.test(particle) && (SAID_END.test(word) || looksVerbal(word))) return null;
  const split = splitJosa(word + particle);
  return split.stem === word && split.josa === particle ? split : null;
}

/**
 * B(여, 23세)를, 이현(남, 만 17세)이: the age and the sex a report puts in brackets right after someone are part of the word, spaces and all; and so
 * is any note of a few words before the particle, 이모부(정육 담당)가.
 */
const CHUNK_WITH_NOTE = /[가-힣]+\([^()\s]{1,12}(?: [^()\s]{1,12}){1,3}\)(?:이|가|은|는|을|를|께서|께서는|한테|에게|와|과|랑|이랑|하고|의|도)(?=[\s.,!?…]|$)|[^\s()]+\((?:(?:가명|당시|만|남|여|남성|여성|남자|여자|남학생|여학생|\d{1,2}(?:세|살)?)(?:\s?[,·/]\s?|\s)?){1,4}\)\S*|\S+/;

/** 지우, 재우, 동하: names that are verbs too (지우다, 재우다, 동하다). */
const NAMES_AND_VERBS = new Set(["지우", "재우", "동하"]);
/** 걸, 것, 중, 동안, 척: what a verb in 는 stands before, and someone's name with 는 does not. */
const AFTER_VERB = /^(?:걸|거|것|게|건|데|중|도중|동안|대로|척|체|줄|김|족족)(?:이|은|을|도|만|에|에서|으로|로|요|이에요|예요|이었어요|였어요|임|이라|이라서|이라고|같아요)?$/;
const ERASED_OR_PUT_TO_BED = /^(?:사진|영상|동영상|기록|대화|글|댓글|메시지|메세지|문자|톡|카톡|파일|증거|흔적|번호|이름|계정|앱|내역|캡처|녹음|화장|문신|낙서|리뷰|후기|게시물|게시글|그림|애|애들|아기|아이|아이들|애기|손주)$/;
/** 사진 지우는 조건으로, 애 재우는 중에: a verb before the noun it tells of, and no one called 지우. Not 지우는 사진을 보냈어요. */
function verbsAfterAll(out: Eojeol[]) {
  for (let k = 0; k + 1 < out.length; k++) {
    const word = out[k], next = out[k + 1], before = out[k - 1];
    if (word.josa !== "는" || !NAMES_AND_VERBS.has(word.stem) || next.start - word.end !== 1) continue;
    if (AFTER_VERB.test(next.text) || (next.josa && before && (/^[을를]$/.test(before.josa) || (!before.josa && ERASED_OR_PUT_TO_BED.test(before.text))))) Object.assign(word, { stem: word.text, josa: "", role: null });
  }
  return out;
}
/** 남편이요, 저한테요, 과장이요,: the 요 people say after a particle before a pause, and the particle under it. Not 건가요, or 가요,. */
function beforePoliteYo(found: { stem: string; josa: string; role: Role | null; agrees: boolean }, after: string) {
  if (found.josa !== "요" || !/^,/.test(after) || !/[이가은는을를도랑테게서]$/.test(found.stem)) return found;
  const under = splitJosa(found.stem);
  return under.agrees && under.stem && /^(?:이|가|께서|은|는|을|를|한테|에게|한테서|에게서|이랑|랑|하고|도|에서)$/.test(under.josa) ? under : found;
}
export function tokenize(sentence: string, offset = 0): Eojeol[] {
  return verbsAfterAll(tokensOf(sentence, offset));
}
/** 때린건, 던진거, 욕한게, 저를 민건: what was done and the 것 that tells of it, with no space between. Not 물건, 사건, 안건. */
function thingToldOf(word: string, before: Eojeol | undefined, last: boolean): number[] {
  // 두식이가 나 밀쳤던거: at the end it only tells what was done.
  if (last) return [];
  const [, act = ""] = /^([가-힣]{1,5})(?:건|거|게|걸|거는|놈은|놈이|애는|애가)$/.exec(word) ?? [];
  if (!act || decompose(act[act.length - 1])?.final !== "ㄴ" || isOrdinaryWord(word)) return [];
  return act.length > 1 ? (isKnownVerb(act) || /(?:부순|부쉈던|맞은|혼난|당한|찢은|걷어찬|할퀸|깨문|넘어뜨린|망가뜨린|괴롭힌)$/.test(act) ? [act.length] : []) : /^[민친찬깬문판찢]$/.test(act) && !!before && (/^[을를]$/.test(before.josa) || /^[나날절]$/.test(before.text)) ? [1] : [];
}
function tokensOf(sentence: string, offset: number): Eojeol[] {
  const out: Eojeol[] = [];
  const word = sentence.includes("(") ? new RegExp(CHUNK_WITH_NOTE, "g") : /\S+/g;
  const context = spacingContext(sentence);
  for (let match = word.exec(sentence); match; match = word.exec(sentence)) {
    for (const piece of piecesOf(match[0])) {
      const { text: bare, lead } = bareWord(piece.text);
      if (!bare) continue;
      const at = offset + match.index + piece.at + lead;
      const opens = OPENING_QUOTE.test(piece.text.slice(0, lead));
      const closes = CLOSING_QUOTE.test(piece.text.slice(lead + bare.length));
      // 어제민수가저를밀쳤어요: where spaces were left out, each word the spacing model finds is a token of its own.
      const bracketed = bare.includes("(");
      const cuts = TAGGED_WORD.test(bare) || namesPlace(bare, context) || ROLE_NOUNS.has(NUMBERED.exec(bare)?.[1] ?? "") ? [] : wordStarts(bare, context).filter((cut) => !(bracketed && withinBrackets(bare, cut)) && !insideHandle(bare, cut) && !beforeEnding(bare, cut) && !LONE_PARTICLE.test(bare.slice(0, cut)));
      const starts = [0, ...(cuts.length || bracketed ? joinParticles(bare, cuts) : thingToldOf(bare, out[out.length - 1], !/[가-힣]/.test(sentence.slice(match.index + match[0].length)))), bare.length];
      for (let k = 0; k + 1 < starts.length; k++) {
        const text = bare.slice(starts[k], starts[k + 1]);
        const start = at + starts[k];
        const after = k + 2 === starts.length ? piece.text.slice(lead + bare.length) + match[0].slice(piece.at + piece.text.length) : "";
        const quoted = quotedWord(text);
        const { stem, josa, role } = quoted ?? beforePoliteYo(splitJosa(withoutLaughFinal(text, after)), after);
        // 이모부(정육 담당)가, 최 부장(인사팀)은: read as 이모부가 and 부장은; the note stays in what the word spans.
        // Not 여자애(라온)가, whose name the note gives.
        const [, noted, note = ""] = (josa && /^([가-힣]{1,8})\(([^()]*)\)$/.exec(stem)) || [], plain = noted && (ROLE_NOUNS.has(noted) || /^(?:씨|님)$/.test(noted) || (noted.length === 3 && SURNAMES.has(noted[0]) && isGivenName(noted.slice(1)))) && (/\s/.test(note) || (isOrdinaryWord(note) && !isGivenName(note)) || /(?:담당|소속|팀|반|부서|층|집|호|쪽|측|지점|본사|[가-힣]{2}(?:부|과|실)$|파트|학년)$/.test(note)) ? noted : undefined;
        const token: Eojeol = { start, end: start + text.length, text: plain ? plain + josa : text, stem: plain ?? stem, josa, role };
        if (opens && k === 0) token.opensQuote = true;
        if ((closes && k + 2 === starts.length) || CLOSES_INSIDE.test(text) || quoted) token.closesQuote = true;
        if (quoted) token.quoted = opens && k === 0 ? "alone" : "end";
        if (/[?？]/.test(after)) token.asks = true;
        out.push(token);
      }
    }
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
    // 뺐다는 기록, 온다는 얘기: a verb quoted before a noun is looked up as the verb it quotes (뺐다, 온다).
    const base = eojeol.josa && eojeol.stem.length >= 2 ? eojeol.stem : quotedVerb(eojeol.text) ?? eojeol.text;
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
