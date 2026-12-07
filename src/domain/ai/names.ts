/**
 * Reading a given name written without a surname or a title ("채율이가 저를 밀쳤어요").
 *
 * A two-syllable word is read as a person when three things agree: what the lists say about it (a given name
 * people are known to bear, an everyday word, a dictionary word, or nothing), how much it looks like a given
 * name (a small model trained on names and words, scripts/train-names.ts), and what the sentence does with it:
 * the linking 이 that only a spoken name takes (채율이가), a particle only a living being takes (루아한테), a
 * relationship word before it (친구 루아가), a family word after it (채율이 엄마), an act that takes two people
 * (수안이랑 다퉜어요). The less the word itself says, the more the sentence has to.
 */
import { decompose, hasFinal, isHangul } from "./hangul";
import { FIRST_PERSON, PRONOUNS, ROLE_NOUNS, conceptCounts, matchVerb, verbConcepts, type Concept } from "./lexicon";
import { shapeFeatures } from "./name-shape";
import type { Eojeol } from "./text";
import { GIVEN_NAMES, WORD_LIKE_GIVEN_NAMES, isCommonWord, isEverydayWord } from "./vocabulary";
import shapeModel from "./models/name-shape.json";
import givenNames from "./models/given-names.json";
import wordLists from "./models/words.json";

const SHAPE = shapeModel as { bias: number; weights: Record<string, number> };
type Pairs = Record<string, string>;
const LISTS = wordLists as unknown as { two: Pairs; three: string; four: string; stems: Pairs; stem: string };
const NAMES = givenNames as unknown as { known: Pairs; widely: Pairs; shared: Pairs; wordlike: Pairs };

/** Two-syllable words are stored by their first syllable: { 가: "게격결…" }. */
const paired = (table: Pairs, word: string) => word.length === 2 && !!table[word[0]]?.includes(word[1]);
const chunks = (text: string, size: number) => {
  const out = new Set<string>();
  for (let i = 0; i < text.length; i += size) out.add(text.slice(i, i + size));
  return out;
};
const THREE = chunks(LISTS.three, 3), FOUR = chunks(LISTS.four, 4);

/**
 * An ordinary word of the bundled dictionaries. Every two-syllable word is there; of the longer ones, only
 * those that could be cut into a name (국정원, 고양이, 우리나라).
 */
export const isDictionaryWord = (word: string) =>
  word.length === 2 ? paired(LISTS.two, word) : word.length === 3 ? THREE.has(word) : word.length === 4 && FOUR.has(word);
/** The stem of a verb or an adjective: 나오(다), 준하(다), 미루(다). */
export const isPredicateStem = (word: string) => paired(LISTS.stems, word);

/** How much a two-syllable word looks like a given name, from 0 to 1. */
export function nameShape(word: string) {
  if (word.length !== 2 || !isHangul(word)) return 0;
  let z = SHAPE.bias;
  for (const feature of shapeFeatures(word)) z += SHAPE.weights[feature] ?? 0;
  return 1 / (1 + Math.exp(-z));
}

/**
 * What the lists say about a two-syllable word.
 * - listed: a given name of the hand list; a name wherever it stands.
 * - known: a given name people are listed with, and nothing else in the dictionaries.
 * - widely: such a name that is also a dictionary entry nobody counted, but that very many people bear (현아, 혜리).
 * - shared: such a name and entry that fewer people bear, or a place (의석, 상원, 수안).
 * - wordlike: a given name that is an everyday word (지원, 하늘, 영웅).
 * - everyday, dictionary: a word. unknown: in no list.
 */
export type WordClass = "listed" | "known" | "widely" | "shared" | "wordlike" | "everyday" | "dictionary" | "unknown";
export function wordClass(word: string, unlisted?: ReadonlySet<string>): WordClass {
  if (GIVEN_NAMES.has(word)) return "listed";
  if (WORD_LIKE_GIVEN_NAMES.has(word)) return "wordlike";
  if (isEverydayWord(word) || PRONOUNS.has(word) || ROLE_NOUNS.has(word)) return "everyday";
  if (isCommonWord(word) || isDictionaryWord(word)) return paired(NAMES.wordlike, word) && !unlisted?.has(word) ? "wordlike" : "dictionary";
  // The evaluation reads its names as if no list had them.
  if (unlisted?.has(word)) return "unknown";
  if (paired(NAMES.known, word)) return "known";
  if (paired(NAMES.widely, word)) return "widely";
  if (paired(NAMES.shared, word)) return "shared";
  return "unknown";
}

/** After the linking 이 of a name. None of them can follow "noun + 이": 하늘이는 is a person, 하늘은 the sky. */
const AFTER_LINK = /^(?:가|는|를|도|만|까지|조차|마저|부터|보다|처럼|의|와|랑|하고|한테|에게|께|께서|더러|한테서|에게서|로부터)(?:는|도|만|까지|조차|마저|부터)?$/;
/** Particles that only a living being takes. */
const ANIMATE = /^(?:한테|에게|께|더러|한테서|에게서)(?:는|도|만|까지|조차|마저|부터)?$/;
/** Particles that stand where 이/가 or 을/를 would: 채율이도, 루아만. */
export const AUXILIARY = /^(?:도|만|까지|조차|마저)$/;

/** Words that say who someone is to the speaker, right before the name: 친구 루아가, 같은 반 태이가. */
const RELATION_BEFORE = new Set(
  (
    "친구 절친 동생 남동생 여동생 형 누나 언니 오빠 후배 선배 동기 동료 동창 급우 짝꿍 짝 룸메이트 룸메 사촌 조카 아들 딸 남편 아내 남친 여친 남자친구 여자친구 애인 이웃 " +
    "반장 부반장 회장 팀원 조장 직원 알바생 알바 신입 인턴 막내 학생 제자 손님 옆자리 앞자리 뒷자리 옆집 윗집 아랫집 가해자 피해자 가해학생 피해학생 목격자"
  ).split(" "),
);
const GROUP_LEAD = new Set("같은 우리 저희 옆 다른 제".split(" "));
const GROUP = new Set("반 팀 과 조 학교 학원 부서 동아리 회사 모임 기수 학년 동네 교회 팀원".split(" "));

/** Family alone: after a bare word that is also a word, only these make it a name (수영 엄마, not 수영 선생님 or 삼성 선배). */
const FAMILY_AFTER = new Set("엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모".split(" "));
/** Family, people and posts a named person has or holds: 채율이 엄마, 루아 친구, 채율 선배. */
const KIN_AFTER = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 부모 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 삼촌 이모 고모 숙모 사촌 조카 가족 " +
    "친구 남친 여친 남자친구 여자친구 애인 남편 아내 담임 선생님 보호자 학부모 선배 후배"
  ).split(" "),
);
/** What a household is called after 네: 하율이네 집, 수정이네 가게. */
const HOUSEHOLD = new Set("집 가족 식구 식구들 집안 부모님 엄마 아빠 어머니 아버지 할머니 할아버지 가게 회사 학교 반 동네 아파트 차".split(" "));
/** Who a sentence can be about when it then gives a name: 범인은 서하였습니다, 이름이 하율이라고 했어요. */
const WHO = new Set(
  "사람 애 분 친구 학생 아이 남자 여자 범인 주동자 가해자 피해자 목격자 상대 상대방 이름 본명 그 걔 쟤 얘 그분 이분 저분 그사람 그애 선배 후배 동생 언니 오빠 누나 형 반장 담임".split(" "),
);

/** Things two people do with each other: 수안이랑 다퉜어요, 루아하고 사귀었어요. */
const WITH_SOMEONE = "싸우 다투 사귀 헤어지 화해하 만나 놀 어울리 통화하 연락하 얘기하 이야기하 대화하 약속하 말다툼하 절교하 결혼하 이혼하 동거하".split(" ");
const FIRST_PERSON_OBJECT = /^(?:저|나|우리|저희)(?:를|한테|에게)(?:는|도|만)?$|^(?:절|날|제게|내게)$/;
/** Acts one person does to or with another, from the concept lexicon. */
const PERSON_ACT: ReadonlySet<Concept> = new Set<Concept>(["physical", "threat", "insult", "rumor", "exclude", "coerce", "take", "borrow", "repay", "contact", "speech"]);
/** More that only a person does. */
const PERSON_VERB = "불러 불렀 알 모르 몰라 몰랐 웃 울 말리 사과하 거짓말하 결근하 지각하 조퇴하 귀가하 등교하 하교하 출근하 퇴근하 도망가 도망치 따라오 따라가 찾아오 나가 떠나 기다리 속이 숨기 엎 쏟 어기 우기 따지 화내 짜증내 삐지 토라지 째려보 노려보 쳐다보".split(" ");
/** Acts whose object is a person, not a thing: 유하를 말렸어요, 루아를 놀렸어요. Not 돈을 빼앗았어요 or 문자를 보냈어요. */
const ACT_ON_PERSON: ReadonlySet<Concept> = new Set<Concept>(["physical", "threat", "insult", "exclude"]);
const VERB_ON_PERSON =
  "불러 불렀 말리 속이 기다리 따라가 따라오 따라다니 쫓아가 쫓아다니 찾아가 째려보 노려보 쳐다보 만나 괴롭히 달래 위로하 혼내 꾸짖 칭찬하 도와주 데려가 데려오 데리 설득하 초대하 미워하".split(" ");
/** 못 봤다고 했어요, 온다고 그랬어요: someone is quoted. */
const QUOTING = /(?:[다라자냐]고|[다라]며|[다라]면서|대요)$/;

/**
 * How much the word has to look like a name before each kind of evidence is taken; chosen on the dev sentences
 * of ai/data/name-eval.json and on what a public corpus with marked names reads wrongly.
 */
export const NAME_THRESHOLDS = {
  /** 채율이가: the linking 이. An everyday word needs to look much more like a name than an unknown one. */
  linkedEveryday: 0.5, linkedDictionary: 0.3, linkedUnknown: 0.03,
  /** 루아한테, 친구 루아가, 루아랑 싸웠어요: a particle, a neighbour or an act that asks for a person. */
  evidence: 0.15,
  /** 연준이라는 애가, 준하의 친구가: a word of the dictionary, where the grammar leaves little else it could be. */
  dictionaryEvidence: 0.85,
  /** 서하가 계속 전화를 해요: the one who does what only a person does. */
  act: 0.5,
  /** A word no list has, with someone else in the sentence, and alone. */
  cue: 0.85, plain: 0.95,
  /** 준하 친구가: a bare word before a family word. */
  beforeKin: 0.5,
  /** 한울아, / 범인은 서하였습니다 / 이름이 하율이라고 했어요: called, said to be, or given as a name. */
  called: 0.3,
};

/** What makes a word a name here. */
export type NameReason =
  | "link" | "particle" | "relation" | "together" | "joined" | "kin" | "list" | "known" | "speaker" | "act" | "cue" | "shape"
  | "called" | "is" | "named" | "introduced" | "household";
export type GivenName = {
  name: string;
  /** Read from a list, the grammar or the words around it, not from its shape. Such a name is safe to carry over to the rest of a text. */
  strong: boolean;
  by: NameReason;
};
export type NameContext = {
  /** Names the case or the text already gave: 김지원 earlier makes 지원 expected here. */
  knownNames?: ReadonlySet<string>;
  /** Names to read as if no list had them (scripts/check-names.ts). */
  unlistedNames?: ReadonlySet<string>;
};

type Candidate = { name: string; linked: boolean };

/** Syllables no given name ends with: what is left of an ending or a particle (했으나, 일들을, 말에는, 먹어도, 하다가). */
const NOT_A_NAME_END = new Set(Array.from("으고며면게네던든요죠냐에을를들께엔겐걸건뿐씩쯤째껏어다"));
/** 한명, 두번, 몇개, 만명: a count written without its space. */
const COUNTED = /^[한두세네몇첫만천백십][명번개분잔줄달살시장대권벌쌍판끼곳회획씬짓몸표째]$/;
const CLUSTER = new Set(Array.from("ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ"));

/** Can these two syllables be a given name at all? Not what is left of a verb or a count: 했으, 괜찮, 잡아, 몰라, 한명. */
function nameLike(name: string) {
  const [first, second] = [decompose(name[0]), decompose(name[1])];
  if (!first || !second) return false;
  if (first.final === "ㅆ" || second.final === "ㅆ" || CLUSTER.has(first.final) || CLUSTER.has(second.final)) return false;
  if (NOT_A_NAME_END.has(name[1]) || COUNTED.test(name)) return false;
  // 잡아, 좋아, 많아: a closed stem with ㅏ or ㅗ before 아. 윤아, 민아, 루아 are names.
  if (name[1] === "아" && first.final && "ㅏㅗㅑ".includes(first.vowel)) return false;
  // 몰라, 불러, 달라: what a stem in 르 becomes. 볼수, 할수: "볼 수" written without its space.
  if ((name[1] === "라" || name[1] === "러" || name[1] === "수") && first.final === "ㄹ") return false;
  return true;
}
/** 먹지(는), 울기(도): a verb made to stand where a noun does. Asked only of a word no list calls a name outright. */
const nominalised = (name: string) => (name[1] === "지" || name[1] === "기") && LISTS.stem.includes(name[0]);

const NEEDS_FINAL = /^(?:은|이|을|과|으로)/, NEEDS_OPEN = /^(?:는|가|를|와|랑)/;

/** The name a token would carry: 채율이가 → 채율 (linked), 루아가 → 루아. */
function candidate(token: Eojeol): Candidate | null {
  const { stem, josa } = token;
  if (!isHangul(stem) || !josa) return null;
  // 호랑이, 고양이가, 움직이는: the whole word is a word.
  if (isCommonWord(token.text) || isDictionaryWord(token.text)) return null;
  // 이베이, 재평가: a particle that does not fit the syllable before it is no particle.
  if (hasFinal(stem) ? NEEDS_OPEN.test(josa) : NEEDS_FINAL.test(josa)) return null;
  let found: Candidate | null = null;
  if (stem.length === 3 && stem.endsWith("이") && hasFinal(stem[1]) && AFTER_LINK.test(josa)) {
    if (isCommonWord(stem) || isDictionaryWord(stem)) return null;
    found = { name: stem.slice(0, 2), linked: true };
  } else if (stem.length === 2) found = { name: stem, linked: false };
  return found && nameLike(found.name) ? found : null;
}

/** 말하는, 나오고, 지나도: the stem of a verb before its ending, not a name before a particle. */
function stemBeforeEnding(name: string, josa: string) {
  if (!isPredicateStem(name)) return false;
  if (/^(?:는|은|고|나|며|면|지|니|게|던|든|자)$/.test(josa)) return true;
  // 지나도, 만나서, 떠나야, 가요: 아/어 is swallowed only by a stem that ends in ㅏ or ㅓ, and never by 하.
  if (/^(?:도|서|야|요)$/.test(josa)) {
    const last = decompose(name[1]);
    return !!last && !last.final && "ㅏㅓ".includes(last.vowel) && last.initial !== "ㅎ";
  }
  return false;
}

const CORE_ROLE = new Set(["subject", "object", "dative", "source", "comitative", "genitive"]);

type Act = { did: boolean; said: boolean; to: boolean };
const ACTS = new WeakMap<Eojeol[], Act[]>();
/**
 * Which words of a sentence tell of something only a person does (`did`), of something said (`said`), or of
 * something done to a person (`to`).
 */
function personActs(tokens: Eojeol[]) {
  let acts = ACTS.get(tokens);
  if (!acts) {
    acts = tokens.map((token) => ({
      did:
        PERSON_VERB.some((stem) => matchVerb(token.text, stem)) ||
        [...conceptCounts([token.text], [token.stem]).keys()].some((concept) => PERSON_ACT.has(concept)),
      said: QUOTING.test(token.text),
      to: VERB_ON_PERSON.some((stem) => matchVerb(token.text, stem)) || verbConcepts(token.text).some((concept) => ACT_ON_PERSON.has(concept)),
    }));
    ACTS.set(tokens, acts);
  }
  return acts;
}

/** Everything the sentence and the lists say about the given name a token may carry. */
export type NameEvidence = {
  name: string;
  kind: WordClass;
  shape: number;
  /** 채율이가: the linking 이 before a particle. */
  linked: boolean;
  /** 루아한테: a particle only a living being takes. */
  animate: boolean;
  /** 친구 루아가: a relationship word before it. */
  apposed: boolean;
  /** 수안이랑 다퉜어요: joined to an act two people do. */
  together: boolean;
  /** 채율이랑 한울이가, 저랑 채율은: joined to a person. */
  joined: boolean;
  /** Subject, object, receiver, source, companion or owner. */
  core: boolean;
  /** 루아도, 노아만: a particle that hides the case. */
  auxiliary: boolean;
  /** 지수가 저를 밀쳤어요, 다예가 제 도시락을 엎었어요: the one who does something to the speaker or to what is theirs. */
  toSpeaker: boolean;
  /** The sentence tells of something only a person does or says. */
  act: boolean;
  /** 서하가 계속 전화를 해요, 노아는 못 봤다고 했어요, 도겸과 함께 귀가했습니다: the one who does it, or does it along. */
  acts: boolean;
  /** 제가 유하를 말렸어요: the one the speaker or another person does to what is done to a person. */
  actedOn: boolean;
  /** The speaker or someone else is in the sentence. */
  cue: boolean;
  /** 말하는, 나오고: a verb stem before its ending. */
  verbal: boolean;
  /** The case or the text already gave this name: 김지원이 … 지원은 …. */
  expected: boolean;
};

/**
 * The evidence for a given name in token `at`, or null when the token cannot carry one. `isPerson` says whether
 * another token is already read as a person.
 */
export function givenNameEvidence(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: NameContext = {}): NameEvidence | null {
  const token = tokens[at];
  const found = candidate(token);
  if (!found) return null;
  const { name, linked } = found;
  const previous = tokens[at - 1], before = tokens[at - 2], next = tokens[at + 1];
  const apposed =
    !!previous && !previous.josa.replace(/^나$/, "") /* 누나 splits as 누 + 나 */ &&
    (RELATION_BEFORE.has(previous.text) || (!!before && GROUP.has(previous.text) && GROUP_LEAD.has(before.text)));
  const role = token.role;
  const speaker = (other: Eojeol) => FIRST_PERSON.has(other.stem) || FIRST_PERSON.has(other.text);
  const together = role === "comitative" && tokens.some((other, index) => index > at && WITH_SOMEONE.some((stem) => matchVerb(other.text, stem)));
  const joined =
    (role === "comitative" && !!next && (isPerson(at + 1) || (speaker(next) && !!next.role))) ||
    (!!previous && previous.role === "comitative" && (isPerson(at - 1) || speaker(previous)) && !!role && CORE_ROLE.has(role));
  const mine = tokens.some((other, index) => index !== at && (FIRST_PERSON_OBJECT.test(other.text) || ((other.text === "제" || other.text === "내") && index + 1 !== at)));
  // What someone does is told after them: the verb closes the clause.
  const after = personActs(tokens).slice(at + 1);
  const did = after.some((act) => act.did), said = after.some((act) => act.said);
  // 제보가 들어왔다고 했어요: what 이/가 marks before a quotation may be the subject of what was said, not the one who said it.
  const nominative = /^[이가]$/.test(token.josa);
  const someone = tokens.some((other, index) => index !== at && ((speaker(other) && (!!other.role || other.text === "제" || other.text === "내")) || isPerson(index)));
  const subjectElsewhere = tokens.some((other, index) => index !== at && other.role === "subject" && (speaker(other) || isPerson(index)));
  const kind = wordClass(name, context.unlistedNames);
  return {
    name, kind, shape: nameShape(name), linked,
    animate: ANIMATE.test(token.josa), apposed, together, joined,
    core: !!role && CORE_ROLE.has(role), auxiliary: AUXILIARY.test(token.josa),
    toSpeaker: role === "subject" && mine,
    act: did || said,
    acts: (role === "subject" || role === "comitative") && (did || (said && !nominative)),
    actedOn: ((role === "object" && after.some((act) => act.to)) || (role === "dative" && did)) && subjectElsewhere,
    cue: someone,
    verbal:
      stemBeforeEnding(name, token.josa) || ((kind === "unknown" || kind === "shared") && nominalised(name)) ||
      // 명부를 비치하고: after an object, 하고 is the verb 하다, not "together with".
      (token.josa === "하고" && previous?.role === "object"),
    expected: !!context.knownNames?.has(name),
  };
}

/** Is the evidence enough? */
export function decideGivenName(e: NameEvidence): GivenName | null {
  const T = NAME_THRESHOLDS;
  const { name, kind, shape } = e;
  const strong = (by: NameReason): GivenName => ({ name, strong: true, by });
  const weak = (by: NameReason): GivenName => ({ name, strong: false, by });
  const grammar: NameReason | null = e.animate ? "particle" : e.apposed ? "relation" : e.together ? "together" : e.joined ? "joined" : null;
  if (e.linked) {
    // 은결이한테, 은결이가 저를: the linking 이 and one more reason leave nothing else it could be.
    if (grammar || e.toSpeaker || e.expected) return strong("link");
    const enough = kind === "everyday" ? shape >= T.linkedEveryday : kind === "dictionary" ? shape >= T.linkedDictionary : kind === "unknown" ? shape >= T.linkedUnknown : true;
    return enough ? strong("link") : null;
  }
  const told = e.auxiliary ? e.act : e.acts || e.actedOn;
  // 김지원이 … 지원은 그날 결근했어요: a name the text already gave, though it is also a word. Here someone has to do or receive something.
  if (e.expected && !e.verbal && (grammar || e.toSpeaker || told)) return strong("known");
  // 준하라는 애가 … 준하가 약속을 안 지켰어요: a word of the dictionary people do not use every day, already given as a name.
  if (e.expected && !e.verbal && kind === "dictionary" && (e.core || e.auxiliary)) return strong("known");
  if (kind === "everyday" || kind === "listed" || kind === "dictionary" || e.verbal) return null;
  if (kind === "known") return grammar ? strong(grammar) : e.core || e.auxiliary ? strong("list") : null;
  if (kind === "wordlike") {
    // 직원 지원을 받았어요, 이웃 사랑이: after a word for a person an everyday word is still a word, unless someone acts.
    const shown = e.animate ? "particle" : e.together ? "together" : e.joined ? "joined" : e.apposed && (told || e.toSpeaker) ? "relation" : null;
    return shown ? strong(shown) : e.toSpeaker ? strong("speaker") : null;
  }
  if (kind === "widely") {
    if (grammar) return strong(grammar);
    if (e.toSpeaker) return strong("speaker");
    if (!e.core && !e.auxiliary) return null;
    // Many people bear it, and here someone does something: 현아가 먼저 전화했어요. Alone it stays a guess.
    return told || e.cue ? strong("list") : e.core ? weak("list") : null;
  }
  // A name that is also an entry of the dictionary, or a word no list has.
  const shared = kind === "shared";
  if (grammar && (shared || shape >= T.evidence)) return strong(grammar);
  if (e.toSpeaker && (shared || shape >= T.linkedUnknown)) return shared ? strong("speaker") : weak("speaker");
  // 서하가 계속 전화를 해요, 루아도 같이 웃었어요: what only a person does.
  if (told && (shared || shape >= T.act)) return weak("act");
  if (shared || !e.core) return null;
  if (e.cue && shape >= T.cue) return weak("cue");
  return shape >= T.plain ? weak("shape") : null;
}

/** The given name token `at` carries, if the sentence gives enough reason to read one. */
export function readGivenName(tokens: Eojeol[], at: number, isPerson: (index: number) => boolean, context: NameContext = {}): GivenName | null {
  const evidence = givenNameEvidence(tokens, at, isPerson, context);
  return evidence ? decideGivenName(evidence) : null;
}

/**
 * The given name of a full name whose syllables are not the usual ones: 김태이, 박한울, 이수안. Only a name people
 * are listed with: after a surname-like syllable a word no list has is far more often part of a longer word
 * (노르웨이, 기억나), and a word of the dictionary is one written without its space (전국민).
 * `shared` is true for a name that is also an entry of the dictionary nobody counted (구진, 명회, 한울).
 */
export function givenNameAfterSurname(name: string): { shared: boolean } | null {
  if (name.length !== 2 || !nameLike(name) || isPredicateStem(name)) return null;
  const kind = wordClass(name);
  return kind === "known" || kind === "widely" || kind === "shared" ? { shared: kind === "shared" } : null;
}

/** The two syllables in front of what marks a name: 채율이 → 채율, 채율의, 루아네, 채율이네. */
function markedName(text: string): { name: string; marked: boolean } | null {
  if (/^[가-힣]{2}$/.test(text)) return { name: text, marked: false };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("이") && hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("의")) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{3}$/.test(text) && text.endsWith("네") && !hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  if (/^[가-힣]{4}$/.test(text) && text.endsWith("이네") && hasFinal(text[1])) return { name: text.slice(0, 2), marked: true };
  return null;
}

/**
 * The given name in "<name> 엄마가", "<name>이 엄마가", "<name>네 엄마가", "<name>의 엄마가", when the next word
 * is family or someone the named person has. The name token itself carries no role of its own here.
 */
export function givenNameBefore(token: Eojeol, next: Eojeol | undefined, context: NameContext = {}): GivenName | null {
  if (!next || !KIN_AFTER.has(next.stem)) return null;
  return nameBeforeNoun(token.text, "kin", context, FAMILY_AFTER.has(next.stem));
}

/** `family`: the noun is family, which a bare word that is also a word needs before it counts as a name. */
function nameBeforeNoun(text: string, by: NameReason, context: NameContext, family: boolean): GivenName | null {
  const found = markedName(text);
  if (!found) return null;
  const { name, marked } = found;
  // 고양이 엄마, 우리네 집: the whole word is a word.
  if (marked && (isCommonWord(text) || isDictionaryWord(text))) return null;
  if (!nameLike(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  if (kind === "listed" || kind === "known" || kind === "widely") return { name, strong: true, by };
  if (kind === "wordlike" || kind === "shared") return marked || family ? { name, strong: true, by } : null;
  const shape = nameShape(name);
  if (kind === "dictionary") return marked && shape >= NAME_THRESHOLDS.dictionaryEvidence ? { name, strong: true, by } : null;
  if (nominalised(name)) return null;
  return shape >= (marked ? NAME_THRESHOLDS.evidence : NAME_THRESHOLDS.beforeKin) && (marked || family || shape >= NAME_THRESHOLDS.cue) ? { name, strong: true, by } : null;
}

/** May a word be taken for a given name when the sentence says outright that it is one? Not a word of the dictionary. */
function callable(name: string, context: NameContext, wordlike = false): boolean {
  if (!nameLike(name) || isPredicateStem(name)) return false;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "listed" || kind === "known" || kind === "widely" || kind === "shared") return true;
  if (kind === "wordlike") return wordlike;
  return kind === "unknown" && !nominalised(name) && nameShape(name) >= NAME_THRESHOLDS.called;
}

export type CalledName = GivenName & { start: number; end: number };

const IS = /^(?:이었|였|이에요|예요|이야|야|입니다|이래|래|이라고|라고|이라는|라는|이란|란|이죠|죠|이거든|거든|이잖아|잖아)/;
const NAMING = /^(?:하|해|했|한다|합니다|부르|불러|불렀|불리|불린|소개|말했|말해|적혀|쓰여|알려)/;

/**
 * Given names a sentence gives without making them do anything: someone is called (한울아, 이리 와 봐), said to be
 * someone (범인은 서하였습니다), named (이름이 하율이라고 했어요), or their household is meant (하율이네 집).
 */
export function calledNames(sentence: string, tokens: Eojeol[], context: NameContext = {}): CalledName[] {
  const out: CalledName[] = [];
  const about = tokens.some((token) => !!token.role && WHO.has(token.stem));
  const add = (token: Eojeol, name: string, by: NameReason) => out.push({ name, strong: true, by, start: token.start, end: token.start + name.length });
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], next = tokens[i + 1];
    const text = token.text;
    if (!/^[가-힣]{3,}$/.test(text)) continue;
    const name = text.slice(0, 2), rest = text.slice(2);
    const closed = hasFinal(name);
    // 한울아, 루아야: called by name, at the start of what is said or before a pause.
    if (rest === (closed ? "아" : "야")) {
      const opens = i === 0 || /["'“‘「『]\s*$/.test(sentence.slice(0, token.start));
      const pause = /^\s*[,!?~…]/.test(sentence.slice(token.end));
      if ((opens || pause) && callable(name, context, true)) add(token, name, "called");
      continue;
    }
    // 하율이네 집, 루아네 가게.
    if (rest === (closed ? "이네" : "네") && next && HOUSEHOLD.has(next.stem)) {
      const found = nameBeforeNoun(text, "household", context, true);
      if (found) add(token, found.name, "household");
      continue;
    }
    const tail = IS.exec(rest)?.[0];
    if (!tail || tail.startsWith("이") !== closed) continue;
    if (/^(?:이?라고)$/.test(tail)) {
      // 이름이 하율이라고 했어요, 다들 루아라고 불렀어요.
      if (rest === tail && next && NAMING.test(next.text) && callable(name, context, about)) add(token, name, "named");
    } else if (/^(?:이?라는|이?란)$/.test(tail)) {
      // 연준이라는 애가: read where the person noun is, in mentions.ts.
    } else if (about && callable(name, context)) add(token, name, "is");
  }
  return out;
}

/**
 * The name in "<name>(이)라는 애가", "<name>(이)란 친구가": someone introduced by a given name. Even a word of
 * the dictionary is a name here when it looks like one (연준이라는 애가), but not what a person is (선배라는 사람이).
 */
export function introducedGivenName(name: string, context: NameContext = {}): GivenName | null {
  if (name.length !== 2 || !nameLike(name)) return null;
  const kind = wordClass(name, context.unlistedNames);
  if (kind === "everyday") return null;
  const shape = nameShape(name);
  const enough = kind === "dictionary" ? shape >= NAME_THRESHOLDS.dictionaryEvidence : kind === "unknown" ? shape >= NAME_THRESHOLDS.evidence : true;
  return enough ? { name, strong: true, by: "introduced" } : null;
}
