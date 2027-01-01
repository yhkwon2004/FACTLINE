/**
 * Every act a sentence tells, clause by clause: who did it, to whom, and in which words.
 *
 * A counselling statement rarely names everyone in every clause. "남편이 때려서 경찰에 신고했어요" tells two acts: the
 * husband hit the speaker, and the speaker went to the police, though neither 저를 nor 저는 is written. This module
 * finds the predicates of a sentence, gives each the people written in its own clause, and works out who a clause
 * leaves out from the words around it. Whoever is worked out is marked as such (`here: false`): the sentence does not
 * name them there, and what is shown to the user has to say so.
 */
import { KINDS } from "./act-frames";
import { meansNoHarm } from "./idioms";
import { compose, decompose, hasFinal, finalOf, PAST } from "./hangul";
import { ANY_SURNAME, COMPOUND_SURNAMES, FIRST_PERSON, matchVerb, ORGANIZATION_SUFFIX, ROLE_NOUNS, verbConcepts, type Concept } from "./lexicon";
import { AND_OTHERS, countedAt, countOf, isPassbook, namesWhoseAct, onTheBack, OR, type Mention } from "./mentions";
import SORTED from "./models/act-sorts.json";
import { hidesName, hidesPlace, letterFor, onlyMarks } from "./hidden-names";
import { firmAt, personKind } from "./people";
import { headOf, isFunctionWord, isGivenName, isListedNoun, stemAmong } from "./spacing-lattice";
import { lendingOf } from "./lending";
import { toldTo, type ToldTo } from "./told-to";
import { carriedBy, HOLDS_WORDS, partnerIn, type Carried } from "./carried";
import { TAGGED, deniedAsTold, heldAs, heldOfAnyone, heldOfName, neverKnown, stillToCome, type Held } from "./held";
import { actsOn, BIDS, saidAs, tellsBy, WILL } from "./telling";
import { afterName, type Eojeol } from "./text";
import { isAdverbWord, isDictionaryWord, isVerbStem, stemOf } from "./names";

// ---- what the dictionary says of a predicate -----------------------------------------------------------------------

/**
 * What sort of act a predicate mostly tells of (폭행, 협박, 연락, 금품, 가족, 일), by its words alone: "돈:" is every verb of
 * 돈 that no other sort lists, "문:걷어차,부수" some of the verbs of 문, and "갚" a verb whatever it is done to.
 */
const SORTS = new Map<string, string>(), NOUN_SORTS = new Map<string, string>();
/** 바보+이, 못생기, 재수+없: what belittles whoever it is said of. */
const INSULTS = new Set<string>();
for (const [sort, words] of Object.entries(SORTED as Record<string, string>))
  for (const word of words.split(" ")) {
    const [noun, verbs] = word.split(":");
    if (sort === "insult") { for (const verb of verbs?.split(",") ?? [""]) INSULTS.add(verb ? `${noun}+${verb}` : noun); continue; }
    if (verbs === undefined) SORTS.set(noun, sort);
    else if (!verbs) NOUN_SORTS.set(noun, sort);
    else for (const verb of verbs.split(",")) SORTS.set(`${noun}+${verb}`, sort);
  }
/** The nouns either dictionary has a word on, by themselves or with a verb. */
const KNOWN_NOUNS = new Set<string>([...NOUN_SORTS.keys(), ...[...KINDS.keys(), ...SORTS.keys()].filter((word) => word.includes("+")).map((word) => word.slice(0, word.indexOf("+")))]);
const ONE_BEFORE = /^[맞역재쌍생특중헛]$/, HEADS = new Map<string, string>();
/** 거절하자, 헤어지면, 담당자인, 물어보고: how a verb or the copula ends, and no noun after another. */
const NO_HEAD = new Set("하자 지면 자인 사인 증인 직인 인지 인가 오자 가면 가지 자라 보고 한가 계집 시기 리스".split(" "));
/** 부당, 공무집행: a noun, or two as one. */
const isNounOrTwo = (word: string) => isListedNoun(word) || (word.length > 3 && Array.from({ length: word.length - 3 }, (_, k) => k + 2).some((at) => isListedNoun(word.slice(0, at)) && isListedNoun(word.slice(at))));
/** 해고 of 부당해고, 유포 of 사진유포, 고소 of 맞고소: what a noun made of two is one of, which the dictionaries know; "" for any other. */
export function headNoun(noun: string): string {
  if (noun.length < 3) return "";
  let head = HEADS.get(noun);
  if (head === undefined) {
    head = "";
    for (let at = 1; at <= noun.length - 2 && !head; at++) {
      const rest = noun.slice(0, at), last = noun.slice(at);
      if (KNOWN_NOUNS.has(last) && !NO_HEAD.has(last) && (at === 1 ? ONE_BEFORE.test(rest) : isNounOrTwo(rest))) head = last;
    }
    HEADS.set(noun, head);
  }
  return head;
}
/** 꼰대라고, 양심도 없다고, 못생겼다고, 인간쓰레기라고: whether a predicate belittles whoever it is said of. */
export const belittles = (stem: string, nouns: string[]) => INSULTS.has(stem) || nouns.some((noun) => Array.from({ length: Math.max(1, noun.length - 1) }, (_, k) => noun.slice(k)).some((part) => INSULTS.has(`${part}+${stem}`)));
/** payment for 보증금, threat for 욕설: what the verbs of a noun mostly tell of. */
export const nounSort = (noun: string) => NOUN_SORTS.get(noun) ?? NOUN_SORTS.get(headNoun(noun));
/** The sort of a predicate by its verb and the nouns it goes with, or undefined where the words alone do not tell. */
export function sortOf(stem: string, nouns: string[]): string | undefined {
  for (const noun of nouns) { const sort = SORTS.get(`${noun}+${stem}`) ?? SORTS.get(`${headNoun(noun)}+${stem}`); if (sort) return sort; }
  const alone = SORTS.get(stem);
  if (alone) return alone;
  // 신고하, 협박당하, 사기치: a noun and its light verb written as one.
  const [, noun, light] = /^(.+?)(당하|시키|드리|하|되|받|치|맞|내|짓|나|듣|먹)$/.exec(stem) ?? [];
  const joined = noun ? SORTS.get(`${noun}+${light}`) ?? NOUN_SORTS.get(noun) ?? SORTS.get(`${headNoun(noun)}+${light}`) ?? NOUN_SORTS.get(headNoun(noun)) : undefined;
  if (joined) return joined;
  // 돈이 있었어요, 거짓말이에요, 사진을 봤어요: that there is one, or what it is, is no act of its sort.
  if (/^(?:이|아니|있|보|보이|같|나)$/.test(stem) && !nouns.includes("중")) return undefined;
  for (const noun of nouns) { const sort = nounSort(noun); if (sort) return sort; }
  return undefined;
}
/** A verb the dictionary of predicates has. The copula is told apart by what stands before it. */
const isKnownVerb = (stem: string) => stem !== "이" && KINDS.has(stem);
/** 사과, 연락, 답장, 전화, 말: a noun that names something one does, so that there being none of it says what someone does not do. */
export const namesDoing = (noun: string) => KINDS.has(noun + "+하") || KINDS.has(headNoun(noun) + "+하") || /^(?:답|답장|대답|말|말씀|소식|반응|기별|인사|한마디|말|대꾸)$/.test(noun);
/** 돈 of 돈을 뺏겼어요, 목 of 목을 졸렸어요: the noun the dictionary has the verb with, of those what is done is done to. */
export const nounWith = (stem: string, objects: string[]) => objects.find((noun) => KINDS.has(`${noun}+${stem}`)) ?? objects.find((noun) => KINDS.has(`${headNoun(noun)}+${stem}`));
/** 무시 and 하, 감시 and 당하, 단체합의 and 하: a noun and a verb the dictionary has as one. */
const isOneVerb = (noun: string, stem: string) => /^(?:하|되|돼|당하|받|시키|드리)$/.test(stem) && noun.length > 1 && !/^(?:혼자|서로|대신|한마디|같이|함께|계속|다시|직접|이거|그거|저거|이것|그것)$/.test(noun) && [noun, headNoun(noun)].some((word) => !!word && (KINDS.has(`${word}+${stem}`) || KINDS.has(word + stem)));
/** 연락+오 and then 오; 사과하 as 사과+하: what is known of the predicate, or null. */
export function kindOfPredicate(stem: string, noun?: string): string[] | null {
  const head = noun ? headNoun(noun) : "";
  const said = (noun && KINDS.get(`${noun}+${stem}`)) || (head && KINDS.get(`${head}+${stem}`)) || KINDS.get(stem);
  if (said) return said;
  const light = noun && stem.length > noun.length && stem.startsWith(noun) ? stem.slice(noun.length) : "";
  // 깨놓고, 부숴버렸어요: by the verb before 놓다 or 버리다.
  const [, bare] = /^(.{1,4}?)(?:놓|버리|제끼|재끼)$/.exec(stem) ?? [], base = bare && (KINDS.has(bare) ? bare : formOf(bare)?.stem);
  return (light && (KINDS.get(`${noun}+${light}`) || (head && (KINDS.get(`${head}+${light}`) || KINDS.get(head + light))))) || (base && ((noun && KINDS.get(`${noun}+${base}`)) || KINDS.get(base))) || null;
}

// ---- the forms of a predicate --------------------------------------------------------------------------------------

/** A word as a predicate: the stem it is a form of (때리, 신고하, 이), and what it is made of. */
export type Form = {
  stem: string;
  /** 막 of 문을 막아 줬어요, 가 of 이사를 가 버렸어요: the verb alone, which goes with the noun before it. */
  base?: string;
  /** 남편인데, 거짓말이었어요: a noun and the copula. */
  copula?: true;
  /** 신고 of 신고했어요, 협박 of 협박당했어요, 남편 of 남편인데. */
  noun?: string;
  /** 하고 written on to a noun, which is as often "with" (엄마하고) as the verb (연락하고). */
  hago?: true;
  /** 안갚아요, 못갔어요: denied by 안 or 못 written on to it. */
  denied?: true;
  /** 만져졌어요, 밀쳐졌어요: done to its subject, by a verb of what one does with 어지다 on it. */
  undergone?: true;
};

const OPEN_A = "ㅏㅓㅕㅐㅘㅝㅙㅔ";
/** 때려, 빌려, 해, 맞아: ends as a verb does before an auxiliary, 서 or 도. */
const endsOpenA = (word: string) => {
  const last = decompose(word.slice(-1));
  return !!last && !last.final && OPEN_A.includes(last.vowel);
};
/** 싸웠어요, 다투다가: what people do over someone or something; 농담을, 거지 같다고: what they say of it. */
const QUARREL = /^(?:싸[우웠움운울]|다투|다퉜|다툼|다툰|말다툼|말싸움|언쟁|논쟁|경쟁|갈등|이견|신경전|내기|왈가왈부)/;
const REMARK = /^(?:의논|상의|논의|협의|투표|농담|얘기|이야기|험담|흉[을봤보]?|뒷말|뒷담|수군|말[이을들도]|소문|비교|평가|놀[리렸]|조롱|비아냥|비웃|막말|거지|뭐라)/;
/** 저를 두고 싸웠어요, 옷차림을 놓고 농담을 했어요: the word for what it was over or about, or nothing. Not 저를 두고 나갔다가 싸웠어요. */
function overWhat(tokens: Eojeol[], at: number): string {
  if (!/^(?:두고|놓고)$/.test(tokens[at]?.text ?? "") || !/[을를]$/.test(tokens[at - 1]?.text ?? "") || pausesAfter(tokens, at)) return "";
  for (const { text } of tokens.slice(at + 1, at + 6)) {
    if (QUARREL.test(text) || REMARK.test(text)) return text;
    if (formOf(text)) return "";
  }
  return "";
}
/** 그래서, 근데, 그랬더니, 이러다가: joins sentences and tells no act of its own. */
export const CONJUNCTION =
  /^(?:그리고|그리구|그래서|그런데|근데|근대|그런데도|그러고도|그러면|그럼|하지만|그러나|그러니까|그니까|그러니|그래도|그러다|그러다가|그러더니|그랬더니|그러고|그러고는|그러면서|그렇지만|그치만|왜냐하면|왜냐면|게다가|따라서|또한|또는|혹은|그래|그래가지고|그래갖고|이래서|이러다|이러다가|저래서|이렇게|그렇게|저렇게|어떻게|아무래도|그래야|그러자|그러는데|이러면|아니면|하여튼|아무튼|아마|그런|이런|저런|어떤|무슨|그러던|그런지|왠지|어쩌면|어쩐지|어쨌든|암튼|솔직히)요?$/;
/** 대해서, 위해, 때문에, 따라: written like a verb, and only joins a noun to what follows it. */
const JOINS_NOUN = /^(?:대해|대해서|대한|위해|위해서|위한|통해|통해서|관해|관해서|관한|인해|인해서|인한|의해|의해서|의한|비해|비해서|따라|향해|향해서|둘러싸고|걸쳐|걸쳐서|놓고도|한해|한해서|제외하고|포함해|포함해서|불구하고)$/;
const LIGHT = /^(?:하|해|했|함|한(?!테)|할|합|헀)/;
/** 번갈아, 뒤늦게, 덩달아, 빌다시피: written like a form of a verb, and tells how or when. */
const TELLS_HOW =
  /^(?:밤늦(?:게|도록)(?:까지|야)?|늦게까지|번갈아(?:가며|서)?|덩달아|연달아|잇달아|잇따라(?:서)?|통틀어(?:서)?|더불어|아울러|나아가|곧이어|뒤이어|뒤늦게|때늦게|마지못해(?:서)?|부득이|되도록|어떻든|웬만하면|웬만해선|가급적|공동하여|반복하여|거듭하여|계속하여|합하여|합쳐서?|가리켜|빗대어|미루어|비추어|서둘러(?:서)?|아무쪼록|그렇고|이렇고|그렇다고|그렇다면|이렇다|저렇다|[가-힣]+다시피)$/;
/** 어쩔 수 없이, 하는 수 없이: tells how, and no act of its own. */
const AT_A_LOSS = (tokens: Eojeol[], at: number) => /^(?:어쩔|할|하는)$/.test(tokens[at].text) && tokens[at + 1]?.text === "수" && /^없이/.test(tokens[at + 2]?.text ?? "");
/** 아무도, 누구나, 아이고: written like a form of a verb, and none. */
const NO_VERB = /^(?:대신|다시는|다신|여긴|거긴|(?:아무|누구|모두|다들|서로|각자|전부)(?:도|나|든|든지|라도)?|아이[고구]|에[고구]|어휴|에휴|하이고|아유|어우)$/;
const notAct = (word: string) => CONJUNCTION.test(word) || JOINS_NOUN.test(word) || NO_VERB.test(word) || TELLS_HOW.test(word) || /^(?:위|대|관|통|의|인|비|향)하(?:여|어)(?:서|도)?$/.test(word);
/** 입니다, 이에요, 인데요, 이라더니: the copula in a form that nothing else has. */
const PLAIN_COPULA = /(?:입니다|입니까|이다|이며|이에요|예요|이었[가-힣]*|였(?:어|는|고|지|습|던|다|음|을|나)[가-힣]*|인데(?:요|도|도요)?|이고요?|이라서요?|이라는데요?|이라더니|이라며|이라면서|이라고(?:요|만)?|이야|이거든요?|이지만|이죠|이지요?|임)$/;
const COPULA = /^(?:임$|이(?:에요|예요|었|어서|어도|라서|라고|라는|라며|라면|라|고|며|지만|지|니까|니|면|면서|거든|잖|래|더|던|네|죠|야|구|다|란)|인데|인지|인가|인걸|일까|일지|입니|예요|에요|여서|였|라서|라고|래요?$|야$|임$|죠$)/;
/** 바보지, 여자고요, 저거든요, 실수잖아요, 결번이래요, 난리세요: how the copula goes on, after 이 or, where a vowel stands before it, without it. */
const GOES_ON_FROM_I =
  /^(?:지요?|죠|고요?|거든요?|라니까요?|라서요?|라며|라면서|라더니|라는데요?|라던데요?|라네요?|라더라|래요?|래서|랍니다|잖아요?|겠지요?|겠죠|겠네요?|더라고요?|더라구요?|더라|던데요?|네요|구나|군요|며|면|니까요?|야|여|임|라|세요|십니다|셨어요|인데요?)$/;
/** 그대로야, 별로야: words that are no nouns and take the copula. */
const TAKES_I = /^(?:그대로|이대로|반대로|별로|따로|진짜|가짜|최고|마찬가지|거기|여기|저기|나중|부터|까지)$/;
/** 두 달째, 3개월짜리, 5일: a count, or ends as one does. */
const COUNTS_SOME = /\d$|(?:\d|^[가-힣]{1,2})(?:째|짜리|살|번|명|등|층|학년|학기|개월|개월째|달째|주째|년째|일째|일|주|년|원|시|분|대\d+)$/;
/** 식이고, 뜻이겠죠, 남이면: nouns of one syllable that no list of nouns holds. */
const SHORT_NOUN = /^(?:식|일|뜻|말|탓|편|중|봄|짓|남|돈|꿈|쪽|곳|뿐|때문)$/;
/** 후순위라, 포괄임금제라며: how a noun in a vowel ends that no list holds. */
const ENDS_AS_NOUN = /(?:제|위|자|사|소|비|료|과|계|체|회)$/;
/** 밤이면, 주말이면, 25일이면: every time it comes. */
const WHENEVER = /(?:때|일|월|년|주|요일|아침|점심|저녁|밤|낮|새벽|명절|방학|주말|평일|철|날)$/;
/** The noun the copula stands on in `word`, however it is written there, or null. */
function nounOfCopula(word: string): string | null {
  // 얘긴데요, 친군데, 부분데: 인데, whose ㄴ closes the last syllable of the noun.
  const drawn = /^([가-힣]+)데요?$/.exec(word)?.[1], last = drawn ? decompose(drawn.slice(-1)) : null;
  if (drawn && drawn.length > 1 && last?.final === "ㄴ") {
    const noun = drawn.slice(0, -1) + compose(last.initial, last.vowel, "");
    if ((isListedNoun(noun) || ROLE_NOUNS.has(noun)) && !isVerbStem(noun)) return noun;
  }
  for (let at = 1; at < word.length; at++) {
    const noun = word.slice(0, at), rest = word.slice(at), number = COUNTS_SOME.test(noun);
    // 60여 명, 점심때면, 25일이면, 언제고: how many and when.
    if ((number && /^여/.test(rest)) || (/면$/.test(rest) && WHENEVER.test(noun)) || /^(?:언제|어디|누구|무엇)$/.test(noun) && /^고/.test(rest)) return null;
    const listed = number || isListedNoun(noun) || ROLE_NOUNS.has(noun) || TAKES_I.test(noun) || SHORT_NOUN.test(noun);
    const whole = /^(?:임|입니다|입니까|인데요?|이에요|예요)$/.test(rest);
    if (whole && (number || (rest === "임" && at > 2 && finalOf(noun)))) return noun;
    // 뜻이겠죠, 식이고, 남이면; not 속이고 or 죽이겠지, which are verbs.
    if (rest.length > 1 && rest.startsWith("이") && (finalOf(noun) || number) && GOES_ON_FROM_I.test(rest.slice(1)) && !isVerbStem(noun + "이") && (listed || at > 2 || /뿐$/.test(noun))) return noun;
    if ((!finalOf(noun) || number) && GOES_ON_FROM_I.test(rest) && !isVerbStem(noun)) {
      if (listed && at > 1) return noun;
      if (/^(?:저|너|애)$/.test(noun) || (noun === "나" && /^(?:야|거든|잖아|더라)/.test(rest))) return noun;
      if (at > 2 && ENDS_AS_NOUN.test(noun) && /^(?:라|라서|라며|라면서|라더니|라는데요?|래요?)$/.test(rest)) return noun;
    }
  }
  return null;
}
/** 쳐 → 치, 따라 → 따르: forms the word lists have for stems, whose dictionary form no rule gives. */
const LISTED_AS: Record<string, string> = {
  쳐: "치", 져: "지", 쪄: "찌", 따라: "따르", 뒤따라: "뒤따르", 퍼부: "퍼붓", 들이부: "들이붓", 들르: "들르", 도와: "돕", 풀르: "풀", 본따: "본뜨", 피해: "피하", 사겨: "사귀", 달라: "달라",
  갖: "가지", 깨달: "깨닫", 알아들: "알아듣", 주워들: "주워듣", 엿들: "엿듣", 되물: "되묻", 일컬: "일컫", 치달: "치닫",
};
/** 매다, 만나, 보이: verbs of their own, beside 매달다 and what only looks like a stem in ㄹ. */
const NO_LOST_L = /^(?:매다|만나|보이|드리|때리|버리)$/;
/**
 * 때려 → 때리, 몰르 → 모르, 굴러 → 구르, 괴로워 → 괴롭, 접어 → 접, 참으 → 참, 부으 → 붓, 대드 → 대들: a stem the word lists have in
 * the shape it takes before an ending, as the dictionary has it.
 */
export function dictionaryStem(stem: string): string {
  if (LISTED_AS[stem]) return LISTED_AS[stem];
  const last = decompose(stem.slice(-1));
  if (!last || last.final || stem.length < 2) return stem;
  const before = stem.slice(0, -1), prior = decompose(before.slice(-1))!, known = (one: string) => KINDS.has(one) || isVerbStem(one);
  const drawn = (final: string) => before.slice(0, -1) + compose(prior.initial, prior.vowel, final);
  if (/^[어아으]$/.test(stem.slice(-1)) && prior.final && isVerbStem(before)) return before;
  if (stem.endsWith("으") && !prior.final && /^(?:붓|짓|잇|긋|젓|낫|퍼붓|들이붓|쏟아붓)$/.test(drawn("ㅅ"))) return drawn("ㅅ");
  if (/^[러라]$/.test(stem.slice(-1)) && prior.final === "ㄹ" && !KINDS.has(stem) && known(drawn("") + "르")) return drawn("") + "르";
  if (stem.endsWith("워") && !prior.final && known(drawn("ㅂ"))) return drawn("ㅂ");
  // 대드, 흔드, 머무: a verb in ㄹ as it is before ㄴ, ㅂ and ㅅ.
  const rolled = before + compose(last.initial, last.vowel, "ㄹ");
  if (KINDS.has(rolled) && !NO_LOST_L.test(stem)) return rolled;
  if (last.vowel === "ㅕ") return before + compose(last.initial, "ㅣ", "");
  const previous = decompose(before.slice(-1));
  // 무서우 → 무섭, 어려우 → 어렵, 누우 → 눕: as a verb in ㅂ stands before a vowel. 싸우, 치우 and 태우 are whole.
  if (stem.endsWith("우") && previous && !previous.final) {
    const closed = before.slice(0, -1) + compose(previous.initial, previous.vowel, "ㅂ");
    if (stem.length > 2 ? isVerbStem(closed) : /^(?:누|구|주|도|고|추|더|쉬|미|기)$/.test(before)) return closed;
  }
  return last.initial === "ㄹ" && last.vowel === "ㅡ" && previous?.final === "ㄹ" ? before.slice(0, -1) + compose(previous.initial, previous.vowel, "") + "르" : stem;
}
/** 해, 줘, 간, 할: the forms of one syllable that are read as a verb; 돈, 산, 줄 and the rest are nouns. */
const ONE_SYLLABLE_FORM = /^(?:해|돼|줘|봐|와|가|함|됨|옴|줌|감|탐|침|냄|씀|봄|갔|왔|했|됐|간|온|준|된|할|될|갈|올|본|쓴|낸|한)$/;
/** 써 놨어요, 꺼 버렸어요, 나가버렸어요: forms too short to be read as a verb unless an auxiliary is written on to them. */
const SHORT_A: Record<string, string> = {
  둬: "두", 춰: "추", 꿔: "꾸", 쏴: "쏘", 써: "쓰", 꺼: "끄", 켜: "켜", 쳐: "치", 져: "지", 떠: "뜨", 펴: "펴", 서: "서", 사: "사", 자: "자", 차: "차", 타: "타", 짜: "짜", 싸: "싸", 파: "파", 패: "패", 까: "까", 따: "따", 나: "나", 대: "대", 내: "내",
  매: "매", 빼: "빼", 깨: "깨", 캐: "캐", 재: "재", 떼: "떼", 메: "메", 세: "세", 뛰어: "뛰", 나가: "나가", 나와: "나오", 들어가: "들어가", 돌아가: "돌아가", 도망가: "도망가", 따라가: "따라가", 가져가: "가져가", 만나: "만나",
};
/** 싸움, 서러움, 참 at the end of a note: a verb in ㅁ that is also a noun, as the last word of what is told. */
const VERB_IN_M: Record<string, string> = {
  싸움: "싸우", 서러움: "서럽", 괴로움: "괴롭", 외로움: "외롭", 두려움: "두렵", 무서움: "무섭", 어려움: "어렵", 그리움: "그립", 미움: "밉", 고마움: "고맙", 부끄러움: "부끄럽", 지겨움: "지겹", 울음: "울", 웃음: "웃",
  주심: "주", 오심: "오", 가심: "가", 하심: "하", 죽음: "죽", 만남: "만나", 헤어짐: "헤어지", 놀림: "놀리", 참: "차", 짐: "지", 믿음: "믿", 졸음: "졸", 도움: "돕", 녹음: "녹음하", 걸음: "걷", 꿈: "꾸", 춤: "추", 잠: "자",
};
/** 먹어유, 줬대유, 줍디다, 도망쳤구먼유, 없당께, 했는디, 하대예: the endings of a dialect or of old speech, and what stands for them elsewhere. */
const SPOKEN_ENDINGS: Array<[RegExp, string]> = [
  [/(?:구먼|구만|구마)(?:유|요|이라)?$/, "네요"], [/디다$/, "니다"], [/(?:당께|당게|단께|당게로)(?:요|유|로)?$/, "다"], [/는디(?:요|유|도)?$/, "는데"], [/슴다$/, "습니다"], [/쥬$/, "죠"], [/슈$/, "어요"], [/예$/, "요"], [/유$/, "요"],
];
/** The word with the ending the standard has, or null when it has it already. */
const standardForm = (word: string) => {
  if (word.length < 2 || /^(?:이유|자유|여유|우유|소유|사유|보유|경유|공유|명예|노예|연예|무예|문예|원예|수예|서예|아예)$/.test(word)) return null;
  for (const [ending, standard] of SPOKEN_ENDINGS) if (ending.test(word) && word.replace(ending, "").length) return word.replace(ending, standard);
  return null;
};
/** 는, 도, 가: a particle, which is all that may stand on a noun. 나도 and 내는 are more often 나 and 내 than 나다 and 내다. */
const ONLY_PARTICLE = /^(?:도|만|은|는|이|가|을|를|의|와|과|랑|이랑|조차|마저|까지|이나|나|에|에서|한테|에게)$/;
/**
 * Whether a word that could be a form of a verb is as often a noun or a word with a particle: 사고, 밀고, 참고, 나도. The
 * words around it have to tell (차를 사고, 문을 밀고).
 */
const doubtfulForm = (word: string, head: ReturnType<typeof headOf>) =>
  isListedNoun(word) || isDictionaryWord(word) || isFunctionWord(word) || isAdverbWord(word) || (!!head && head.kind !== "v" && head.joint < word.length && ONLY_PARTICLE.test(word.slice(head.joint)) && (isListedNoun(head.head) || isFunctionWord(head.head) || head.joint === 1));
/** 해지하 → 해지, 교부받 → 교부: the noun of a verb made with a light one. */
const lightForm = (stem: string): Form => {
  const light = /^(.{2,})(?:하|되|받|당하|시키)$/.exec(stem);
  return light ? { stem, noun: light[1] } : { stem };
};
/** 만져졌어요, 밀쳐졌어요, 버려졌대요: what someone does with 어지다 on it is done to its subject. Not 떨어지다, which is a verb of its own. */
function undergoes(word: string, form: Form | null): Form | null {
  if (!form || form.copula || form.noun) return form;
  // 걷어차였어요, 까였대요, 베여서: of 걷어차이다, where 걷어차다 would be 걷어찼어요.
  if (!finalOf(form.stem) && KINDS.has(form.stem + "이") && /^(?:였|여|이|인|일|임|입)/.test(word.slice(form.stem.length)) && word.startsWith(form.stem)) return { stem: form.stem + "이" };
  // 걷어차지는 않았어요, 걷어차진 않았어요: before what denies it, where 걷어차 is as it stands before 아 as well. Not 밀쳐지는.
  if (word.startsWith(form.stem) && /^(?:지(?:는|도|를|만|가|조차)?|진)$/.test(word.slice(form.stem.length))) return form;
  // Not 때리기까지는.
  if (!/[가-힣](?:지|져|졌|진|질|짐|집)/.test(word.replace(/기까지.*$/, "기")) || !kindOfPredicate(form.stem)?.includes("hasA")) return form;
  const whole = stemAmong(word, (stem) => stem.endsWith("지") && stem.length > form.stem.length && endsOpenA(stem.slice(0, -1)) && stem.startsWith(form.stem.slice(0, -1)));
  if (!whole) return form;
  return KINDS.has(whole.stem) ? { stem: whole.stem } : { ...form, undergone: true };
}
/** 고, 다가, 길래, 기로, 지는: endings that go on to a stem as it is, whatever ends it. */
const ON_THE_STEM = /^(?:고(?:요|는|도|만|서)?|다가(?:도|는)?|더니(?:만)?|던(?:데|지|가)?요?|더라(?:고|구)?요?|자(?:마자|고|는|며|니까?)?|재요?|겠[가-힣]*|기(?:로|에|만|도|는|까지)?|게끔?|도록|든(?:지|가)요?|길래요?|거나|거든요?|지(?:만|도|는|를|요)?|죠|며|면서)$/;
/**
 * The reading of a word put right where the lists take it for another verb: 끊길래 for 끊기다, 빼든지 for 빼들다, 알리라고 for
 * 알다, 먹였어요 for 먹다, 달랐어요 for 달라고, 지었어요 for 지다, 좋아했어요 for 좋다, 걸으면서 for 걸다.
 */
function settled(word: string, form: Form | null): Form | null {
  const known = (one: string) => KINDS.has(one) || isVerbStem(one);
  if (!form || (form.noun && !form.copula)) return form;
  // 화가 나서, 고장 나서: far more often than 나서다, which 나서 줬어요 is of.
  if (word === "나서") return { stem: "나" };
  // 묻어 버리겠다고, 피가 묻었어요: to bury and to be stained, where 물어 is to ask.
  if (form.stem === "묻" && /^묻[어었]/.test(word)) return { ...form, stem: word.startsWith("묻었") ? "묻히" : "파묻" };
  if (form.copula) {
    const noun = form.noun ?? "";
    // 널더라고요, 깎으라고: no noun ends so. 들먹이고, 속삭이며: nor is there 들먹 or 속삭.
    if (/(?:더|으)$/.test(noun) && known(noun.slice(0, -1))) return { stem: dictionaryStem(noun.slice(0, -1)) };
    const bare = isListedNoun(noun) || isDictionaryWord(noun) || ROLE_NOUNS.has(noun);
    // 조종하죠, 방해해라, 불친절해야: nor is there a noun 조종하 or 방해해.
    const light = bare ? null : /^(.{2,})[하해]$/.exec(noun);
    if (light && (isListedNoun(light[1]) || isDictionaryWord(light[1]))) return lightForm(`${light[1]}하`);
    // 겁박하더라고요, 겁박하라고: nor one that ends in 하 after two syllables or more.
    if (!bare && /^.{2,}하더?$/.test(noun)) return lightForm(noun.replace(/더$/, ""));
    if (!bare && word.startsWith(noun + "이") && KINDS.has(noun + "이")) return { stem: noun + "이" };
    // 전하라고, 끼워주래요, 이기라며: bidden, where there is no such noun.
    if (!bare && KINDS.has(noun) && /^(?:라|래|랬)/.test(word.slice(noun.length))) return { stem: dictionaryStem(noun) };
    return form;
  }
  // 봐서, 들어서, 막아서: 서 on 보다, 듣다 and 막다, more often than 들어서다 or 막아서다.
  const led = /^(.+)서$/.exec(form.stem === word ? word : "")?.[1];
  if (led && endsOpenA(led) && !/^(?:일어|물러|다가|맞|앞|나|늘어|줄)$/.test(led)) {
    const before = SHORT_A[led] ? { stem: SHORT_A[led] } : formOf(led) ?? stemAmong(led, isKnownVerb);
    if (before && !("copula" in before && before.copula)) return { stem: dictionaryStem(before.stem) };
  }
  let stem = dictionaryStem(form.stem);
  // 쏟아부었어요 of 쏟아붓다, 깐족댔어요 of 깐족대다: where there is no verb without it.
  if (!known(stem)) {
    const end = decompose(stem.slice(-1)), closed = end && !end.final ? stem.slice(0, -1) + compose(end.initial, end.vowel, "ㅅ") : "";
    if (closed && KINDS.has(closed)) stem = closed;
    else if (KINDS.has(`${stem}대`) && /^[대댔댄댈댐]/.test(word.slice(stem.length))) stem = `${stem}대`;
  }
  // 쳐냈어요 for 쳐넣다: only 그렇다 and the colours lose their ㅎ.
  if (/[넣놓닿쌓찧낳땋빻]$/.test(stem) && !word.startsWith(stem)) stem = stemAmong(word, (one) => isKnownVerb(one) && !/[넣놓닿쌓찧낳땋빻]$/.test(one))?.stem ?? stem;
  const rest = word.startsWith(stem) ? word.slice(stem.length) : "";
  if (/^[여였]/.test(rest) && known(stem + "이")) return { ...form, stem: stem + "이" };
  // 숨기는, 넘기는: 숨기다, more often than 숨기는 했어요 of 숨다.
  if (rest === "기는" && KINDS.has(stem + "기")) return { ...form, stem: stem + "기" };
  if (/^리(?:라|래|랬)/.test(rest) && known(stem + "리")) return { ...form, stem: stem + "리" };
  if (/^달(?:랐|라서|라요|라도|라야)/.test(word)) return { ...form, stem: "다르" };
  if (/^나(?:았|아(?:서|요|도|야)?$|은|을|으)/.test(word) && stem === "나") return { ...form, stem: "낫" };
  if (/^지(?:었|어|은|을|으)/.test(word) && stem === "지") return { ...form, stem: "짓" };
  // 들으면, 걸으면서, 깨달으니: a verb in ㄷ, since one in ㄹ takes no 으.
  const last = decompose(stem.slice(-1));
  if (last?.final === "ㄹ" && /^[으은을음]/.test(rest)) {
    const closed = stem.slice(0, -1) + compose(last.initial, last.vowel, "ㄷ");
    if (known(closed) && closed !== "긷") return { ...form, stem: closed };
    // 말을, 길을, 벌을: nouns.
    if (/^(?:을|은|음)/.test(rest)) return null;
  }
  for (let at = word.length - 1; at >= 1; at--) {
    const bare = word.slice(0, at);
    // 옮기는 is of 옮기다, though 옮다 and 기는 would do.
    if (bare.length < stem.length && KINDS.has(stem) && word.startsWith(stem)) break;
    if (!ON_THE_STEM.test(word.slice(at)) || !KINDS.has(bare)) continue;
    return bare === stem || bare === form.stem ? { ...form, stem } : { stem: dictionaryStem(bare) };
  }
  // 좋아했어요, 달라붙었어요, 돌아가셨어요: the longest verb the dictionary has.
  const longer = form.denied ? null : stemAmong(word, isKnownVerb);
  // 가는데 is of 가다, not of 가늘다.
  if (longer && !longer.rare && !/[느늘]$/.test(longer.stem) && (word.startsWith(longer.stem) || !/[넣놓닿쌓찧낳땋빻]$/.test(longer.stem)) && longer.stem.length > Math.max(stem.length, form.stem.length) && (/^(?:가두|거두|까지)$/.test(longer.stem) || !/^(?:지|버리|주|놓|두|보|대|있)$/.test(longer.stem.slice(stem.length)))) return { stem: dictionaryStem(longer.stem) };
  return stem === form.stem ? form : { ...form, stem };
}
const FORMS = new Map<string, Form | null>();
/** The predicate a word is, or null when it is none: 때린 → 때리, 신고했더니 → 신고하, 남편인데 → 이. */
export function formOf(written: string): Form | null {
  const word = written.replace(/[ㄱ-ㅎㅏ-ㅣ]+$/, "");
  let known = FORMS.get(word);
  if (known === undefined) {
    known = undergoes(word, settled(word, readForm(word)));
    if (FORMS.size > 20_000) FORMS.clear();
    FORMS.set(word, known);
  }
  return known;
}
/** 정리해고, 업무방해, 임대차계약해지, 보험사기, 결과보고: what was done has a name, and the name ends like a form of 하다, 해지다, 사다 or 보다. Not 대화해, 약화해, 예방해. */
const DONE_BY_NAME = /(?:업무|결과|경과|상황|진행|매출|주간|일일|월간|사고|피해|허위|구두|서면|중간|최종)보고$|(?:집단|직장|직장내|학교|교내|또래|사이버|온라인)(?:따돌림|괴롭힘)$|^(?:[가-힣]{2,})?해고$|^(?:방해|침해|자해|화해|음해|(?:특수|중|집단|상습|폭행|과실)?상해|(?:산업|중대|자연)?재해)$|(?:계약|중도|보험|구독|적금|예금|약정|회원|구두|일방|부당)해지$|(?:중고|전세|월세|보험|취업|투자|코인|결혼|대출|분양|거래|온라인|인터넷|로맨스|문자|전화|카드|피싱|사이버|소액|단체|명의)사기$/;
/** 공무집행방해, 저작권침해: what was hindered or infringed, and that it was. */
const hindered = (word: string) => /(?:방해|침해)$/.test(word) && word.length > 3 && isListedNoun(word.slice(0, -2));
/** 부당해고, 업무방해를, 보험사기로: such a name, with what a noun takes. 상해 is of 상하다 as well. */
const isDoneByName = (word: string) => {
  const noun = word.replace(/(?:을|를|이|가|은|는|도|만|에|의|로|으로|과|와|랑|이랑|까지|부터|처럼|보다|라고|라며|이라고|이라며)$/, "");
  return [word, noun].some((stem) => stem !== "상해" && (DONE_BY_NAME.test(stem) || hindered(stem)));
};
/** 했다고들, 놀리면서들, 가지들: 들 after an ending says that several do it. Not 경고들 or 사고들, which are nouns. */
const SEVERAL = /^(.+(?:[다라냐자]고|[면아어]서|지|며))들$/;
/** 때렸어여, 밀쳤어용, 욕했슴다, 찼습니당, 던졌엌: how people type 어요, 습니다 and 어 after 았 or 었; and what 때렸을때, 때렸단 (말이에요) and 호통쳤더라고요 go on from. */
const TYPED: Array<[RegExp, string]> = [
  [/어(?:여|용|욤|염|욥|유|융|효)$/, "어요"], [/(?:슴다|슴당|습니당|습미다|슴니다|씀다)$/, "습니다"], [/(?:엌|엉|엇)$/, "어"], [/을(?:때|텐데)(?:는|도|마다|만|요)?$/, "다"], [/(?:거덩|걸랑|그든)요?$/, "거든"],
  [/(?:구여|구용|구염)$/, "고"], [/(?:네여|네용|네염)$/, "네요"], [/는(?:데여|데용|뎅|뎅요|데염)$/, "는데"], [/(?:죵|쥬|지여)$/, "죠"], [/대(?:여|용|염)$/, "대요"], [/답니당$/, "답니다"], [/더(?:라[고구]?요?|라고여|군요?|구만)$/, "더라"], [/단$/, "다"],
];
/** The form a word typed so is of, or null where it is none of these. */
function typedForm(word: string): Form | null {
  for (const [ending, as] of TYPED) {
    const at = ending.exec(word)?.index;
    if (!at || word === word.slice(0, at) + as || finalOf(word.slice(0, at)) !== "ㅆ" || /^[있겠]$/.test(word.slice(0, at))) continue;
    return formOf(word.slice(0, at) + as);
  }
  // 때린단 말이에요, 먹는다니까요: of 다. Not 진단 or 문단.
  const now = /^(.+)(?:단|다니까요?)$/.exec(word)?.[1];
  return now && now.length > 1 && (now.endsWith("는") || finalOf(now) === "ㄴ") && !isListedNoun(word) && !isDictionaryWord(word) ? formOf(`${now}다`) : null;
}
function readForm(word: string): Form | null {
  if (isDoneByName(word)) return null;
  // 2학년입니다, 3명이에요, CCTV예요: a number or letters and the copula.
  const counted = /^[\dA-Za-z]/.test(word) ? PLAIN_COPULA.exec(word) : null;
  if (counted && counted.index > 0) return { stem: "이", copula: true, noun: word.slice(0, counted.index) };
  if (/\d/.test(word)) {
    const noun = nounOfCopula(word);
    if (noun) return { stem: "이", copula: true, noun };
  }
  if (!/^[가-힣]+$/.test(word) || word.length > 14 || notAct(word)) return null;
  const typed = typedForm(word);
  if (typed) return typed;
  // 했다고들, 하면서들, 그러지들: said of several.
  const several = SEVERAL.exec(word);
  if (several) {
    const form = formOf(several[1]);
    if (form) return form;
  }
  // 귀가하여, 심하여: 해 as it is written in a formal statement.
  const formal = /^([가-힣]+)(하|되)(?:여|어)(?:서|도|야)?$/.exec(word);
  if (formal && !/^(?:위|대|관|통|의|인|비)$/.test(formal[1])) return { stem: formal[1] + formal[2], noun: formal[1] };
  if (/^만나(?:$|서|고|면|자|려|기|는|던|니|지|도|러|게|준|주|줘|줬|봤|봐|보|요|야|라|래|네|더|겠|거|길|든|다|달|셨|시|느)|^만[났난날남]/.test(word)) return { stem: "만나" };
  // 이체를 내라고, 돈을 내야: 내다. Me would be 나라고, 나야.
  if (/^내(?:라고(?:만|까지)?|라는|라며|라면서|라니까?|라더니|래요?|래서|야)$/.test(word)) return { stem: "내" };
  // 했다더라고요, 온다더군요, 하라더라고요: what was said, told again.
  const again = /^(.+[다라냐자])더(?:라고?|라구|군|라니까|라니|구만|구먼)요?$/.exec(word);
  if (again) {
    const form = formOf(again[1]);
    if (form) return form;
  }
  // 살거예요, 깎을거예요, 줄겁니다: 거 written on to the verb before it.
  const thing = /^(?!설거지|알거지)(.+)(?:거(?:예요?|에요|야|라고?|라며|라면서|라는데?|라서|다|면|니까?|냐고?|지만?|지요|죠|든요?|같[가-힣]*|임|란|였[가-힣]*)|겁니[다까]|것(?:이|같|입)[가-힣]*)$/.exec(word)?.[1];
  if (thing && finalOf(thing) === "ㄹ" && !/^[딸쌀꿀굴물]$/.test(thing)) {
    const stem = WILL_OF_ONE[thing]?.[0] ?? (KINDS.has(thing) ? thing : ""), form = stem ? { stem } : thing.length > 1 ? formOf(thing) : null;
    if (form && !form.copula) return form;
  }
  // 걸고있어요, 내고싶어요, 끊고나서: what goes with a verb in 고, written on to it.
  const going = /^(.+)고(?:있|싶|계시|계셨|계세|나서|나니|나면)[가-힣]*$/.exec(word)?.[1];
  if (going && (KINDS.has(going) || isVerbStem(going))) return { stem: dictionaryStem(going) };
  // 갚지않았어요, 주지못해서: denied in one word with it.
  const undone = /^(.+)지(?:를|도|는|가)?(않|못)[가-힣]*$/.exec(word)?.[1];
  if (undone && KINDS.has(undone)) return { stem: dictionaryStem(undone), denied: true };
  // 그려야, 깎아야, 달래야, 빼야: 야 on what 서 goes on to. 오빠야, 나야 and 차야 are the copula. 그려달라고: asked for.
  const must = /^(.+)(?:야(?:만|지|죠|겠[가-힣]*|할[가-힣]*|돼[가-힣]*|된[가-힣]*)?|달(?:라고|라며|라면서|라는|라니까|라더니|래요?|래서|랬)[가-힣]*)$/.exec(word)?.[1];
  if (must && endsOpenA(must) && !ROLE_NOUNS.has(must)) {
    const form = must.length > 1 ? formOf(must) ?? stemAmong(must, isKnownVerb) : SHORT_A[must] && /^[써꺼켜쳐져떠펴짜싸패까따빼깨캐떼]$/.test(must) ? { stem: SHORT_A[must] } : null;
    if (form && !("copula" in form && form.copula)) return { stem: dictionaryStem(form.stem) };
  }
  if (/^[가-힣]+스러[워운우울웠움]|^[가-힣]+스럽/.test(word)) return { stem: word.replace(/스(?:러[워운우울웠움]|럽).*$/, "") + "스럽" };
  if (/^그러[시셨]|^그랬|^그런다|^그래요$|^그러[대더네]/.test(word)) return { stem: "그러" };
  // 때려가지고, 해갖고, 해가꼬: as people say 때려서.
  const spoken = /^(.+?)(?:가지고|갖고|가지구|갖구|가꼬|가꾸)(?:는|도|서)?$/.exec(word);
  if (spoken && endsOpenA(spoken[1])) {
    const form = formOf(spoken[1]);
    if (form) return form;
  }
  if (/^(?:가지고|가지구|갖고|갖구)$/.test(word)) return { stem: "가지" };
  // 사과도 안했어요, 연락을 못하고: 하다, denied, whose noun stands before it.
  if (/^[안못](?:하|해|했|함|한|할|합)/.test(word) && !/^안하무인/.test(word)) return { stem: "하", denied: true };
  if (/^(?:어떡해|어떡하|어쩌)/.test(word)) return { stem: "어떡하" };
  // 회의 중이라, 별거 중임: in the middle of it.
  if (/^중(?:이[가-힣]*|인데[가-힣]*|입니다|임)$/.test(word)) return { stem: "이", copula: true, noun: "중" };
  if (/^(?:와|와요|와서|와도)$/.test(word)) return { stem: "오" };
  // 손을 떠는 바람에: 떨다, where 뜨다 is 뜨는.
  if (/^떠(?:는[가-힣]*|니까?|네요?)$/.test(word)) return { stem: "떨" };
  // 돈 갚아 달라고 했더니, 달래요, 달랬는데: asks that it be given or done.
  // 제가 아는 걸, 전화 거는 척, 아세요?: read as a noun with a particle otherwise.
  const dropped = /^(?:(아)|(거))(?:는|세요|셔요|십니까|시는|네요?)$/.exec(word);
  if (dropped) return { stem: dropped[1] ? "알" : "걸" };
  if (/^달(?:라고|라며|라면서|라는데|라더니|라길래|라니까|라|랬|래요?$|래서$)/.test(word)) return { stem: "달라" };
  if (/^(?:해|돼|봐|줘|가)(?:서|도|야)(?:는|요|지|죠|만)?$/.test(word)) return { stem: dictionaryStem({ 해: "하", 돼: "되", 봐: "보", 줘: "주", 가: "가" }[word[0]]!) };
  if (word.length === 1 && !ONE_SYLLABLE_FORM.test(word)) return null;
  const head = headOf(Array.from(word));
  if (/^(?:소음|빌라|마음|처음)$/.test(word)) return null;
  if (head?.kind === "v") {
    // 잠을, 꿈을, 남의, 도움까지: a verb made a noun in ㅁ, with a particle of a noun; not 받을 or 갚은, where 을 is its ending.
    const rest = word.slice(head.joint);
    if (/^(?:을|이|은|도|만|에|에서|으로|의|과|에게|한테|처럼|보다|까지|마저|조차|부터|들|들이|들은|들을|들도|들의|들한테|들에게|들이랑|들과|들처럼|들보다|이나|이랑|하고)$/.test(rest) && finalOf(word[head.joint - 1]) === "ㅁ" && finalOf(head.head) !== "ㅁ") return null;
    return { stem: dictionaryStem(head.head) };
  }
  if (head && head.joint < word.length) {
    const noun = word.slice(0, head.joint), rest = word.slice(head.joint);
    if (/^(?:되|돼|됐|됨|된|될|됩)/.test(rest)) return { stem: noun + "되", noun };
    if (/^(?:당하|당해|당했|당함|당한|당할|당합)/.test(rest)) return { stem: noun + "당하", noun };
    if (/^(?:시키|시켜|시켰|시킴|시킨|시킬|시킵)/.test(rest)) return { stem: noun + "시키", noun };
    if (/^(?:드리|드려|드렸|드림|드린|드릴|드립)/.test(rest)) return { stem: noun + "드리", noun };
    if (/^(?:받고|받아|받았|받은|받는|받음|받을|받지|받습|받으)/.test(rest)) return { stem: noun + "받", noun };
    if (LIGHT.test(rest) && !isDictionaryWord(word) && !isFunctionWord(word) && !(isListedNoun(word) && !/^(?:했|해|합)/.test(rest))) return { stem: noun + "하", noun, ...(/^하고(?:는|도)?$/.test(rest) ? { hago: true as const } : {}) };
    if (/^아니$/.test(noun)) return { stem: "아니", copula: true };
    // 치매라, 막내라며, 실수라는데: after a vowel the 이 of the copula is left out.
    if (head.kind === "n" && !finalOf(noun) && /^(?:라(?:며|면서|는데|더니|길래|니까|네요?|던데|면)?|래요?|랍니다|랬어요?)$/.test(rest)) return { stem: "이", copula: true, noun };
    // 밤에요: 에 and 요, where the copula after ㅁ would be 이에요.
    // 식이에요: of 식, though there is a word 식이.
    if (COPULA.test(rest) && !(/^에요/.test(rest) && finalOf(noun)) && !(/^이?면$/.test(rest) && WHENEVER.test(noun))) return { stem: "이", copula: true, noun: /^에요/.test(rest) && noun.endsWith("이") && SHORT_NOUN.test(noun.slice(0, -1)) ? noun.slice(0, -1) : noun };
  }
  // 2년 전까지였어요, 학생의 어머니입니다: a word with a particle, or someone, and the copula.
  const copular = PLAIN_COPULA.exec(word);
  if (copular && copular.index >= 2 && (!/^(?:인데|임)/.test(copular[0]) || isDictionaryWord(word.slice(0, copular.index)) || ROLE_NOUNS.has(word.slice(0, copular.index)))) return { stem: "이", copula: true, noun: word.slice(0, copular.index) };
  // 올리고, 지나도, 보이십니다, 몰았어요: a form of a verb of the lists that the reading took for something else. Not 대답도
  // or 마디도, a noun and its particle, unless it ends as 지나도 does.
  const marked = head?.kind === "n" && /^(?:도|만|은|는|이|가|을|를|조차|마저|까지|이나|나)$/.test(word.slice(head.joint)) && !(word.endsWith("도") && endsOpenA(word.slice(0, -1)));
  if (!isDictionaryWord(word) && !marked) {
    const listed = stemOf(word, 2) ?? (/[았었였겠]|습니다$|십니다$/.test(word) ? stemOf(word) : null);
    if (listed) return { stem: dictionaryStem(listed) };
  }
  // 찢어서, 뿌리치고, 꾀었습니다, 들먹이며: a form of a verb of the dictionary of predicates that the lists of the lattice do not
  // have, or that it took for a noun no dictionary has.
  // 올라가, 돌아가: a verb whole, whatever 올라 and 돌아 are.
  if (word.length > 2 && isKnownVerb(word) && endsOpenA(word) && !isListedNoun(word)) return { stem: word };
  if (!doubtfulForm(word, head)) {
    const among = stemAmong(word, isKnownVerb);
    if (among && !(among.drawn && word.length === 1)) return lightForm(dictionaryStem(among.stem));
    const joined = nounAndVerb(word);
    if (joined) return joined;
  }
  // 해지하겠습니다, 연락받았는데: a noun the lists have and a light verb, where the reading as one word fails.
  for (let at = word.length - 1; at >= 2; at--) {
    const light = /^(?:(하|해|했|함|한(?!테)|할|합)|(되|돼|됐|됨|된|될|됩)|(당하|당해|당했|당함|당한|당할|당합)|(시키|시켜|시켰|시킨|시킬)|(받[가-힣]))/.exec(word.slice(at));
    if (!light || /^[vf]$/.test(headOf(Array.from(word.slice(0, at)))?.kind ?? "v") || !isDictionaryWord(word.slice(0, at))) continue;
    const noun = word.slice(0, at);
    return { stem: noun + (light[1] ? "하" : light[2] ? "되" : light[3] ? "당하" : light[4] ? "시키" : "받"), noun };
  }
  // 갚는다더니, 나왔다길래, 하라면서: what was said, with what goes on from it written on.
  const said = /^(.+(?:[다라자]|냐))(?:더니|길래|며|면서|는데|던데|니까|고|던|는|면|더라|네|죠|지|데)(?:요|도|는|만)?$/.exec(word);
  if (said && said[1].length >= 2) {
    const form = formOf(said[1]);
    if (form) return form;
  }
  // 안갚아요, 못갔어요, 안갚음.
  if (/^[안못]/.test(word) && word.length >= 3) {
    const form = formOf(word.slice(1));
    if (form && !form.copula) return { ...form, denied: true };
  }
  // 죽여버린다고, 물어봐줬는데: a verb and what goes with it written together.
  for (let at = word.length - 1; at >= 1; at--) {
    if (!endsOpenA(word.slice(0, at)) || !AUXILIARY.test(word.slice(at))) continue;
    const short = SHORT_A[word.slice(0, at)];
    const first = short ? { stem: short } as Form : formOf(word.slice(0, at)) ?? formOf(`${word.slice(0, at)}서`), second = formOf(word.slice(at)) ?? ((short && at + 2 <= word.length) || /^(?:둠|둔|놔|댐|뿌|뿟|부러|부렀)/.test(word.slice(at)) ? ({ stem: "" } as Form) : null);
    if (first && second && !first.copula && !second.copula) return first;
  }
  // 주물러, 박아: before what goes with it (주물러 버렸어요).
  if (word.length > 1 && endsOpenA(word) && !doubtfulForm(word, head)) {
    const form = formOf(`${word}서`);
    if (form && !form.copula) return form;
  }
  const copulaOn = isDictionaryWord(word) || isFunctionWord(word) ? null : nounOfCopula(word);
  if (copulaOn) return { stem: "이", copula: true, noun: copulaOn };
  if (doubtfulForm(word, head)) return null;
  const standard = standardForm(word);
  if (standard && standard !== word) {
    const form = formOf(standard);
    if (form) return form;
  }
  // 협의이혼했어요, 야반도주했거든요, 산회되었다: a noun no list has, and a light verb with an ending of its own.
  const unlisted = word.length > 3 && !/(?:보관|사물|우편|편지|사서|투표|수거|분리|소화|비상|구급|공구|서랍|신발)함$/.test(word) ? stemAmong(word, (stem) => /^.{2,}(?:하|되|받|당하|시키)$/.test(stem)) : null;
  return unlisted && !unlisted.drawn ? lightForm(unlisted.stem) : null;
}
/** 멍듦, 난리침, 눈치챘대요, 배탈나서, 잠수탐: a noun and the verb it goes with, written together. */
function nounAndVerb(word: string): Form | null {
  for (let at = Math.min(4, word.length - 1); at >= 1; at--) {
    const noun = word.slice(0, at), found = stemAmong(word.slice(at), (stem) => KINDS.has(`${noun}+${stem}`));
    if (found && !(found.drawn && word.length - at === 1)) return { stem: found.stem, noun };
  }
  return null;
}
/** 줬어요, 버렸어요, 놓고, 봤어요, 주셨어요: what goes with the 아/어 form of the verb before it. */
const AUXILIARY =
  /^(?:주|줘|줬|준|줄|줌|줍|드리|드려|드렸|드린|드릴|버리|버려|버렸|버린|버릴|버림|부러|부렀|부럿|뿌|뿟|놓|놨|놔|두|둬|뒀|둔|둘|둠|가|갔|간|갈|감|갑|오|와|왔|온|올|옴|옵|보|봐|봤|본|볼|봄|봅|대|댔|댄|댈|댐|있|내|냈|낸|낼|쌓|달라|달래|달랬|갖|계시|계셨|계세|지|져|졌|진|질|빠지|빠졌|터지|터졌|터진|터질|하|해|했|한|할|함|합|먹)/;

const HELPS = new Set("주 드리 버리 놓 놔 두 가 오 보 대 있 내 쌓 달라 달 가지 갖 계시 지 빠지 하 먹 지내 나가 다니 치우 놔두 내버리 주시 부리".split(" "));
/** 주지도, 보고서야, 낼, 둔: auxiliaries in a form that is also a noun or too short to be read as a verb. */
const HELPS_SHORT =
  /^(?:주심|줘|줬|준|줄|줌|봐|본|볼|봄|간|갈|갔|감|와|온|올|옴|왔|둔|둬|둠|놔|낸|낼|냄|댄|댐|댈|있|버|함|할|합|해|진|질|(?:주|보|가|두|놓|내|버리|드리|오|대)(?:지|고|자|면|려|려고|기|라|라고|라니|던|는|더|자고|려면|라며|라면서)(?:는|도|를|만|요|서|서야|가)?)$/;
/** 버렸어요, 달라고, 낼: a verb that only helps the one before it. Not 갑자기, 대신 or 한 푼도, which begin like one. */
const helps = (word: string) => AUXILIARY.test(word) && !/^(?:내가|내|한|해가|가게|지금)$/.test(word) && (HELPS_SHORT.test(word) || /^(?:부러|부렀|부린|부럿|뿌|뿟)/.test(word) || HELPS.has(formOf(word)?.stem ?? ""));

/** How a predicate goes on into what follows it. */
export type Link =
  /** 했어요, 맞았다: closes the sentence, or a sentence run on without a mark. */
  | "final"
  /** 하고, 하고서, 하며: tells the next thing. */
  | "and"
  /** 해서, 하니까, 하길래, 하느라: a reason or what came before. */
  | "so"
  /** 했는데, 했지만, 하더니: background or contrast. */
  | "but"
  /** 하면, 하거든: a condition. */
  | "if"
  /** 해도, 하더라도. */
  | "though"
  /** 하면서, 하다가, 하자마자: at the same time, or broken off. */
  | "while"
  /** 하려고, 하러, 하도록, 하게: what for. */
  | "to"
  /** 하겠다고, 하라고, 하자고: what someone said. */
  | "quote"
  /** 때린, 하는, 갈, 하던: describes the noun after it. */
  | "noun"
  /** 하기, 함을: made a noun. */
  | "nominal"
  /** 때려, 갚지, 해야: goes with the auxiliary after it. */
  | "bridge";

/** 듣지를 않아요, 오지도 않고: the verb of a long negation, whatever particle its 지 takes. */
const TO_DENY = /지(?:를|는|도|가|조차)?$|진$/;
const DENYING = /^(?:않|못|안|말|마요?$|마세|마라|아니하)/;
/** 다고, 라고, 냐고, 자고, 달라고: closes what someone said. 놀라고, 바라고 and 자고 are verbs in 고. */
const QUOTES = /(?:[다라냐자]|달라|대|래|재|냬)(?:고|구)(?:들)?(?:는|도|만|까지|요)?$/;

/** What the ending of `word`, a form of `form`, does before `next`. */
export function linkOf(word: string, form: Form, next: string | undefined): Link {
  const spoken = standardForm(word) ?? word, plain = spoken.replace(/요$/, "").replace(SEVERAL, "$1"), polite = /요$/.test(spoken);
  if (!next) return "final";
  if (/(?:가지고|갖고|가지구|갖구|가꼬|가꾸)(?:는|도|서)?$/.test(plain) && plain.length > 3) return "so";
  if (TO_DENY.test(plain) && DENYING.test(next)) return "bridge";
  // 때리지만 않았어도, but not 전화했지만 안 받았어요.
  if (/지만$/.test(plain) && (/^(?:않|아니하)/.test(next) || (/^못[하했한해할합]/.test(next) && finalOf(plain.slice(0, -2)) !== "ㅆ"))) return "bridge";
  // 나중에 오라 그러고, 준다 그러더니, 한다 하더라: a quotation with its 고 left out.
  if (/[다라자냐]$/.test(plain) && plain.length > 1 && /^(?:그러|그랬|그래|하더|했더|하는데|하며|하면서|하고|합니다|해요|했어)/.test(next)) return "quote";
  if (/더라(?:고|구)$/.test(plain)) return "final";
  // 귀를 대고, 저를 달래고, 벽에 기대고: verbs in 대 and 래, not what was said.
  const onStem = plain.startsWith(form.stem) ? plain.slice(form.stem.length) : "";
  if (QUOTES.test(plain) && !((form.stem.endsWith("라") && form.stem !== "달라") || form.stem === "자" || (/[대래재]$/.test(form.stem) && /^[고구]/.test(onStem)))) return "quote";
  // 한다며, 온다더니, 했다는데, 준다길래, 하라면서: what was said, brought up to go on from.
  if (/(?:[가-힣]다|라|냐|자)(?:며|면서|더니|길래|는데|던데|니까|니|지만)$/.test(plain) && !/(?:놀|바|자|모자|나무)라(?:며|면서|더니|길래|는데|던데|니까|니|지만)$/.test(plain) && !/(?:다니|이다|하다)(?:며|면서|더니|길래|는데|던데|니까|니|지만)$/.test(plain) && !/자(?:니|지만|는데|던데|며)$/.test(plain)) return /(?:며|면서)$/.test(plain) ? "while" : "but";
  if (/(?:[다라])(?:면)$/.test(plain) && !/(?:바라|자라|놀라)면$/.test(plain)) return "if";
  if (/(?:다가|다가도|자마자|면서|면서도)$/.test(plain)) return "while";
  if (/다$/.test(plain) && !polite && /(?:하|가|오|보|있|않|먹|치|리|기|지|시|우|서|내|주|두|니)다$/.test(plain) && !/(?:ㄴ다|는다)$/.test(plain) && !/[ㄴ]/.test(finalOf(plain.slice(0, -1)))) return "while";
  if (/며$/.test(plain)) return "and";
  if (/데(?:도|도요)?$/.test(plain) && (/(?:는|던|은)데(?:도)?$/.test(plain) || finalOf(plain.replace(/데도?$/, "")) === "ㄴ")) return "but";
  if (/(?:지만|더니|더니만|건만|으나)$/.test(plain)) return "but";
  if (/(?:니까|니깐|니까는|길래|느라고?|므로|기에)$/.test(plain)) return "so";
  if (/서부터(?:는)?$/.test(plain)) return "and";
  // 나서야 한다고, 일어서야 했어요: 나서다 and 일어서다. Not 그러고 나서야 알았어요.
  if (/(?:^|나|들어|앞|돌아|맞|일어|물러|다가|넘어|늘어)서야(?:만)?$/.test(plain) && /^(?:하|했|해|한|할|되|됐|돼|된|될|겠)/.test(next)) return "bridge";
  if (/서(?:는|도|야)?$/.test(plain) && endsOpenA(plain.replace(/서(?:는|도|야)?$/, ""))) return "so";
  // 던졌거든, 그거 줍는 것도 내가 했어: why one tells it, where it is past. Not 오거든 전해 줘.
  if (/[^가-힣]?.*거든$/.test(plain) && finalOf(plain.slice(0, -2)) === "ㅆ") return "but";
  if (/(?:면|거든)$/.test(plain) && !polite) return "if";
  if (/[어아해여돼려켜쳐춰줘봐와가내세]야(?:만)?$/.test(plain) && endsOpenA(plain.replace(/야(?:만)?$/, ""))) return "bridge";
  // 떠나야, 나서야, 챙겨야, 밝혀야. Not 할 거야 or 오빠야.
  if (!form.copula && (/[가-힣][나사자타차라써꺼커펴져혀겨싸짜떠파뻐]야(?:만)?$/.test(plain) || (/야(?:만)?$/.test(plain) && endsOpenA(plain.replace(/야(?:만)?$/, "")) && /^(?:하|했|해|한|할|함|합|되|됐|돼|된|될|겠)/.test(next)))) return "bridge";
  if (/(?:더라도|지라도)$/.test(plain) || (/도$/.test(plain) && endsOpenA(plain.slice(0, -1)))) return "though";
  // 저를 불러 주고, 손목을 눌러 놓고: 러 of 부르다, not of 부르러.
  const calls = /[^르]러$/.test(plain) && form.stem.endsWith("르");
  if (/(?:려고|려구|러|도록|게끔|고자)$/.test(plain) && !calls) return "to";
  if (/게$/.test(plain) && !polite) return "to";
  if (/(?:고|구)(?:서|는|도|만|나서)?$/.test(plain)) return "and";
  if (/자$/.test(plain) && !polite) return "while";
  if (/(?:거나|든지|든가|든)$/.test(plain) && !(/든$/.test(plain) && /(?:들|드)$/.test(form.stem))) return "and";
  if (/으?니$/.test(plain) && !polite) return "so";
  if (polite) return "final";
  // Not 옮기는, 숨기는, whose 기 is of the verb.
  if (/(?:기|기는|기도|기만|기를|기가|기로|기까지[는도]?)$/.test(plain) && !(form.stem.endsWith("기") && onStem === "는")) return "nominal";
  // 올렸는지 모르겠어요, 갔는지도, 누군지: a question asked inside another clause.
  // Not 던지는, 만지는, whose 지 is of the verb.
  if (/[는은을]지(?:도|를|는|가|요)?$/.test(plain) || (/지(?:도|를|는|가)?$/.test(plain) && !(form.stem.endsWith("지") && onStem === "는") && /[ㄴㄹ]/.test(finalOf(plain.replace(/지(?:도|를|는|가)?$/, ""))))) return "nominal";
  if (/^아니라$/.test(plain)) return "but";
  if (/(?:음|함|됨|임|옴|감|봄|줌|김|침|림|짐|냄|씀|탐|움)(?:을|이|은|도|에도|으로)$/.test(plain)) return "nominal";
  if (/(?:는|던)$/.test(plain)) return "noun";
  const last = finalOf(plain);
  if (last === "ㄴ" || last === "ㄹ") return "noun";
  if (endsOpenA(plain) && (helps(next) || (next === "한" && /(?:[워퍼파]|싫어|좋아|힘들어|미안해|귀찮아|나빠|기뻐|싶어)$/.test(plain)))) return "bridge";
  return "final";
}

/** 보일러, 사진: a noun of the dictionaries. 신고서 and 해지 are, more often than 신고해서 and 해어지다. */
/** 사진을, 보고서를, 업자가: no verb where it stands, though the word by itself may be read as one. */
const isNoVerb = (tokens: Eojeol[], at: number) => !formOf(tokens[at].text) || (!!tokens[at].josa && isListedNoun(tokens[at].stem) && !predicateAt(tokens, at));
const isNoun = (word: string) => {
  if (isDictionaryWord(word) || word === "신고서" || word === "해지") return true;
  const letters = Array.from(word), read = letters.length > 2 ? headOf(letters) : null;
  return read?.kind === "n" && read.joint === letters.length;
};
/** 안, 꾹, 발로, 자꾸: what stands before a verb and not before a noun. */
const LEADS_TO_VERB =
  /^(?:안|못|잘|막|또|계속|자꾸|맨날|매일|매번|꾹|그냥|다|더|같이|직접|겨우|억지로|많이|이미|벌써|몰래|먼저|빨리|처음|자주|혼자|서로|실컷|대신|결국|늘|항상|일부러|주로|거의|마구|세게|함께|홧김에|갑자기|괜히|아예|몽땅|전부|모두|싹|콱|확|툭|쿡|꽉|벌벌|펑펑|엉엉|덜덜|줄줄|조금|좀|덜|씩|[가-힣]+(?:히|게))$|씩$/;
/** 겁이 나 문을 못 열었어요, 돈을 내 줬어요: a verb of one syllable in its short form, told by the noun it goes with. */
const goesWith = (before: Eojeol | undefined, stem: string) => !!before && (!before.josa || /^(?:이|가|을|를|도|만|은|는)$/.test(before.josa)) && (KINDS.has(`${before.stem}+${stem}`) || (stem === "나" ? HAPPENS.test(before.stem) : stem === "내" && PAID.test(before.stem)));
/** 화, 겁, 눈물, 소리: what 나다 says there is. */
const HAPPENS = /(?:화|겁|열|땀|눈물|소리|냄새|티|탈|배탈|큰일|난리|소문|짜증|신경질|생각|기억|사고|불|피|코피|병|몸살|상처|구멍|고장|결론|판결|결정|차이|표시|힘|기침|혼|욕심|샘|멀미|현기증|신물|바람|끝장|펑크|동|반토막|동강|산산조각|들통|전염병|오류|에러|문제|적자|흑자|답|답장|허락|허가|차압|경매)$/;
/** 돈, 월세, 화, 소리: what 내다 pays, shows or makes. */
const PAID = /(?:돈|비|세|금|료|화|소리|성|짜증|신경질|혼|티|겁|용기|사고|상처|흉내|소문|욕심|시간|틈|값|병원비|이자|벌금|합의금|회비|과제|숙제|보고서|사표|사직서|휴가|월차|연차|반차|서류|문제|결론|속도|힘|멍|이름|책|기사|광고|가게|엄두|박살|작살|아작|망신|손해|적자|흠집|구멍|탄원서|진정서|고소장|답|답안|의견|턱|몫)$/;
/** 남, 댐, 검, 듦: one-syllable notes of a verb at the end of what is told (눈물 남, 핑계 댐, 말 안 검). */
const ONE_IN_M: Record<string, string> = { 남: "나", 댐: "대", 듦: "들", 뜀: "뛰", 튐: "튀", 검: "걸", 뗌: "떼", 뜸: "뜨", 깸: "깨", 뺌: "빼", 삠: "삐", 둠: "두", 쉼: "쉬", 삼: "사", 킴: "키", 낌: "끼", 맴: "매", 쏨: "쏘", 쌈: "싸", 팸: "패", 꿈: "꾸", 폄: "펴", 뜯음: "뜯", 놂: "놀", 욺: "울", 팖: "팔", 묾: "물", 밂: "밀", 턺: "털", 틂: "틀", 엶: "열", 앎: "알", 삶: "살", 얾: "얼", 돎: "돌", 만듦: "만들" };
/** 가방 던짐 진짜 어이없음, 소리 지름 그래서 나옴: where one thing told in a note ends, before what came of it or how it felt. */
const NOTE_GOES_ON = /^(?:진짜|정말|너무|완전|존나|졸라|아주|매우|겁나|엄청|또|그래서|근데|그런데|그리고|그러고|그러다|결국|계속|이제|그냥|막|다시|바로|이후|이후로|나중에|그때|그날|개(?:빡|짜증|웃|어이)\S*)$/;
const endsNote = (tokens: Eojeol[], at: number) => !tokens[at + 1] || pausesAfter(tokens, at) || (NOTE_GOES_ON.test(tokens[at + 1].text) && /[ㅁㄻ]/.test(finalOf(tokens.at(-1)!.text)));
/**
 * 차를 사고, 문을 밀고, 발로 차고, 꾹 참고, 운전을 배우는, 한 시간 기다림: a word that is as often a noun, or a noun with a particle,
 * where the words around it show the verb.
 */
function shownAsVerb(tokens: Eojeol[], at: number): Form | null {
  const text = tokens[at].text.replace(/[ㄱ-ㅎㅏ-ㅣ]+$/, ""), before = pausesAfter(tokens, at - 1) ? undefined : tokens[at - 1], next = pausesAfter(tokens, at) ? undefined : tokens[at + 1]?.text;
  const found = text.length > 1 && !notAct(text) && !/^(?:하나|둘|셋|넷)$/.test(text) && !isAdverbWord(text) ? stemAmong(text, isKnownVerb) : null;
  if (!found) return null;
  // 기다림, 도망침 at the end of a note, after what was waited or run from. Not 그 기다림 or 엄마의 가르침.
  if (/[ㅁㄻ]/.test(finalOf(text))) return endsNote(tokens, at) && before && !MODIFIES.test(before.text) && (before.josa || LEADS_TO_VERB.test(before.text) || WHEN_OR_HOW_MANY.test(before.stem)) ? lightForm(found.stem) : null;
  // 가요, 나요, 내요, 나면: a noun hardly anyone writes there.
  if (/^(?:가|나|내)요$/.test(text)) return !next || LEADS_TO_VERB.test(before?.text ?? "") || !!before?.josa ? { stem: found.stem } : null;
  if (/^(?:속이|이기|놀리|모이|지우|보이|망설이|헤어지|들먹이|움직이|설레|시달리)[는던]$/.test(text)) return { stem: found.stem };
  const led = !!before && (before.role === "object" || LEADS_TO_VERB.test(before.text) || goesWith(before, found.stem));
  // 우산에 맞아, 형한테 맞아요, 발로 차고: hit by, told to or done with.
  const by = !!before && ((/^(?:맞|시달리|속|당하|깔리|치이|채이|밟히)$/.test(found.stem) && (/^(?:에|에게|한테|께|으로|로)/.test(before.josa) || /^(?:수회|수차례|번|차례|대|회)$/.test(before.text))) || (/^(?:차|밀|치|패|때리|누르|찌르|막)$/.test(found.stem) && /^(?:으로|로)$/.test(before.josa)));
  const on = !!next && /고$/.test(text) && AFTER_GO.test(next) && !/^있/.test(next);
  if (led || by || on) return lightForm(found.stem);
  return null;
}
/** 괴롭힘 피해, 집단따돌림 문제: the noun in ㅁ, where a note in ㅁ would end. */
const DONE_IN_M = /(?:괴롭힘|따돌림|놀림|비웃음)$/, WHAT_OF_IT = /^(?:신고|당[하한할해했]|당함|때문|문제|관련|건(?:으로|에|은|이|도|$)|이야기|얘기|피해|상담|사건|가해|조사|사실|방지|예방|증거|혐의|행위|수준|정도|통보|받[은는을고아았]|이후|이유|이나|이랑)/;
const FLAW = /^(?:때문|보수|문제|신고|관련|접수|점검|투성이|이야기|얘기|통보|발생|책임|담보|부분|처리|수리|건(?:으로|에|은|이|도|$)|여부|확인|목록|사진)/;
function namesWhatWasDone(tokens: Eojeol[], at: number, someone: (at: number) => boolean): boolean {
  // 괴롭힘을 당했어요, 도움을 받았어요, 놀림도 받아요: what was done, by its name.
  if (/^(?:괴롭힘|따돌림|놀림|도움|부름|가르침|미움|꾸지람|보살핌)$/.test(tokens[at].stem) && /^(?:당[하해했한할함]|받|주|줬|준)/.test(tokens[at + 1]?.text ?? "")) return true;
  const token = tokens[at], before = tokens[at - 1], next = tokens[at + 1]?.text ?? "";
  if (!ON_A_NOUN.test(token.josa)) return false;
  // 마음이 상해, 옷이 해지도록: the verb, after what it is said of.
  const itself = !!before && /^(?:이|가)$/.test(before.josa) && !someone(at - 1);
  if (hindered(token.stem)) return true;
  if (DONE_BY_NAME.test(token.stem)) return !(token.stem === "상해" && !token.josa && (itself || /^(?:기분|마음|감정|자존심|속|얼굴|몸|빈정|비위)(?:도|만)?$/.test(before?.text ?? "")));
  if (token.stem === "해지") return !/^(?:은|는)$/.test(token.josa) && !itself;
  if (DONE_IN_M.test(token.stem) && !token.josa) return before?.role !== "object" && WHAT_OF_IT.test(next);
  // 하자 보수, 하자 때문에: a flaw. 같이 하자, 이혼을 하자: the verb.
  if (/^(?:중대)?하자$/.test(token.stem) && !token.josa) return before?.role !== "object" && FLAW.test(next);
  // 계약서 사본, 사본 보냈어요: a copy. 직접 사 본 적이, 한 번도 안 사본 사람: the verb.
  return /사본$/.test(token.stem) && !/^(?:안|못|직접|제가|내가)$/.test(before?.text ?? "") && !/^(?:적|일|사람|분|것|거|게|건|걸|뒤|후|다음|결과)/.test(next);
}
/** Whether a word is a verb, an adjective or a noun with the copula, given the words beside it. */
export function predicateAt(tokens: Eojeol[], at: number, someone: (at: number) => boolean = () => false): Form | null {
  const token = tokens[at];
  if (overWhat(tokens, at) || AT_A_LOSS(tokens, at) || namesWhatWasDone(tokens, at, someone)) return null;
  const before = tokens[at - 1], next = tokens[at + 1]?.text ?? "";
  // 이서연에게 팔을 꼬집혔어요, 저한테 물을 뿌렸어요: an arm and water, and not to sell or to ask, right before a verb.
  if (/^(?:팔|물|달|말|불|발|줄|풀)을$/.test(token.text) && next && !!formOf(next) && !isListedNoun(tokens[at + 1].stem) && !/^(?:뻔|듯|만|것|거|건|게|수|줄|때|정도|지경|생각|예정|계획|텐|테|뿐|리|바|필요|일|날|곳|데|사람)/.test(next)) return null;
  // 엄마한테 맞아 죽겠다, 맞아 죽을 것 같아요: only what one fears, or says in jest.
  if (/^맞아$/.test(token.text) && /^죽(?:겠|을|는다|게|어도)/.test(next)) return null;
  // 힘들어 죽겠다고, 웃겨 죽는 줄: how much, and no one dies. Not 죽어 버리겠다고.
  if (/^죽(?:겠|는 ?줄|을 ?(?:것|거|뻔|지경))/.test(token.text) && before && !pausesAfter(tokens, at - 1) && endsOpenA(before.text)) return null;
  // 번갈아 가며 꼬집었어요, 돌아가면서 욕했어요: by turns, and going nowhere.
  if ((/^가(?:며|면서)$/.test(token.text) && before?.text === "번갈아") || /^(?:번갈아|번갈아가며|번갈아가면서|돌아가며|돌아가면서)$/.test(token.text)) return null;
  // 제가 현관 앞에 둔 화분을, 제가 산 컵을: put there, and bought.
  if (/^(?:둔|산|쓴)$/.test(token.text) && tokens[at + 1] && /^(?:을|를|이|가|은|는|도)$/.test(tokens[at + 1].josa) && isListedNoun(tokens[at + 1].stem) && tokens.slice(Math.max(0, at - 4), at).some((t) => /^(?:이|가)$/.test(t.josa) && !!t.stem)) return { stem: token.text === "둔" ? "두" : token.text === "산" ? "사" : "쓰" };
  if (/^베란다$/.test(token.text)) return null;
  // 제가 부친 전을, 어제 부친 편지를: fried, and sent. Not 부친 말씀을.
  if (token.text === "부친" && FRIED_OR_SENT.test(next)) return { stem: "부치" };
  // 흰 차가 서 있었다: a car.
  if (token.text === "차가" && next) return null;
  // 문가 쪽 침대, 문가에: by the door.
  if (/^문가(?:에|에서|쪽|의)?$/.test(token.text) && next) return null;
  // 이 멍청한 것들아, 이 못된 놈아: what someone is called to their face.
  if (/[ㄴ한은는된]$/.test(token.text) && /^(?:것|놈|년|새끼|인간|자식|녀석|병신|등신|계집애|애)(?:들)?[아야][^가-힣]*$/.test(next)) return null;
  // 야 이 멍청한 것들아 하고 욕했어요: said so, and nothing done before it.
  if (/^하(?:고|며|면서|구)$/.test(token.text) && before && /(?:들아|놈아|년아|끼야|신아|녀석아|자식아|이야)[^가-힣]*$/.test(before.text) && /^(?:욕|소리|고함|말|외|화|호통|놀|비웃|버럭|윽박|야단|불|부)/.test(next)) return null;
  // 현서가 민 거 아님, 저를 민 사람은: pushed.
  if (token.text === "민" && /^(?:거|건|게|것|적|사람|애|놈|쪽|학생|아이|뒤|다음|후|채|이유|장면|모습)/.test(next)) return { stem: "밀" };
  // 발로 찬 뒤에, 정강이를 찬 사람은: kicked, and not cold (찬 바람).
  if (token.text === "찬" && /^(?:거|건|게|것|적|사람|애|놈|뒤|다음|후|채|이유|장면|모습)/.test(next) && (before?.role === "object" || /^(?:발|발길|무릎)(?:로|질로)$/.test(before?.text ?? ""))) return { stem: "차" };
  // 망치는 끝을 잡고: a hammer, where nothing it would spoil stands before it.
  if (/^망치(?:는|도|가)$/.test(token.text) && before?.role !== "object") return null;
  const led = ledByNext(tokens, at);
  if (led && (!someone(at) || before?.role === "object")) return { stem: led === "들" && /^들었/.test(token.text) && hears(tokens, at) ? "듣" : led };
  // 사진을 지우라고, 벽에 기대래요: bidden to do it to what stands before, whoever or whatever is called so.
  const bidden = before && !pausesAfter(tokens, at - 1) && before.role === "object" ? /^(.{2,}?)(?:으)?(?:라고|라며|라면서|라는|라니까|라더니|래요?|래서|랬)[가-힣]*$/.exec(token.text)?.[1] : undefined;
  if (bidden && KINDS.has(bidden)) return { stem: dictionaryStem(bidden) };
  if (someone(at)) {
    // 남편이에요, 어머니입니다, 같은 반 친구인데: someone, and the copula.
    const copular = PLAIN_COPULA.exec(token.text);
    if (copular && copular.index > 0) return { stem: "이", copula: true, noun: token.text.slice(0, copular.index) };
    // 던진 게 저거든요, 상대는 같은 회사 여자고요, 범인은 우리 반 애야: not 애야, 이리 와 or 로하야.
    const noun = /[가-힣](?:야|여)$/.test(token.text) && (next || !before) ? null : nounOfCopula(token.text);
    return noun && !/^(?:이고?|이면|고|며|면|이며|여|이여)$/.test(token.text.slice(noun.length)) ? { stem: "이", copula: true, noun } : noun && /고$/.test(token.text) && before && /^(?:은|는|건|게)$|[은는건게]$/.test(before.text) ? { stem: "이", copula: true, noun } : null;
  }
  // 가해 학생, 가해 관련 학생: who did it. 폭행을 가해 is the verb.
  if (token.text === "가해" && before?.role !== "object") return null;
  // 다들 보는 데서, 같은 데서: where, and not 뜨거운 물에 데서.
  if (/^데서(?:요|는|도|만)?$/.test(token.text) && before && !/^(?:에|을|를|이|가|도)$/.test(before.josa)) return null;
  // 한 번만, 한 달, 한 시간쯤: one, whatever was done. 욕을 한 사람 is the verb, 웬 한 사람 is not.
  // Nor is 한 of 저한테 욕을 한 건, 협박을 한 게.
  if (token.text === "한" && ((HOW_MUCH.test(next) && !(before?.role === "object" && /^(?:건|거|게|것|걸|분(?:은|이|께|들|도|을)?$)/.test(next) && goesWith(before, "하"))) || /^(?:주먹|발|판|방|살|층|집|반|쪽|편|동네|모금|입|숨|해|돈|바퀴|줄|명|동안|학기|가정|순간|차례)/.test(next) || (/^(?:사람|분|명|학생|엄마|아줌마|아저씨|여자|남자|아이|애|친구|직원|손님)/.test(next) && before?.role !== "object" && !goesWith(before, "하")))) return null;
  // 저를 보고 웃었어요, 그거 보고 연락했어요, 보고 나서: 보고 is "seeing" after what is seen, and a report elsewhere.
  if (/^보고(?:는|도)?$/.test(token.text)) {
    // 기사님이 보고 알려 줬어요, 등기부를 떼 보고, 보고도 모른 척해요; not 팀장이 보고 누락을, 나 보고 나가래 or 보고 안 했다고.
    if (token.text !== "보고" && (next || /^(?:걸|것을|거|모습을|모습|장면을|광경을|꼴을)$/.test(before?.text ?? ""))) return { stem: "보" };
    const report = !next || /^(?:받|하|드|올|했|해|서|누락|체계|라인|내용|자료|의무|과정|대상|기한|일정|양식|메일|문서|회의|절차|안$|못$|및$|없이)/.test(next);
    const seen = before && (before.role === "object" || /^(?:그거|이거|저거|그걸|이걸|직접|몰래|다|같이|잘못|먼저)$/.test(before.text) || (!REPORTED.test(before.text) && !report && (!!before.josa || !someone(at - 1)) && !/의$/.test(before.text)));
    return seen || AFTER_GO.test(next) ? { stem: "보" } : null;
  }
  // 누나가 그러는데, 쉬는 시간마다 그래요, 또 그러면: says so or does so, where it does not join sentences.
  if (/^(?:이러|저러)(?:면|니까|길래|는데|고)요?$/.test(token.text) && (someone(at - 1) || /^(?:또|자꾸|계속|맨날|매번|매일|늘|항상|왜|자주|가끔|다|다들)$/.test(before?.text ?? ""))) return { stem: token.text.slice(0, 2) };
  // 돈이 모자라서, 시간이 모자라고: runs short, where 모자 is no hat.
  if (/^모자라(?:고|서|네|는|니|면|지|다|요|도|던|더|기|$)/.test(token.text) && (before?.role === "subject" || /^(?:좀|많이|한참|턱없이|늘|항상|조금|아직|더|돈|잠|시간|인원|일손)$/.test(before?.text ?? ""))) return { stem: "모자라" };
  if (/^(?:그러(?:는데|니까|면|고|더니|더라고?|길래|면서|기에|네|죠|지)|그래(?:서|도)?)요?$/.test(token.text) && before && !pausesAfter(tokens, at - 1)) {
    const told = someone(at - 1) && (before.role === "subject" || /^(?:은|는|도|이|가|께서)$/.test(before.josa));
    if (told || /^(?:또|자꾸|계속|맨날|매번|매일|늘|항상|왜|자주|가끔|다|다들|번씩)$|마다$|[에도]$/.test(before.text) || (/[다라냐자]$/.test(before.text) && /^그러/.test(token.text)) || (token.text === "그래요" && !next)) return { stem: "그러" };
  }
  if (/^참고$/.test(token.text) && /^(?:살|산[다대]|넘|견디|견뎠|버티|버텨|지내|지냈|기다)/.test(next)) return { stem: "참" };
  if (/^신고(?:는|서)?$/.test(token.text) && /^(?:신발|신|운동화|구두|양말|슬리퍼|장화|부츠|덧신|실내화)(?:을|를|만|도)?$/.test(before?.text ?? "")) return { stem: "신" };
  // 농담을 보내기에, 연락이 없기에: 기에, that gives the reason, after what the verb takes.
  if (/[^여거저]기에$/.test(token.text) && token.text.length > 2 && next && /^(?:object|subject)$/.test(before?.role ?? "") && isVerbStem(token.text.slice(0, -2))) return { stem: token.text.slice(0, -2) };
  // 제가 산 건데, 잘못 센 거래요, 문을 연 적이: a word of one syllable that is a noun elsewhere.
  // Not 때렸다는 건 거짓말이에요, after a verb.
  if (PAST_OF_ONE[token.text] && before && /^(?:(?:거|건|게|걸|것)(?:$|(?!짓|기|의|래처|리|부|절|실|울|강|물|설|너|임|시|음|핏)[가-힣])|적(?:이|은|도)?$)/.test(next) && !NUMBER_WORD.test(before.text) && !(/^[건걸]$/.test(token.text) && /(?:는|던)$/.test(before.text))) return { stem: PAST_OF_ONE[token.text] };
  // 가방을 든 뒤에, 전화를 건 다음 날. Not 문 뒤에, 산 뒤에, 세 번 뒤에.
  if (PAST_OF_ONE[token.text] && before && !pausesAfter(tokens, at - 1) && !pausesAfter(tokens, at) && UPON_IT.test(next) && (before.role === "object" || goesWith(before, PAST_OF_ONE[token.text])) && !NUMBER_WORD.test(before.text)) return { stem: PAST_OF_ONE[token.text] };
  const will = willDo(tokens, at);
  if (will) return { stem: will };
  const past = PAST_OF_ONE[token.text] ?? (token.text === "단" ? "달" : undefined);
  if (past && tellsWhichOne(tokens, at, past, someone)) return { stem: past };
  if (letsGo(tokens, at)) return { stem: "가" };
  // 제가 학생일 때, 신입일 때부터: the copula, not a day.
  if (/[가-힣]{2}일$/.test(token.text) && /^때(?:$|[^문])/.test(next) && !isDictionaryWord(token.text)) {
    const noun = token.text.slice(0, -1);
    if (isListedNoun(noun) || ROLE_NOUNS.has(noun)) return { stem: "이", copula: true, noun };
  }
  // 괜찮다고 하지만, 충당하였다고 하나: what is said, and what goes against it.
  if (/^하(?:지만|나|는데)$/.test(token.text) && /(?:[다라냐자]|달라)고(?:만|는|도)?$/.test(before?.text ?? "") && (token.text !== "하나" || pausesAfter(tokens, at) || !next)) return { stem: "하" };
  // 애들이 저를 둘러싸고: around someone, not about something.
  if (/^둘러싸(?:고|서)?$/.test(token.text) && someone(at - 1)) return { stem: "둘러싸" };
  // 집 앞에 찾아와 소리를 질렀어요, 점장이 나와 사과했어요: 와 is of 오다, not "with".
  if (token.text.length > 1 && /[가-힣]와(?:서|도|요)?$/.test(token.text)) {
    const coming = token.text.replace(/와(?:서|도|요)?$/, "") + "오";
    if (KINDS.has(coming) && (coming !== "나오" || !!before && (before.josa !== "" || /씩$/.test(before.text)) && !/^(?:둘|함께|같이)/.test(next))) return { stem: coming };
  }
  // 끝내 못했어요: in the end. 일을 끝내 줬어요 and 빨리 끝내 are the verb.
  if (token.text === "끝내" && next && !helps(next)) return null;
  // 저 말고도, 이제 와서: not a verb there.
  if (/^말고(?:는|도)?$/.test(token.text) && !(/지$/.test(before?.text ?? "") && isVerbStem(before!.text.slice(0, -1)))) return null;
  if (/^와서$/.test(token.text) && /^(?:이제|여기)$/.test(before?.text ?? "")) return null;
  // 열 시 넘어서, 한 달 넘어서야: when. 귀에 대고, 저한테 대고: to whom, unless something is held there.
  if (/^넘어(?:서|서야)$/.test(token.text) && /(?:시|분|날|달|년|주|개월|살|월|일|시간|반|자정|정오|밤|오전|오후)$/.test(before?.text ?? "")) return null;
  if (token.text === "대고" && /^(?:에|에게|한테|께)$/.test(before?.josa ?? "") && !tokens.slice(Math.max(0, at - 4), at).some((t) => t.role === "object")) return null;
  // 또 써, 벽을 쳐, 물이 새, 안 내요: a form of one syllable, where a sentence or a clause ends.
  const bare = SHORT_A[token.text.replace(/요$/, "")];
  if (bare && goesWith(before, bare) && !/^(?:나|내|차|사|자|서|대|재|매|배|세)$/.test(token.text) && !helps(next)) return { stem: bare };
  if (bare && /^(?:나|내)$/.test(token.text) && goesWith(before, bare) && before?.josa) return { stem: bare };
  if (bare && /^(?:차|쳐|패|까|막아)$/.test(token.text) && /^(?:으로|로)$/.test(before?.josa ?? "") && !/^[가-힣]+(?:를|을)$/.test(next)) return { stem: bare };
  if (bare && (!next || pausesAfter(tokens, at)) && before && (before.role === "object" || before.role === "subject" || /^(?:안|못|또|계속|자꾸|막|다|잘|안|더|씩)$|씩$/.test(before.text) || (!before.josa && THING_BEFORE.test(before.text)))) return { stem: bare };
  if (token.text === "샘" && !next && /^(?:물|빗물|비|가스|기름|오줌|바람)(?:이|가|도)?$/.test(before?.text ?? "")) return { stem: "새" };
  if (ONE_IN_M[token.text] && endsNote(tokens, at) && before && !pausesAfter(tokens, at - 1) && !MODIFIES.test(before.text) && (endsOpenA(before.text) || LEADS_TO_VERB.test(before.text) || before.josa !== "" || goesWith(before, ONE_IN_M[token.text]) || THING_BEFORE.test(before.text) || THING_HAD.test(before.text) || isListedNoun(before.text))) return { stem: ONE_IN_M[token.text] };
  if (token.text === "잠금") return endsNote(tokens, at) && before && (/^(?:을|를|안|못)$/.test(before.josa || before.text) || LOCKED.test(before.text)) ? { stem: "잠그" } : null;
  if (VERB_IN_M[token.text]) return endsNote(tokens, at) && !MODIFIES.test(before?.text ?? "") ? { stem: VERB_IN_M[token.text] } : null;
  // 사진으로, 학교에서, 회사와: a noun and its particle, whatever verb it could be a form of. Not 놀렸을 때, 소리를 질렀을 때: no noun ends in ㅆ.
  if (/^(?:으로|로|에|에서|에게|한테|께|와|과|의|을|를|부터|까지|처럼|보다)$/.test(token.josa) && finalOf(token.stem) !== "ㅆ" && (isNoun(token.stem) || isListedNoun(token.stem))) return null;
  // 사진도, 보일러가, 만남은: so is a noun with a particle that could also be an ending, where the noun is the likelier.
  // Not 지나도, 만나도 and 이혼하고, whose nouns no one writes.
  if (/^(?:은|는|이|가|도|만|이나|나|이랑|랑|조차|마저|밖에)$/.test(token.josa) && isNoun(token.stem)) {
    const read = headOf(Array.from(token.text)), length = Array.from(token.stem).length;
    if (read?.kind === "n" && read.joint === length && (length > 2 || !!finalOf(token.stem) || !stemOf(token.text))) return null;
    if (/^(?:제|내|우리|저희|그|이|저)$|의$/.test(before?.text ?? "")) return null;
  }
  // 집은, 물을, 발은: nor of these, whose verbs are seldom written so.
  if (/^(?:집|물|발|시|짓|개|접시|안부|교감|입|식|숨|속)(?:은|는|을|를)$/.test(token.text)) return null;
  // 해가 지면, 맡길 데가 없어요, 담당 부서가, 자재가: a noun and 가, where there is no such verb in 가다.
  if (/^(?:해|데)가$/.test(token.text) || (token.josa === "가" && isNoun(token.stem) && !/(?:[기다]|[파퍼빠뻐])가$/.test(token.text) && finalOf(token.stem) !== "ㄴ" && !KINDS.has(token.text) && !isVerbStem(token.text))) return null;
  if (ON_A_NOUN.test(token.josa) && twoNouns(token.stem)) return null;
  const form = formOf(token.text) ?? shownAsVerb(tokens, at);
  if (!form) return null;
  // 세게 잡아, 크게 싸웠어요: how, not an act of its own.
  if (/게$/.test(token.text) && (MANNER.has(form.stem) || /(?:심|강|약|친|편|급|이상|조용|천천|불편|당당|뻔뻔|멀쩡|깨끗|확실|분명|정확|과)하$/.test(form.stem)) && !AFTER_GE.test(next)) return null;
  // 가방하고 지갑을: "and", before another thing. 연락하고 찾아와요, 켜지는 것만 확인하고 돈을: the verb.
  if (form.hago && before?.role !== "object" && (tokens[at + 1]?.role === "object" || tokens[at + 1]?.role === "subject") && (THINGS_DONE.test(form.noun!) || !(namesDoing(form.noun!) || isVerbStem(form.stem)))) return null;
  if (form.stem === "들" && /^들(?:었|어(?:$|서|요|도|야|봐|봤|보|본|볼))/.test(token.text) && hears(tokens, at)) return { ...form, stem: "듣" };
  if (form.stem === "묻" && /^물(?:었|어(?:$|서|요|도|야))/.test(token.text) && bites(tokens, at)) return { ...form, stem: "물" };
  return form;
}
/** 개, 강아지, 뱀: what bites. */
const BITER = /^(?:[가-힣]*(?:강아지|고양이|돗개|들개|사냥개|유기견|맹견|대형견|소형견|애완견|반려견|뱀|모기|벌레|쥐)|개|벌|진드기)$/;
export const isBodyPart = (noun: string) => BODY_PARTS.has(noun);
const BODY_PARTS = new Set("머리 머리채 머리카락 멱살 뒤통수 이마 턱 등짝 얼굴 볼 뺨 코 입술 귀 귓불 목 목덜미 어깨 팔 팔뚝 팔꿈치 손 손목 손등 손가락 손바닥 가슴 배 등 옆구리 허리 엉덩이 다리 허벅지 무릎 종아리 정강이 발 발목 발등 발가락 발뒤꿈치 뒤꿈치".split(" "));
/** 치료비, 위약금, 음식값: what one pays for another. Not 이유 or 가격, which are asked. */
const PAID_FOR = /(?:비|값|위약금|위자료|벌금|과태료|범칙금|배상금|합의금|보증금|요금|돈|원|수수료|이자)$/;
/** 손등을 물었어요, 개가 물었어요, 치료비를 물어 줬어요: of 물다, where 이유를 물었어요, 왜냐고 물었어요 and 직원한테 물었어요 are of 묻다. */
function bites(tokens: Eojeol[], at: number): boolean {
  for (let k = at - 1; k >= 0 && at - k <= 6; k--) {
    const { text, josa, stem, role } = tokens[k];
    if (/(?:[다라냐자]고|는지|은지|ㄴ지|인지|건지|까)(?:는|도|만)?$/.test(text) || /^(?:에게|한테|께)$/.test(josa)) return false;
    if (BITER.test(stem) || (BODY_PARTS.has(stem) && role !== "subject")) return true;
    if (PAID_FOR.test(stem) && (role === "object" || /^(?:은|는|도|까지|만|)$/.test(josa))) return true;
    if (role === "object") return ROLE_NOUNS.has(stem) || /^(?:나|저|절|날|우리|저희|애|딸|아들)$/.test(stem) || !!meansSomeone(stem, true);
    if (pausesAfter(tokens, k)) return false;
  }
  return false;
}

/** 말, 욕, 소문, 답변: what one hears. */
const HEARD_THING = /(?:말|말씀|얘기|이야기|예기|소리|소릴|욕|욕설|폭언|막말|반말|꾸중|핀잔|답|답변|대답|진술|설명|이유|소식|소문|녹취|녹음|음성|음악|노래|수업|강의|목소리|한소리|패드립|하소연|통화|방송|뉴스|안내|사과|변명|험담|악담|덕담|칭찬|조언|충고|비난|비명|고함|의견|사연|사정|통보|지시|판결|주의|경고|협박|농담|해명|발언|이름|한마디|뒷담|원망|잔소리)$/;
/**
 * Whether 들었어요 is of 듣다 and not of 들다: 욕을 들었어요, 언니한테 들었어요, 때렸다고 들었어요 and 어제 처음 들었어요, but 칼을, 멍이, 마음에
 * and 집어 들었어요. What stands nearest before it tells, past how and when.
 */
function hears(tokens: Eojeol[], at: number): boolean {
  for (let k = at - 1; k >= 0 && at - k <= 5; k--) {
    const { text, josa, stem, role } = tokens[k];
    if (/(?:[다라냐자]고|는지|은지)(?:는|도|만|까지)?$/.test(text) || /^(?:에게|한테|께|에게서|한테서|로부터|으로부터|통해)$/.test(josa || text)) return true;
    if (HEARD_THING.test(stem) || KINDS.has(`${stem}+듣`) || (k === at - 1 && /^(?:전해|건너|주워|얻어|귀담아)$/.test(text))) return true;
    if (/^(?:편|손|고개|멍|짐|보험|잠|정신|마음|맘)$/.test(stem) || KINDS.has(`${stem}+들`)) return false;
    // 뒤에야, 신혼여행 중에: when.
    if (josa === "에" && /(?:뒤|후|전|중|때|날|밤|아침|낮|오전|오후|저녁|새벽|시|분|월|일|주|년|달|나중|이번|지난번)$/.test(stem)) continue;
    if (role === "object" || role === "subject" || josa === "에" || /[원개명]$/.test(stem) || /\d/.test(stem)) return role === "subject" && (ROLE_NOUNS.has(stem) || /^(?:모두|다들|전부|나|저|제|내|우리|저희)$/.test(stem) || !!meansSomeone(stem, false));
    // 집어 들었어요, 꺼내 들었어요; 올해 들어, 요즘 들어.
    if (k === at - 1 && ((endsOpenA(text) && !!formOf(text) && !formOf(text)!.copula) || /^(?:올해|요즘|최근|이번|금년|[가-힣]{0,2}월|해)$/.test(text) || /넘게$/.test(text))) return false;
    if (pausesAfter(tokens, k) || (k < at - 1 && !!formOf(text) && !isAdverbial(tokens, k))) return true;
  }
  return true;
}

/** 선물하고 편지를: nouns that are things as well as what one does. */
const THINGS_DONE = /^(?:선물|숙제|문자|카톡|빨래|밥|반찬|음식|게임|편지|메모|기록|사진|머리|옷|돈|커피|술|담배|약|글|노래|카드|현금|나무|불|도장|서류)$/;
const THING_BEFORE = /^(?:문|벽|발|손|돈|물|열|불|전화|톡|카톡|문자|화|욕|침|약|술|담배|글|댓글|사진)$/;
/** 땅 팖, 짐 쌈, 말 검: what one buys, sells, packs or opens. */
const THING_HAD = /^(?:땅|집|차|옷|밥|책|짐|상|말|눈|입|병|표|칼|방|빚|값)$/;
/** 문 잠금, 차 문 잠금: locked. Not 화면 잠금, 잠금 장치. */
const LOCKED = /^(?:문|방문|현관|현관문|대문|교문|정문|후문|창문|출입문|뒷문|앞문|차|방|화장실|서랍|금고|가게|사무실|교실|창고)$/;
/** 업무 보고, 상황 보고: a report. */
const REPORTED = /^(?:업무|결과|사건|상황|진행|주간|일일|월간|회의|서면|구두|경과|실적|경찰|중간|최종|사고|피해|현황)$/;
const MODIFIES = /^(?:그|이|저|그런|이런|저런|어떤|무슨|심한|큰|첫|부부|말|몸|집안)$|의$/;
/** 산 건데, 번 거예요, 뺀 적이: verbs of one syllable told of as done, before 거, 건 or 적. */
const PAST_OF_ONE: Record<string, string> = {
  덴: "데", 삔: "삐", 몬: "몰", 떤: "떨", 챈: "채", 튄: "튀", 샌: "새", 산: "사", 번: "벌", 연: "열", 건: "걸", 판: "팔", 푼: "풀", 뺀: "빼", 깬: "깨", 찬: "차", 탄: "타", 든: "들", 문: "물", 민: "밀", 짠: "짜", 싼: "싸", 쓴: "쓰", 뜬: "뜨", 뗀: "떼", 센: "세", 캔: "캐", 킨: "키", 뛴: "뛰", 진: "지", 잰: "재", 딴: "따", 꾼: "꾸", 낀: "끼", 맨: "매", 벤: "베", 은: "신", 쏜: "쏘", 운: "울", 친: "치", 턴: "털", 끈: "끄", 켠: "켜", 난: "나", 낸: "내", 튼: "틀", 잔: "자", 선: "서", 뀐: "뀌", 둔: "두", 댄: "대", 쥔: "쥐", 멘: "메", 핀: "피", 깐: "까"
};
/** 돈을 안 줄 거예요, 차를 팔 때, 집을 살 생각: verbs of one syllable in ㄹ that are nouns or numbers elsewhere, with the stems each may be of. */
const WILL_OF_ONE: Record<string, string> = {
  델: "데", 삘: "삐", 몰: "몰", 떨: "떨", 챌: "채", 튈: "튀", 샐: "새", 낄: "끼", 줄: "주", 살: "사살", 쓸: "쓰쓸", 팔: "팔파", 벌: "벌", 놀: "놀", 걸: "걸", 열: "열", 뺄: "빼", 칠: "치칠", 탈: "타", 쌀: "싸", 낼: "내", 볼: "보", 둘: "두", 질: "지", 찰: "차", 켤: "켜", 끌: "끌끄", 설: "서", 들: "들", 말: "말", 밀: "밀", 풀: "풀",
  물: "물", 울: "울", 달: "달", 댈: "대", 뗄: "떼", 깰: "깨", 캘: "캐", 셀: "세", 뛸: "뛰", 쥘: "쥐", 필: "피", 꿀: "꾸", 벨: "베", 쏠: "쏘", 잴: "재", 짤: "짜", 털: "털", 빌: "빌", 불: "불", 날: "나날", 굴: "굴", 돌: "돌", 알: "알", 맬: "매", 뜰: "뜨", 깔: "깔까", 딸: "따", 팰: "패",
};
const AFTER_WILL = /^(?:거(?:$|예|에|야|고|라|다|면|니|냐|지|란|였|죠|든|같|임)|겁|것|건(?:$|데|지|가)|걸(?:$|요)|때(?:$|마다|는|도|면|까지|부터|만|엔|에|쯤|가)|테(?:니|다|고|면|지|죠|냐)|뻔|수(?:$|가|는|도|밖)|줄(?:$|은|도|을)|리(?:가|는)|예정|작정|계획|생각|마음|맘(?:$|이|은|도)|의사(?:가|는|도)|의지|의향|기색|기미|낌새|능력|여력|형편)/;
/** The stem of a word that is a verb of one syllable in ㄹ before what follows it. Not 딸 거예요, 말 생각, 설 때, 열 때문에. */
function willDo(tokens: Eojeol[], at: number): string | undefined {
  const { text } = tokens[at], stems = WILL_OF_ONE[text], before = tokens[at - 1], next = tokens[at + 1]?.text ?? "";
  // Not 열 살 때부터, of how old one was.
  if (!stems || pausesAfter(tokens, at) || !AFTER_WILL.test(next) || /^때문/.test(next) || (before && (NUMBER_WORD.test(before.text) || /\d$/.test(before.text)))) return undefined;
  const taken = before && !pausesAfter(tokens, at - 1) ? [...stems].find((stem) => KINDS.has(`${before.stem}+${stem}`)) : undefined;
  if (taken) return taken;
  const free = before && !pausesAfter(tokens, at - 1) && (/^(?:을|를|에|에게|한테|에서|이|가|으로|로)$/.test(before.josa) || /^(?:안|못|꼭|다|또|더|잘|계속|혼자|먼저|바로|다시|절대|절대로|가만|그냥|직접|뭘|[그이저][거걸])$/.test(before.text));
  if (text === "살") return /^(?:을|를)$/.test(before?.josa ?? "") ? "사" : "살";
  if (text === "끌" && /^(?:불|전화|전화기|휴대폰|핸드폰|폰|컴퓨터|노트북|티비|텔레비전|에어컨|보일러|히터|전등|스위치|알람|라디오|촛불|가스|가스불|난로|엔진|시동|카메라|녹음기|마이크)$/.test(before?.stem ?? "")) return "끄";
  // 딸 거예요 is hers, 설 때 is at New Year's, 말 생각 of a word.
  if (!free && (/^[딸말물달꿀쌀설벌불풀돌굴알]$/.test(text) || /^(?:예정|작정|계획|생각|마음|맘|의|기|낌|능력|여력|형편)/.test(next))) return undefined;
  return stems[0];
}
/** 주무르 of 주무를: a word without what closes its last syllable. */
const unclosed = (word: string) => {
  const last = decompose(word.slice(-1));
  return last ? word.slice(0, -1) + compose(last.initial, last.vowel, "") : word;
};
/** 거예요, 건데, 것 같아요, 듯이: what no particle stands before, and an ending does. */
const THING = "거(?:$|예|에요|야|고|라|다|면|니|냐|지|란|였|죠|든|같|임)|겁니|것|게(?:$|요)|건(?:데|지|가)|걸요|듯(?:$|이|하|했|한|해)|대로$|만큼";
/** 던지는 척했어요, 옮기는 중이에요, 참은 적이, 물을 수가: what comes after 는, after 은 or ㄴ, and after 을 where that is an ending. */
const AFTER_NOW = new RegExp(`^(?:${THING}|건$|걸$|[척체](?:$|하|했|해|한|할|함|합|이|도|만)|줄(?:$|은|도|로)|바람에|동안|중(?:$|이[^염층]|인|임|에|입)|도중|사이(?:$|에)|순간|셈|편(?:이|인))`);
const AFTER_DONE = new RegExp(`^(?:${THING}|건$|걸$|[척체](?:$|하|했|해|한|할|함|합|이|도|만)|적(?:이|은|도)|셈|편(?:이|인))`);
const AFTER_TO_COME = new RegExp(`^(?:${THING}|때(?:$|마다|는|도|면|까지|부터|만|엔|에|쯤|가)|수(?:$|가|는|도|밖)|뻔|테(?:니|다|고|면|지|죠|냐)|텐데|생각|예정|작정|계획|정도|리가|곳(?:$|이|도)|만한)`);
/** 뒤에, 다음 날: what comes after an act, and after a noun too. */
const UPON_IT = /^(?:뒤|후|다음|이후|직후|지(?:$|는|도|가)|채)/;
/**
 * 받기로 했어요, 대고 있어요, 길을 물은 뒤에, 던지는 척했어요, 내 줬어요: the stem of a word that what follows it leaves to be a
 * verb, whatever noun, name or pronoun it is written like, or undefined.
 */
function ledByNext(tokens: Eojeol[], at: number): string | undefined {
  const { text } = tokens[at], next = tokens[at + 1]?.text ?? "", before = pausesAfter(tokens, at - 1) ? undefined : tokens[at - 1];
  if (!next || pausesAfter(tokens, at) || !/^[가-힣]+$/.test(text)) return undefined;
  const bare = (ending: number) => { const stem = text.slice(0, -ending); return stem && (KINDS.has(stem) || isVerbStem(stem)) ? dictionaryStem(stem) : undefined; };
  if (/기로$/.test(text) && (/^(?:하|되)$/.test(formOf(next)?.stem ?? "") || /^(?:약속|합의|결정|마음|정하|정했|정한|약정|계약|결심|맹세|협의|다짐|동의)/.test(next))) return bare(2);
  if (/[^라다냐자]고$/.test(text) && /^(?:있|계시|계셨|계세|싶|나서)/.test(next)) return bare(1);
  // Only what a verb takes stands before it: 돈을, 저한테, 안, 못.
  const takes = !!before && (before.role === "object" || /^(?:에게|한테|께)$/.test(before.josa) || /^(?:안|못)$/.test(before.text));
  const short = SHORT_A[text];
  // 이모가 꿔 간 돈: 꿔 is a form of nothing else.
  if (short && (takes || text === "꿔") && helps(next) && !/^(?:나|서)$/.test(text) && !(text === "세" && /^(?:대|가지)/.test(next))) return short;
  if (text === "나서" && /^(?:주(?:세|시|셨|고|지|면|기|려|라|는|던)|줘|줬|준$|줄$|줌$|달라|달래|봐|봤|보[지려])/.test(next)) return "나서";
  if (text.length < 2) return undefined;
  const after = tokens[at + 2]?.text ?? "";
  const led = /는$/.test(text) ? AFTER_NOW.test(next)
    // 주무를 때, 거들 거예요. Not 나를 생각해서.
    : finalOf(text) === "ㄹ" && !/[을를]$/.test(text) ? AFTER_TO_COME.test(next) && (KINDS.has(text) || KINDS.has(unclosed(text)))
    : /을$/.test(text) || /[가-힣]{2}를$/.test(text) ? AFTER_TO_COME.test(next) || (/^줄(?:$|은|도|로)/.test(next) && /^(?:알|모르|몰)/.test(after))
    // 편지를 부친 것 같아요: not 부친, one's father.
    : (/은$/.test(text) || (takes && finalOf(text) === "ㄴ")) && ((AFTER_DONE.test(next) && !(next === "적은" && !/^(?:있|없|많|한|단|아직|거의|전혀|별로)/.test(after))) || (takes && UPON_IT.test(next)));
  if (!led) return undefined;
  const read = formOf(text), found = read && !read.copula && !read.noun ? null : stemAmong(text, isKnownVerb);
  return found ? settled(text, { stem: found.stem })?.stem : read && !read.copula ? read.stem : undefined;
}
/** 을, 가, 에서, 부터: particles that go on a noun, where the few endings written like them are not in question. */
const ON_A_NOUN = /^(?:을|를|이|가|은|는|도|만|에|에서|에게|한테|의|로|으로|과|와|부터|까지|처럼|보다|라고|)$/;
/**
 * 사진유포를, 대질조사, 우리은행이: two nouns written as one, which no list has as a word. The lattice finds no reading of it, and the
 * second is no form of a verb, as it is in 전화해서, 항의하자 and 입사하여.
 */
function twoNouns(word: string): boolean {
  if (word.length < 4 || word.length > 6 || headOf(Array.from(word))?.kind !== "u" || /(?:하시|하였|하여|되어|기)$/.test(word)) return false;
  for (let at = 2; at <= word.length - 2; at++) if (isListedNoun(word.slice(0, at)) && isListedNoun(word.slice(at)) && !formOf(word.slice(at))) return true;
  return false;
}
/** 친정에 못 가게 했어요, 집에 가게 해 달라고: not the shop. */
function letsGo(tokens: Eojeol[], at: number) {
  const before = tokens[at - 1], next = tokens[at + 1]?.text;
  return tokens[at].text === "가게" && !!next && (/^(?:못|안|빨리|일찍|혼자|먼저|같이)$/.test(before?.text ?? "") || (/^(?:에|로|으로|한테|에게)$/.test(before?.josa ?? "") && AFTER_GE.test(next)));
}
/**
 * 남편이 진 빚, 보험을 든 사람, 제가 산 옷을 언니가: whether a word of one syllable that is a noun elsewhere tells which one the
 * next word means. The two go together, or two people in a row would be who it is about.
 */
function tellsWhichOne(tokens: Eojeol[], at: number, stem: string, someone: (at: number) => boolean): boolean {
  const { text, josa } = tokens[at], before = tokens[at - 1], next = tokens[at + 1];
  if (josa || !before || !next || pausesAfter(tokens, at - 1) || pausesAfter(tokens, at) || NUMBER_WORD.test(before.text) || NUMBER_WORD.test(next.text)) return false;
  if (!/^(?:이|가|께서|을|를|에|에게|한테|에서|으로|로)$/.test(before.josa)) return false;
  if (KINDS.has(`${next.stem}+${stem}`)) return true;
  // 돈을 번 사람, 문을 연 이모가: after what the verb takes. Not 담배를 문 앞에서.
  if (/^(?:을|를)$/.test(before.josa) && (someone(at + 1) || /^(?:사람|애|아이|놈|분|쪽|측)$/.test(next.stem))) return true;
  if (!someone(at - 1) || !/^(?:이|가|께서)$/.test(before.josa) || someone(at + 1) || (text === "문" && !next.josa)) return false;
  for (let k = at + 2; k < tokens.length && k <= at + 6; k++) {
    if (someone(k) && /^(?:이|가|께서|은|는|도)$/.test(tokens[k].josa)) return !!next.josa || k > at + 2;
    if (!someone(k) && formOf(tokens[k].text)) return false;
  }
  return false;
}
/** 세게, 크게, 늦게: the stems of adjectives whose 게 form says how something was done. */
const MANNER = new Set("세 크 작 늦 빠르 짧 길 높 낮 많 적 좋 나쁘 예쁘 무겁 가볍 무섭 어렵 쉽 가깝 멀 깊 얇 두껍 차갑 뜨겁 시끄럽 갑작스럽 자연스럽 억지스럽 이렇 그렇 저렇 어떻 똑같 싸 비싸 곱 거칠 사납 매섭 부드럽 더럽 밝 어둡 춥 덥 덜 새롭 넘 자세하 몰래 엄하 험하 친절하".split(" "));
/** 있어요, 싶어요, 나서, 보니까: what follows a verb in 고 without telling an act of its own. */
const AFTER_GO = /^(?:있|계시|계셨|계세|싶|나서|나니|나면|나자|난$|났|말(?:았|겠|게|거|지|고$|어|면)|보니|보면|보니까|봤더니|앉아|앉았|자빠|지내|지냈|지낸|다니|다녀|다녔|다닌|간$|가버|가 버)/;
/** 데리고 갔어요, 들고 왔어요: taking someone or something along is one act with the going. */
const ALONG = /^(?:데리|모시|가지|들|끌|안|업|싣|메|쥐|끼|챙기)고$|^데려|^모셔|^끌고$/;
const GOING = /^(?:가|갔|간|갈|감|오|와|왔|온|올|나가|나갔|나왔|나와|다니|다녀|다녔|들어|도망|튀|튄)/;
const AFTER_GE = /^(?:하|해|했|한|할|함|합|되|돼|됐|된|될|됨|됩|만들|만든|만듦|생기|생겼|생긴|굴|군|놔두|놔뒀|두|뒀)/;
/** 또, 계속, 좀, 안: what may stand between a verb and its auxiliary, or a quotation and its saying. */
const BETWEEN = /^(?:또|계속|좀|안|못|자꾸|막|더|다|잘|바로|먼저|직접|그냥|맨날|매번|매일|항상|늘|이제|다시|결국|도|만|진짜|정말|너무|아주|절대|아예|한|몇|두)$/;
/** 한 번도, 단 한 차례도, 지금까지, 수십: how often one has done something, between 적이 and 있다 or 없다. */
const HOW_OFTEN = /^(?:단|딱|겨우|한두|두세|서너|세|네|다섯|여러|수십|수백|수차|몇십|몇백|전혀|별로|거의|아직|아직도|아직까지|지금까지|지금껏|그동안|여태|여태껏|이제까지|그전에|전에|번도|번이나|번은|번쯤|차례도|차례나|순간도|적도|꽤)$/;
/** 갈 수가 없다, 한 적이 있다, 올 것 같다, 죽을 뻔했다: a noun that says more of the verb before it, and the verb it goes with. */
const SAYS_MORE: Array<[RegExp, RegExp]> = [
  [/^수(?:가|는|도|밖에|조차)?$/, /^(?:있|없)/],
  [/^(?:적|바|사실|일)(?:이|은|도|만)?$/, /^(?:있|없|많|(?:번|차례|회)(?:이에|이었|이고|이야|이지|이다|이라|이며|이니|이나 되|인데|인가|임|입))/],
  // 때린 것 같아요, 협박한 건 아니에요, 때린 건 맞아요, 빌린 건 사실이에요.
  // Not 때린 건 같은 반 박지훈이에요.
  [/^(?:것|거|게|건)(?:만|도|은|는|이)?$/, /^(?:같(?!은$)|아(?:니|닌|님|닙|닐|냐|녜|녔)|맞(?:[아는습지으고다음네더]|았)|사실(?:이|입|인))/],
  [/^(?:듯|만|뻔|척|체|둥|양)$/, /^(?:하|해|했|한|할|함|합|싶)/],
  // 때리는 시늉을 했어요, 우는 흉내를 냈어요.
  [/^(?:시늉|흉내|척|체)(?:을|를|도|만)?$/, /^(?:하|해|했|한|할|함|합|내|냈|낸|낼|냄)/],
  [/^(?:리|턱|길|방법|엄두|도리)(?:가|도|이)?$/, /^(?:없|있)/],
  [/^(?:생각|예정|계획|작정)(?:이|은|도)?$/, /^(?:있|없|이|아니|아닌|아님|아닙)/],
  // 갚을 마음이 없대요, 사과할 기색도 없어요, 갚을 생각을 안 해요: what one means, or does not mean, to do.
  [/^(?:마음|맘|의사|의지|의향|뜻|기색|기미|낌새|능력|여력|형편)(?:이|가|은|는|도|조차)?$/, /^(?:있|없|(?:아니|안) ?(?:되|돼))/],
  [/^(?:생각|엄두)(?:을|를|은|도|조차)?$/, /^(?:하(?!나|루|지만)|해|했|한(?!테|번)|할|함|합|내(?!일|가|게)|냈|낸|낼|못)/],
  [/^(?:정도|지경)(?:이|로)?$/, /^(?:이|였)/],
];
/**
 * 한두 번이 아니에요, 셀 수도 없어요, 벌써 세 번째예요, 이번이 처음이 아니에요: how often, said after 때린 게 or 때린 적이. Where it
 * ends, counted from the token after 게 or 적이, or -1 when what follows says something else.
 */
const COUNTS = /^(?:(?:한두|여러|두세|두|세|네|몇|수십|수백)?(?:번|차례|회)(?:이|은|도|만)?|처음(?:이|은)?|셀|헤아릴|수도|수없이|(?:하루)?이틀(?:이)?|하루)$/;
const COUNT_ENDS = /^(?:(?:한두|여러|두세|두|세|네|몇|수십|수백)?(?:번|차례|회)(?:이에|이었|이고|이야|이지|이다|이라|이며|이니|이나|인데|인지|인가|임|입)|번째|처음(?:이에|이었|이고|이야|이지|이다|이라|인데|임|입)|부지기수|다반사|예사|일상(?:이|입|임))/;
const COUNT_GOES_ON = /^(?:벌써|이번|이번이|이번만|올해만|오늘만|최소|적어도|수|수가|수는|수조차|없이|없을|만큼|정도로|무려|총|합쳐서?|말도|못하게|최근에만|이번달에만)$/;
function countedTo(tokens: Eojeol[], at: number) {
  let counts = false;
  for (let k = at; k < tokens.length && k < at + 7; k++) {
    const { text } = tokens[k];
    if (COUNT_ENDS.test(text)) return k;
    if (counts && /^(?:아니(?!라고|냐|니)|아닌|아님|아닙|없(?!이|을)|많|돼|되|넘)/.test(text)) return k;
    if (COUNTS.test(text)) counts = true;
    else if (!COUNT_GOES_ON.test(text) && !BETWEEN.test(text) && !HOW_OFTEN.test(text) && !NUMBER_WORD.test(text)) return -1;
  }
  return -1;
}
/** 한두 번이 아니에요, 셀 수 없이 많아요: what denies nothing, only says that it was often. */
export const COUNTLESS = /(?:번|차례|회|처음|하루|이틀)(?:이|은)?\s*아(?:니|닌|님|닙)\S*|(?:셀|헤아릴)\s*수\S*\s*없\S*|수도?\s*없이/g;
/** 거예요, 것 같아요, 건데, 뻔했어요, 척해요, 듯해요, 중이에요: such a noun and its verb written together. */
const MORE_JOINED =
  /^(?:거(?:예요|에요|야|죠|지|라|래|라서|라고|든|든요|니|냐|느냐|면|던데|더라|잖아|잖아요|였|였어요|였는데|같|고|구)|것(?:이|입|같)|건(?:데|가|지|가요|데요)|겁니다|듯(?:하|해|했|한|싶)|만(?:하|해|했|한)|뻔(?:하|해|했|한)|척(?:하|해|했|한|함)|체(?:하|해|했|한)|셈(?:이|입)|편(?:이|입)|모양(?:이|입)|중(?:이|인|입|임)|참(?:이|인)|터(?:라|인|이)|텐데|테니|(?:예정|생각|계획|작정)(?:이|인|입|임)|정도(?:예|였|로)|지경(?:이|입)|뿐(?:이|입|임|인))/;
/** 했어요, 말했어요, 협박했어요, 우겨요, 연락이 왔어요: the stems that say what a quotation says. */
const SAYING = new Set(
  (
    "하 그러 그렇 이러 이렇 말하 얘기하 이야기하 말씀하 말씀드리 묻 물어보 대답하 답하 소리치 소리지르 외치 우기 협박하 위협하 요구하 요청하 부탁하 통보하 전하 주장하 욕하 따지 화내 난리치 떼쓰 듣 들 생각하 느끼 적 쓰 보내 올리 " +
    "약속하 시키 명령하 지시하 설득하 재촉하 독촉하 조르 졸르 알리 연락하 전화하 문자하 카톡하 답장하 답하 오 되 퍼뜨리 퍼트리 소문내 거짓말하 핑계대 변명하 사과하 몰아붙이 몰아가 몰 비난하 놀리 비웃 믿 싶 울 빌 윽박지르 으르 다그치 닦달하 " +
    "겁주 겁박하 경고하 고집하 고집부리 설명하 안내하 답변하 제안하 권하 권유하 추궁하 항의하 신고하 고소하 고발하 제보하 호소하 애원하 사정하 밝히 인정하 부인하 해명하 진술하 증언하 착각하 오해하 의심하 후회하 걱정하 기대하 결심하 다짐하 마음먹 판단하 확인하 빈정대 비꼬 투덜대 " +
    "투덜거리 불평하 중얼거리 속이 꾸짖 혼내 타이르 달래 꼬드기 꼬시 유혹하 이르 일러바치 고자질하 떠벌리 떠들 지껄이 내뱉 붙이 남기 부르 여기 치 잡아떼 발뺌하 둘러대 얼버무리 " +
    "지칭하 칭하 언급하 발언하 발표하 고지하 통지하 회신하 선고하 진단하 확약하 장담하 단언하 선언하 실토하 시인하 자백하 토로하 하소연하 반박하 대꾸하 되묻 되받아치 받아치 쏘아붙이 몰아세우 " +
    "호통치 고함치 큰소리치 악쓰 비꼬 비아냥거리 비아냥대 빈정거리 빈정대 조롱하 헐뜯 수군거리 속삭이 농담하 조언하 귀띔하 털어놓 캐묻 여쭙 여쭈 나무라 혼내 꾀 부추기 말리 감싸 버티 매달리 강요하 청구하 반려하 거절하 되풀이하 변소하 문의하"
  ).split(" "),
);
/** 소리를 지르다, 연락이 오다, 난리를 치다, 문자를 보내다: the noun of the saying and its verb. */
const SAYING_NOUN = /^(?:소리|고함|큰소리|난리|화|욕|욕설|문자|카톡|톡|연락|전화|메시지|메세지|디엠|답장|답|말|얘기|이야기|협박|독촉|통보|댓글|글|편지|쪽지|메일|떼|억지|거짓말|핑계|변명|으름장|엄포|생각|기분|느낌|소문|약속|부탁|대답|주장|폭언|막말|면박|핀잔|호통|잔소리|험담|비난|조롱|경고|통지|회신|답변|해명|반박|항의|요구|요청|지시|제안|각서|민원|신고|고소장|진정서|신고서|시치미|겁|엄살|비명|불평|농담|조언|귀띔)(?:이|가|을|를|도|만|까지)?$/;
const SAYING_NOUN_VERB = /^(?:넣|접수하|접수했|제출하|제출했|퍼부|퍼붓|퍼봤|늘어놓|늘어놨|떼|뗐|뗀|지르|질러|질렀|지른|치|쳐|쳤|오|와|왔|온|보내|보냈|보낸|내|냈|부리|부려|부렸|하|해|했|한|남기|남겼|달|달았|올리|올렸|쓰|썼|놓|놨|들|들었|나|났|돌|돌았|대|댔|받|받았|퍼지|퍼졌|드|주|줬|되|됐|날리|날렸|걸|걸었)/;

export type Span = { start: number; end: number };
/** A predicate of a sentence: the tokens it is written in and how it goes on. */
export type Predicate = {
  /** The token of the verb itself (때리 in 때리고 있어요, 하 in 신고를 했어요). */
  verb: number;
  form: Form;
  /** The first and the last token of the whole predicate, with what denies it and the auxiliaries after it. */
  first: number;
  last: number;
  link: Link;
  /** What it says is what someone said (죽이겠다고 했어요): the token the quotation ends on. */
  quote?: number;
  /** "…"고 협박했다고 진술함: the words a statement quotes someone else for, by their first and last token. */
  words?: { from: number; to: number };
  /** 때린 (걸), 빌려준 (돈), 오기 (전에): inside another clause, not an act the sentence tells by itself. */
  inner?: true;
};

/** Whether something parts a token from the next one: a comma, a dash, two spaces. */
export const pausesAfter = (tokens: Eojeol[], at: number) => !!tokens[at] && !!tokens[at + 1] && tokens[at + 1].start - tokens[at].end > 1;
/** 밀어, 걸어, 감싸, 집어: the first of two verbs that tell one act. */
/** 손님, 보호자, 어르신: whoever comes in; 간호사, 직원, 야간조 선생님, 최유나 간호사: whoever works there. */
/** 담당, 상담, 응대: what a post is for (환자 담당 간호사, 손님 응대 직원), and no two people. */
const POST_FOR = /^(?:담당|상담|응대|안내|이송|관리|전담|민원|병동|매장|외래|접수|수납|전화|방문|안전|현장|간호|돌봄|서비스|지원|보호)$/;
const COMES_BY = /^(?:손님|고객|고객님|보호자|환자|어르신|민원인|승객|취객|입주민|방문객|학부모|투숙객)$/, WORKS_THERE = /^(?:[가-힣0-9]{1,5} )?(?:간호사|간호조무사|직원|요양보호사|간병인|간병사|아르바이트생|알바|알바생|점원|점장|점장님|매니저|상담원|상담사|경비원|경비반장|경비반장님|조리원|조리사|영양사|선생님|의사|실장|실장님|팀장|팀장님|캐셔|안내원|승무원|기사님)$/;
/** 때리다, 밀치다, 협박하다: done to someone, who is what 을 or 를 stands on. */
const ONLY_TO_SOMEONE = /^(?:때리|패|밀치|꼬집|폭행하|구타하|협박하|위협하|괴롭히|놀리|비웃|조롱하|모욕하|깔보|따돌리|때려눕히|두들겨패|욕하)$/;
/** 따귀, 싸대기, 주먹; 하루, 사흘, 시간: where or how one is struck, and for how long. */
const STRUCK_ON_ONE = /(?:따귀|싸대기|귀싸대기|꿀밤|주먹|손바닥|종아리|정강이|얼굴|머리|몸|온몸|전신|급소|명치|아랫배|뒷목|뒤통수|안면|하루|이틀|사흘|나흘|며칠|종일|한참|한동안|밤새|내내|동안|시간|[분일주달년]|번|차례|방|대|말투|외모|이름|별명|목소리|옷|옷차림|안경|가방|모자)$/;
const SERIAL = /^(?:두들겨|두드려|얻어|쥐어|물어|깔아|밀어|걸어|감싸|집어|잡아|붙잡아|쫓아|따라|때려|찢어|뜯어|들어|끌어|몰아|훔쳐|뺏어|빼앗아|부숴|꺾어|걷어|껴|끼워|내려|올려|옮겨|갈아|털어|긁어|후려|받아|불러|억눌러|눌러|바꿔|떠|들이|내|짓|파|둘러|전해|맞받아|되받아)$/;

/** The predicates of a sentence in the order they stand, those inside another clause marked `inner`. */
/**
 * 죽일 of "너 죽일 거야"라고, 때려 of “때려 줄까?”라고, 맞고 of "맞고 싶어?"라고: where the last thing someone said begins, when more words tell it than the
 * one that ends them.
 */
function leadsUp(tokens: Eojeol[], open: number, shut: number): number {
  let from = shut;
  while (from > open && !pausesAfter(tokens, from - 1)) {
    const { text } = tokens[from], before = tokens[from - 1];
    const goesOn = /^(?:거|것|꺼|겁)/.test(text) ? finalOf(before.text) === "ㄹ" || /(?:는|던)$/.test(before.text) || finalOf(before.text) === "ㄴ"
      : /^싶/.test(text) ? /고$/.test(before.text) : /^(?:않|말라|못하|못한|못했)/.test(text) ? /지$/.test(before.text) : helps(text) && /(?:[아어여해려겨켜쳐와워줘져춰내대셔려러]|고|지|게)$/.test(before.text);
    if (!goesOn || before.josa || !formOf(before.text)) break;
    from--;
  }
  return from;
}
export function predicatesOf(tokens: Eojeol[], someone: (at: number) => boolean = () => false, namedAt: (at: number) => string | undefined = () => undefined): Predicate[] {
  const found: Predicate[] = [];
  const text = (at: number) => tokens[at]?.text;
  const link = (at: number, form: Form) => linkOf(tokens[at].text, form, text(at + 1));
  const isCount = (at: number) => countsAt(tokens, at);
  /** 던졌고, 말리던: a comma or a longer gap, over which no auxiliary goes with its verb. */
  const pauses = (at: number) => pausesAfter(tokens, at);
  // “너 죽는다”라고, "나가" 하고: what is said inside quotation marks is not told by the one who writes.
  let open = -1, serial = -1;
  for (let at = 0; at < tokens.length; at++) {
    if (tokens[at].opensQuote && tokens.slice(at).some((t) => t.closesQuote)) open = open < 0 ? at : open;
    // 저번에 말한 염 과장 있잖아, 앞에서 얘기했던 분이: as told before, and nothing anyone does.
    if (/^(?:말한|말했던|말하던|얘기한|얘기했던|얘기하던|이야기한|이야기했던|언급한|언급했던|적은|적었던|썼던)$/.test(tokens[at].text) && /^(?:저번에|전번에|지난번에|전에|아까|앞에서|앞서|앞에|위에서|위에|방금|내가|제가)$/.test(text(at - 1) ?? "") && someone(at + 1)) continue;
    const inside = open >= 0;
    // '박지훈'한테 욕을 했어요, '초코문어'가 저를: a name in quotation marks, and nothing anyone said.
    if (inside && tokens[at].closesQuote && at - open <= 2 && !/[다라자냐까요죠지네]$/.test(tokens[at].stem) && (/^(?:이|가|을|를|은|는|의|도|와|과|랑|이랑|한테|에게|께|더러|한테서|에게서|로부터|으로부터)$/.test(tokens[at].josa) || (!tokens[at].josa && /^(?:님|씨)(?:이|가|을|를|은|는|의|도|과|와|이랑|랑|한테|에게|에게서|한테서|께서|께)?$/.test(text(at + 1) ?? "")))) { open = -1; continue; }
    const shut = inside ? tokens.findIndex((t, k) => k >= at && !!t.closesQuote) : -1, leads = inside && shut > at && !!tokens[shut].told && at === leadsUp(tokens, open, shut);
    const closes = inside && !!tokens[at].closesQuote;
    if (inside && !closes && !leads) continue;
    // 코치가 겨루기 시간에 하윤이 배를 걷어찼어요: when it was, and nothing 코치 did, where whoever comes next is only whose it was.
    if (isSetTime(text(at)!, text(at + 1)) && tokens.some((t, k) => k > at + 1 && k <= at + 4 && t.josa === "이" && isBodyPart(tokens[k + 1]?.stem ?? "") && /^[을를]$/.test(tokens[k + 1].josa))) continue;
    if (closes || leads) open = -1;
    // 때린 건 김민수거든요: whoever the copula names, however it goes on.
    // Not 염색하던 어머님은 예쁘다고 거들어 주심, whose 주심 is 주다.
    const name = text(at) === "주심" && /[아어해여려와워줘춰켜라러져겨녀셔봐내돼써쳐펴]$/.test(text(at - 1) ?? "") ? undefined : namedAt(at);
    let form: Form | null = name ? { stem: "이", copula: true, noun: name } : predicateAt(tokens, at, someone);
    // 주지 않았어요, 가지도 못했어요, 내지 말라고: a verb before its negation, whatever noun is written the same.
    if (!form && /지(?:를|는|도|가|조차)?$/.test(text(at)!) && /^(?:않|아니하|못(?:했|하|해|합|한|할|함)|말|마(?:세|시|라|요?$))/.test(text(at + 1) ?? "")) {
      const stem = text(at)!.replace(/지(?:를|는|도|가|조차)?$/, "");
      if (stem && isVerbStem(stem)) form = { stem };
    }
    // 찢기 시작했어요, 던지기도 했어요, 조르기까지 해요: the verb before 기, and no 찢기다. Not 자기 하는 일, 내기 했어요.
    const doing = /^(.{1,4})기(?:도|까지|까지도|는|만|조차|마저|라도)?$/.exec(text(at)!)?.[1], after = text(at + 1) ?? "";
    if (doing && (!form || form.stem === `${doing}기` || !!form.noun) && !/^(?:자기|내기|세기|이야기|얘기)$/.test(`${doing}기`) && (/^(?:시작|바빴|바쁘|바빠|일쑤)/.test(after) || (/^(?:하|했|해|함|한|합|할)/.test(after) && !/^(?:하나|하루|하지만|하필|한테|한번|한참|한동안|해마다|해당)/.test(after) && (text(at)!.length > doing.length + 1 || doing.length > 1))) && (KINDS.has(doing) || isVerbStem(doing)))
      form = { stem: dictionaryStem(doing) };
    // 밀치진 않았어요, 갚진 못했어요: 지는 written short.
    if (!form && /[가-힣]진$/.test(text(at)!) && !tokens[at].josa && /^(?:않|못(?:했|하|해|합|한|할|함))/.test(text(at + 1) ?? "")) form = formOf(text(at)!.slice(0, -1) + "지");
    // 밀어 넘어뜨렸어요, 감싸 안았어요, 문을 걸어 잠갔어요: two verbs that tell one act; the second says what it was.
    if (form && !pauses(at) && SERIAL.test(text(at)!) && text(at + 1) && !AUXILIARY.test(text(at + 1)!)) {
      const second = formOf(text(at + 1)!);
      if (second && !second.copula && !second.noun) {
        // 머리를 쥐어 뜯었어요, 소매를 물어 뜯었어요: and both, where they are one word for harm and the second is none.
        const whole = text(at)! + second.stem;
        at++;
        form = sortOf(whole, []) === "violence" && sortOf(second.stem, []) !== "violence" ? { ...second, stem: whole } : second;
        serial = at;
      }
    }
    // 잠을 잘 수가 없어요: before 수, a word in ㄹ is a verb, whatever else it is.
    if (!form && /^수(?:가|는|도|밖에)?$/.test(text(at + 1) ?? "") && finalOf(tokens[at].text) === "ㄹ" && !AT_A_LOSS(tokens, at)) form = { stem: stemAmong(tokens[at].text, isKnownVerb)?.stem ?? tokens[at].text };
    if (closes && !form) form = { stem: "" };
    // 나한테 욕설. "…"라며 협박. 또 고함: a noun that names what was done, at the end of a note.
    const done = at === tokens.length - 1 && at > 0 && !tokens[at].josa ? DONE_IN_A_WORD[text(at)!] : undefined;
    if (done && !closes) form = done;
    // 시술은 원장이 아니라 상담실장이 했습니다, 해고가 아니라 권고사직이었다고: who or what it was not is no act of its own.
    // 나 참, 참 나: only said in passing, and no one kicks anything.
    if (text(at) === "참" && (/^(?:나|내|저)$/.test(text(at - 1) ?? "") || /^(?:나|내)$/.test(text(at + 1) ?? ""))) continue;
    if (form && /^아니(?:라|고)$/.test(text(at)!) && text(at + 1) && !(at > 0 && /^(?:것이|게|건)$/.test(text(at - 1)!))) continue;
    // 등산 모임. 주간 모임: a noun, and no 이다.
    if (form?.copula && /임$/.test(text(at)!) && !name && isListedNoun(text(at)!)) form = null;
    // 스물한 번도 안 했어요: how many.
    if (form && isCount(at)) form = null;
    // 컵을 던졌어요. 고모부가요: who it was, said after it, and going nowhere.
    if (form && tokens.length === 1 && someone(at) && /[가이은는을를도](?:요|여)?[^가-힣]*$/.test(text(at)!) && !form.copula) form = null;
    // 십장이라고 불리는 분이 새로 왔습니다: only what they are called.
    if (/이?라고$/.test(text(at)!) && /^(?:불리는|불리던|불린|부르는|부르던|하는)$/.test(text(at + 1) ?? "") && someone(at + 2)) { at++; continue; }
    if (!form) continue;
    // "사진을 다 뿌린다"는 말을 들었어요: words that a noun holds, whatever marks are around them.
    const held = closes && /[다라냐자]는$/.test(text(at)!) && HOLDS_WORDS.test(tokens[at + 1]?.stem ?? "");
    let verb = at, act: Form | null = null, words: { from: number; to: number } | undefined;
    let last = at, how: Link = held ? "noun" : closes ? "quote" : link(at, form), quote: number | undefined;
    if (how === "final" && /[ㅁ]/.test(finalOf(text(at)!)) && !endsNote(tokens, at) && isDictionaryWord(text(at)!)) continue;
    // “나가” 하고 소리쳤어요, “죽을래” 라고 했어요: 하고 or 라고 written apart after the closing mark.
    if (closes && /^(?:하고|라고|이라고|라며|라면서|하며|하면서)$/.test(text(at + 1) ?? "")) last = at + 1;
    for (let guard = 0; guard < 8; guard++) {
      let next = last + 1;
      // "야 이년아" 하셨어요: past the closing mark.
      if (pauses(last) && !(closes && last === at && saysSo(text(next) ?? ""))) break;
      while (next < tokens.length - 1 && next - last <= 2 && BETWEEN.test(text(next)!) && !(text(next) === "한" && /려[고구]$/.test(text(last)!))) next++;
      const word = text(next);
      // 때리기는커녕 안아 줬어요, 사과하기는커녕 욕을 했어요: what was not done, and then what was.
      if (/기(?:는|은)?커녕$/.test(text(last)!)) break;
      // 애들이 뛴다고 저한테 한 번만 더 그러면: nor is 한 of what is said. Not 때리려고 한 건 아니에요.
      if (!word || (isCount(next) && !(word === "한" && /려[고구]$/.test(text(last)!) && /^(?:건|게|거|것|적|일)/.test(text(next + 1) ?? "")))) break;
      const here = text(last)!;
      const then = formOf(word);
      const goesOn =
        (/[려러어아]$/.test(here) && /^(?:느려|게을러|불어|물러|썩어|닳아|좁아|속아)$/.test(here) && /^(?:터졌|터진|터지|터질|빠졌|빠진|빠지)/.test(word)) ||
        (how === "bridge" && (helps(word) || word === "한" || (DENYING.test(word) && !/^못(?:이|을|에|은)$/.test(word)) || (/야(?:만)?$/.test(here) && /^(?:하|했|해|한|할|되|됐|돼|된|될|겠|지)/.test(word)))) ||
        (how === "and" && /고(?:는|도|만)?$/.test(here) && ((/^말$/.test(word) && AFTER_WILL.test(text(next + 1) ?? "")) || (AFTER_GO.test(word) && !(word === "난" && !/^(?:뒤|후|다음|이후|직후|지)/.test(text(next + 1) ?? "뒤"))) || (/^참고/.test(here) && /^(?:살|산|넘|견디|견뎠)/.test(word)) || (ALONG.test(here) && !/^가지고/.test(here) && GOING.test(word)))) ||
        (how === "to" && /게$/.test(here) && AFTER_GE.test(word)) ||
        (how === "to" && /려(?:고|구)$/.test(here) && /^(?:하|했|해|한|함|할|들|드|그러|그랬)/.test(word)) ||
        (how === "to" && /러$/.test(here) && GOING.test(word)) ||
        (how === "if" && /면$/.test(here) && /^(?:되|돼|됐|된|좋겠|안돼|안되|어떡|싶)/.test(word)) ||
        (how === "nominal" && /^(?:시작|싫|힘들|힘든|어렵|어려|바라|바랍|원하|원합|하|했|해|한|일쑤|쉽|쉬)/.test(word)) ||
        (how === "noun" && !(/이$/.test(word) && /^(?:있|없|아니|아닌|아닐|아님|아닙|맞[아는습지])/.test(text(next + 1) ?? "")) && (MORE_JOINED.test(word) || (/^(?:중|듯|생각|예정|계획|작정|참|판|셈)$/.test(word) && !text(next + 1)))) ||
        (/까$/.test(here) && /^(?:생각|고민|걱정)(?:$|중|이|하|했|해)/.test(word)) ||
        // 때리기라도 하면, 욕하기라도 할까 봐.
        (/기라도$/.test(here) && /^(?:하|했|할|해|한)/.test(word)) ||
        // 때리곤 했어요, 욕하고는 했어요: what one used to do.
        (/(?:곤|고는)$/.test(here) && /^(?:하|했|해|한|함|합)/.test(word) && !/^(?:하나|하루|하지만|한테|한번|한참)/.test(word)) ||
        // Not 집에 가다가 보안요원에게 전화를 걸어.
        (/(?:나|가|까)$/.test(here) && (/^(?:봐|봤|싶)/.test(word) || word === "보다" || (/^보/.test(word) && then?.stem === "보")));
      if (goesOn) {
        const wonders = /까$/.test(here) && /^(?:봐|봐서|봐서요)$/.test(word);
        last = next;
        how = wonders ? "so" : linkOf(word, then ?? form, text(last + 1));
        continue;
      }
      // 때렸단 말이에요, 안 줬단 말이야: told as it is, with some weight.
      if (/[가-힣]단$/.test(here) && how !== "final" && next === last + 1 && /^말(?:이에요|이야|이여|이예요|입니다|이죠|이지요?|인데요?|임|이다|이거든요?)[^가-힣]*$/.test(word)) {
        last = next;
        how = linkOf(word, { stem: "이", copula: true }, text(last + 1));
        continue;
      }
      // 약속을 어겼기 때문에, 늦었기 때문이라고: a clause of its own that tells why.
      if (how === "nominal" && /기$/.test(here) && /^때문(?:에|에도|인지)?$|^때문이/.test(word)) {
        last = next;
        how = /^때문이/.test(word) ? linkOf(word, { stem: "이", copula: true }, text(last + 1)) : "so";
        continue;
      }
      // 이자만 주었을 뿐 원금은, 말할 뿐이고: only that, against what comes after it.
      if (how === "noun" && /^뿐(?:$|만|이고|이며|이지|인데|이나)/.test(word) && finalOf(here) === "ㄹ" && text(next + 1)) {
        last = next;
        how = "but";
        break;
      }
      // 말 못 하겠다. 오빠가 내 뺨을 때렸다는 걸: said after the sentence it is of, as what was done.
      if (how === "noun" && next === tokens.length - 1 && tokens.length > 2 && /^(?:걸|것을|거|거를|거요|사실|사실을)[^가-힣]*$/.test(word) && new RegExp(`[${PAST}]다는$`).test(here)) {
        last = next;
        how = "final";
        break;
      }
      // 때린 게 한두 번이 아니에요, 때린 적이 셀 수도 없어요: the act told is the hitting.
      if (how === "noun" && /^(?:적|것|거|게|건|거|거는|일)(?:이|은|도|만)?$/.test(word) && text(next + 1)) {
        const after = countedTo(tokens, next + 1);
        if (after > 0) {
          last = after;
          how = linkOf(text(after)!, formOf(text(after)!) ?? form, text(after + 1));
          continue;
        }
      }
      if (how === "noun" && text(next + 1)) {
        let after = next + 1;
        while (after < tokens.length - 1 && after - next <= (/^적/.test(word) ? 6 : 2) && (BETWEEN.test(text(after)!) || (/^적/.test(word) && (isAdverbial(tokens, after) || (/^(?:그|이|저|이번|지난|올|최근|결혼|입사)$/.test(text(after)!) && isAdverbial(tokens, after + 1)))))) after++;
        // Not 때렸다는 건 사실이 아니에요, which says that it was not done.
        if (SAYS_MORE.some(([noun, verb]) => noun.test(word) && verb.test(text(after)!)) && !(text(after) === "사실이" && /^아[니닙닌닐님녔]/.test(text(after + 1) ?? ""))) {
          last = after;
          how = linkOf(text(after)!, formOf(text(after)!) ?? form, text(after + 1));
          continue;
        }
      }
      // 너 학교 오면 죽는다 이럼, 돈 갚아라 이래요: said so, with nothing that marks it.
      if (how === "final" && quote === undefined && /[다라냐자]$/.test(text(last)!) && /^(?:이(?:럼|래|래요|러는데|러는|러시는|러네|러고|러면서|러더라|러길래|랬음|랬어|랬어요|랬는데|랬다|럽니다|러더라고요)|그러(?:는|시는|더라|더라고요|시더라고요|면서|길래))$/.test(text(last + 1) ?? "") && !pauses(last)) {
        quote = last;
        last += 1;
        how = linkOf(text(last)!, formOf(text(last)!) ?? form, text(last + 1));
        continue;
      }
      if (how === "quote" && quote === undefined) {
        // 죽이겠다고 했어요, 나가라고 계속 소리를 질러요: the saying after a quotation, past who it was said to.
        // "너 하나 자르는 건 일도 아니다"라며 협박: a note that ends in what was done by saying it.
        const said = sayingAfter(tokens, last) ?? (last + 2 === tokens.length && !tokens[last + 1].josa && DONE_IN_A_WORD[text(last + 1)!] ? last + 1 : null);
        if (said !== null) {
          quote = last;
          last = said;
          how = linkOf(text(said)!, formOf(text(said)!) ?? form, text(said + 1));
          // 누나라고 부르라고 시켰어요: what was bidden is to call her so.
          const bids = form.copula && how === "quote" ? sayingAfter(tokens, last) : null;
          if (bids !== null) {
            quote = last;
            last = bids;
            how = linkOf(text(bids)!, formOf(text(bids)!) ?? form, text(bids + 1));
          }
          // "…"고 협박했다고 진술함, '안경원숭이'라고 놀렸다고 진술함: what was done is the threatening and the mocking, and someone tells of it.
          const told = bids === null && how === "quote" && saysOfThePast(text(said)!) ? sayingAfter(tokens, last) : null, does = told === null ? null : formOf(text(said)!);
          if (told !== null && does && !does.copula) {
            [verb, act, words] = [said, does, { from: at, to: quote }];
            quote = said;
            last = told;
            how = linkOf(text(told)!, formOf(text(told)!) ?? does, text(told + 1));
          }
          continue;
        }
      }
      break;
    }
    // 컵값이라고 3만원을 뺐어요, 시끄럽다고 인터폰을 해요: what it was called or what for, with no one saying so.
    if (how === "quote" && !closes && quote === undefined) how = "nominal";
    let first = act ? verb : serial === at ? at - 1 : at;
    if (how === "noun" || how === "nominal" || how === "bridge") {
      // 안 돌려준 돈, 못 받은 월급: what was not done.
      if (first > 0 && /^(?:안|못)$/.test(tokens[first - 1].text)) first--;
      found.push({ verb, form: act ?? asOneWord(tokens, at, last, form), first, last, link: how, inner: true, ...(quote !== undefined ? { quote } : {}), ...(words ? { words } : {}) });
      at = last;
      continue;
    }
    while (first > 0 && /^(?:안|못|잘|더|다|막|또)$/.test(tokens[first - 1].text) && !tokens[first - 1].josa) first--;
    // 신고를 했어요, 욕을 먹었어요, 연락이 왔어요: a light verb goes with the noun right before it.
    found.push({ verb, form: act ?? asOneWord(tokens, at, last, form), first, last, link: how, ...(quote !== undefined ? { quote } : {}), ...(words ? { words } : {}) });
    at = last;
  }
  return found;
}
/** 빌려 갔다, 보여 줘요, 물어 준다더니: written as two words, and known as one with a sense of its own (물다 bites, 물어 주다 makes good). */
function asOneWord(tokens: Eojeol[], verb: number, last: number, form: Form): Form {
  if (verb >= last || form.noun || form.copula) return form;
  const helper = formOf(tokens[verb + 1].text)?.stem.replace(/^드리$/, "주");
  if (!helper || !/^(?:주|가|오|놓|놔|내|버리|두)$/.test(helper)) return form;
  const stem = tokens[verb].text + helper;
  // Not 전화를 걸어 왔어요, which walks nowhere.
  return stem !== "걸어오" && KINDS.has(stem) ? { ...form, stem, base: form.stem } : form;
}

/**
 * 했어요, 하고는, 한거예요, 그랬대요: said so, right after what was said. Not 할아버지께, 하윤이가 and 합의금을, which only begin that way.
 */
function saysSo(text: string): boolean {
  if (/^(?:그러[고더면시셨는길니]|그랬|그런다|그래요?$|이러[고더면는길니]|이랬|이런다|이럼$|이래요?$)/.test(text)) return true;
  if (/^하(?:시|셨|신|세|십)/.test(text)) return true;
  if (!/^(?:하|했|해|한|할|함|합)/.test(text) || /^하(?:루|나|필|도|여튼|지만|긴)/.test(text)) return false;
  const form = formOf(text);
  return form ? form.stem === "하" || (form.copula && /^(?:한|할|하드|하더)/.test(form.noun ?? "")) : /^(?:하여|하기|한(?:거|게|건|뒤|다음|데)|할(?:거|게|때|까))/.test(text);
}
/** 한 of 한 대리한테, 하 of 하 과장님께: a surname before a post, whom it was said to. 멍청하다고 한 주임이 is the one who said it. */
const isSurnameOf = (tokens: Eojeol[], k: number) => /^[하한함]$/.test(tokens[k].text) && !!tokens[k + 1] && RANK.test(tokens[k + 1].stem.replace(/님$/, "")) && /^(?:한테|에게|께|더러|보고)/.test(tokens[k + 1].josa);
/** The verb that says a quotation ending at `at`: past a dative, an adverb or the noun of the saying (소리를 질렀어요). */
function sayingAfter(tokens: Eojeol[], at: number): number | null {
  for (let k = at + 1; k < tokens.length && k <= at + 5; k++) {
    // 애들이 뛴다고 저한테 한 번만 더 그러면 가만두지 않겠다고 하셨어요: nor is 한 of what is said.
    if (countsAt(tokens, k)) return null;
    const form = formOf(tokens[k].text);
    // 하고는, 그러고, 하면서: said so, whatever else the word may be.
    if (isSurnameOf(tokens, k)) continue;
    if (k <= at + 2 && saysSo(tokens[k].text)) return k;
    if (SAYING_NOUN.test(tokens[k].text) && tokens[k + 1]) {
      // 메모 하나 남기고는: one of them, not 하다.
      const verb = (BETWEEN.test(tokens[k + 1].text) || /^하나(?:만|를|도)?$/.test(tokens[k + 1].text)) && tokens[k + 2] ? k + 2 : k + 1;
      if (SAYING_NOUN_VERB.test(tokens[verb].text)) return verb;
    }
    // 일어났다고 어깨를 쳤대요: not 고함을 쳤대요.
    if (form?.stem === "치" && !/^(?:소리|고함|호통|큰소리|엄포|허풍|뻥|구라|거짓말|농담|장난|아우성|손사래|맞장구)/.test(tokens[k - 1].text) && !(k === at + 2 && /^(?:난리|발버둥|떼|생떼|설레발)/.test(tokens[k - 1].text)) && !form.noun) return null;
    // 거지라고 써 놓았어요: 써 of 쓰다, though it is written as a particle is.
    if (tokens[k].text === "써" && /^(?:놓|놨|두|둔|뒀|둬|붙|올|보냈|보내|줬|주|갈겼|갈기|있)/.test(tokens[k + 1]?.text ?? "")) return k;
    if (form && (!tokens[k].role || /^(?:은|는)$/.test(tokens[k].josa))) return SAYING.has(form.stem) || (form.noun && SAYING.has(form.noun + "하")) ? k : null;
  }
  return null;
}

// ---- who is in a sentence -----------------------------------------------------------------------------------------

/** Whether 도, 만, 까지 or no particle at all stands on a word that is someone, so that only the clause gives its part. */
const LOOSE = /^(?:도|만|까지|까지도|마저|마저도|조차|조차도|부터|밖에|만은|만이)?$/;
/** `front`: 팀원들 앞에서, 제 옆에서, before whom something is done. */
export type Part = "subject" | "topic" | "dative" | "source" | "object" | "comitative" | "genitive" | "place" | "loose" | "front";
/** Someone in a sentence, and the part the particle gives them. */
export type Participant = {
  /** As written, without the particle: 남편, 같은 반 애들, 저. */
  text: string;
  start: number;
  end: number;
  /** The tokens it covers, the words that say who it is included (같은 반 애들이). */
  from: number;
  at: number;
  particle: string;
  part: Part;
  speaker: boolean;
  office: boolean;
  /** 임대인 of 임대인 한경수, 총무 of 총무 유진이: another word for the one named, which the text may use alone later. */
  aka?: string[];
  /** 걔, 그 사람, 본인: points at someone told of before. The noun after 그, when there is one. */
  points?: string;
  /** 나 of "나 맞았어"라고: whoever says the words between the marks. */
  saysSo?: true;
  /** 누나 of 저와 누나에게: who shares the particle with them. */
  beside?: Participant;
  /** 김민수나 박지훈이, 엄마 아니면 아빠가: one of them, and it does not say which. */
  either?: true;
  /** 사람 of 저를 때린 사람은 김민수예요: who that is said to be. */
  same?: Participant;
  /** 엄마 아빠 둘 다: with how many they are, so that those named right before have the same part. */
  counted?: true;
  /** 사람 of 저를 때린 사람: the one a clause before it tells of, who has the part in it that the clause lacks. */
  head?: true;
  /** 김민수 of 저를 때린 건 김민수예요: whom the copula names as the one the act before it tells of. */
  named?: true;
  /** 저 of 저 때문에: whom something is put down to. */
  cause?: true;
  /** 언니 of 언니 얘기를 꺼냈더니, 언니 편을 든다고: what is talked of or stood up for. 언니 of 언니 집에서: whose place it was. Neither did what is told. */
  onlyOf?: "matter" | "place";
  /**
   * 남편 of 남편의 뺨을, 정민 of 정민이 멱살 잡는: whose the thing right after it is, which something is done to. "may": 시우 of 시우 폰 던짐, whose it is only where
   * someone else is said to have done it.
   */
  owns?: true | "may";
  /** 이모 of 이모 돈 빌려 감: who does what a note is of, though no particle says so. */
  does?: true;
  /** 서린 of 서린이 말투를 흉내 냈어요, 은성 of 은성이 머리를 쥐어박았어요: who does it by the particle, or whose it is by the name (서린이). */
  mayOwn?: true;
  /** 하람 of 하람이 책가방을 던지셨어요: a given name that may be whose the thing is, which the story so far tells (parties.ts). */
  ifTheirs?: true;
  /** 실장님 of 실장님 전화로 소리 지름: whoever stands bare before what they did it with. */
  by?: true;
  /** 제 동생 of 저만 욕한 게 아니라 제 동생도 욕했어요: whom it was done to as well, though 도 does not say so. */
  doneTo?: true;
  mention?: Mention;
};
const PEOPLE = new Set(
  (
    "걔네 쟤네 얘네 걔네들 쟤네들 얘네들 그들 시댁식구 시댁식구들 시어른 엄마들 상대방측 경비아저씨 담당형사 담당자분 의사선생님 사장놈 팀장놈 남친놈 전남편놈 " +
    "발신인 수신인 답변인 매도인 양도인 제3자 성명불상자 불상자 불상인 부동산사장님 집주인분 아들놈 딸아이 아들아이 큰애 작은애 시댁어른들 다들 둘다 귀하 시가 본가 일행 패거리 식구들 측 애 애들 놈 놈들 쌤 회원 아무도 한쪽 다른쪽"
  ).split(" "),
);
/** 자신, 자기, 본인: whoever says so. */
const THEMSELVES = /^(?:자신|자기|본인)$/;
/** 112, 1366, 은행측: offices the word lists do not hold. */
const OFFICE = /(?:^(?:1366|112|119|117|1388|귀사|당사|그쪽|저쪽|판매사|제조사|운송사|유통사|제작사|납품사|귀 ?조합|귀 ?기관|귀 ?법인)|[가-힣]{2,}(?:측|팀|부서|센터|의학과))$/;
/** 제 휴대폰, 내 사진, 우리 애: the speaker's, before the noun it is written apart from. */
const MINE = /^(?:제|내|우리|저희)$/;
/** 저보고 나가래요, 나더러: 보고 and 더러 mark the one told something. */
const TOLD_TO = /^(.+?)(?:보고|더러)(?:는|도|만)?$/;
/** 같은 반, 옆자리, 우리 회사, 그, 어떤: words before someone that say who they are. */
const WHO_THEY_ARE = /^(?:신고|목격|피해|가해|상대방|해당|\d{1,4}(?:호|호실|번|층|동|번방|조|반|학년|병동|병실|번째)|만나는|만나던|사귀는|사귀던|동거하는|동거하던|그|이|저|어떤|어느|웬|모르는|낯선|같은|다른|옆|윗|아랫|앞|뒷|위층|아래층|반|학교|회사|직장|동네|옆반|옆자리|앞집|옆집|윗집|아랫집|뒷집|남자|여자|전|현|구|제|내|우리|저희|친한|아는|젊은|늙은|나이|많은|술|취한|담당|중학교|고등학교|초등학교|대학교|대학|교회|학원|군대|팀|부서|아파트|건물|가게|알바|편의점|카페|동호회|모임|단톡방|온라인|인터넷|게임|중고나라|당근|시댁|친정|외가|처가|고객센터|보험사|은행|큰|작은|둘째|셋째|첫째|막내|귀|딴|새|예전|옛|옛날|이전|첫번째|두번째|세번째|네번째|자기|헤어진|이혼한|돌아가신|건너편|이웃|옆방|앞방|옆팀|옆부서|옆동|옆층|처음)$/;
/** 새로 온 직원, 처음 보는 남자, 두 번째 업자, 그 집 아들, 옆 반 학생, 같은 층 분: two words that say which one it is. */
const WHICH_ONE: Array<[RegExp, RegExp]> = [
  [/^새로$/, /^(?:온|오신|들어온|들어오신|이사온|뽑은|생긴)$/], [/^처음$/, /^(?:보는|본|만난)$/], [/^(?:첫|두|세|네|다섯)$/, /^번째$/], [/^또$/, /^(?:다른|한)$/],
  [/^(?:그|이|저|옆|앞|뒷|윗|아랫|아래|위|건너편|이웃)$/, /^(?:집|방|동|층|반|자리|테이블|침대|칸|부서|팀|가게|병실|건물|라인|책상|차)$/],
  [/^(?:같은|다른|우리|저희)$/, /^(?:집|방|동|층|반|학년|부서|팀|과|조|학교|학원|회사|아파트|건물|동아리|교회|동네|라인|병실|기숙사|부대|중대|소대|매장|지점|사무실|현장)$/],
];
/** 체육 선생님, 택시 기사님, 관리 소장님, 보험 설계사: what one teaches, drives or sees to, before the title it tells apart. */
const WHAT_THEY_DO: Array<[RegExp, RegExp]> = [
  [
    /^(?:국어|영어|수학|과학|사회|역사|국사|한국사|세계사|도덕|윤리|한문|일본어|중국어|물리|화학|생물|지리|지구과학|음악|미술|체육|기술|가정|정보|컴퓨터|코딩|보건|상담|진로|교무|학생부|생활부|생활지도|특수|특수반|기간제|유아|돌봄|방과후|과외|학습지|인강|입시|논술|독서|피아노|바이올린|첼로|기타|드럼|플루트|성악|보컬|노래|연기|무용|발레|댄스|태권도|합기도|유도|검도|복싱|권투|주짓수|수영|축구|농구|야구|배구|배드민턴|테니스|탁구|골프|스키|요가|필라테스|헬스|피티|PT|재활|언어치료|미술치료|놀이치료|심리)$/,
    /^(?:선생님?|쌤|샘|교사|강사님?|코치님?|사범님?|관장님?|감독님?|원장님?|부장님?|트레이너님?|학원|교실|레슨)$/,
  ],
  [/^(?:택시|버스|시내버스|마을버스|고속버스|관광버스|통학버스|셔틀|셔틀버스|택배|퀵|배달|대리|대리운전|화물|화물차|트럭|덤프|지게차|렉카|견인|이사|이삿짐|설치|수리|정비|에어컨|보일러|가스|인터넷|정수기|운전|통근버스)$/, /^(?:기사님?|운전기사님?|기사분|기사놈|아저씨|아줌마|아주머니|직원분?)$/],
  [/^(?:관리|현장|파출|분소)$/, /^(?:소장님?|반장님?|과장님?|직원분?|주임님?)$/],
  [
    /^(?:영업|총무|인사|개발|기획|홍보|마케팅|생산|재무|회계|경리|구매|품질|물류|디자인|전산|법무|경영|행정|원무|시설|안전|보안|운영|연구|자재|주방|홀)$/,
    /^(?:팀장님?|부장님?|과장님?|차장님?|실장님?|본부장님?|이사님?|대리님?|주임님?|매니저님?|반장님?|담당자?님?|직원분?|사원|선배님?|후배|동기)$/,
  ], [/^(?:보험|재무|자산|상조|카드)$/, /^(?:설계사님?|모집인|상담사님?|아줌마|아주머니)$/],
  [/^(?:물리|언어|심리|작업|도수|놀이|미술)$/, /^치료사님?$/], [/^(?:입사|군대|훈련소|임용|인턴|교육|연수|기숙사|학과|과)$/, /^(?:동기|동기들|선배님?|후배|조교님?|룸메|룸메이트)$/],
  [/^(?:큰|작은|새|친|양|의붓)$/, /^(?:아버지|아버님|아빠|어머니|어머님|엄마|할아버지|할머니|형|형님|오빠|누나|언니|동생|아들|딸|며느리|사위|삼촌|이모|고모|처남|처형|처제|시누이|시누|외삼촌|남편)$/], [/^(?:먼|가까운)$/, /^(?:친척|이웃|이웃집|사이)$/],
];
/** 엄마 아빠, 언니 오빠, 아들 딸: two told of side by side. Not 언니 남편, 남편 동생, 엄마 동생, where the second is the first one's. */
const SIDE_BY_SIDE = [/^(?:엄마|아빠|어머니|아버지|어머님|아버님)$/, /^(?:언니|오빠|누나|형)$/, /^(?:할머니|할아버지)$/, /^(?:아들|딸)$/, /^(?:이모|고모|삼촌|이모부|고모부|숙모)$/, /^(?:남편|아내|와이프)$/];
const sideBySide = (a: string, b: string) => a !== b && (SIDE_BY_SIDE.some((words) => words.test(a) && words.test(b)) || (SIDE_BY_SIDE[0].test(a) && SIDE_BY_SIDE[1].test(b)));

/** Someone or an office a word means by itself, or null. A word that means someone only at times needs a sign of it. */
function meansSomeone(word: string, sign: boolean): "person" | "office" | null {
  if (PEOPLE.has(word) || ROLE_NOUNS.has(word)) return "person";
  // 옆자리애, 앞자리여자, 옆반남자애: where they are, and what they are, in one word.
  if (/^(?:옆|앞|뒷|뒤|윗|아랫|건너편|맞은편|같은)(?:자리|반|집|동|층|줄|방|팀|칸)?(?:애|얘|놈|남자|여자|남자애|여자애|남학생|여학생|아저씨|아줌마|사람|친구)$/.test(word)) return "person";
  if (OFFICE.test(word) || hidesPlace(word) || (word.length > 3 && ORGANIZATION_SUFFIX.test(word))) return "office";
  if (/^(?:전|현|구)[가-힣]{2,}$/.test(word) && ROLE_NOUNS.has(word.slice(1))) return "person";
  // 찾아가라고, 알아내, 받아들: verbs that end as 가, 아내 and 아들 do. 앞당기자, 남기자: and a verb in 자, not a 기자.
  if (isKnownVerb(word) && !/^(?:배우|누이|견주|젖먹이|교감|사위)$/.test(word) && !(sign && word.length === 2)) return null;
  if (/자$/.test(word) && word.length > 2 && !isListedNoun(word) && (isKnownVerb(word.slice(0, -1)) || headOf(Array.from(word))?.kind === "v")) return null;
  const kind = personKind(word);
  if (kind === "person" || kind === "office") return kind;
  if (kind === "maybe-office" || (kind && sign)) return kind === "maybe" ? "person" : "office";
  return null;
}
const PART_OF: Record<string, Part> = { subject: "subject", dative: "dative", source: "source", object: "object", comitative: "comitative", genitive: "genitive", locative: "place" };
const partOf = (token: Eojeol): Part => {
  const josa = token.josa.replace(/요$/, "");
  if (/^(?:은|는)$/.test(josa)) return "topic";
  if (token.role) return PART_OF[token.role];
  if (/^(?:에서|에서는|에서도|에선)$/.test(josa)) return "place";
  return "loose";
};
/** 한, 두, 몇 before 명이 or 분이, and the two in one word. */
const HOW_MANY = /^(?:한|두|세|네|몇|몇몇|여러|다섯|여섯|일곱|여덟|아홉|열|\d+)$/;
const COUNTER = /^(?:명|분|사람|놈|녀석)$/;
const COUNTED = /^(?:한|두|세|네|몇|여러|\d+)(?:명|분|사람|놈)$/;
/** 정 씨, 강 수석, 허 단장: one syllable of a family name before what they are called by. */
export const FAMILY = /^(?:김|이|박|최|정|강|조|윤|장|임|한|오|서|신|권|황|안|송|류|유|홍|전|고|문|양|손|배|백|허|남|심|노|하|곽|성|차|주|우|구|민|나|진|지|엄|채|원|천|방|공|현|함|변|염|여|추|도|소|석|선|설|마|길|연|위|표|명|기|반|왕|금|옥|육|인|맹|제|모|탁|국|어|은|편|용)$/;
export const RANK = /^(?:영감|영감님|씨|수석|책임|선임|사원|주임|대리|과장|차장|부장|팀장|실장|본부장|이사|상무|전무|사장|대표|원장|단장|소장|점장|국장|반장|기사|간호사|선생|선생님|교수|교수님|변호사|노무사|형사|경위|경사|경장|순경|검사|판사|코치|감독|매니저|여사|주사(?=님)|주무관|사무장|총무|이병|일병|상병|병장|하사|중사|상사|원사|준위|소위|중위|대위|소령|중령|대령)(?:님)?$/;
/** 본인: the one who writes in a formal letter, or whoever was just told of; the whole text says which (parties.ts). */
export const SELF = /^본인$/;
/** 걔, 그분, 자기: words that point at someone told of before. */
const POINTS = /^(?:걔|쟤|얘|걔네|쟤네|얘네|걔네들|걔들|쟤들|얘들|그들|그분|그분들|그애|그놈|그놈들|그년|그자|그녀|그이|그쪽|자기|자기네|자기들|본인)$/;
/** 민수 형, 지훈 선배, 도윤 대리: what one is called by, after the name. */
const CALLED = /^(?:형|누나|언니|오빠|선배|선배님|대리|대리님|팀장|팀장님|과장|과장님|부장|부장님|차장|차장님|사장|사장님|실장|실장님|원장|원장님|이사|이사님|대표|대표님|주임|주임님|사원|수석|책임|선임|쌤|샘|선생|선생님|교수|교수님|이모|삼촌|아저씨|아줌마|씨|님|양|군|단장|단장님|소장|소장님|점장|점장님|매니저|매니저님|코치|코치님|감독|감독님|기사|기사님|간호사|간호사님|변호사|변호사님|형님|누님)$/;

/** 남편 회사에서 전화가 왔어요, 형 회사에서 해고했대요, 학교에서 징계한대요: what an office does, or what comes from it. */
const actsAsOffice = (tokens: Eojeol[], at: number) =>
  /(?:^| )(?:전화|연락|문자|메일|이메일|공문|우편|통지|통보|안내|고지|답변|답|회신|내용증명|소장|톡|카톡)(?:가|이|도|만)? ?(?:[가-힣]+ )?(?:오|왔|온|옴|와|날아)|(?:^| )(?:해고|징계|통보|통지|퇴사|퇴학|정학|감봉|권고사직|고소|고발|월급|급여|임금|보너스|채용|파면|해임|전학)/.test(tokens.slice(at + 1, at + 7).map((t) => t.text).join(" "));

/** 엄마, 남편: of whom one has one, so that a name after the word is somebody else's or tells nothing new. */
const ONE_AND_ONLY = /^(?:엄마|아빠|어머니|아버지|어머님|아버님|시어머니|시아버지|장모님?|장인|남편|신랑|아내|와이프|집사람|마누라|남자친구|여자친구|남친|여친)$/;
/** 돈 빌려줌, 전화함, 싸웠음: a note of what someone did. Not 맞음, 욕 들음, 돈 뺏김, of what was done to whoever writes. */
const notesAnAct = (tokens: Eojeol[]) => {
  const last = tokens[tokens.length - 1]?.text ?? "";
  return decompose(last.at(-1) ?? "")?.final === "ㅁ" && !/(?:맞|당하|받|들|뺏기|빼앗기|혼나|까이|차이|잘리|쫓겨나|시달리|속|물리|찍히|잡히|밀리|깔리)(?:음|ㅁ|았음|었음|였음)?$|(?:당함|당했음|뺏김|뺏겼음|혼남|혼났음|차임|차였음|잘림|잘렸음|시달림|속음|물림|찍힘|잡힘|밀림|깔림|쫓겨남)$/.test(last);
};

/** 걔, 그 사람, 이 인간: a word that points at whoever is named right before it. */
const THAT_ONE = /^(?:걔|얘|쟤|갸|(?:그 |이 |저 )?(?:사람|인간|놈|새끼|자식|양반|작자|녀석|분|애|년))$/;
/** 신병 여준서에게, 주장 김민수가: a word that means someone only at times, right before a name, says who they are. */
function withWhatTheyAre(people: Participant[], tokens: Eojeol[]) {
  for (const p of people) {
    const before = tokens[p.from - 1];
    if (!p.mention || p.mention.ambiguous || p.mention.kind !== "person" || p.office || p.speaker || !before || before.josa || pausesAfter(tokens, p.from - 1) || people.some((q) => q.at === p.from - 1)) continue;
    if (personKind(before.text) === "maybe") Object.assign(p, { from: p.from - 1, aka: [...(p.aka ?? []), before.text] });
  }
}
/** 남편, 엄마, 형: told by whose they are, which between quotation marks is whoever says so. */
const KIN_OF_ONE = /^(?:남편|아내|와이프|신랑|집사람|남친|여친|남자친구|여자친구|애인|엄마|아빠|어머니|아버지|부모님|언니|오빠|형|누나|동생|남동생|여동생|할머니|할아버지|이모|고모|삼촌|외삼촌|사촌|형부|매형|처남|시어머니|시아버지|장모님|아들|딸)$/;
/** 고향 친구 박성우가, 담임 선생님께, 윗집 애들이, 수빈이 어머님이: two words for one person are one, under the name or both words. */
function joinPeople(people: Participant[], tokens: Eojeol[]) {
  for (let k = people.length - 2; k >= 0; k--) {
    const first = people[k], then = people[k + 1];
    if (first.speaker || then.speaker || first.saysSo || then.saysSo || first.at + 1 !== then.from || pausesAfter(tokens, first.at) || (first.points && first.particle !== "의") || then.points) continue;
    // 누군가 고소인의 우편함을, 다들 선생님한테: someone, whoever it is, and another.
    if (NO_ONE_IN_PARTICULAR.test(first.text) || /^(?:서로|둘 ?다)$/.test(first.text)) continue;
    // 친구의 남편이, 고소인의 딸은: whose they are tells them from one's own.
    const owner = first.particle === "의" && !first.office && !then.office && !(then.mention && !then.mention.ambiguous);
    const bare = first.particle === "" || tokens[first.at].text === first.text;
    if (!bare && !owner) continue;
    // 피해자 A가, 임대인 김○○은: a letter or marks are the name there.
    const isName = (p: Participant) =>
      !!p.mention && !p.office && p.mention.kind === "person" && (letterFor(p.text) || hidesName(p.text) || onlyMarks(p.text) || (!p.mention.ambiguous && !meansSomeone(p.text.split(" ").at(-1)!, true)));
    const [a, b] = [isName(first), isName(then)];
    if (a && b) continue;
    // 피고 조합과, 원고 회사는: a firm, by the side it takes in the case.
    // 남편 회사에서, 언니 학교는: and where someone works or goes.
    if (then.office && !first.office && !/^(?:원고|피고|피고인|신청인|피신청인|진정인|피진정인|고소인|피고소인|채권자|채무자|임대인|임차인|상대)$/.test(first.text) && !/^(?:회사|직장|학교|학원|가게|매장|병원|식당|사무실|공장|부서|팀)$/.test(then.text)) continue;
    // 형 학교에서 저 때렸어요, 남편 회사에서 저한테 전화했어요: where 형 did it, to someone. Not 삼촌 가게에서 일했어요, 아내 회사에
    // 전화했대요, 남편 회사에서 전화가 왔어요 or 형 회사에서 해고됐대요.
    if (then.office && !first.office && !a && then.part === "place" && then.particle === "에서" && people[k + 2]?.speaker && /^(?:object|dative|genitive|loose)$/.test(people[k + 2].part) && !/^(?:원고|피고|피고인|신청인|피신청인|진정인|피진정인|고소인|피고소인|채권자|채무자|임대인|임차인|상대)$/.test(first.text) && !actsAsOffice(tokens, then.at)) {
      if (first.part === "loose" && !people.some((p) => p !== first && /^(?:subject|topic)$/.test(p.part))) first.part = "subject";
      continue;
    }
    if (!a && !b && !first.office && bare && sideBySide(first.text, then.text)) continue;
    // 엄마 선생님한테 전화했어요: two people, where the first could not be whose the second is.
    if (/^(?:엄마|아빠|어머니|아버지|남편|아내|와이프)$/.test(first.text) && /^(?:선생님|쌤|샘|아저씨|아줌마|사장님|경찰|의사)$/.test(then.text)) continue;
    // 엄마 김민수한테 돈 빌려줌: a note that leaves out 가, for one's mother goes by no name. 남편 김민수한테 맞음 says which one it was.
    if (b && bare && first.part === "loose" && ONE_AND_ONLY.test(first.text) && /^(?:dative|object|comitative)$/.test(then.part) && notesAnAct(tokens) && !people.some((p) => p !== first && (p.speaker || /^(?:subject|topic)$/.test(p.part)))) {
      first.part = "subject";
      continue;
    }
    // 엄마 남자친구 정하윤이, 회사 선배 이서연이: 남자친구 is what he is called, and 엄마 only whose he is. 담임 선생님 박지훈이: one by either word.
    const called = then.aka?.at(-1), whose = b && !!called && !/^(?:선생님?|쌤|샘)$/.test(called);
    // 옆집 아저씨 박지훈이: 옆집 for short.
    const also = (whose || first.office) && !/(?:집|층)$/.test(first.text) ? (called ? [`${first.text} ${called}`] : []) : b || (a && CALLED.test(then.text)) ? [first.text] : [];
    const aka = [...(first.aka ?? []), ...(then.aka ?? []), ...also];
    people.splice(k, 2, { ...then, from: first.from, start: b ? then.start : first.start, text: b ? then.text : `${owner && tokens[first.at].text.endsWith("의") ? asWritten(tokens, first) : first.text + (owner ? "의" : "")} ${then.text}`, ...(aka.length ? { aka } : {}), office: then.office });
  }
}

/** 김민수의 of 김민수의 형, 김민수 씨의 of 김민수 씨의 형: the words of whoever it is, as they are in the sentence. */
const asWritten = (tokens: Eojeol[], { start, from, at }: Participant) => tokens.slice(from, at + 1).map((t) => t.text).join(" ").slice(Math.max(0, start - tokens[from].start));
/** 저랑 같은 반 애가, 저랑 친한 언니가: what 저랑 goes with is the word after it. */
const LIKENED = /^(?:같은|함께|같이|비슷한|친한|사귀던|헤어진|살던|아는)(?: |$)/;
/** 저랑 다른 부서 직원이: of another place than mine. Not 저랑 다른 직원들이. */
const ANOTHER_PLACE = /^(?:다른|딴) ?(?:부서|반|학교|회사|팀|동네|층|과|학년|지점|매장|조|집|동|병원|학원|직장|지역|나라|도시|대학|대학교|교회|부대)(?: |$)/;
/** 언니, 남편, 친구, 동료: whom one does things with. */
const ONES_COMPANY = /^(?:(?:제|내|우리|저희|친한|직장|회사|학교|동네|고향) )?(?:엄마|아빠|어머니|아버지|부모님|언니|오빠|형|누나|동생|남동생|여동생|남편|아내|와이프|신랑|집사람|할머니|할아버지|이모|고모|삼촌|사촌|친구|동료|동기|룸메|룸메이트|남친|여친|남자친구|여자친구|애인|변호사|선배|후배)(?:들|님)?$/;
/** 김민수 등이, 김민수 외 2명이, 김민수를 포함한 3명이: where the words for the others with whoever is named end, or -1. */
function withOthers(tokens: Eojeol[], { at, text, particle, speaker }: Participant): number {
  const next = tokens[at + 1]?.text ?? "", bare = !particle || tokens[at].text === text;
  if (!next || pausesAfter(tokens, at)) return -1;
  // Not 제 등을, one's back.
  if (bare && !speaker && /^등(?:이|은|을|도|과|의|에게|에게서|한테|한테서|으로부터)$/.test(next) && !onTheBack(tokens, at + 1)) return at + 1;
  return (bare && AND_OTHERS.test(next)) || (/^[을를]$/.test(particle) && /^(?:포함|비롯)(?:한|해|해서|하여)$/.test(next)) ? countedAt(tokens, at + 2) : -1;
}
const lastOf = (one: Participant): Participant => (one.beside ? lastOf(one.beside) : one);
/** 김민수랑 박지훈이, 저와 누나에게, 언니랑 엄마랑 아빠가: whether the sentence names two people side by side, in one part. */
export const areTogether = (one?: Participant, other?: Participant) => !!one && !!other && lastOf(one) === lastOf(other);
/**
 * 저를, 저랑 동생을: whoever 을 or 를 marks as the one it was done to. 동생 of 제가 때린 건 동생이에요, 이모 of 제가 돈을 빌린 사람은 이모예요: or
 * whom the clause around it names, where the act has someone who did it.
 */
export const isDoneTo = (one: Participant) => (one.part === "object" && /^[을를]$/.test(lastOf(one).particle)) || (!!one.named && /^(?:object|dative|source)$/.test(one.part)) || !!one.doneTo;
/** 누군가, 아무도, 다들: someone or no one in particular. */
export const NO_ONE_IN_PARTICULAR = /^(?:누군가|누가|누군지|아무|아무도|다들|모두|모두가|각자|성명불상자|불상자|불상인)$/;
/** 전 직장 상사, 전 남자친구, 전 배우자, 3년 전 여름: 전 before what one once had, or after how long ago. */
const isFormer = (tokens: Eojeol[], at: number) => {
  const next = tokens[at + 1]?.text ?? "", after = tokens[at + 2]?.text ?? "", before = tokens[at - 1]?.text ?? "";
  // 제 전 남편이에요, 전 직원입니다: with the copula on it.
  const copular = tokens[at + 1] ? nounOfCopula(next) ?? (PLAIN_COPULA.test(next) ? next.replace(PLAIN_COPULA, "") : null) : null;
  if (copular && copular.length > 1 && FORMER.test(copular)) return true;
  if (/(?:년|달|주|주일|일|시간|분|개월|하루|이틀|사흘|나흘|며칠|얼마|훨씬|한참|오래|[기은는]|그|직|몇)$/.test(before) && tokens[at].start - tokens[at - 1].end === 1) return true;
  if (/^(?:직장|회사|학교|직원|알바|동거|소속|거래|거주|집|주인|담당)/.test(next) || (next.length > 1 && (ROLE_NOUNS.has(tokens[at + 1].stem) || /^(?:person|maybe|office)/.test(personKind(tokens[at + 1].stem) ?? "")) && FORMER.test(tokens[at + 1].stem))) return true;
  // 채율이의 전 직장 동료로: whose.
  return /의$/.test(before) && !!after;
};
/** 남편, 애인, 임대인: someone one can once have had. */
const FORMER = /(?:남편|아내|부인|와이프|배우자|남자\s?친구|여자\s?친구|남친|여친|남자|여자|애인|연인|약혼자|사위|며느리|시어머니|시아버지|장인|장모|동서|집주인|임대인|임차인|세입자|주인|건물주|사장|사장님|대표|점장|상사|부장|팀장|과장|동료|직원|직장인|매니저|알바생|동거인|룸메이트|룸메|파트너|동업자|회장|총무|총장|교장|이장|담임|담당자|후원자|코치|감독|보호자|운영자|관리자|소유자|소유주|조합장|위원장|대통령|의원|시장|비서|기사|간병인|거래처|고용주|업주)$/;
/** 나와 같은 반이에요, 나와 사귀었어요, 나와 다퉜어요: what is done or shared with someone. */
const WITH_EACH_OTHER = /^(?:같은|같이|함께|둘이|친한|친하|가까|가깝|비슷|닮|다르|다른|다투|다퉜|다툰|싸우|싸웠|싸운|사귀|사귄|만나|만났|만난|헤어|결혼|이혼|약속|계약|합의|동업|통화|연락|이야기|얘기|대화|말다툼|동갑|동기|상관|관계|사이|한집|한방|살|지내|일하|일했)/;
/** 화가 나요, 월세를 안 내요, 소리만 나도, 점장이 나와: 나 and 내 as verbs, not the one who writes. */
function isVerbAfterAll(tokens: Eojeol[], at: number) {
  const { text } = tokens[at], before = tokens[at - 1];
  // 치료비를 내라고, 병원비를 내래요, 얼마를 내야: 내다. Me would be 나라고, 나래요, 나야.
  if (/^내(?:라고(?:만|까지)?|라는|라며|라면서|라니까?|라더니|래요?|래서|야)$/.test(text)) return true;
  // 물건을 던지네요: not the household of 던지, as 이모네 is.
  const told = /^(.{2,})네요$/.exec(text)?.[1] ?? (tokens[at + 1] ? undefined : /^(.{2,})네$/.exec(text)?.[1]);
  if (told && KINDS.has(told) && !meansSomeone(told, true)) return true;
  if (!before || pausesAfter(tokens, at - 1)) return false;
  // 사진을 지우는 거예요: a verb, whoever may be called so.
  if (before.role === "object" && ledByNext(tokens, at)) return true;
  // 말도 안 나와, 눈물이 나와, 집에서 나와: nothing after it that would be done with me.
  if (text === "나와" && WITH_EACH_OTHER.test(tokens[at + 1]?.text ?? "") && !pausesAfter(tokens, at)) return false;
  if (/^나와(?:서|요|도)?$/.test(text)) return (before.role === "subject" && !/^나|^저|^내|^제/.test(before.text)) || /씩$|에$|에서$|^(?:안|못|계속|자꾸|또|막)$/.test(before.text) || (!tokens[at + 1] && (/^(?:도|만)$/.test(before.josa) || text !== "나와")) ||
    // 동료가 같이 나와 줬어요, 밖에 나와 계셨어요: came out.
    /^(?:줬|주셨|주었|주시|줘|계셨|계시|있었|있는|있어|봤|버렸|보니)/.test(tokens[at + 1]?.text ?? "");
  // 생색을 내요, 짜증을 내고, 화를 내는: 내 is no one's there.
  if (/^내(?:요|고|고는|면|네요?|는|던|서|도|지)$/.test(text) && before.role === "object") return true;
  if (/^나(?:는|던|서|도)$/.test(text) && before.role === "subject" && HAPPENS.test(before.stem)) return true;
  // 화가 난 남편이, 겁이 난 아이가: a verb before whoever it tells of.
  if (text === "난" && /^(?:이|가)$/.test(before.josa) && HAPPENS.test(before.stem) && !!tokens[at + 1]) return true;
  if (/^(?:나|내)(?:요|면|네요?|고|고는|서|도)?$/.test(text) === false) return false;
  const stem = text[0], thing = before.josa || !stem ? before : undefined;
  // 안 내요, 못 내고: denied, and so is the noun before it (월세를 안 내요).
  if (/^(?:안|못)$/.test(before.text)) return text.length > 1 || !tokens[at + 1];
  return !!thing && /^(?:이|가|을|를|만|도|부터|까지)$/.test(thing.josa) && goesWith({ ...thing, josa: "" }, stem) && (text !== "나" || thing.role === "subject") && text !== "내";
}

/** 혐의를 부인하고, 회계를 감독하고: after what it is done to, a verb in 하다 whose noun is also someone. */
const DOES_IT = /^(?:부인|감독|간호|경비|중개|대리|후원|지휘|담당|관리|보호|안내|상담|교육|감사|수사|조사|변호|대표)하고$/;
const doneToObject = (tokens: Eojeol[], at: number) => at > 0 && /^(?:을|를)$/.test(tokens[at - 1].josa) && !meansSomeone(tokens[at - 1].stem, true) && !pausesAfter(tokens, at - 1) && DOES_IT.test(tokens[at].text);

/** 단톡방에, 택배로, 누구랑: where, how and who it was asked of; no one an act is told of. */
/** 전, 편지 of 제가 부친 전을, 어제 부친 편지가: what one fries or sends. Not 부친 말씀, 부친 명의. */
const FRIED_OR_SENT = /^(?:전|편지|택배|돈|짐|소포|부침개|등기|서류|계란말이)(?:을|를|은|는|이|가|도|만)?$/;
const NOT_ANYONE = /^(?:소매|창문|단톡방|단톡|톡방|카톡방|채팅방|대화방|단체방|오픈채팅방|단체대화방|택배|퀵|등기|누구|누구누구)$/;
/** 대로, 채, 듯이: how something was done, by the same one. */
const IN_THE_SAME_WAY = /^(?:대로|채|채로|듯|듯이|만큼|척|체)(?:은|는|도)?$/;
/** 주다, 빌리다, 맞다, 듣다: what takes someone with 한테, so that whoever stands before it may be of it. */
const WITH_SOMEONE = /(?:이르|일러바치|이야기하|얘기하|보고하|상담하|하소연하|고자질하|털어놓|제보하|항의하|주|드리|보내|부치|말하|말씀드리|알리|전하|건네|빌리|꾸|갚|맡기|부탁하|요청하|요구하|시키|팔|넘기|보이|가르치|배우|듣|들|받|맞|당하|혼나|속|걸리|뺏기|빼앗기|들키|차이|물리|쫓기|사과하|고백하|신고하|묻|물어보|대답하|답하|연락하|전화하|문자하|따지|화내|내|욕하|지르|대들|덤비|매달리|빌|사정하|가|오|잡히|잘리|떼이)$/;
/**
 * Who, of those before a clause inside another, is of the clause around it all the same: 보람 of 보람이가 동거하는 남자한테 휴대폰을 뺏겼어요, 동기 of
 * 동기가 본 대로 말했어요, 점장님 of 점장님께 이따위로 할 거면 나가라고 소리를 질렀어요. `subject` is who the clause inside takes with it.
 */
function ofTheClauseAround(tokens: Eojeol[], clause: Predicate, around: Predicate, before: Participant[], own: Participant[]): { subject: Participant | undefined; stays: Participant[] } {
  const subject = before.filter((p) => p.part === "subject").at(-1), head = tokens[clause.last + 1];
  if (head && IN_THE_SAME_WAY.test(head.text)) return { subject: undefined, stays: before };
  const stays: Participant[] = [];
  // 며느리가 제 아끼는 접시를 깨뜨렸어요: 제 is who is fond of it, and 며느리 did what the clause around it tells.
  const whose = before.find((p) => p.at + 1 === clause.first && p.part === "genitive");
  if (subject && whose && subject.at < whose.at && clause.link === "noun" && clause.quote === undefined) stays.push(subject);
  // 회장이 모두가 보는 단체방에서 저를 조롱했어요: they all look on.
  else if (subject && clause.link === "noun" && /^(?:모두가|모두|다들|사람들이|남들이|남들|애들이|전부)$/.test(tokens[clause.first - 1]?.text ?? "") && subject.at < clause.first - 1) stays.push(subject);
  // 아이가 좋아하던 여자애한테 고백했어요: whoever is told of is another, and the clause names no one else as having done it. Not 남편이 때린 아이를
  // 병원에 데려갔어요, where someone else helps.
  const someone = own.find((p) => p.from <= clause.last + 1 && p.at >= clause.last + 1 && !p.speaker && !p.office && /^(?:dative|object|comitative|source)$/.test(p.part));
  const does = kindOfPredicate(around.form.stem), harm = kindOfPredicate(clause.form.stem)?.includes("h");
  if (subject && !subject.speaker && clause.link === "noun" && someone && clause.quote === undefined && !(harm && (does?.includes("g") || /(?:신고하|고소하|데려가|데려오|만나|보)$/.test(around.form.stem))) && !own.some((p) => p !== subject && /^(?:subject|topic)$/.test(p.part) && !areTogether(p, subject)))
    stays.push(subject);
  // 점장님께 이따위로 할 거면 나가라고 했어요: whom it is said to, where the clause inside is done to no one.
  // Not 저더러 꺼지라고 한 건 형부가 사과했어요, where it was said to 저 in the clause inside.
  if (around.quote !== undefined && clause.quote === undefined && clause.last < around.first && !WITH_SOMEONE.test(clause.form.stem)) stays.push(...before.filter((p) => p.part === "dative" && /^(?:한테|에게|께|더러)$/.test(p.particle)));
  return { subject: subject && stays.includes(subject) ? undefined : subject, stays };
}
/**
 * 신 차장이 저한테 욕을 했다고 합니다, 권태오가 제 아들을 때렸다고 했어요: harm said to be done, with no one but who did it named. Not 김민수는 저를 때렸다고 했어요,
 * who says so of themselves, nor 저를 때리겠다고 했어요.
 */
function onlySaidOf(tokens: Eojeol[], { people, nested, out, noun, objects, tells, carries, predicate: { form, first, last, quote } }: Frame): boolean {
  if (quote === undefined || quote + 1 !== last || tells || carries || form.undergone || form.copula) return false;
  const past = /^(.*[가-힣])다(?:고|구|고는|고도)$/.exec(tokens[quote].text)?.[1];
  if (!past || finalOf(past) !== "ㅆ" || /[겠있]$/.test(past) || !/^(?:하|해|했|합|함|한다|한대|그래|그랬|그러|그럽)/.test(tokens[last].text)) return false;
  const kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)), own = people.filter((p) => !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part));
  return !!kinds?.includes("onlyA") && kinds.includes("h") && own.length === 1 && !own[0].speaker && !own[0].office && /^(?:이|가|께서)$/.test(own[0].particle) && own[0].at < first;
}
/** 뒷집 엄 씨가 한 것 같아요, 최유나가 그런 게 아니에요, 형이 그랬어요: does it only say who did what was told before? */
function didThat(tokens: Eojeol[], { people, nested, out, noun, objects, words, predicate: { form, first, quote } }: Frame): boolean {
  if (quote !== undefined || (noun && !/^(?:사실|실제|진짜|정작)$/.test(noun)) || objects.length || !/^(?:하|그러|그렇)$/.test(form.stem) || form.noun || !/^(?:한|그런|그랬|했|그런다|그럽)/.test(tokens[first].text)) return false;
  if (!/(?:것|거|게|건|짓|했|그랬)/.test(words.join(" "))) return false;
  const own = people.filter((p) => !nested.has(p) && !out.has(p));
  return own.some((p) => p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle) && p.at === first - 1) && !own.some((p) => /^(?:object|dative)$/.test(p.part));
}
/** 나한테 그랬다, 저한테만 그래요: what was told before, by the same one, where the clause names no one else. */
function didSoToMe({ people, nested, out, noun, objects, predicate: { form, quote } }: Frame): boolean {
  const own = people.filter((p) => !nested.has(p) && !out.has(p));
  return quote === undefined && !noun && !objects.length && form.stem === "그러" && !form.noun && own.length > 0 && own.every((p) => p.speaker && p.part === "dative");
}
/** 그 사람 of 그 사람이 나를 밀쳤다니까요, 세탁소 하는 오 씨가: who is said again after the verb, by who they are. */
function saidAgainAfter({ people, nested, out, predicate: { first, last } }: Frame): Participant | undefined {
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && p.part === "subject");
  return own.length === 2 && own.some((p) => p.from > last) ? own.find((p) => p.points !== undefined && p.at < first) : undefined;
}
/** 로봇 of 도겸이가 만든 로봇을, 상자 of 상자를 던져서 내 노트북이 깨졌어요, 리모컨 of 시누이가 던진 리모컨에 제 이마가 맞았어요: whose what was harmed is, told by another clause. */
const MADE_OR_KEPT = /^(?:쥐|들|갖|가지|입|메|신|타|앉|맡기|먹|마시|정리하|준비하|챙기|만들|사|그리|키우|기르|아끼|쓰|짜|뜨|모으|차리|가꾸|심|빌려주|선물하|아끼는)$/, BREAKS = /^(?:깨지|부서지|망가지|찢어지|부러지|금가|파손되|고장나|다치|까지|멍들|붓|찢기|박살나|터지|젖)$/, THROWN = /^(?:던지|집어던지|내던지|차|휘두르|쏘|뿌리|끼얹|날리)$/;
/** 여울 of 제 옆자리 여울이가 이마를 맞았어요, 저 of 제 이마가 맞았어요. */
const whoIsHit = ({ people, nested, out }: Frame) => {
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && !p.office);
  return own.find((p) => /^(?:subject|topic)$/.test(p.part)) ?? own.find((p) => /^(?:genitive|loose)$/.test(p.part));
};
/** 넘어지다, 떨어지다, 빠지다: what happens to someone who is pushed, kicked or hit. */
const FALLS = /^(?:넘어지|자빠지|쓰러지|떨어지|빠지|구르|굴러떨어지|나뒹굴|부딪히|다치|기절하|실신하|주저앉)$/;
function harmedElsewhere(tokens: Eojeol[], frame: Frame, frames: Frame[]): Participant | undefined {
  const { predicate: { form, first, last, quote, link }, noun, objects, people, nested, out } = frame, kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  if (quote !== undefined || form.undergone || !kinds?.includes("h") || !kinds.includes("onlyA") || people.some((p) => !nested.has(p) && !out.has(p) && !p.onlyOf && !/^(?:subject|topic|front|place)$/.test(p.part))) return undefined;
  // 도겸이가 만든 로봇을 발로 밟았어요: whoever made or keeps it.
  const made = frames.find((f) => f.aside === "whose" && f.predicate.last < first && f.predicate.last >= frame.from && MADE_OR_KEPT.test(f.predicate.form.stem) && /^[을를]$/.test(tokens[f.predicate.last + 1]?.josa ?? ""));
  const maker = made?.people.find((p) => p.part === "subject" && !p.office && !made.nested.has(p));
  if (maker) return maker;
  // 은채원이 만든 미술 작품을 부순 학생은: the same inside a clause that tells which one is meant.
  const owner = people.find((p) => p.part === "subject" && !p.office && !p.speaker && p.at < first && /^(?:만든|아끼는|아끼던|키우는|키우던|기르던|쓰던|모은|그린|꾸민)$/.test(tokens[p.at + 1]?.text ?? "") && tokens.slice(p.at + 2, first).some((t) => /^[을를]$/.test(t.josa)) && people.some((q) => q !== p && (q.head || q.named)));
  if (owner) return owner;
  // 엄마가 아끼던 화분 깨진 거, 삼촌이 발로 차서 깬 거야: and so is what is told of before, where the clause does not say what it was done to.
  const kept = !objects.length && !noun ? frames.find((f) => f.aside === "whose" && f.predicate.last < frame.from && /^(?:아끼|만들|키우|기르)$/.test(f.predicate.form.stem) && BREAKS.test(formOf(tokens[f.predicate.last + 2]?.text ?? "")?.stem ?? "")) : undefined, keeper = kept?.people.find((p) => p.part === "subject" && !p.office && !kept.nested.has(p));
  if (keeper) return keeper;
  // 상자를 던져서 내 노트북 화면이 깨졌어요: whose the thing is that breaks of it.
  const next = frames.filter((f) => !f.aside && f.predicate.first > last).sort((a, b) => a.predicate.first - b.predicate.first)[0];
  // 안전요원이 떠밀어서 조카가 물에 빠졌어요: or who falls or is hurt of it.
  if (link === "so" && next && FALLS.test(next.predicate.form.stem) && !next.people.some((p) => p.at < last)) {
    const fell = next.people.filter((p) => !next.nested.has(p) && !next.out.has(p) && !p.office && /^(?:subject|topic)$/.test(p.part) && p.at > last && p.at < next.predicate.first);
    if (fell.length === 1) return fell[0];
  }
  if (/^(?:so|and|but|while)$/.test(link) && next && BREAKS.test(next.predicate.form.stem)) return next.people.find((p) => !next.nested.has(p) && p.part === "genitive" && p.at < next.predicate.first);
  // 시누이가 던진 리모컨에 제 이마가 맞았어요: and who is hit by what was thrown.
  if (frame.aside === "whose" && THROWN.test(form.stem) && /^에$/.test(tokens[last + 1]?.josa ?? "")) {
    const hit = frames.find((f) => !f.aside && f.predicate.first > last + 1 && /^(?:맞|다치|스치|긁히)$/.test(f.predicate.form.stem));
    if (hit) return whoIsHit(hit);
  }
  // 화분을 던졌는데 그게 아버지 발등에 맞았어요: and so is whoever it hit, told by the next clause.
  if (THROWN.test(form.stem) && (/^(?:so|and|but)$/.test(link) || (link === "final" && endsOpenA(tokens[last].text))) && next && /^(?:맞|스치)$/.test(next.predicate.form.stem)) return whoIsHit(next);
  // 동생 자전거를 타고 나왔는데 관리인이 자전거를 걷어찼어요: whose it was said to be before.
  const thing = tokens.slice(frame.from, first).reverse().find((t) => t.role === "object")?.stem;
  if (thing && thing.length > 1) return frames.flatMap((f) => f.people).find((p) => p.at < frame.from && !p.office && (p.part === "genitive" || p.owns === true) && tokens[p.at + 1]?.stem === thing);
  return undefined;
}
/** 욕하거나 (때린 사람은 없었어요): there was no one who did. */
const NO_ONE_DID = /^(?:[가-힣]+ ){1,3}(?:사람|분|애|놈|이)(?:은|이|도|조차)? (?:한 명도 |하나도 |아무도 |전혀 )?없/;
/** 때리거나 욕한 적 없어요, 때리거나 욕하면, 때리고 욕한 적은 없어요: two acts told as one, of which only the second says that it was not so, or only may be. */
function inOneBreath(tokens: Eojeol[], frame: Frame, frames: Frame[]) {
  const { last, first } = frame.predicate, word = tokens[last].text, either = /(?:거나|든지|든가)$/.test(word) && !/^(?:어떻|어떡|무엇|뭐|누구|언제|어디)/.test(tokens[first - 1]?.text ?? "");
  if (!either && !/고$/.test(word)) return;
  if (either && NO_ONE_DID.test(tokens.slice(last + 1).map((t) => t.text).join(" "))) { frame.empty = true; return; }
  // 고함을 치거나 손을 대지 말라고 당부했어요: what someone is told not to do.
  if (either && tokens.slice(last + 1, last + 6).some((t, k, all) => /지(?:도|는|를)?$/.test(t.text) && /^(?:말|마[라세시])/.test(all[k + 1]?.text ?? ""))) { frame.empty = true; return; }
  // 욕하거나 때리는 사람은 바로 내보내겠다고 했어요: whoever would, and no one who did.
  if (either && tokens.slice(last + 1, last + 4).some((t, k, all) => /[가-힣]는$/.test(t.text) && /^(?:사람|분|애|놈|자|직원|학생|회원)(?:은|는|들은|이|을|를)?$/.test(all[k + 1]?.text ?? ""))) { frame.empty = true; return; }
  const next = frames.filter((f) => f.predicate.first > last).sort((a, b) => a.predicate.first - b.predicate.first)[0];
  if (!next || !(either || / 적(?:은|이|도)? ?(?:한 번도 |전혀 )?없/.test(next.words.join(" ")))) return;
  frame.or = next;
  // 저는 최유나를 욕하거나 협박한 사실이 없습니다: of the same two.
  const own = (f: Frame, part: RegExp) => f.people.find((p) => !f.nested.has(p) && !f.out.has(p) && part.test(p.part)), kinds = [frame, next].map((f) => kindOfPredicate(f.predicate.form.stem, f.noun ?? nounWith(f.predicate.form.stem, f.objects)));
  if (next.aside || !kinds.every((k) => k?.includes("onlyA")) || [frame, next].some((f) => f.predicate.form.undergone)) return;
  if (!own(next, /^(?:subject|topic|loose)$/)) next.comesTo = true;
  if (!own(next, /^(?:object|dative|source)$/)) next.again ??= own(frame, /^(?:object|dative)$/);
}
/** 모르는 번호로, 처음 보는 계정에서, 발신자 표시 제한으로: from no one that is known. */
const FROM_NO_ONE_KNOWN = /(?:모르는|처음 보는|낯선|이상한|없는|못 보던|알 수 없는|저장 안 된) (?:전화번호|번호|계정|아이디|이메일|메일|주소)(?:로|에서|로부터|한테서|에게서)?(?: |$)|발신(?:자|번호)? ?(?:표시)? ?(?:제한|없음)/;
const COMES_TO_ONE = /^(?:오|걸려오|날아오|도착하|들어오|받|뜨|쏟아지)$/;
/** Whether the clause itself says that no one knows who did it. Not 누가 그랬냐고 물었어요, which asks, nor 언니가 모르는 번호로 전화를 했어요. */
function byNoOneKnown(tokens: Eojeol[], { from, people, nested, out, predicate: { first, last, form, quote } }: Frame, predicates: Predicate[]): boolean {
  // 아들은 등 뒤에서 누군가 일부러 밀었는데, 학생이 누가 밀어서 다쳤다고: someone, after the one it is told of.
  const someone = quote === undefined ? tokens.findIndex((t, k) => k >= from && k < first && /^(?:누군가가?|누가|누군지)$/.test(t.text)) : -1;
  if (people.some((p) => !nested.has(p) && !out.has(p) && !p.speaker && !/^누(?:군가|가)$/.test(p.text) && (/^(?:subject|topic)$/.test(p.part) ? someone < 0 || p.at > someone : /^(?:dative|source)$/.test(p.part)))) return false;
  // 모르는 번호로 '두고 보자'라는 문자가 왔어요: whatever it said.
  if (COMES_TO_ONE.test(quote === undefined ? form.stem : formOf(tokens[last].text)?.stem ?? "") && FROM_NO_ONE_KNOWN.test(tokens.slice(from, first).map((t) => t.text).join(" ") + " ")) return true;
  if (quote !== undefined || /(?:는지|을지|ㄹ지|냐|냐고)$/.test(tokens[last].text)) return false;
  const inner = predicates.filter((p) => p.inner && p.first >= from && p.last < first).at(-1);
  // 밖에서 욕하는 소리가 들렸어요: heard, and no one seen.
  if (/^(?:들리|나|들려오)$/.test(form.stem) && /소리(?:가|만|도)?$/.test(tokens[first - 1]?.text ?? "") && !people.some((p) => !out.has(p) && !p.speaker && /^(?:subject|genitive|loose)$/.test(p.part) && !p.onlyOf)) return true;
  return tokens.slice(inner ? inner.last + 1 : from, first).some((t) => /^(?:누(?:가|군가가?)|아무도|누구도|누군가)$/.test(t.text));
}
/** 던지다, 욕하다, 놀리다, 꼬집다: what only someone does, whatever they are called. */
const ONLY_SOMEONE_DOES = /^(?:던지|집어던지|내던지|욕하|협박하|놀리|꼬집|걷어차|비웃|조롱하|밀치|후려치|훔치|빼앗|뺏|찢|찢어버리|숨기|쥐어박|쥐어뜯|할퀴|따돌리|괴롭히|윽박지르|비꼬|비아냥거리|소리치|고함치|삿대질하)$/;
/** 화, 힘, 기분, 돌멩이: what stands with 이 or 가 there without being anyone. */
const NO_NICKNAME = /^(?:화|힘|기분|손|발|말|술|돌|공|돌멩이|물건|의자|바람|비|눈|개|고양이|강아지|새|원숭이|곰|소|닭|벌|쥐|차|버스|트럭|기계|누가|아무도|뭐|무엇|것|거|게|건|수|적|일|때|데|문제|이유|생각|마음|속|욕|소문|시비|싸움)$/;
/** 하지 말라고, 그만하라고, 돌아가라고, 진정하시라고: told to stop, to leave or to calm down. */
const TELLS_TO_STOP = /(?:지 ?말라|그만(?:하|두|해|좀)?|돌아가(?:시)?라|나가(?:시)?라|가(?:시)?라|진정(?:하)?(?:시)?라|놓으라|놔라|비키라|멈추라|참으라|조용히 ?하라|말리)[가-힣]*고/;
/** 고양이, 오토바이, 셔터, 바람, 주먹: what may hit, bite or break something, and is no one. */
export const NO_ONES = /^(?:[가-힣]*(?:강아지|고양이|원숭이?|까마귀|까치|비둘기|갈매기|참새|멧돼지|고라니|너구리|들개|돗개|유기견|맹견|반려견|염소|거위|말벌|꿀벌|벌레|모기|파리|진드기|승용차|화물차|자동차|경찰차|구급차|트럭|버스|택시|오토바이|자전거|킥보드|스쿠터|기차|지하철|전동차|드론|로봇|기계|셔터|자동문|엘리베이터|에스컬레이터|현관문|방문|창문|유리창?|간판|천장|벽돌|나뭇가지|바람|태풍|우박|소나기|폭우|파도|번개|막대기?|몽둥이|주먹|손바닥|축구공|야구공|농구공|배구공)|개|새|곰|소|닭|벌|쥐|뱀|말|차|문|벽|돌|공|물|불|비|눈|손|발|팔|화|힘|기분|술|빗물|전기|기둥|나무|가지|의자|책상|화분|상자|가방|그네|시소|선반|짐|파편|조각|불똥|몸|마음|속|생각|정신|소문|말투|태도|행동|문제|일|시비|싸움)$/;
/** 토마스, 다나카: names from abroad that the lists have for a place or a book as well. */
const FROM_ABROAD = /^(?:토마스|다나카|데이비드|마이클|피터|제임스|로버트|윌리엄|조지|스미스|존슨|사토|스즈키|야마다|나카무라|마리아|안나|소피아|에밀리|제시카|엘리자베스|사라|줄리아|안젤라|크리스|다니엘|앤디|토니|헨리|에릭|케빈|브라이언|알렉스|모하메드|무함마드|알리|압둘라|왕웨이|리웨이|첸|장웨이|뚜안|응우옌|흐엉|란|마이|쏨차이|수라즈|라마)$/;
/** 멍이 들게, 피가 나도록: what comes of it, before it. */
const COMES_OF_IT = /^(?:멍|피|코피|혹|소리|자국|상처|정신|숨|눈물|이빨|이|티|표)$/;
/** 감자 of 감자가 가방을 던졌대, 왕눈이 of 왕눈이가 내 이어폰을 밟았어: someone by a name no list has, for they do what only someone does. */
function nicknamed(tokens: Eojeol[], { thing, people, nested, out, noun, objects, predicate: { first, form, quote } }: Frame): Participant | undefined {
  if (!thing || quote !== undefined || form.undergone || NO_NICKNAME.test(thing) || BODY_PARTS.has(thing) || BODY_PARTS.has(`${thing}이`) || people.some((p) => !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part))) return undefined;
  const at = tokens.findIndex((t, k) => k < first && t.stem === thing && t.role === "subject"), token = tokens[at];
  // Not 종이 뭉치를, 오이 냉국을: a word that only ends as a name with 이 does.
  if (!token || (token.josa === "이" && isListedNoun(token.text)) || people.some((p) => p.from <= at && at <= p.at)) return undefined;
  // 답장이 늦었다고 핸드폰을 벽에 던졌어: what was late, and not who threw it.
  if (namesDoing(thing) || tokens.slice(at + 1, first).some((t) => !t.josa && /(?:[다라냐자]고|[다라]며|[아어여해와워]서|니까|는데|지만|더니|길래)[^가-힣]*$/.test(t.text) && t.text.length > 2)) return undefined;
  // 왕눈이가: 이 is of what they are called, where no word is that without it.
  const called = token.josa === "이가" ? `${thing}이` : thing, does = noun ? `${noun}${form.stem}` : form.stem, kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  // 마이클이 저를 때렸고 박지훈이 말렸어요, 302호가 저를 발로 찼어요, 미소가 저를 때리자: done to someone, by a word that no list has, by the number of where they live, or by one that people are called.
  // Not 까마귀가 도시락을 찢었어요; 까치가 스틱을 던졌어요 is of someone they call so.
  if (NO_ONES.test(called) && (!ONLY_SOMEONE_DOES.test(form.stem) || /^(?:찢|찢어버리|할퀴|훔치|빼앗|뺏|밀치|걷어차)$/.test(form.stem))) return undefined;
  const blows = !!kinds?.includes("onlyA") && kinds.includes("h") && !NO_ONES.test(called) && !COMES_OF_IT.test(called) && people.some((p) => !nested.has(p) && !out.has(p) && !p.office && p.at > at && /^(?:object|dative|genitive)$/.test(p.part)) &&
    (/^\d{1,4}호$/.test(called) || isGivenName(called) || FROM_ABROAD.test(called) || (!isListedNoun(called) && !isDictionaryWord(called)));
  if (blows && !tokens.slice(at + 1, first).some((t) => /(?:게|도록)$/.test(t.text) && !!formOf(t.text))) return { text: called, start: token.start, end: token.start + called.length, from: at, at, particle: token.josa.replace(/^이가$/, "가"), part: "subject", speaker: false, office: false };
  if (!(ONLY_SOMEONE_DOES.test(does) || ONLY_SOMEONE_DOES.test(form.stem) || ((called !== thing || (thing.length > 2 && thing.endsWith("이") && !/(?:양이|아지|랑이|숭이|팡이|렁이|파이|종이|덩이|벌이|먹이|놀이|오이)$/.test(thing))) && kinds?.includes("onlyA") && (kinds.includes("h") || people.some((p) => !nested.has(p) && /^(?:genitive|object|dative)$/.test(p.part)))))) return undefined;
  return { text: called, start: token.start, end: token.start + called.length, from: at, at, particle: token.josa.replace(/^이가$/, "가"), part: "subject", speaker: false, office: false };
}
/**
 * 고양이가 화분을 깨뜨려서 김민수가 웃었어요, 셔터가 제 손을 때렸고 언니가 도와줬어요, 알파가 저를 밀쳤고: whether a clause of harm writes what did it with 이 or 가,
 * and it is no one that was read. No one else it tells of did it then. Not 박지훈의 주먹이 제 얼굴을 때렸어요, 박지훈이 던진 공이 저를 때렸어요.
 */
function doneByNoOne(tokens: Eojeol[], frame: Frame): boolean {
  const { from, people, nested, out, predicate: { first, form, quote } } = frame;
  if (quote !== undefined || form.undergone || !harmful(frame) || saysWhoDoes(frame)) return false;
  const at = tokens.findIndex((t, k) => k >= from && k < first && /^(?:이|가|이가)$/.test(t.josa) && t.role === "subject" && !COMES_OF_IT.test(t.stem) && (!HAPPENS.test(t.stem) || NO_ONES.test(t.stem)));
  if (at < 0 || people.some((p) => p.from <= at && at <= p.at) || /^(?:누|누군|아무|뭐|무엇|것|거|게|수|적|일|때|데|줄|리|듯|셈|모양|양|마련|따름)$/.test(tokens[at].stem)) return false;
  // 손이 올라오더니 때렸어요, 화가 나게 때렸어요: of a clause of its own. Not 천둥이 욕을 퍼붓는 것처럼 쳤어요.
  // Nor 날짜가 지난 반찬을 버리셨대요, 설거지가 이게 뭐냐며 제 팔을 때렸어요.
  if (!/^(?:천둥|번개|벼락|바람|파도|비|눈)$/.test(tokens[at].stem) && tokens.slice(at + 1, first).some((t) => (!!formOf(t.text) && !t.josa) || /^(?:지난|없는|있는|않은|않는|못한)$|(?:냐|다|라|자)(?:며|면서|고)$/.test(t.text))) return false;
  return !people.some((p) => p.at < at && !p.office && (nested.has(p) || out.has(p) || /^(?:genitive|loose)$/.test(p.part)));
}
/** 밖에서 욕하는 소리가 들렸어요: heard, and of no one the clause names. */
const onlyHeardOf = (tokens: Eojeol[], { aside, people, out, predicate: { last } }: Frame) =>
  !!aside && /^소리(?:가|만|도)?$/.test(tokens[last + 1]?.text ?? "") && /^(?:들[렸리려]|나|났)/.test(tokens[last + 2]?.text ?? "") && !people.some((p) => !out.has(p) && !p.speaker && !p.office && /^(?:subject|topic|genitive|loose)$/.test(p.part));
/** Whether a clause writes who does it. */
const saysWhoDoes = ({ people, nested, out }: Frame) => people.some((p) => !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part));
/** 모르는 번호로 전화가 와서 집에 찾아온다고 협박했어요, 전화가 왔는데 받자마자 "…" 하고 끊었어요: whoever it was that no one knows does what comes of it as well. */
const carriesOn = (earlier: Frame[], frame: Frame) => {
  const from = earlier.map((f) => !!f.unknownDoer).lastIndexOf(true), { noun, objects, words, predicate: { form, quote, link } } = frame;
  if (from < 0 || saysWhoDoes(frame) || earlier.slice(from + 1).some(saysWhoDoes)) return false;
  return (["h", "hasA"].every((k) => kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes(k)) || /(?:협박|위협|욕|조롱|고함|소리)/.test(words.slice(-2).join(" ")) || ((quote !== undefined || link === "quote") && !frame.passesOn) || /^(?:끊|웃|숨쉬)$/.test(form.stem));
};
/** 배진호가 서이준이랑 문태오 머리를 때렸어요: what is done to what two people have is done to both. Not 저는 언니랑 엄마 가방을 샀어요, with one's own. */
function ownersTogether({ people, nested, out, noun, objects, predicate: { form, quote } }: Frame) {
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  if (quote !== undefined || form.undergone || !kinds?.includes("onlyA") || !kinds.includes("h")) return;
  for (const one of own) {
    // 저와 제 동생 태겸이의 귀를: past the words that tell whose brother.
    const other = own.find((p) => p.from > one.at && p.from - one.at <= 2 && (p.from === one.at + 1 || own.some((q) => q.speaker && q.part === "genitive" && q.at === one.at + 1)) && p.part === "genitive" && !p.speaker);
    if (one.part === "comitative" && other && !one.beside && !(other.particle === "의" && /^(?:그|그녀|걔|그분|자기|본인)$/.test(other.text)) && own.some((p) => p !== one && p !== other && /^(?:subject|topic)$/.test(p.part))) Object.assign(one, { part: "genitive", beside: other });
  }
}
/** 행보관이 나랑 문 일병 세워 놓고 욕했어: with no particle on the second, whom it is done to, and so to both. */
function bothBeforeTheVerb({ people, nested, out, noun, objects, predicate: { form, first, quote } }: Frame) {
  if (quote !== undefined || form.undergone || !kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("onlyA")) return;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), other = own.find((p) => p.at + 1 === first && p.part === "loose" && !p.particle && !p.office), one = other && own.find((p) => p.at + 1 === other.from && p.part === "comitative" && !p.beside);
  if (one && own.some((p) => p !== one && p !== other && /^(?:subject|topic)$/.test(p.part))) Object.assign(one, { part: "object", beside: Object.assign(other, { part: "object", doneTo: true }), doneTo: true });
}
/** 나 of 나 때린 거, 저 of 걔 저 밀쳤어요: the one who writes, right before a verb of harm. Not 나 진짜 욕한 적 없어, 나 안 때렸어, 저 맞았어요. */
function bareAndDoneTo(tokens: Eojeol[], { people, nested, noun, predicate: { form, first, quote } }: Frame) {
  if (quote !== undefined || form.undergone || /^(?:안|못|잘|더|다|막|또)$/.test(tokens[first].text)) return undefined;
  const kinds = kindOfPredicate(form.stem, noun);
  // 박지훈이 이모 찾아와서, 제가 애들 등교시키고: with someone else said to do it, or a verb that has it done to them.
  const whom = people.find((p) => !p.speaker && !p.office && p.part === "loose" && !p.particle && p.at + 1 === first && !nested.has(p) && !p.does);
  // 부모까지 들먹이며: brought up, and doing nothing.
  const named = people.find((p) => !p.speaker && p.part === "loose" && /^(?:까지|마저|도)$/.test(p.particle) && p.at + 1 === first && !nested.has(p));
  if (named && /^(?:들먹이|건드리|끌어들이)$/.test(form.stem)) return named;
  if (whom && (/시키$|^(?:재우|씻기|먹이|데려다주|데려오|데려가|챙기|깨우|돌보|달래)$/.test(form.stem) || (/^(?:찾아오|찾아가|만나|부르|불러내|쫓아오|쫓아가|따라오|따라가|붙잡|막아서|노려보|쳐다보|기다리)$/.test(form.stem) && people.some((p) => p !== whom && !nested.has(p) && p.part === "subject" && p.at < whom.from)))) return whom;
  return kinds?.includes("onlyA") && kinds.includes("h") ? people.find((p) => p.speaker && p.part === "loose" && !p.particle && p.at + 1 === first && !nested.has(p)) : undefined;
}
/** 이사 갔어요, 검사를 받았어요, 원고를 고쳤어요, 의사를 밝혔어요, 도청을 당했어요, 연인 사이에: a word that also means someone, meaning something else there. */
function meansNoOne(tokens: Eojeol[], at: number, word: string) {
  const { josa } = tokens[at], next = pausesAfter(tokens, at) ? "" : tokens[at + 1]?.text ?? "";
  if (NOT_ANYONE.test(word) || (word === "가게" && letsGo(tokens, at))) return true;
  // 김지원이 가방을 던졌어요. … 지원이 끊겼어요, 연기가 나서: a thing and what happens to it, as the dictionary has the two together.
  if (next && /^(?:이|가|은|는|도)$/.test(josa) && isListedNoun(word) && (word === "지원" || meansSomeone(word, false) === null) && KINDS.get(`${word}+${formOf(next)?.stem}`)?.includes("hasE")) return true;
  // 술만 마시면 사람이 달라져요: the one told of, and no one else.
  if (word === "사람" && /^[이은]$/.test(josa) && /^(?:달라[지진졌져]|변[하해했한]|바뀌|바뀐|이상해|못[ 돼됐]|좋[아은])/.test(next)) return true;
  // 병신 같다고, 바보 취급했어요: what someone is called.
  if (/^(?:병신|등신|바보|멍청이|또라이|거지|쓰레기|걸레|찐따|호구|돌대가리|미친놈|미친년|도둑|도둑놈|사기꾼|범죄자)$/.test(word) && !josa && /^(?:같[다은이]|취급)/.test(next)) return true;
  // 경비 아저씨 모자를 벗겨서, 심판을 보던: a hat, and refereeing.
  if (word === "모자" && /^[을를]?$/.test(josa) && /^(?:벗|쓰|써|썼|씌|뺏|빼앗|던|찢|밟|집|눌러|잡아|부[수숴쉈순숨]|망가|발로|걷어|숨|태[우웠워]|잘[라랐]|훔|가져|버[리려렸]|엎|구[기겼])/.test(next)) return true;
  if (word === "심판" && /^[을를]$/.test(josa) && /^(?:보|봐|봤|본|맡)/.test(next)) return true;
  // 종이 뭉치를 던졌어요: paper.
  if (word === "종" && josa === "이") return true;
  // 간식을 나눠 주심, 얼음 주심: gave, at the end of a note.
  if (word === "주심" && !josa && !next) return at > 0;
  // 제가 부친 전을, 어제 부친 편지가: fried, and sent.
  if (word === "부친" && !josa) return FRIED_OR_SENT.test(next);
  // 명절에 전 부치다가, 전 구워 놨더니: what is fried, and not 저는.
  if (word === "전" && !josa) return /^(?:부치|부쳐|부쳤|부친|부칠|부침|지지|지져|지졌|굽|구워|구웠|구운|뒤집)/.test(next);
  if (word === "이사") return !/^(?:이|가|은|는|한테|에게|께|께서|의|와|과|랑|님)/.test(josa) || (/^(?:이|가|은|는)$/.test(josa) && (/^(?:다음|내일|모레|언제|아직|벌써|미루|미뤄|미뤘|늦|끝|취소|못|안|힘들|결정)/.test(next) || /^\d/.test(next)));
  if (word === "검사") return /^(?:을|를|도|만|에|에서|하고|로|으로)$/.test(josa) || (!josa && /^(?:결과|비|소견|받|하|했|해|한|할|안|못|날짜|중|후|전|기록|항목)/.test(next)) || (/^(?:이|가|은|는)$/.test(josa) && /^(?:끝|나왔|나오|밀|다음|내일)/.test(next));
  if (word === "원고") return josa === "를" && !tokens.some((t) => /^피고/.test(t.text));
  // 도청을 당했어요, 도청 장치: listening in. 도청에서, 도청에 갔어요: the office.
  if (word === "도청") return /^(?:을|도|)$/.test(josa) && /^(?:당|하|했|해|한|할|함|장치|장비|앱|프로그램|의심|신고|기|사실)/.test(next);
  if (word === "의사") return josa === "를" && /^(?:확인|밝|묻|물|표|전|존중|분명|무시)/.test(next);
  return /^(?:부부|연인|친구|가족|남매|형제|자매|이웃|동료|선후배|사제|애인|남남)$/.test(word) && !josa && /^(?:사이|싸움|상담|관계|간에|간의|생활|문제|동반|모임)/.test(next);
}

/** 애, 딸, 엄마: who 우리 and 저희 stand before as their own. */
const OF_THE_FAMILY = /^(?:(?:사장|팀장|부장|과장|차장|실장|점장|원장|반장|조장|회장|대표|교수|코치|감독|관장|소장|선생|주임|매니저|담임|쌤|총무|주인|이모|형)님?|영감|영감님|할멈|마누라|서방|서방님|안사람|바깥양반|애|아이|아기|애기|딸|딸아이|딸내미|아들|아들내미|아들놈|엄마|어머니|아빠|아버지|부모님|언니|오빠|형|누나|동생|남동생|여동생|남편|아내|와이프|신랑|집사람|할머니|할아버지|손주|손자|손녀|시어머니|시아버지|시댁|친정|장모님|장인어른|며느리|사위|조카|이모|고모|삼촌|외삼촌|이모부|고모부|형님|올케|매형|처남|처제)$/;
/** 때문에, 덕분에, 탓을: after whoever something is put down to. */
const OVER_WHOM = /^(?:때문|덕분|덕택|덕에|덕으로|탓(?!하)|땜에|땜시)/;
/** 씨 of 씨가, 씨랑 and of 씨예요, 씨입니다. */
const titleOf = (token: Eojeol) => (/^(?:씨|님)$/.test(token.stem) ? token.stem : (nounOfCopula(token.text) ?? ""));
/** Everyone a sentence tells of, in order: those the mention reader finds and those only an account of an act needs. */
export function participantsOf(tokens: Eojeol[], people: Mention[]): Participant[] {
  const out: Participant[] = [];
  const covered = new Set<number>();
  /** 그 사람, 이 인간: whether the word before points at someone told of before. */
  const pointed = (from: number) => from > 0 && /^(?:그|이|저)$/.test(tokens[from - 1].text) && tokens[from].start - tokens[from - 1].end === 1;
  for (const mention of people) {
    const from = tokens.findIndex((t) => t.end > mention.start);
    if (from < 0) continue;
    let at = from;
    while (tokens[at + 1] && tokens[at + 1].start < mention.end) at++;
    if (((mention.firstPerson || (from === at && tokens[at - 1]?.role === "object")) && isVerbAfterAll(tokens, at)) || doneToObject(tokens, at) || (from === at && meansNoOne(tokens, at, mention.text))) continue;
    // 김민수 씨랑 박지훈 씨가, 김민수 씨예요, 김모(45) 씨가: with the title written apart.
    if (tokens[at + 1] && (/\([^()]*$/.test(tokens[at].text) ? /^(?:씨|님|군|양)$/.test(tokens[at + 1].stem) : mention.end === tokens[at].end && tokens[at + 1].start === tokens[at].end + 1 && !mention.firstPerson && /^(?:씨|님)$/.test(titleOf(tokens[at + 1])))) at++;
    // 퍼부은 사람은 시누이 본인입니다: 본인 is the one before it (below), and not the one who writes.
    if (mention.text === "본인" && from === at && at > 1 && !tokens[at - 1].josa && meansSomeone(tokens[at - 1].text, true) === "person" && namesWhoseAct(tokens, at) >= 0) continue;
    // 민수 한테, 로하 가: a particle written apart belongs to who is before it.
    for (let k = from; k <= at; k++) covered.add(k);
    const token = tokens[at];
    const office = mention.kind === "organization" || meansSomeone(mention.text.split(" ").at(-1)!, true) === "office";
    const topical = mention.role === "subject" && /^(?:은|는)/.test(mention.particle);
    // 저를 때린 건 김민수예요: its predicate is the copula on them.
    // 나 때린 사람 강무진 맞음, 그거 한 애 이서연 맞아요: and so is 맞다 on a bare name after 사람.
    const named = mention.copula === true || (!mention.firstPerson && !mention.particle && /^맞(?:음|아|아요|다|습니다|거든요?|대|대요)[^가-힣]*$/.test(tokens[at + 1]?.text ?? "") && /^(?:사람|사람은|애|애는|놈|놈은|거|건|게)$/.test(tokens[from - 1]?.text ?? "")) || (!mention.firstPerson && !mention.particle && at === tokens.length - 1 && at > 1 && namesWhoseAct(tokens, at) >= 0);
    const loose = mention.role === "subject" && LOOSE.test(mention.particle);
    // 박지훈이 언니가 보는 앞에서 저를 때렸어요: 박지훈 did it before her, and she is no sister of theirs. Not 지훈이 엄마가 보는 앞에서.
    const [, who, seen] = /^([가-힣]{3,})이 ([가-힣]+)$/.exec(mention.text) ?? [];
    // 박지훈이 엄마가 없을 때 저를 때렸어요, 박지훈이 동생이 나가자 저를 밀었어요: and so while someone is away, asleep or gone.
    if (who && at === from + 1 && FAMILY.test(who[0]) && mention.role === "subject" && (looksOnFrom(tokens, at + 1) || isAway(tokens, at + 1))) {
      const one = { ...mention, text: who, end: mention.start + who.length, particle: "이" };
      out.push({ text: who, start: one.start, end: one.end, from, at: from, particle: "이", part: "subject", speaker: false, office: false, mention: one });
      out.push({ text: seen, start: tokens[at].start, end: tokens[at].start + seen.length, from: at, at, particle: mention.particle, part: "subject", speaker: false, office: false });
      continue;
    }
    // 이모네 가게에서, 언니네 집에: whose it is.
    const theirs = !named && mention.particle === "네" && !!tokens[at + 1];
    out.push({
      text: mention.text, start: mention.start, end: mention.end, from, at,
      // Not the 나 of 최유나, whose whole word is the name.
      particle: mention.particle || (mention.end < token.end ? token.josa : ""),
      part: theirs ? "genitive" : topical ? "topic" : loose ? "loose" : mention.role ? PART_OF[mention.role] : partOf(token),
      speaker: mention.firstPerson, office, mention, ...(named ? { named: true as const } : {}),
    });
  }
  /** 동료들에 의하여, 경찰에 의해: by whom it was done. */
  const byThem = (at: number) => /^(?:에|에게)$/.test(tokens[at].josa) && /^의(?:해|해서|하여|한)$/.test(tokens[at + 1]?.text ?? "");
  tokens.forEach((token, at) => {
    // 거들어 주심, 말려 주심: 주다 with 심, and no umpire.
    if (token.text === "주심" && /[아어해여려와워줘춰켜라러져겨녀셔봐내돼써쳐펴]$/.test(tokens[at - 1]?.text ?? "")) return;
    // 문을 부순 건 옆집 아저씨예요, 저를 때린 사람은 그 사람이에요: whom the copula names, though no list of names has the word.
    if (!covered.has(at) && at > 1 && !/^(?:누구|아무|누군|뭐|어디|언제)/.test(token.text)) {
      const plain = PLAIN_COPULA.exec(token.text), noun = (plain && plain.index > 0 ? token.text.slice(0, plain.index) : nounOfCopula(token.text))?.replace(/뿐$/, "");
      // 막말을 퍼부은 사람은 시누이 본인입니다: the one right before it.
      const self = noun === "본인" && namesWhoseAct(tokens, at) >= 0 ? out.find((p) => p.at === at - 1 && !p.particle && !p.speaker) : undefined;
      if (self) { out.splice(out.indexOf(self), 1); return void out.push({ ...self, end: token.start + 2, at, particle: token.text.slice(2), part: "subject", named: true }); }
      // 저를 때린 사람은 옆집 아저씨. with nothing after them.
      const last = at === tokens.length - 1 && !token.josa && meansSomeone(token.text, true) === "person" && namesWhoseAct(tokens, at) >= 0;
      if (last) return void out.push({ text: token.text, start: token.start, end: token.end, from: at, at, particle: "", part: "subject", speaker: false, office: false, named: true });
      // 부러뜨린 건 301호 남자인 것 같아요, 부순 사람은 옆집 아저씨 같아요: whoever one thinks it was.
      const next = tokens[at + 1]?.text ?? "", maybe = /^(?:것|거|듯|게|텐데|수도)/.test(next) ? /^(.{2,}?)(?:인|일)$/.exec(token.text)?.[1] : /^같(?:아|습|은|다|음|네)/.test(next) && !token.josa ? token.text : undefined;
      if (maybe && meansSomeone(maybe, true) === "person" && namesWhoseAct(tokens, at) >= 0)
        return void out.push({ text: maybe, start: token.start, end: token.start + maybe.length, from: at, at, particle: token.text.slice(maybe.length), part: "subject", speaker: false, office: false, named: true });
      if (noun && (meansSomeone(noun, true) === "person" || POINTS.test(noun)) && namesWhoseAct(tokens, at) >= 0)
        return void out.push({ text: noun, start: token.start, end: token.start + noun.length, from: at, at, particle: token.text.slice(noun.length), part: "subject", speaker: false, office: false, named: true });
    }
    if (covered.has(at) || isVerbAfterAll(tokens, at) || doneToObject(tokens, at) || token.text === "본대요" || meansNoOne(tokens, at, token.stem)) return;
    const told = TOLD_TO.exec(token.text);
    // ㈜한빛에서, 한빛 주식회사에서: a firm by its name, where something was done.
    const firm = token.josa ? firmAt(tokens, at) : -1;
    if (firm >= 0) {
      const open = /^[주유]\)/.test(tokens[firm].text) ? "(" : "";
      return void out.push({ text: open + tokens.slice(firm, at).map((t) => t.text).concat(token.stem).join(" "), start: tokens[firm].start - open.length, end: token.start + token.stem.length, from: firm, at, particle: token.josa, part: partOf(token), speaker: false, office: true });
    }
    // 천둥이라는 사람이, 불도저라는 애한테: someone by what they go by, whatever else it is.
    const [, called] = /^["'“‘]?([가-힣A-Za-z0-9]{2,8}?)["'”’]?(?:이)?(?:라는|라던|란)$/.exec(tokens[at - 1]?.text ?? "") ?? [];
    if (called && at > 0 && !covered.has(at - 1) && token.josa && /^(?:사람|인간|놈|애|분|남자|여자|학생|회원|친구|녀석)$/.test(token.stem) && !isVerbStem(called) && !/^(?:우리|바보|그런|어떤|나쁜|모르|좋|싫|죽|꺼지|나가)/.test(called) && personKind(called) === null) {
      covered.add(at - 1);
      return void out.push({ text: `${tokens[at - 1].text} ${token.stem}`, start: tokens[at - 1].start, end: token.start + token.stem.length, from: at - 1, at, particle: token.josa, part: partOf(token), speaker: false, office: false, aka: [called, token.stem] });
    }
    // 별명이 불도저인 애가: and by a nickname told of them.
    const by = /^(?:별명|닉네임|별칭)(?:이|은)$/.test(tokens[at - 2]?.text ?? "") ? /^["'“‘]?([가-힣A-Za-z0-9]{2,8}?)["'”’]?(?:이)?(?:인|라는|란)$/.exec(tokens[at - 1].text)?.[1] : undefined;
    if (by && !covered.has(at - 1) && /^(?:사람|인간|놈|애|분|남자|여자|학생|회원|친구|녀석|직원|동료|선배|후배|형|누나|언니|오빠)$/.test(token.stem)) {
      covered.add(at - 1), covered.add(at - 2);
      return void out.push({ text: by, start: tokens[at - 1].start, end: tokens[at - 1].start + by.length, from: at - 1, at, particle: token.josa, part: partOf(token), speaker: false, office: false, aka: [token.stem] });
    }
    // A라는 매니저가, ㄱ이라는 사람이: a letter, and who is called by it.
    const lettered = /^(.{1,3}?)(?:이)?(?:라는|라던|란)$/.exec(token.text)?.[1];
    if (lettered && (letterFor(lettered) || onlyMarks(lettered)) && tokens[at + 1]) return void out.push({ text: lettered, start: token.start, end: token.start + lettered.length, from: at, at, particle: "", part: "loose", speaker: false, office: false });
    const word = told && (meansSomeone(told[1], true) === "person" || FIRST_PERSON.has(told[1]) || POINTS.test(told[1]) || told[1] === "너") ? told[1] : token.stem;
    const base = { start: token.start, end: token.start + word.length, from: at, at, particle: token.text.slice(word.length) };
    const next = tokens[at + 1];
    // 나 of "나 박지훈한테 맞았어"라고, told as 자기 (quoted-words.ts): whoever says so.
    if (token.said === "self") return void out.push({ ...base, text: "자기", end: Math.min(token.end, token.start + 1), part: told ? "dative" : token.josa ? partOf(token) : token.whose ? "genitive" : "loose", speaker: false, office: false, points: "", saysSo: true });
    if (MINE.test(token.text) && next && isNoVerb(tokens, at + 1)) return void out.push({ ...base, text: token.text, end: token.end, part: "genitive", speaker: true, office: false });
    if (FIRST_PERSON.has(word) && word !== "본인" && (told || token.josa || /^(?:나|저|우리|저희)$/.test(token.text)))
      return void out.push({ ...base, text: word, part: told ? "dative" : partOf(token), speaker: true, office: false });
    if (isPassbook(tokens, at)) return;
    // 고장 난 문을 고쳤어요, 금 난 유리를, 구멍 난 옷을: 난 of 나다.
    if (token.text === "난" && at > 0 && !tokens[at - 1].josa && /^(?:고장|구멍|금|흠|흠집|불|병|얼룩|소문|화|혼|바닥|펑크|녹|곰팡이|멍|상처|티|탈|배탈|몸살|열|땀|피|코피|털|풀|뿔|싹|빵꾸|신|신명|냄새|소리|바람|욕심|심술|골|성|겁|동|조각|결딴|거덜|들통|끝장|사고|물난리|난리)$/.test(tokens[at - 1].text)) return;
    if (/^(?:난|전)$/.test(token.text) && !(token.text === "전" && isFormer(tokens, at)) && !(token.text === "난" && ((/고$/.test(tokens[at - 1]?.text ?? "") && /^(?:뒤|후|다음|이후|직후|지)/.test(next?.text ?? "")) || /^(?:거|것|게|건|걸|데|듯|모양|상태|사고|상처|소문|자리|불|병|일이|일로)/.test(next?.text ?? "")))) return void out.push({ ...base, text: token.text, end: token.end, part: "topic", speaker: true, office: false });
    // 자꾸 날 불러요, 걔가 날 때렸어요: 나를. Not 다음 날, 방학식 날 or 쉬는 날.
    if (/^(?:날|절)$/.test(token.text) && next && (at === 0 || tokens[at - 1].josa || /^(?:자꾸|계속|막|또|맨날|매일|매번|항상|늘|왜|진짜|다|다들|갑자기|몰래|억지로|일부러|먼저|괜히)$/.test(tokens[at - 1].text))) return void out.push({ ...base, text: token.text, end: token.end, part: "object", speaker: true, office: false });
    if (/^(?:제게|내게|나한테|저한테)/.test(token.text)) return void out.push({ ...base, text: token.text.slice(0, 1), end: token.start + 1, part: "dative", speaker: true, office: false });
    // 3학년이 제 가방을 던졌어요: someone of that year. Not 3학년이 되면, 3학년 때.
    if (/^(?:\d|[일이삼사오육])학년(?:들)?$/.test(token.stem) && /^(?:이|가|은|는|한테|에게|을|를|이랑|랑|하고|와|과)$/.test(token.josa) && !/^(?:되|됐|된|될|올라|이었|때|끝|마치|다니|였|아니)/.test(next?.text ?? "")) return void out.push({ ...base, text: token.stem, end: token.start + token.stem.length, particle: token.josa, part: partOf(token), speaker: false, office: false });
    // 한 명은, 다른 한 분이, 두명이: someone told of by a count alone, or the count of whoever stands right before.
    // Not 막말을 한 사람은, who said it.
    if ((COUNTER.test(token.stem) && at > 0 && HOW_MANY.test(tokens[at - 1].text) && !(tokens[at - 1].text === "한" && /^[을를]$/.test(tokens[at - 2]?.josa ?? "")) && token.start - tokens[at - 1].end <= 1) || (COUNTED.test(token.stem) && token.josa)) {
      const from = COUNTED.test(token.stem) ? at : at - 1;
      return void out.push({ ...base, text: tokens.slice(from, at).map((t) => t.text).concat(token.stem).join(" "), start: tokens[from].start, end: token.start + token.stem.length, from, particle: token.josa, part: partOf(token), speaker: false, office: false });
    }
    if (at > 0 && RANK.test(token.stem) && (FAMILY.test(tokens[at - 1].text) || COMPOUND_SURNAMES.has(tokens[at - 1].text) || (ANY_SURNAME.has(tokens[at - 1].text) && !/^(?:그|이|저|각|전|현|본|타|신|부|차|양)$/.test(tokens[at - 1].text)) || (tokens[at - 1].text === "부" && /^(?:주무관|주임|대리|과장|차장|경장|경사|순경|기사)(?:님)?$/.test(token.stem))) && !covered.has(at - 1) && token.start - tokens[at - 1].end === 1)
      return void out.push({ ...base, text: `${tokens[at - 1].text} ${token.stem}`, start: tokens[at - 1].start, end: token.start + token.stem.length, from: at - 1, particle: token.josa, part: partOf(token), speaker: false, office: false });
    // 칼로 그은 자국: drawn, and not 그는.
    if (/^그[은을]$/.test(token.text) && /^(?:자국|자욱|선|금|줄|흔적|상처|거|것|건|게)/.test(next?.text ?? "")) return;
    if (POINTS.test(word) && (told || token.josa || token.text === word)) {
      // 자기 집에, 자기 앞으로: whose, not who.
      if (/^(?:자기|본인)/.test(word) && !told && !token.josa) return;
      return void out.push({ ...base, text: word, part: told ? "dative" : partOf(token), speaker: false, office: false, points: "" });
    }
    const before = tokens[at - 1]?.text ?? "";
    // 계약서를 보여 주자: no runner.
    if (token.text === "주자" && endsOpenA(before)) return;
    // 제 짝을, 우리 짝이: whoever sits beside one. Not 신발 한 짝.
    if (token.stem === "짝" && token.josa && MINE.test(before)) {
      const whose = out.findIndex((p) => p.at === at - 1 && p.speaker);
      if (whose >= 0) out.splice(whose, 1);
      return void out.push({ ...base, text: `${before} 짝`, start: tokens[at - 1].start, end: token.start + 1, from: at - 1, part: partOf(token), speaker: false, office: false });
    }
    // 이사가, 기사한테: a word that means someone only at times does where it is spoken to, honoured or told whose it is.
    const sign = !!told || /^(?:한테|에게|께|한테서|에게서)/.test(token.josa) || /^께/.test(token.josa) || (!!token.josa && at > 0 && token.start - tokens[at - 1].end <= 1 && (WHO_THEY_ARE.test(before) || meansSomeone(before, false) !== null));
    // 사기꾼 같음, 도둑놈 같아요: what someone is like, not someone.
    if (!token.josa && next && /^같[가-힣]*$/.test(next.text) && at === tokens.length - 2) return;
    // 가족끼리, 회원끼리: they, among themselves.
    const among = /^([가-힣]{2,})끼리$/.exec(token.text)?.[1];
    if (among && meansSomeone(among, true) === "person") return void out.push({ ...base, text: among, end: token.start + among.length, particle: "끼리", part: "loose", speaker: false, office: false });
    // 둘 다, 둘이, 셋이서: a number of people told of before.
    const several = /^(둘|셋|넷|다섯)(?:이서|이|은|도)?$/.exec(token.text)?.[1];
    if (several && (token.text !== several || next?.text === "다")) return void out.push({ ...base, text: several, end: token.start + several.length, particle: token.text.slice(several.length), part: token.text !== several ? "subject" : "loose", speaker: false, office: false });
    // 같은 층 분이, 동네 분들이, 옆집 분께: 분 after where they are from is someone too.
    if (/^분들?$/.test(token.stem) && token.josa && at > 0 && !(before === "한" && /^[을를]$/.test(tokens[at - 2]?.josa ?? "")) && token.start - tokens[at - 1].end === 1 && !tokens[at - 1].josa && (WHO_THEY_ARE.test(before) || /^(?:층|집|방|동|반|칸|팀|과|조|부서|동네|이웃|병실|빌라|단지|매장|지역|직원|손님|학부모|보호자|이웃집|남자|여자|경비|배달|택배|관리)$/.test(before)))
      return void out.push({ ...base, text: token.stem, part: partOf(token), speaker: false, office: false });
    // 사 간 분이, 도와준 분께: after a verb, 분 is someone, not a minute.
    if (/^분$/.test(token.stem) && token.josa && at > 0 && /[가-힣](?:는|던)$|[간한린운온준은신쓴낸본된킨친]$/.test(before)) return void out.push({ ...base, text: `${before} 분`, start: tokens[at - 1].start, part: partOf(token), speaker: false, office: false });
    const kind = /^(?:으로|로|으로서|로서|으로써|로써|처럼|같이|보다)$/.test(token.josa) && !(/로$/.test(token.josa) && TURNED_OUT.test(next?.text ?? "") && namesWhoseAct(tokens, at) >= 0) ? (meansSomeone(word, false) === "office" ? "office" : null) : meansSomeone(word, sign);
    if (kind && (told || token.josa || token.text === word)) return void out.push({ ...base, text: word, part: told ? "dative" : partOf(token), speaker: false, office: kind === "office" });
  });
  out.sort((a, b) => a.start - b.start);
  // 그는 장부를 던졌습니다: whoever was told of before.
  for (const person of out) if (!person.speaker && person.points === undefined && (POINTS.test(person.text) || (person.text === "그" && /^(?:가|는|를|에게|한테|와|도)$/.test(person.particle)))) person.points = "";
  // 가해 학생이 피해 학생을, 피해 관련 학생은, 피해 회사의: which side they are on tells them apart.
  for (const person of out) {
    if (person.speaker || person.from === 0) continue;
    const first = tokens[person.from - 1].text === "관련" ? person.from - 2 : person.from - 1;
    if (first < 0 || !/^(?:가해|피해|상대)$/.test(tokens[first].text) || pausesAfter(tokens, first) || out.some((o) => o !== person && o.at >= first && o.at < person.from)) continue;
    Object.assign(person, { text: tokens.slice(first, person.from).map((t) => t.text).join(" ") + " " + person.text, start: tokens[first].start, from: first });
  }
  for (const person of out) if (byThem(person.at)) person.part = "source";
  // 남자 쪽이 액자를 쳤어요, 상대 측은: that side of it. Not 엄마 쪽으로 던졌어요.
  for (const p of out) {
    const side = tokens[p.at + 1];
    if (p.particle || p.speaker || p.office || !side || !/^(?:쪽|측|편)$/.test(side.stem) || !/^(?:이|가|은|는|에서|에서는|한테|에게|을|를|도)$/.test(side.josa) || pausesAfter(tokens, p.at) || /^(?:제|내|우리)$/.test(p.text)) continue;
    // Not 아들 편을 든다고, 언니 편은 없었어요, of whose side someone is on.
    if (side.stem === "편" && !/^(?:이|가|에서|에서는)$/.test(side.josa)) continue;
    Object.assign(p, { at: p.at + 1, particle: side.josa, part: /^(?:이|가|에서)$/.test(side.josa) ? "subject" : /^(?:은|는|에서는)$/.test(side.josa) ? "topic" : /^[을를]$/.test(side.josa) ? "object" : side.josa === "도" ? "loose" : "dative" });
  }
  // 옆 창구 모 주사님한테: where they are, before who they are.
  for (let k = out.length - 2; k >= 0; k--)
    if (!out[k].particle && !out[k].speaker && (out[k].at + 1 === out[k + 1].from || (out[k].at + 2 === out[k + 1].from && /^(?:모|[가-힣])$/.test(tokens[out[k].at + 1].text))) && !pausesAfter(tokens, out[k].at) && /^(?:옆|앞|뒷|윗|아랫|건너편|맞은편|같은) ?(?:창구|자리|방|반|팀|부서|칸|줄|동|층|호|라인|테이블|건물|가게|집)$/.test(out[k].text)) {
      Object.assign(out[k + 1], { from: out[k].from, start: out[k].start, text: tokens.slice(out[k].from, out[k + 1].at + 1).map((t) => t.text).join(" ").slice(0, out[k + 1].end - out[k].start), aka: [...(out[k + 1].aka ?? []), out[k + 1].text] });
      out.splice(k, 1);
    }
  // 황보 실장님 전화로 소리 지름, 김민수 주먹으로 때림: by what, and not whose telephone.
  for (const person of out) if (!person.particle && person.part === "genitive" && !person.speaker && /^(?:로|으로)$/.test(tokens[person.at + 1]?.josa ?? "") && /^(?:전화|문자|카톡|톡|메일|메신저|단톡|단톡방|디엠|댓글|주먹|발|손|손바닥|몽둥이|막대기|빗자루|말|큰소리)$/.test(tokens[person.at + 1].stem)) Object.assign(person, { part: "loose", by: true });
  // 저 때문에 동생이 울었어요, 남편 탓을 해요, 언니 덕분에: whose doing it is, and not who does it.
  for (const person of out) if (!person.named && (!person.particle || person.particle === "의") && OVER_WHOM.test(tokens[person.at + 1]?.text ?? "") && !pausesAfter(tokens, person.at)) Object.assign(person, { part: "genitive", cause: true });
  for (let k = out.length - 2; k >= 0; k--) if (out[k + 1].cause && !out[k].cause && !out[k].particle && !out[k].named && out[k].at + 1 === out[k + 1].from) Object.assign(out[k], { part: "genitive", cause: true });
  // 윗집 공사 때문에, 언니 문제 때문에: nor whose doing of something it is.
  for (const person of out) if (!person.named && !person.cause && (!person.particle || person.particle === "의") && !tokens[person.at + 1]?.josa && /^(?:때문에|때문이|탓에|탓으로|덕분에)/.test(tokens[person.at + 2]?.text ?? "") && !out.some((p) => p !== person && p.from === person.at + 1) && !pausesAfter(tokens, person.at)) Object.assign(person, { part: "genitive", cause: true });
  for (const person of out) {
    const next = tokens[person.at + 1];
    if (person.named || person.cause || !next || pausesAfter(tokens, person.at)) continue;
    // 사무실 밖에서 욕하는 소리가 들렸어요: where, and not who.
    if (person.office && !person.particle && BESIDE_A_PLACE.test(next.stem) && /^(?:에서|에|으로)(?:는|도|만)?$/.test(next.josa)) { person.onlyOf = "place"; continue; }
    // 창고로 불러 욕했어요, 병원으로 갔어요: where to, and not who. Not 회사로 연락했어요.
    if (person.office && /^(?:로|으로)(?:는|도|만)?$/.test(person.particle) && /^(?:불[러렀]|부르|데리|데려|끌|옮|가[서고자니면는던]|갔|간|와|왔|온|오[고니면자는던]|나[가갔와왔오]|들어[가갔와왔오]|내려|올라|모이|모여|따라|돌아|뛰|이동|출근|복귀|달려)/.test(next.text)) { Object.assign(person, { onlyOf: "place" as const, part: "place" as const }); continue; }
    // 할머니 병원비 얘기하다가, 언니 결혼식 문제로: only what is talked of.
    const topic = tokens[person.at + 2]?.text ?? "";
    // 시아버님 생신 때, 언니 결혼식 날: only the time it was.
    if (!person.particle && !person.speaker && /^(?:생신|생일|생일날|결혼식|장례식|장례|제사|돌잔치|졸업식|입학식|환갑|칠순|팔순|회갑|기일|면회|병문안|퇴임식|송별회|잔치|상견례)$/.test(next.stem) && (/^(?:에|날|날에)$/.test(next.josa) || /^(?:때|때에|날|날에|전날|다음|이후|뒤|후|자리에서|자리)/.test(topic))) { Object.assign(person, { part: "genitive", onlyOf: "matter" }); continue; }
    if (!person.particle && !next.josa && !person.speaker && isListedNoun(next.text) && !meansSomeone(next.text, true) && /^(?:얘기|이야기|문제|일)(?:하|를|을|로|때문|가|는|도|만|$)/.test(topic)) { Object.assign(person, { part: "genitive", onlyOf: "matter" }); continue; }
    const body = BODY_PARTS.has(next.stem) || BODY_PARTS.has(next.text);
    if (person.office || (person.particle && !(person.particle === "의" || (body && endsItsName(tokens, person, out))))) continue;
    // 시우 폰 던져서: what one carries. 제 담벼락에 페인트를 끼얹었어요: and what something is put on.
    const theirs = (/^(?:에|에다|에다가)$/.test(next.josa) && !PLACE_OF.test(next.stem) && !WHEN_OR_HOW_MANY.test(next.stem) && /^(?:끼얹|뿌[리려렸린릴림]|붓|부어|부었|칠[하했]|낙서|던[지져졌진]|묻[히혀혔]|바[르른]|발[라랐])/.test(tokens.slice(person.at + 2, person.at + 6).map((t) => t.text).find((t) => /^(?:끼얹|뿌|붓|부어|부었|칠|낙서|던|묻|바르|발라|발랐)/.test(t)) ?? ""));
    // 우리 형 트럭 유리를, 저희 아버지 자전거 바퀴를: of a thing of theirs.
    const after = tokens[person.at + 2], ofThing = !body && !next.josa && !person.particle && !!after && /^[을를]$/.test(after.josa) && !pausesAfter(tokens, person.at + 1) && isListedNoun(next.text) && !meansSomeone(next.text, true) && !TALKED_OF.test(next.text) && !TALKED_OF.test(after.stem) && !meansSomeone(after.stem, true) && !PLACE_OF.test(next.text);
    if (ofThing || (body ? /^[을를도까지만에]*$/.test(next.josa) || BODY_PARTS.has(next.text) : theirs || (/^[을를]$/.test(next.josa) && !TALKED_OF.test(next.stem) && (!meansSomeone(next.stem, true) || (next.stem === "모자" && /^(?:벗|쓰|써|썼|씌|뺏|빼앗|던|찢|밟|집|눌러|잡아)/.test(after?.text ?? "")))))) {
      person.owns = true;
    } else if (!next.josa && CARRIED_ABOUT.test(next.text)) person.owns = "may";
    if (person.owns === true) {
      if (person.particle === "이" && person.part === "subject") Object.assign(person, { part: "genitive" });
    }
    if (person.speaker) continue;
    // 신랑 쪽 하객 한 분이: on whose side.
    if (/^(?:쪽|측)$/.test(next.text) && out.some((p) => p !== person && p.from === person.at + 2)) { person.onlyOf = "matter"; continue; }
    if (TALKED_OF.test(next.stem) && next.josa) person.onlyOf = "matter";
    // Not 형 방에서 저 때렸어요, with no particle on anyone.
    // 큰아버지 댁에 올라와서, 언니 집으로 찾아와: and so where someone goes.
    else if (PLACE_OF.test(next.stem) && (/^(?:에서|에서도|에서는|에서만)$/.test(next.josa) || (/^(?:에|으로|로|까지|에까지|에도)$/.test(next.josa) && /^(?:올라|내려|들어|찾아|쳐들어|와서|와|왔|온|오[고더]|가서|갔|들이닥|들이닥쳐|난입)/.test(tokens[person.at + 2]?.text ?? ""))) && !out.some((p) => p.at > person.at && p.part === "loose" && !p.particle)) person.onlyOf = "place";
  }
  // 김민수 등이, 최유나 외 두 명에게, 박지훈을 포함한 3명이: whoever is named, with the particle of them all.
  for (let k = out.length - 1; k >= 0; k--) {
    const end = out[k].points ? -1 : withOthers(tokens, out[k]);
    if (end < 0) continue;
    while (out[k + 1] && out[k + 1].at <= end) out.splice(k + 1, 1);
    Object.assign(out[k], { at: end, particle: tokens[end].text === "등" ? "" : tokens[end].josa || tokens[end].text.replace(/^등/, ""), part: partOf(tokens[end]) });
  }
  // 손님 한 분이, 친구 두 명이: the count takes the particle of whoever it counts.
  for (let k = out.length - 2; k >= 0; k--) {
    const [who, count] = [out[k], out[k + 1]];
    if (!/^(?:(?:다른 )?(?:한|두|세|네|몇|몇몇|여러|다섯|여섯|일곱|여덟|아홉|열|\d+) ?)(?:명|분|사람|놈|녀석)$/.test(count.text) || who.speaker || who.points || who.at + 1 !== count.from || (who.particle && tokens[who.at].text !== who.text)) continue;
    out.splice(k, 2, { ...who, at: count.at, particle: count.particle, part: count.part });
  }
  // 추 사장이라는 분이, 옹지후라는 남학생이: one, by the name.
  for (let k = out.length - 2; k >= 0; k--) {
    const [who, one] = [out[k], out[k + 1]], naming = /^(.*?)(?:이)?라(?:는|고 하는)$/.exec(tokens[who.at].text);
    // Not 검사라는 남자가, 직원이라는 사람이: what they say they are.
    const byName = (!!who.mention && !who.mention.ambiguous) || (/^[가-힣]{1,2} [가-힣]+$/.test(who.text) && ANY_SURNAME.has(who.text[0])) || meansSomeone(who.text.split(" ").at(-1)!, true) === null;
    if (who.speaker || who.office || !byName || !naming || !tokens[who.at].text.includes(who.text.split(" ").at(-1)!) || one.speaker || one.at > who.at + 2 || !/(?:^|[ 는])(?:분|사람|아이|애|학생|남학생|여학생|남자|여자|친구|형|누나|언니|오빠|아저씨|아주머니|청년|노인|직원|손님|환자)$/.test(one.text)) continue;
    out.splice(k, 2, { ...who, at: one.at, particle: one.particle, part: one.part, ...(one.named ? { named: true as const } : {}) });
  }
  // 단골 하나가, 신입 하나를: one of them, whose particle is on the count.
  for (const who of out) {
    const one = tokens[who.at + 1];
    if (who.speaker || who.particle || !one || !/^하나$/.test(one.stem) || !/^(?:이|가|은|는|을|를|한테|에게|께서)$/.test(one.josa) || pausesAfter(tokens, who.at) || tokens[who.at].text !== tokens[who.at].stem) continue;
    Object.assign(who, { at: who.at + 1, particle: one.josa, part: partOf(one) });
  }
  // 김민수랑 박지훈 둘이서, 언니 오빠 둘 다: how many they are, which is the part of the last of them and no one else.
  for (let k = out.length - 2; k >= 0; k--) {
    const [who, count] = [out[k], out[k + 1]];
    // 병태랑 우식이, 둘 다: past a comma only where the two of them are joined.
    if (!/^(?:둘|셋|넷|다섯)$/.test(count.text) || who.at + 1 !== count.from || (pausesAfter(tokens, who.at) && !(count.text === "둘" && out[k - 1] && out[k - 1].at + 1 === who.from && /^(?:와|과|랑|이랑|하고)$/.test(out[k - 1].particle)))) continue;
    // 민재랑 정우가 둘이서, 선배들이 셋이서, 저희는 둘이: who they are stands before it with a particle of its own.
    // The mention reader takes the 이 of 박지훈이 둘이서 for what friends add to a name (태린이 셋이서); it does the act either way.
    const own = who.part === "loose" && who.particle === "이" ? "subject" : who.part;
    if (/^(?:이|가|은|는|께서|도)$/.test(who.particle) && /^(?:subject|topic)$/.test(own)) out.splice(k, 2, { ...who, at: count.at, part: own, counted: true });
    // 저랑 둘이 있을 때, 언니랑 둘이서 갔어요: with whom.
    else if (who.part === "comitative" && who.particle) out.splice(k, 2, { ...who, at: count.at, ...(out[k - 1]?.part === "comitative" && out[k - 1].at + 1 === who.from ? { counted: true as const } : {}) });
    else if (!who.speaker && (!who.particle || tokens[who.at].text === who.text)) out.splice(k, 2, { ...who, at: count.at, particle: count.particle, part: count.part, counted: true });
  }
  // 박서준이라는 선배가, 성윤서라고 하는 학생이, 김민수란 애가: the name and who is called by it are one person.
  for (let k = out.length - 2; k >= 0; k--) {
    const [named, called] = [out[k], out[k + 1]];
    const unnamed = letterFor(named.text) || hidesName(named.text) || onlyMarks(named.text);
    if (named.speaker || called.speaker || (!unnamed && (!named.mention || named.mention.kind !== "person" || named.mention.ambiguous)) || (called.mention && !called.mention.ambiguous)) continue;
    const tail = afterName(tokens[named.at], named.end);
    const said = tail.endsWith("고") && /^(?:하는|하던|불리는|부르는)$/.test(tokens[named.at + 1].text) ? 1 : 0;
    if (!/^(?:이)?(?:라는|라던|란|라고)$/.test(tail) || called.from !== named.at + 1 + said) continue;
    // 훔친 사람이 민수라고 언니가 알려 줬어요: the sister says so. 해솔이라고 대학교 동기가 있어요: that is what the 동기 is called.
    if (tail.endsWith("고") && !said && !tokens.slice(called.at + 1, called.at + 4).some((t) => /^(?:있|계[시셨])/.test(t.text))) continue;
    out.splice(k, 2, { ...called, start: named.start, from: named.from, text: named.text, mention: named.mention, office: false, points: undefined, aka: [...(called.aka ?? []), called.text] });
  }
  // 채무자의 남동생이라는 사람이, 방장이라는 놈은, 아빠란 인간이: someone, by what they are or say they are.
  for (let k = out.length - 2; k >= 0; k--) {
    const [named, called] = [out[k], out[k + 1]];
    if (named.speaker || called.speaker || named.office || named.points !== undefined || called.points !== undefined || called.from !== named.at + 1) continue;
    if (!/^["'”’」』]?(?:이)?(?:라는|라던|란)$/.test(afterName(tokens[named.at], named.end)) || !/^(?:사람|인간|놈|자|분|남자|여자|애|친구|년|녀석|작자|양반|남성|여성|아저씨|아줌마|학생|새끼)(?:들)?$/.test(called.text)) continue;
    out.splice(k, 2, { ...called, start: named.start, from: named.from, text: tokens.slice(named.from, called.from).map((t) => t.text).join(" ").slice(named.start - tokens[named.from].start) + " " + called.text, aka: [...(named.aka ?? []), named.text] });
  }
  // 별명이 두꺼비인 친구가: by the nickname told of them, where they are read as someone already.
  for (const p of out) {
    const [, by] = /^(?:별명|닉네임|별칭)(?:이|은)$/.test(tokens[p.from - 2]?.text ?? "") ? /^["'“‘]?([가-힣A-Za-z0-9]{2,8}?)["'”’]?(?:이)?(?:인|라는|란)$/.exec(tokens[p.from - 1]?.text ?? "") ?? [] : [];
    if (by && !p.speaker && (!p.mention || p.mention.ambiguous)) Object.assign(p, { text: by, start: tokens[p.from - 1].start, end: tokens[p.from - 1].start + by.length, from: p.from - 1, aka: [...(p.aka ?? []), p.text], mention: undefined });
  }
  // '번개'라고 불리는 3학년이, 두더지라고 부르는 선배가: the same one.
  for (let k = out.length - 2; k >= 0; k--) {
    const [named, called] = [out[k], out[k + 1]];
    if (named.speaker || called.speaker || named.office || called.office || called.from !== named.at + 2 || !/^["'”’」』]?(?:이)?라고$/.test(afterName(tokens[named.at], named.end)) || !/^(?:불리는|불리던|부르는|부르던|하는)$/.test(tokens[named.at + 1].text)) continue;
    out.splice(k, 2, { ...called, start: named.start, from: named.from, text: named.text, aka: [...(called.aka ?? []), called.text], mention: named.mention ?? called.mention });
  }
  // 제 삼촌이라는 거짓말을, 형사라는 말로: what someone is said to be, and nobody who is there.
  for (let k = out.length - 1; k >= 0; k--) {
    const said = out[k], next = tokens[said.at + 1];
    if (said.speaker || said.office || said.points !== undefined || (said.mention && !said.mention.ambiguous) || !next || out[k + 1]?.from === said.at + 1) continue;
    if (!/^(?:이)?(?:라는|라던|란)$/.test(afterName(tokens[said.at], said.end))) continue;
    // Not 박 실장이라는 분양 상담사를, which is what someone is called.
    const man = out[k + 1];
    if (!(man && !man.speaker && man.from <= said.at + 3 && tokens.slice(said.at + 1, man.from).every((word, k) => !word.josa && isNoVerb(tokens, said.at + 1 + k)))) out.splice(k, 1);
  }
  // 저를 멍청이라고 불렀어요, 자기가 제 사촌이라고 했어요: what someone is called or said to be, and nobody who acts. Not 박정우라고 친구가 있어요, and
  // not 때린 사람은 같은 반 애라고 했어요, which tells whose act it was.
  for (let k = out.length - 1; k >= 0; k--) {
    const said = out[k], after = tokens.slice(said.at + 1, said.at + 5).map((t) => t.text);
    if (said.speaker || said.points !== undefined || !/^["'”’」』]?이?라고(?:는|도|만|까지)?$/.test(afterName(tokens[said.at], said.end)) || namesWhoseAct(tokens, said.at) >= 0) continue;
    // Not 박정우라고 친구가 있어요, but 저를 도둑이라고 욕하는 쪽지가 붙어 있었어요.
    if ((!CALLS.test(after[0] ?? "") && after.some((word) => /^(?:있|계[시셨])/.test(word))) || (said.mention && !said.mention.ambiguous && !after.slice(0, 2).some((word) => CALLS.test(word)))) continue;
    // 회사 동료라고, 경찰청 직원이라고: with the bare word before it that tells which.
    const which = out[k - 1], bare = which && !which.speaker && which.at === said.from - 1 && tokens[which.at].text === tokens[which.at].stem && !tokens[which.at].josa && !pausesAfter(tokens, which.at);
    if (bare) k--;
    out.splice(k, bare ? 2 : 1);
  }
  // 우리 애가, 저희 딸한테: the one, not the family and one of it, as 제 딸 is.
  for (let k = out.length - 2; k >= 0; k--) {
    const [ours, one] = [out[k], out[k + 1]];
    if (!ours.speaker || !/^(?:우리|저희)$/.test(ours.text) || ours.at !== ours.from || one.from !== ours.at + 1 || one.speaker || one.office || one.points !== undefined || !OF_THE_FAMILY.test(one.text) || pausesAfter(tokens, ours.at)) continue;
    out.splice(k, 2, { ...one, start: ours.start, from: ours.from, text: `${ours.text} ${one.text}`, aka: [...(one.aka ?? []), one.text] });
  }
  // 때린 건 작업반장 금 씨. 욕한 사람은 옆집 박 과장: whoever ends the note is named by it.
  const ends = out.find((p) => p.at === tokens.length - 1 && !p.particle && !p.named && !p.speaker && !p.office && p.from > 1);
  if (ends && namesWhoseAct(tokens, ends.from) >= 0) Object.assign(ends, { named: true, part: "subject" });
  // 남편 본인이, 가해자 본인은: the one before it, themselves.
  for (let k = out.length - 2; k >= 0; k--) {
    const [who, self] = [out[k], out[k + 1]];
    if (!SELF.test(self.text) || who.speaker || who.particle || who.at + 1 !== self.from || pausesAfter(tokens, who.at)) continue;
    out.splice(k, 2, { ...who, at: self.at, particle: self.particle, part: self.part });
  }
  // 다른 직원이, 같은 반 애들이, 새로 온 팀장님, 그 집 아들: with the words that say which one, which tell them from any other.
  for (const person of out) {
    if (person.speaker || person.points !== undefined || (person.mention && !person.mention.ambiguous) || SELF.test(person.text)) continue;
    // 술 취한 정 과장, 새로 온 최 대리: the surname tells which one already.
    // Not 옆 반 선생님, where 반 is a class.
    const [family, rank] = person.text.split(" "), of = tokens[person.from - 1]?.text ?? "", posted = !!rank && person.at === person.from + 1 && FAMILY.test(family) && RANK.test(rank) && !WHICH_ONE.some(([a, b]) => a.test(of) && b.test(family));
    let from = person.from;
    const free = (at: number) => at >= 0 && !tokens[at].said && !pausesAfter(tokens, at) && !out.some((o) => o !== person && !o.speaker && at >= o.from && at <= o.at);
    while (from > 0 && free(from - 1)) {
      const [two, one] = [tokens[from - 2], tokens[from - 1]];
      // 7번 테이블 손님, 3번 창구 직원: which one, by a number.
      if (two && free(from - 2) && /^\d{1,3}번$/.test(two.text) && /^(?:테이블|좌석|자리|방|룸|병상|침대|창구|라인|칸|버스|기사)$/.test(one.text)) { from -= 2; continue; }
      // 양 회원, 엄 고객: by a surname. Not 한 회원, 이 손님.
      if (/^[가-힣]$/.test(one.text) && !one.josa && FAMILY.test(one.text) && !/^[한두세네이그저전현각온본타새옛]$/.test(one.text) && tokens[from].start - one.end === 1 && /^(?:회원|손님|고객|환자|승객|학생|주민|입주민|조합원|수강생|간병인|보호사|세입자|상인|기사|어르신|여사|할머니|할아버지)(?:님)?$/.test(tokens[from].stem)) { from--; continue; }
      if (two && free(from - 2) && WHICH_ONE.some(([a, b]) => a.test(two.text) && b.test(one.text))) from -= 2;
      // Not 언니랑 사귀는 오빠가, where 언니랑 is of what tells which one.
      else if (/^(?:만나|사귀|동거하)[는던]$/.test(one.text) && /^(?:와|과|랑|이랑|하고)$/.test(two?.josa ?? "")) break;
      // 구두를 신고 사장님이: 신다, and no 신고 학생.
      else if (one.text === "신고" && !/^(?:학생|남성|여성|시민|주민|고객|직원|아동|가족)$/.test(tokens[from].stem)) break;
      // 욕을 한 사람은: who said it, and not one person.
      else if (one.text === "한" && /^[을를]$/.test(two?.josa ?? "")) break;
      else if ((!one.josa || /^(?:아는|만나는|사귀는|동거하는)$/.test(one.text)) && WHO_THEY_ARE.test(one.text) && !/^(?:그|이|저)$/.test(one.text)) from--;
      else if (WHAT_THEY_DO.some(([a, b]) => a.test(one.text) && b.test(tokens[from].stem))) from--;
      else break;
    }
    // 제 딸, 우리 손님: whose, not which. 우리 반 학생: which.
    if (from < person.from && MINE.test(tokens[from].text) && from + 1 === person.from && !WHICH_ONE.some(([a, b]) => a.test(tokens[from].text) && b.test(tokens[from + 1].text))) from++;
    if (from === person.from) continue;
    if (posted) person.from = from;
    else Object.assign(person, { text: tokens.slice(from, person.from).map((t) => t.text).join(" ") + " " + person.text, start: tokens[from].start, from });
  }
  // 오후에는 같은 사람이 저를 불렀어요: the one told of before. Not 같은 사람끼리, 너 같은 놈은.
  for (const person of out) {
    const again = !/^["'“‘]?(?:너|니|네|당신|자네|나|저|이|그|이런|저런|그런|쟤|걔)$/.test(tokens[person.from - 1]?.text ?? "") && !person.speaker && person.points === undefined && /^(?:subject|topic|dative|object)$/.test(person.part) ? /^(?:같은|동일한) (사람|분|인물|남자|여자|놈|손님|아저씨|아주머니)$/.exec(person.text) : null;
    if (again) person.points = /^(?:사람|분|인물|놈)$/.test(again[1]) ? "" : again[1];
  }
  // 우리 반 학생을: 우리 says which class, not whose the student is.
  for (let k = out.length - 1; k >= 0; k--) if (out[k].speaker && MINE.test(out[k].text) && out.some((o) => !o.speaker && o.from <= out[k].from && o.at > out[k].at)) out.splice(k, 1);
  // 키 큰 형이, 덩치 큰 선배가: tall, and no eldest brother.
  for (const who of out) if (/^큰 /.test(who.text) && /^(?:키|덩치|체격|몸집|목소리|눈)$/.test(tokens[who.from - 1]?.text ?? "")) { who.from -= 1; who.start = tokens[who.from].start; who.text = `${tokens[who.from].text} ${who.text}`; who.mention = undefined; }
  withWhatTheyAre(out, tokens);
  joinPeople(out, tokens);
  // 최유나의 동거인 박지훈이: only whose 박지훈 is.
  for (let k = 0; k < out.length - 1; k++) {
    const [whose, who] = [out[k], out[k + 1]];
    if (whose.particle === "의" && !whose.office && !who.speaker && who.mention && !who.mention.ambiguous && who.from === whose.at + 1 && who.from < who.at && /^(?:subject|topic)$/.test(who.part)) whose.onlyOf = "matter";
  }
  // 그 사람, 그 회사 사람, 이 인간: said of someone told of before. Not 이 과장, by a surname.
  for (const person of out) {
    if (person.speaker || person.points !== undefined || (person.mention && !person.mention.ambiguous)) continue;
    // 이 대리, 이 과장님: 이 is a surname before a post.
    if (/^이 (?:수석|책임|선임|사원|주임|대리|과장|차장|부장|팀장|실장|본부장|상무|전무|계장|교수|소장|단장|국장)(?:님)?$/.test(person.text)) continue;
    if (/^(?:그|이|저) [가-힣]/.test(person.text)) { if (!WHICH_ONE.some(([a, b]) => a.test(person.text[0]) && b.test(person.text.split(" ")[1]))) person.points = person.text.slice(2); }
    // 남궁 어르신이 이 어르신 등을 때림: 이 is a surname too, beside another of the kind.
    else if (pointed(person.from) && tokens[person.from - 1].text === "이" && out.some((p) => p !== person && p.text !== person.text && p.text.endsWith(` ${person.text}`) && !/^(?:그|이|저|옆|앞|뒤) /.test(p.text))) { person.from -= 1; person.text = `이 ${person.text}`; person.start = tokens[person.from].start; person.mention = undefined; }
    else if (pointed(person.from)) { person.points = person.text; person.from -= 1; }
    // 빵집 아가씨가 싹싹해요. 그런 애한테 소리를 질렀어요: her.
    else if (/^(?:그런|이런|저런) (?:애|아이|사람|분|학생|아가씨|여자|남자|친구)$/.test(person.text) && /^(?:한테|에게|께|을|를)$/.test(person.particle)) person.points = "";
  }
  // 해솔이 걔가, 김민수 그 인간이, 남편 그 사람한테: whoever stands right before is the one pointed at. Not 민형이 걔를 때렸어요, of two, nor 옆집 그 사람.
  for (let k = out.length - 2; k >= 0; k--) {
    const [named, they] = [out[k], out[k + 1]], told = tokens[named.at].text;
    // 쌀집 하는 변 씨, 그이가: said again after a pause, where the name has no part of its own.
    const again = pausesAfter(tokens, named.at) && !named.particle && /^(?:그이|그 ?(?:사람|양반|분|놈|인간)|걔)$/.test(they.text) && /^(?:subject|topic)$/.test(they.part);
    if (again && named.at + 1 === they.from && !named.speaker && !named.office && named.points === undefined && they.points !== undefined) { out.splice(k, 2, { ...named, at: they.at, particle: they.particle, part: they.part }); continue; }
    if (named.speaker || named.office || named.points !== undefined || they.points === undefined || they.speaker || named.at + 1 !== they.from || pausesAfter(tokens, named.at) || !THAT_ONE.test(they.text)) continue;
    const known = !!named.mention && !named.mention.ambiguous;
    if (!known && !(personKind(named.text.split(" ").at(-1)!) === "person" && !/(?:집|층|동|호)$/.test(named.text))) continue;
    const does = /^(?:subject|topic)$/.test(they.part), alone = told === named.text;
    if (does ? alone || (known && told === `${named.text}이`) : alone && !notesAnAct(tokens)) out.splice(k, 2, { ...named, at: they.at, particle: they.particle, part: they.part });
  }
  // 김민수를 비롯한 반 애들이, 김민수를 포함해 같은 반 애들이: one of them, by the particle of them all.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, all] = [out[k], out[k + 1]];
    if (!/^[을를]$/.test(one.particle) || !/^(?:비롯|포함)(?:한|해|해서|하여)$/.test(tokens[one.at + 1]?.text ?? "") || all.from > one.at + 4 || tokens.slice(one.at + 1, all.from).some((t) => !!t.josa)) continue;
    Object.assign(one, { at: all.from - 1, particle: "와", part: /^(?:dative|object|source)$/.test(all.part) ? all.part : "comitative", beside: all });
  }
  /** 김민수, or 가해자 2: told from any other. */
  const isNamed = (p: Participant) => (!!p.mention && !p.mention.ambiguous) || /\d$/.test(p.text);
  /** 김민수, 박지훈이; 김민수 및 박지훈이; 김민수 그리고 박지훈이: whether one stands bare before the next with only that between them. */
  const inRow = (k: number) => {
    const [one, other] = [out[k], out[k + 1]];
    if (!one || !other || one.speaker || other.speaker || one.particle) return false;
    return (other.from === one.at + 1 && pausesAfter(tokens, one.at)) || (other.from === one.at + 2 && /^(?:[및&＆]|그리고)$/.test(tokens[one.at + 1].text));
  };
  /** Whether the two are of one list. Not 엄마, 아빠가 저를 때렸어요 or 선생님, 김민수가 저를 때렸어요, which may be told to the first. */
  const listed = (k: number) => {
    const [one, other] = [out[k], out[k + 1]];
    // 박지훈 최유나 둘이: bare names one after another, and counted.
    if (!inRow(k)) return !one.particle && other.from === one.at + 1 && !pausesAfter(tokens, one.at) && (one.part === "comitative" || (!!other.counted && isNamed(one) && isNamed(other)));
    return other.from === one.at + 2 || (isNamed(one) ? isNamed(other) || inRow(k - 1) || inRow(k + 1) : !isNamed(other) && (inRow(k - 1) || inRow(k + 1)));
  };
  /** 선우찬 of 저와 제 파트너 선우찬 씨한테, 복태양 of 뒷자리의 기세훈과 앞자리의 복태양이: whoever comes next, past the words that tell whose or which they are. */
  // 나랑 옆 창구 박 주사님한테: nor where they sit.
  const nextTo = (k: number) => { let j = k + 1; while (out[j + 1] && out[j].office && !out[j].particle && out[j].at + 1 === out[j + 1].from) j++; while (out[j + 1] && out[j].part === "genitive" && (out[j].speaker || out[j].points !== undefined || /^(?:그|그녀|걔|그분|자기|본인)$/.test(out[j].text)) && (out[j].at + 1 === out[j + 1].from || (out[j].at + 2 === out[j + 1].from && /^(?:친구|동료|후배|선배|동생|형|누나|언니|오빠|남편|아내|애인|지인|일행)$/.test(tokens[out[j].at + 1].text)))) j++; return out[j]; };
  const rightAfter = (one: Participant, other: Participant) => other.from > one.at && other.from - one.at <= 3 && tokens.slice(one.at + 1, other.from).every((t) => t.josa === "의" || /^(?:옆|앞|뒤|같은|다른|옆자리|앞자리|뒷자리|옆방|옆집|윗집|아랫집|옆창구|창구|반|팀|부서|교대|야간|주간|신입|담당)$/.test(t.text) || /^(?:제|내|우리|저희|그|그의|친구|동료|후배|선배|동생)$/.test(t.text) || (/인$/.test(t.text) && meansSomeone(t.text.slice(0, -1), true) === "person"));
  /** 김민수나 박지훈이, 엄마 또는 아빠가: one of the two, whichever it was. */
  const orElse = (k: number) => {
    const [one, other] = [out[k], out[k + 1]];
    if (!((/^이?나$/.test(one.particle) && other.from === one.at + 1 && !pausesAfter(tokens, one.at)) || (!one.particle && other.from === one.at + 2 && OR.test(tokens[one.at + 1].text)))) return false;
    one.either = other.either = true;
    return true;
  };
  // 저와 누나에게, 저랑 동생을, 김민수, 박지훈에게: both, by the particle of the second. Not 저와 언니가, who did it together, nor
  // 저랑 병원에 갔어요.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, other] = [out[k], nextTo(k)];
    if (!/^(?:dative|object|source)$/.test(other.part) || other.office || one.beside) continue;
    if (listed(k) || orElse(k)) { Object.assign(one, { part: other.part, beside: other }); continue; }
    if (one.part !== "comitative" || !/^(?:와|과|랑|이랑|하고)$/.test(one.particle) || !rightAfter(one, other) || pausesAfter(tokens, one.at)) continue;
    if (LIKENED.test(other.text) || ANOTHER_PLACE.test(other.text) || /^(?:가(?!리키|로막|두|격|해)|갔|찾아[가갔]|오|왔|놀러|다녀)/.test(tokens[other.at + 1]?.text ?? "")) continue;
    // 저는 언니랑 김민수를 고소했어요, 제가 친구랑 선생님한테 말했어요: with one's own, not to both. 엄마랑 아빠를, 민수랑 지훈이를: to both.
    // 저랑 언니랑 김민수를 만났어요: nor to 언니, who is with 저.
    if (!one.speaker && out.some((p) => p.speaker && p.at < one.from && (/^(?:subject|topic)$/.test(p.part) || (p.part === "comitative" && p.at + 1 === one.from))) && ONES_COMPANY.test(one.text) && !ONES_COMPANY.test(other.text)) continue;
    Object.assign(one, { part: other.part, beside: other });
  }
  // 김민수랑 박지훈이 저를 때렸어요, 김민수, 박지훈이: both did it, where it was not done to each other. Not 저랑 친한 언니가, 민수랑 같이.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, other] = [out[k], nextTo(k)];
    if (one.office || other.office || !(/^(?:subject|topic)$/.test(lastOf(other).part) || lastOf(other).counted) || one.points !== undefined || one.beside) continue;
    const next = rightAfter(one, other) || (other.from === one.at + 2 && /^(?:그|자기)$/.test(tokens[one.at + 1].text));
    if (!listed(k) && !orElse(k) && (!next || pausesAfter(tokens, one.at) || !/^(?:와|과|랑|이랑|하고)$/.test(one.particle))) continue;
    if (LIKENED.test(other.text) || (one.speaker && ANOTHER_PLACE.test(other.text))) continue;
    one.beside = other;
  }
  // 저는 고모랑 삼촌이랑 다퉜어요, 엄마도 아빠도 저를 안 믿어요: both, the particle said with each. Who did it, where no one else is said
  // to have and it was done to someone: 언니랑 오빠랑 저를 때렸어요.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, other] = [out[k], out[k + 1]];
    if (one.beside || one.office || other.office || one.points !== undefined || other.from !== one.at + 1 || pausesAfter(tokens, one.at)) continue;
    if (![one, other].every((p) => p.part === "comitative" && /^(?:와|과|랑|이랑|하고)$/.test(p.particle)) && ![one, other].every((p) => p.part === "loose" && p.particle === "도") && !(lastOf(other).part === "subject" && /^(?:랑|이랑|하고|도)$/.test(one.particle) && one.particle.replace(/^이/, "") === other.particle.replace(/^이/, ""))) continue;
    one.beside = other;
    if (!out.some((p) => /^(?:subject|topic)$/.test(p.part)) && out.some((p) => p.from > other.at && /^(?:object|dative|source)$/.test(p.part))) other.part = "subject";
  }
  // 저를 두고 싸웠어요: over whom, not with whom.
  for (const person of out) if (QUARREL.test(overWhat(tokens, person.at + 1))) person.part = "loose";
  // 팀원들 앞에서, 제 옆에서, 애들 보는 앞에서: before whom, not who.
  for (const person of out) {
    const next = tokens[person.at + 1]?.text ?? "", bare = !person.particle || (person.speaker && tokens[person.at].text === person.text);
    if (pausesAfter(tokens, person.at) || (!bare && !/^(?:이|가|께서|도)$/.test(person.particle))) continue;
    if (bare && /^(?:앞에서|앞에|옆에서|옆에|뒤에서|곁에서|면전에서|몰래)(?:는|도|만)?$/.test(next)) person.part = "front";
    if (looksOnFrom(tokens, person.at + 1)) person.part = "front";
  }
  // 그 사람이, 규현이가요, 저한테 화를 냈어요: by the name said right after.
  for (let k = 0; k + 1 < out.length; k++) {
    const [one, other] = [out[k], out[k + 1]];
    if (one.points !== undefined && !one.speaker && !one.same && /^(?:subject|topic)$/.test(one.part) && other.part === "subject" && !other.speaker && !other.office && other.points === undefined && other.from === one.at + 1 && pausesAfter(tokens, one.at)) one.same = other;
  }
  // 박지훈 이서연이 저를 때렸어요: both, by two whole names side by side. Not 박지훈 이서연 폰을.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, other] = [out[k], out[k + 1]], inFull = (p: Participant) => p.mention?.kind === "person" && !p.mention.tentative && p.text.length === 3 && ANY_SURNAME.has(p.text[0]) && isGivenName(p.text.slice(1));
    if (one.part === "loose" && !one.particle && !one.beside && other.part === "subject" && /^[이가]$/.test(other.particle) && other.from === one.at + 1 && !pausesAfter(tokens, one.at) && inFull(one) && inFull(other)) Object.assign(one, { part: "subject", beside: other });
  }
  // 환자 이송 직원을, 손님 응대 직원에게: one person, by what the post is for.
  for (let k = out.length - 2; k >= 0; k--) {
    const [one, other] = [out[k], out[k + 1]];
    if (!one.particle && !one.speaker && !one.named && COMES_BY.test(one.text) && other.from === one.at + 1 && POST_FOR.test(tokens[other.from].text) && other.at > other.from) out.splice(k, 2, { ...other, text: `${one.text} ${other.text}`, start: one.start, from: one.from });
    else if (!one.particle && !one.speaker && !one.named && COMES_BY.test(one.text) && other.from === one.at + 2 && POST_FOR.test(tokens[one.at + 1].text)) out.splice(k, 2, { ...other, text: `${one.text} ${tokens[one.at + 1].text} ${other.text}`, start: one.start, from: one.from });
  }
  // 간호사 유미나 환자 보호자에게 폭행당함, 경비원 조성훈 입주민에게 맞음: a post with its name, and then whoever did it.
  for (let k = out.length - 1; k >= 0; k--) {
    const both = out[k], cut = both.at > both.from && /^(?:에게|한테|께|에게서|한테서)$/.test(both.particle) && !both.speaker ? tokens.findIndex((t, at) => at > both.from && at <= both.at && (COMES_BY.test(t.stem) || /^(?:승객|입주민|주민|취객|민원인|행인|학생)$/.test(t.stem))) : -1;
    if (cut < 0 || !/^[가-힣]{3}$/.test(tokens[cut - 1].text) || !ANY_SURNAME.has(tokens[cut - 1].text[0]) || isListedNoun(tokens[cut - 1].text)) continue;
    const one = { ...both, text: tokens.slice(both.from, cut).map((t) => t.text).join(" "), end: tokens[cut - 1].end, at: cut - 1, particle: "", part: "loose" as const, mention: undefined, aka: undefined };
    out.splice(k, 1, one, { ...both, text: tokens.slice(cut, both.at).map((t) => t.text).concat(tokens[both.at].stem).join(" "), start: tokens[cut].start, from: cut, aka: undefined });
  }
  // 3번 테이블 손님 간호사에게 욕설함, 보호자 이서연 직원을 밀침: whoever came, and then whoever works there. Not 환자 보호자에게.
  for (let k = out.length - 1; k >= 0; k--) {
    const both = out[k], cut = both.at - both.from >= 1 && /^(?:에게|한테|께|을|를|의)$/.test(both.particle) && !both.speaker ? tokens.findIndex((t, at) => at >= both.from && at < both.at && COMES_BY.test(t.text)) : -1;
    if (cut < 0 || out.some((p) => p !== both && /^(?:subject|topic)$/.test(p.part)) || POST_FOR.test(tokens[cut + 1].text) || !WORKS_THERE.test(tokens.slice(cut + 1, both.at).map((t) => t.text).concat(tokens[both.at].stem).join(" "))) continue;
    const came = { ...both, text: tokens.slice(both.from, cut + 1).map((t) => t.text).join(" "), end: tokens[cut].end, at: cut, particle: "", part: "subject" as const, mention: undefined, aka: undefined };
    out.splice(k, 1, came, { ...both, text: tokens.slice(cut + 1, both.at).map((t) => t.text).concat(tokens[both.at].stem).join(" "), start: tokens[cut + 1].start, from: cut + 1, aka: undefined });
  }
  // 총무를 맡은 박지훈 씨와는, 반장을 맡고 있는 하윤이가: the post they hold, by which they are called elsewhere.
  for (let k = out.length - 2; k >= 0; k--) {
    const [post, holder] = [out[k], out[k + 1]], between = tokens.slice(post.at + 1, holder.from).map((t) => t.text).join(" ");
    if (post.speaker || post.office || holder.speaker || holder.office || !/^[을를]$/.test(post.particle) || !/^(?:맡은|맡던|맡았던|지낸|맡고 (?:있는|있던|계신|계시는)|맡아 (?:온|주신|주는))$/.test(between)) continue;
    out.splice(k, 2, { ...holder, aka: [...(holder.aka ?? []), post.text] });
  }
  // 편 회장이라는 분이: 편 회장, and no 회장이라는 분.
  for (let k = out.length - 1; k >= 0; k--) {
    const called = /^([가-힣]{2,6}?)(?:이라는|라는|이란|란) ?(?:분|사람|친구|애|아이|놈|양반|직원|학생)$/.exec(out[k].text)?.[1];
    // Not 천둥이라는 사람, of whom that is all one knows.
    if (!called || out[k].speaker || !(RANK.test(called.replace(/님$/, "")) || ROLE_NOUNS.has(called)) || (out[k].mention && !out[k].mention!.ambiguous)) continue;
    const before = tokens[out[k].from - 1], surname = !!before && /^[가-힣]$/.test(before.text) && FAMILY.test(before.text) && !/^[한그이저전현]$/.test(before.text) && tokens[out[k].from].start - before.end === 1;
    Object.assign(out[k], surname ? { text: `${before.text} ${called}`, start: before.start, from: out[k].from - 1 } : { text: called });
    for (let j = out.length - 1; j >= 0; j--) if (j !== k && out[j].from >= out[k].from && out[j].at <= out[k].at) { out.splice(j, 1); if (j < k) k--; }
  }
  // 저희 첫째가, 우리 막내를: whose child it is, and no one else there.
  for (let k = out.length - 2; k >= 0; k--) if (out[k].speaker && /^(?:저희|우리|제|내)$/.test(out[k].text) && out[k + 1].from === out[k].at + 1 && !out[k + 1].speaker && !out[k + 1].office && /^(?:첫째|둘째|셋째|넷째|막내|막둥이|(?:큰|작은)(?:애|아이|딸|아들|놈)|애|아이|애들|아이들)(?: |$)/.test(out[k + 1].text)) out.splice(k, 1);
  // 야 이 새끼야 하면서 욕했어요: what someone is called to their face. Not 범인은 이 새끼야.
  const toTheirFace = (person: Participant) =>
    /^(?:야|아)$/.test(person.particle) && THAT_ONE.test(person.text) &&
    (/^["'“‘]?야[,!]?$/.test(tokens[person.from - 1]?.text ?? "") || /^["'”’]?(?:하|라고|이러|그러|소리|욕|고함|외|했)/.test(tokens[person.at + 1]?.text ?? ""));
  return out.some(toTheirFace) ? out.filter((person) => !toTheirFace(person)) : out;
}

/** 다, 뻔히, 버젓이, 모여: how those looking on do so, before 보는 앞에서 and 있는 데서. */
const LOOKING_HOW = /^(?:다|모두|전부|뻔히|빤히|버젓이|멀쩡히|같이|함께|다같이|옆에|옆에서|모여|앉아|서)$/;
/** (아들이) 보는 앞에서, (다들) 듣는 데서, (직원들이) 다 모여 있는 자리에서, (아이가) 자는 옆에서: whether these are the words after whoever only looks on. */
function looksOnFrom(tokens: Eojeol[], from: number) {
  let at = from;
  while (at < from + 3 && LOOKING_HOW.test(tokens[at]?.text ?? "")) at++;
  const looks = tokens[at]?.text ?? "";
  return /^(?:보|있|없|듣|지켜보|쳐다보|바라보|구경하|계시|자)는$|^(?:모인|계신)$|^(?:보|자|지켜보|놀)고$/.test(looks) && /^(?:(?:앞|옆|가운데|와중)(?:에서|에|서)?|(?:데|자리|곳)(?:에서|서))(?:는|도|요)?$/.test(tokens[at + (looks.endsWith("고") ? 2 : 1)]?.text ?? "");
}

// ---- the frame of each act ----------------------------------------------------------------------------------------

export type Frame = {
  predicate: Predicate;
  /** The tokens of the clause: from the end of the predicate before it to its own (to the end of the sentence for the last). */
  from: number;
  to: number;
  words: string[];
  /** 욕 of 욕을 했어요, 연락 of 연락이 왔어요, 화 of 화를 냈어요: the noun a light verb goes with, and its token. */
  noun?: string;
  nounAt?: number;
  /** Who stands in the clause, and which of them stand before a verb inside another clause. */
  people: Participant[];
  nested: Set<Participant>;
  /** 채율이 대신 제가, 형이 아니라 동생이: who is told of only as not the one. */
  out: Set<Participant>;
  /** 제가 못 나가게 문을 잠갔어요, 남편 모르게 돈을 보냈어요: whom it was to keep from something or to let know, so that someone else did it. */
  meantFor?: Participant[];
  /** 휴대폰이, 소문이: a noun with 이 or 가 that is no one. */
  thing?: string;
  /** 계약은 만료되었습니다, 간판은 그대로예요: a noun with 은 or 는 that is no one. */
  topicThing?: string;
  /** 증거가 없다고 넘어갔어요, 날이 밝으면 가라고 했어요: such a noun before a verb inside what is said or told of. */
  innerThing?: string;
  /** 그랬더니, 그래서, 근데: what joins the clause to the sentence before it. */
  joint?: string;
  /** 돈, 사진, 어깨: the nouns of the clause what is done is done to, the nearest first. */
  objects: string[];
  /** 남의 돈을 훔쳤어요, 다른 사람의 물건을 가져갔어요: it is done to what is someone else's, not the writer's own. */
  notMine?: true;
  /** 신고하면 of 신고하면 죽이겠다고 했어요: the condition what is said comes with. */
  onlyIf?: Predicate;
  /**
   * 남편이 저를 때린 (걸 신고했어요): an act inside the clause after it, told as what was seen, known, admitted or heard; or, as
   * "whose", one that tells which one is meant (저를 때린 사람은, 빌려준 돈을, 하윤이가 때린 애가); or, as "when", one that tells
   * since when, how often or why (저를 때린 뒤로 잠을 못 자요, 욕할 때마다, 때리는 바람에).
   */
  aside?: "seen" | "heard" | "whose" | "when";
  /** 사람, 돈, 애: the noun such an act tells of. */
  head?: string;
  /** 저를 때린 건 김민수래요, 김민수일 거예요: the clause around it tells an aside only as heard, or supposes it. */
  held?: Held["held"];
  /** 저를 때린 건 김민수가 아니에요, 제가 때렸다는 건 거짓말이에요: the clause around it denies an aside. */
  not?: Held["not"];
  /** 서로 때렸어요, 서로에게 연락을 안 했어요: what the two of them did to each other. */
  each?: true;
  /** 김민수 of 김민수도 때리고 박지훈도 때렸어요: who stands in the clause before as whoever has 도 does here, so neither did it to the other. */
  too?: Participant;
  /** 정하윤 of 정하윤은 박지훈이 자신을 밀치고 욕했다고 말했다: who tells what leads up to what they are quoted for. */
  toldBy?: Participant;
  /** 남편 of 남편은 언니가 말렸는데도 저를 때렸어요: whom the sentence is told of, before a clause of someone else's. */
  headed?: Participant;
  /** 저를 때린 적 없다고 했어요, 때리지 않았다고 말했다: whether what is said is that it was never done (parties.ts sets that). */
  never?: true;
  /** 그러자 내 팔을 잡았어, 그랬더니 욕을 했습니다: whether it comes upon what was just told (parties.ts sets that). */
  upon?: true;
  /** 이랑 씨 of 이랑 씨가 만든 접시를 던져 깨뜨렸습니다: whose the thing is, by a clause of its own. */
  madeBy?: Participant[];
  /** 이모 of 고모부가 이모 시계를 밟았어요: whose the thing is that a harm is done to, where no one else is written that it was done to. */
  ofOwner?: Participant;
  giftOf?: true;
  /** 네가 조심하라고 했던 (박지훈): of whoever the words are written to. */
  ofYou?: true;
  /** 회사로 찾아가겠다고 문자를 보냈습니다: whether what is said threatens (parties.ts sets that). */
  menaces?: true;
  /** 부엌으로 와서 (내 손목을 잡아끌었다): what someone did on the way to harm. */
  leadsToHarm?: true;
  /** 그런데도, 또, 그 뒤로도: whether the sentence says that something goes on as before. */
  continues?: true;
  /** 대신 전화를 받았어요: whether it was done in someone's place. */
  instead?: true;
  /** 고모부 of (컵을 던졌어요.) 고모부가요: who did it, said as an afterthought. */
  later?: Participant;
  /** Whoever did the harm of it, as the one who wrote the text said when asked. The text itself does not say. */
  answered?: Participant;
  /** 형 of (형한테 욕을 했고) 저한테도 했어요: whom the clause before was done to, and who is not the one doing it here. */
  alike?: Participant[];
  /** 방춘배 of 새 주방장으로 방춘배 씨가 왔어요: who has just come, and whom the text mostly goes on about. */
  newcomer?: Participant;
  /** 손자 of 손자가 공을 놓치자 (코치가 소리를 질렀어요): whose doing something came right after, and who mostly bears it. */
  trigger?: Participant;
  /** 고모는 삼촌이 소리를 질러서 신고하겠다고 했어요: what someone says they will do of what someone else did, and no threat to whoever hears it. */
  inAnswer?: true;
  /** 발로 차서 부쉈다고 의심하는 사람들이 있어요: what leads up to something that is only suspected. */
  suspected?: true;
  /** 형이 때렸다고 (엄마가 알려 줬어요): an aside that someone in the clause after it says. */
  teller?: true;
  /** 언니가 때렸어요?, 언니가 때린 거예요?: asks whether it was done. */
  asked?: true;
  /** 저를 때리는 꿈을 꿨어요, 저를 도와준 사람은 없었어요: it tells only that nothing of the kind was done. */
  empty?: true;
  /** 문제는 박사과정 선배예요, 상대는 옆집 아저씨예요: `names` is introduced as the one the trouble is with. */
  introduces?: true;
  /** 저를 때린 건 김민수예요: whom the clause names, so that the text goes on about them. */
  names?: Participant;
  /** 담임은 김민수가 저를 안 때렸다고 했어요: what is said is of someone else, and is neither what who says it does nor denies. */
  passesOn?: true;
  /** 저 of 박지훈이 저한테 "너 맞을래?"라고 했어요: outside the marks, and so whoever the words are said to. */
  beyond?: Participant[];
  /** 돈을 뺏겼다고 of 경찰에 돈을 뺏겼다고 신고했어요: what is told, where the clause is of the telling of it (told-to.ts). */
  tells?: Predicate;
  /** 경찰 of 경찰에 돈을 뺏겼다고 신고했어요: whoever is told, and did none of it. */
  toldTo?: Participant[];
  /** 언니한테 맞았다고 말했어요: as well hit by her as telling her. */
  unclear?: true;
  /** 죽이겠다는 of 죽이겠다는 말을 들었어요: what the words are that the clause tells of hearing, getting or saying, which of these (carried.ts), and whoever they came from or went to. */
  carries?: { of: Frame; how: Carried; by?: Participant };
  /** 이모가 욕하는 소리를 (언니가 들었어요): only heard, and what was heard is told by itself. */
  hears?: true;
  /** 돈을 갚겠다고 한 (뒤로), 제가 때렸다고 신고한 (날): what an aside tells is the saying, not what was said. */
  saying?: true;
  /** 저를 때린 뒤로 (잠을 못 자요): of the clause around it, what it tells the time or the reason by. */
  since?: Frame;
  /** 저한테 화를 냈어요, 제 안경을 밟았어요, 때리더라고요: by its form alone, not what the one who writes did. */
  notMe?: true;
  /** 네 짐 다 내놓겠다고 했어요, 너 죽는다고 했어요: said to whoever it calls 너, the one who writes where no one else is named as hearing it. */
  toYou?: true;
  /** 물어보니 형이 돌을 던졌대요: what someone answers of themselves, who was asked and is not named again. */
  answers?: true;
  /** 엄마 of 엄마한테 이르면 죽인다고 했어요: whoever is only in what is said to have to happen first. */
  ofIf?: Participant[];
  /** 회사 of 회사에 알리겠다고 협박했어요, 가족들 of 사진을 가족들한테 보내겠다고 했어요: whom what is said to be coming would go to, and not whom it is said to. */
  wouldGoTo?: Participant[];
  /** 언니 of 언니가 말렸는데도 (저를 때렸어요): whoever the clause before is of only stood by, and someone else did this. */
  notThem?: Participant[];
  /** 최유나 of 컵을 깬 건 최유나인데 욕은 제가 먹었어요: who was just said to have done something else, and is not whoever this came from. */
  /** 아들이 그러는데 하윤이가 때렸대요: `again` is the child who tells of it, as a guess. */
  byChild?: true;
  /** 남편 of 남편이 돌아가라고 했는데 제 화분을 깨뜨렸어요: whoever told them to stop or to leave, right before the harm. */
  stopper?: Participant;
  notFrom?: Participant[];
  /** 박지훈 of 욕을 들었어요. 상대는 박지훈이었어요, me of 고모부가 밀어서 무릎이 까졌어요: the side of a harm the clause leaves out, where the text around it says who. */
  otherSide?: Participant | "me";
  /** 신 차장이 욕을 했다고 합니다, 권태오가 제 아들을 때렸다고 했어요: what others say was done, and by whom; not said by them. */
  hearsay?: true;
  /** 때렸대요, 욕했답니다: in a sentence told as others have it. */
  retold?: true;
  /** 엄 씨가 한 것 같아요, 최유나가 그런 게 아니에요: who did, or did not do, what was told right before. */
  didThat?: true;
  /** (건물 주인한테 욕을 들었다.) 나한테 그랬다: whoever did what was told before does this. */
  soToMe?: true;
  /** 자기 of 부태민이 자기 머리카락을 잡아당겼다고 했어요: done to whoever tells of it. */
  ofTeller?: true;
  /** 언니가 때렸다고 들었는데 (사실은 남편이 그랬대요): said later not to be so. */
  setRight?: true;
  /** 욕한 적 없어요 of 때리거나 욕한 적 없어요: the act this one is told in one breath with, so that what denies or doubts it does the same to this. */
  or?: Frame;
  /** 누가 제 차를 긁었어요, 모르는 번호로 협박 문자가 왔어요: done by, or from, someone the one who writes does not know. */
  unknownDoer?: true;
  /** 삼촌이 저를 때리는 줄 알았어요: what someone took it for, and so it is not of whoever stands inside. */
  supposed?: true;
  /** 저 of 언니가 저를 때린 게 아니라 (남편이 때렸어요): whom it was done to all the same, though someone else did it. */
  again?: Participant;
  /** 저 of 언니가 말렸는데도 저를 때렸어요: whom the clause after it is done to, and so not whom 언니 stopped. */
  spares?: Participant[];
  /** 관리인이 달려와서 (그 사람을 말렸어요): whoever did what the clause before tells goes on to do this. */
  goesOn?: true;
  /** The same for certain: they came to do it to someone it names, or to stop it, or did to them as well what they had done to another. */
  comesTo?: true;
  /** 제가 이모한테 빌려준 (돈을 안 갚아요): the clause inside that tells whose what is given back is, and who has it. */
  lent?: Frame;
  /** 형이 저를 때릴 줄은 (몰랐어요): done, though its verb tells of what was to come. */
  unforeseen?: true;
  /** 제가 화가 나서 (컵을 던졌어요), 제가 술에 취해서: so the one who writes says that they did it. */
  roused?: true;
  /** 이모 of 이모가 부탁해서 (돈을 빌려줬어요): who asked for it, and so gets what is given and does not give it. */
  asker?: Participant;
};
/** 원 of 삼백만 원, 5천만 원을: the last word of an amount written as more than one, or the word itself. */
export function amountEnd(tokens: Eojeol[], at: number): number {
  const isNumber = (k: number) => /^[\d,.일이삼사오육칠팔구십백천만억]+$/.test(tokens[k]?.text ?? "");
  let end = at;
  while (isNumber(end) && (isNumber(end + 1) || /^(?:[백천만억]*)(?:원|달러|엔)(?:$|을|이|은|도|만|씩|짜리|어치|정도|까지)/.test(tokens[end + 1]?.text ?? ""))) end++;
  return isNumber(end) && end > at ? at : end;
}
/** 달려와서, 소리를 지르고, 욕을 하면서: how a clause ends whose doer goes on to do what the next tells. Not 때려서, after which another may act. */
const goesOn = ({ predicate: { link, form }, words }: Frame) => link === "and" || link === "while" || (link === "so" && (/(?:오|가|나타나|나서|내려|올라)$/.test(form.stem) || /^(?:놀러|먹으러|보러|자러|사러|만나러|따지러|[가-힣]+(?:하러|으러)) ?(?:와|왔다|들어와|나와)서/.test(words.slice(-2).join(" "))));
const BEFORE_ANOTHER = /^(?:시키|없|같|싶|되|생기|나)$/, ENDS_IN_A = /[ㅏㅐㅓㅔㅕㅘㅙㅝㅞ]/, ENDS_ALONE = new RegExp(`(?:[다라대래네데냐야까나자]|[${PAST}]어|하여|않아|있어|부터)$`);
/**
 * 아저씨가 달려와, 형이 문을 열어, 이모가 술에 취해: a verb in 아 or 어 that leads on to the next one, of the same person. Not 때렸어, where a clause ends, nor
 * 시켜, 않아 and 통보하여, after which another may act.
 */
function leadsOn({ predicate: { link, form, last, quote }, people, nested, out }: Frame, tokens: Eojeol[]) {
  const word = tokens[last].text, end = decompose(word.at(-1) ?? "");
  if (!people.some((p) => !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part))) return false;
  return link === "final" && quote === undefined && last + 1 < tokens.length && !form.copula && !form.denied && !!end && !end.final && ENDS_IN_A.test(end.vowel) && !ENDS_ALONE.test(word) && !BEFORE_ANOTHER.test(form.stem) && !pausesAfter(tokens, last);
}
/** 화가 나다, 열받다, 욱하다, 술에 취하다: what makes one do what the next clause tells. */
const ROUSED = /^(?:(?:화|짜증|성질|열|분통)(?:나|터지|받|뻗치)|화나|짜증나|성질나|열받|빡치|욱하|흥분하|취하|술취하)$/;
/** 빌려주다, 보내다, 거절하다: what one does for or to whoever asked. */
const GIVES = /(?:주|드리|보내|부치|건네|맡기|넘기|입금하|송금하|이체하|거절하|거부하)$/;
/** 부탁하다, 사정하다, 매달리다: to ask. */
/** 가만 안 둔다, 죽여 버린다: what only a threat says. */
const FRIGHTENS = /가만 ?(?:안|못|두지)|가만두지|죽여|죽인다|죽을 ?줄|밤길|두고 ?보|각오해|(?:후회하|망하|못 ?살|고생하|비참하|피눈물 ?(?:나|흘리))게 (?:해|만들|될|하)|무사하지|본때|쓴맛|손 ?봐 ?주|큰코|뼈도 못/;
/** 욕설, 협박, 고함, 신고: what was done, told in one word. */
/** 협박했다고, 놀렸다며: what is said to have been. Not 하겠다고, 있다고. */
const saysOfThePast = (word: string) => { const stem = /^(.*[가-힣])다(?:고|며|면서|는)/.exec(word)?.[1]; return !!stem && finalOf(stem) === "ㅆ" && !/[겠있]$/.test(stem); };
const DONE_IN_A_WORD: Record<string, Form> = {
  욕: { stem: "하", noun: "욕" }, 욕설: { stem: "하", noun: "욕설" }, 폭언: { stem: "하", noun: "폭언" }, 막말: { stem: "하", noun: "막말" }, 고함: { stem: "지르", noun: "고함" }, 고성: { stem: "지르", noun: "고함" }, 협박: { stem: "협박하", noun: "협박" }, 위협: { stem: "위협하", noun: "위협" },
  신고: { stem: "신고하", noun: "신고" }, 사과: { stem: "사과하", noun: "사과" }, 항의: { stem: "항의하", noun: "항의" }, 고소: { stem: "고소하", noun: "고소" }, 통화: { stem: "통화하", noun: "통화" }, 전화: { stem: "전화하", noun: "전화" }, 얘기: { stem: "얘기하", noun: "얘기" }, 이야기: { stem: "이야기하", noun: "이야기" }, 대화: { stem: "대화하", noun: "대화" }, 연락: { stem: "연락하", noun: "연락" }, 상담: { stem: "상담하", noun: "상담" }, 면담: { stem: "면담하", noun: "면담" },
  폭행: { stem: "폭행하", noun: "폭행" }, 구타: { stem: "구타하", noun: "구타" }, 조롱: { stem: "조롱하", noun: "조롱" }, 발길질: { stem: "하", noun: "발길질" }, 주먹질: { stem: "하", noun: "주먹질" }, 손찌검: { stem: "하", noun: "손찌검" }, 삿대질: { stem: "하", noun: "삿대질" },
};
/** 부르다, 붙잡다, 세우다, 데려가다: getting hold of someone, to do something to them next. */
const BROUGHT = /^(?:전화하|연락하|문자하|카톡하|다가오|오|따라오|쫓아오|찾|가리키|지목하|노려보|쳐다보|찾아오|찾아가|부르|불러내|불러세우|불러들이|붙잡|붙들|잡|세우|세워놓|앉히|데려가|데리|끌고가|끌어내|쫓아가|따라가|가로막|막)$/;
const ASKS = /^(?:부탁하|사정하|애원하|간청하|요청하|간곡하|매달리|졸라대|조르)$/;
/** 이모 of 이모가 부탁해서, 이모가 돈을 빌려 달라고 해서: who asked, of no one it names. */
function whoAsked({ predicate: { link, form, quote }, words, noun, objects, people, nested, out }: Frame): Participant | undefined {
  if (link !== "so" || form.undergone || /^(?:목|숨통)$/.test(noun ?? objects[0] ?? "")) return undefined;
  if (!(ASKS.test(form.stem) || (form.stem === "하" && ASKS.test(`${noun ?? ""}하`)) || (quote !== undefined && /달(?:라고|래|란)/.test(words.join(" "))) || /달래(?:서|길래|니까?)$/.test(words.at(-1)!))) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), who = own.filter((p) => /^(?:subject|topic)$/.test(p.part));
  return who.length === 1 && !own.some((p) => p !== who[0] && !p.speaker && p.part === "dative") ? who[0] : undefined;
}
/** 말리다, 떼어 놓다, 붙잡다: what whoever comes does of what is going on. */
const STOPS_IT = /^(?:(?:뜯어)?말리|떼어놓|떼놓|떼어내|떼내|제지하|붙잡|막아주|도와주|구해주)$/;
/** 저만 욕한 게 아니라, 이서연만 때린 게 아니고: that it was not only them. */
const NOT_ONLY = /(?:^| )(?:게|것이|건|것은|거) ?아니(?:라|고)/;
/** 달려와서, 찾아오셔서, 뛰어와, 끼어들어서: that someone came, and then did what the next clause tells. Not 가져가서, 나가라고 해서. */
const came = ({ predicate: { link, form, verb, last } }: Frame, tokens: Eojeol[]) => (link === "so" || link === "final") && verb === last && /(?:오|나타나|달려들|끼어들|다가가|찾아가|쫓아가|따라가|들어가|다가서|들어서)$/.test(form.stem) && /(?:서(?:는|요)?|와)$/.test(tokens[last].text.replace(/[^가-힣]+$/, ""));
/**
 * 이서연이 저만 욕한 게 아니라 제 동생도 욕했어요: it was done to 제 동생 as well, and by the same one; 이서연만 저를 욕한 게 아니라 박지훈도 욕했어요: 박지훈 did it as
 * well. Whoever has 도 there has the part of whoever had 만.
 */
function asWellAs(before: Frame | undefined, frame: Frame) {
  // 오빠가 저도 할퀴고 동생도 할퀴었어요: the same one did it to 동생 as well.
  if (before && before.predicate.link === "and" && before.predicate.form.stem === frame.predicate.form.stem && before.predicate.quote === undefined && frame.predicate.quote === undefined && kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects))?.includes("onlyA")) {
    const mine = (f: Frame) => f.people.filter((p) => !f.nested.has(p) && !f.out.has(p)), first = mine(before), then = mine(frame);
    const by = first.find((p) => /^(?:subject|topic)$/.test(p.part) && !p.speaker), also = first.filter((p) => p !== by);
    if (by && also.length === 1 && also[0].particle === "도" && then.length === 1 && then[0].particle === "도" && then[0].part === "loose") { also[0].doneTo = then[0].doneTo = frame.comesTo = true; return; }
  }
  if (!before || !/^(?:but|and)$/.test(before.predicate.link) || !NOT_ONLY.test(before.words.join(" "))) return;
  const ofIts = ({ people, nested, out }: Frame) => people.filter((p) => !nested.has(p) && !out.has(p));
  const only = ofIts(before).filter((p) => p.particle === "만"), others = ofIts(before).filter((p) => !only.includes(p)), own = ofIts(frame), as = own.filter((p) => p.particle === "도");
  if (only.length !== 1 || as.length !== 1 || own.length !== 1 || as[0].speaker !== only[0].speaker && as[0].part !== "loose") return;
  if (others.some((p) => /^(?:subject|topic)$/.test(p.part))) (as[0].doneTo = true), (frame.comesTo = true);
  else if (others.some((p) => /^(?:object|dative)$/.test(p.part))) as[0].does = true;
  else if (!others.length) {
    const does = [before, frame].map(({ predicate: { form }, noun, objects }) => (form.undergone ? ["onlyB"] : kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)) ?? []));
    // 저만 맞은 게 아니라 제 동생도 맞았어요: each of them, told in turn.
    if (does.every((kinds) => !kinds.includes("hasA"))) [as[0].does, frame.too] = [true, only[0]];
    // 저만 때린 게 아니라 제 동생도 때렸어요: to both, by someone it leaves out, who is neither of them nor the one who writes.
    else if (does.every((kinds) => kinds.includes("hasA") && kinds.includes("h"))) {
      only[0].doneTo = as[0].doneTo = before.notMe = frame.notMe = true;
      [before.too, frame.too] = [as[0], only[0]];
    }
  }
}
/** Whether an act only tells which one is meant, or when or why, or is what someone says of others: what comes after it goes on from the clause around it. */
export const standsApart = (frame: Frame) => frame.aside === "whose" || frame.aside === "when" || !!frame.teller;
/** The clauses that follow one another in a sentence, without those. */
export const inTurn = (frames: Frame[]) => frames.filter((frame) => !standsApart(frame));

/** 하, 되, 내, 나, 오: verbs whose noun tells what is done. */
const LIGHT_VERB = new Set("하 되 돼 내 나 오 가 치 지르 부리 주 받 먹 듣 들 당하 걸 넣 보내 쓰 피우 떨 끼 끊 풀 놓 세우 잡 얻 입 짓 지 떼 타 빼 막 맞 보 없 있 끼치 퍼붓 퍼부 날리 남기 올리 달 돌 돌리 드리 시키 가하 벌이 저지르 치르 겪 느끼 품 갖 맺".split(" "));
const CASELESS = /^(?:을|를|이|가|도|만|은|는|까지|조차)?$/;
/** 두 달째, 세 번, 하루, 어제: how long, how often and when, not what a verb is done to. */
const WHEN_OR_HOW_MANY = /(?:째|동안|번|때|날|달|주|년|월|일|시|시간|분|쯤|정도|만원|원|개월|하루|어제|오늘|내일|그제|아침|점심|저녁|밤|새벽|낮|요즘|최근|이번|지난번|그때|그날|평소|결국|계속|매일|매번|매주|매달|혼자|서로|전부|모두|다들)$/;
/** 한 통, 열 통씩, 두세 번도, 한마디도, 수백 번만: how many, in one word or two. */
/** 한 번만, 스물한 번도: a number before what it counts. Not 때린다고 한 건. */
const countsAt = (tokens: Eojeol[], at: number) => /^(?:열|스물|서른|마흔|쉰|예순|일흔|여든|아흔)?한$/.test(tokens[at]?.text ?? "") && /^(?:번|대|달|시간|개|개월|마디|차례|가지|장|통|잔|푼|발|주일|주|명|층)(?:만|도|은|을|이|씩|쯤|정도|에|의)?$/.test(tokens[at + 1]?.text ?? "");
const HOW_MUCH = /^(?:마디|통|푼|차례|번|개|장|건|대|회|잔|끼|곳|군데|가지|명|분|시간|달|주|년|일|개월|원|만원|배|편|줄|자|글자|방울|톨|개비|끼니)(?:씩|째|쯤|정도|이나|밖에|도|만|은|는|을|를|이|가)*$/;
const ONE_LITTLE = /^(?:한|단|두|세|네|몇|수십|수백|수|여러)?(?:마디|푼|통|번|차례)(?:도|만|씩|이나|밖에|째)*$/;
const NUMBER_WORD = /^(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|한두|두세|서너|넉|석|서|너|너댓|네댓|대여섯|예닐곱|일고여덟|(?:열|스물|서른|마흔|쉰)(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉)?|스무|몇|몇십|몇백|수십|수백|수천|여러|단|딱|하루|이틀|사흘|[일이삼사오육칠팔구십백천만]*[십백천만]|\d+)$/;
/** 아직도, 제대로, 한 번도, 말로도, 매일: a word between a noun and its verb that says how, how much or when. */
function isAdverbial(tokens: Eojeol[], at: number) {
  const { text, josa, stem } = tokens[at];
  if (AT_A_LOSS(tokens, at) || (at > 0 && AT_A_LOSS(tokens, at - 1)) || (at > 1 && AT_A_LOSS(tokens, at - 2))) return true;
  if (BETWEEN.test(text) || HOW_OFTEN.test(text) || ONE_LITTLE.test(text) || NUMBER_WORD.test(text)) return true;
  if (HOW_MUCH.test(text) && at > 0 && NUMBER_WORD.test(tokens[at - 1].text)) return true;
  // 아직은, 지금까지는, 그 뒤로는: the same with a topic.
  if (/^(?:은|는)$/.test(josa) && (BETWEEN.test(stem) || HOW_OFTEN.test(stem))) return true;
  if (/^(?:(?:로|으로|에|에서|부터|까지|처럼|마다)(?:도|만|는)?|엔)$/.test(josa)) return true;
  return (WHEN_OR_HOW_MANY.test(stem) && !/^(?:일|말일)$/.test(stem)) || (!josa && headOf(Array.from(text))?.kind === "d");
}
/** 들어올 때마다, 때린 뒤로, 갚는 대신, 하는 바람에: a clause that tells when, how or why of the one after it, with all that leads up to it. */
const SETTING =
  /^(?:때|뒤|후|다음|전|동안|대신|바람|통|탓|덕분|김|순간|사이|도중|와중|무렵|이후|직후|이래|걸|것|거|게|줄|적|지|말|얘기|이야기|소리|사실|소식|이유|조건|통보|문자|협박|글|댓글|소문|약속|각서|내용|제안|요구|명령|지시|주장|핑계|변명|식)(?:에|로|는|은|이|가|을|를|도|만|마다|부터|까지|에도|에는|에서|으로)*$/;

/** 저를 놀린 일을 사과했어요, 돈을 가져간 일을 부인해요: one owns up to, or denies, what one did oneself. */
const ONES_OWN_DOING = /^(?:일|잘못|실수|짓|행동)(?:을|를|은|는|도|에|까지)?$/, OWNS_UP = /^(?:사과|인정|부인|시인|반성|후회|뉘우|변명|해명|자백|실토|발뺌|잡아떼|잡아뗐|털어놓|털어놨|숨기|숨겼|숨긴|덮)/;
/** 말, 얘기, 소리, 통보: what was said, whose content is a clause of its own. */
const SAID_THING = /^(?:말|얘기|이야기|소리|통보|문자|협박|글|댓글|소문|약속|각서|제안|요구|명령|지시|주장|핑계|변명)(?:[가-힣]*)$/;
/** 이상한, 심한, 무서운: an adjective tells of the noun after it, and no one before it is who it is about. */
const describes = (stem: string) =>
  MANNER.has(stem) || /^(?:빨갛|파랗|노랗|하얗|까맣|뻘겋|퍼렇|누렇|허옇|꺼멓|빨가|파라|노라|하야|까마|검|희|붉|푸르|커다랗|커다라|기다랗|동그랗)$/.test(stem) || /(?:심|이상|조용|당당|뻔뻔|멀쩡|깨끗|확실|분명|정확|과|중요|필요|가능|불가능|위험|황당|억울|답답|비슷|간단|복잡|유명|건강|친|편|착|순|못|독|악|천|귀)하$/.test(stem) || /^(?:모르|있|없|같|다르|아니|이|이렇|그렇|저렇|싶)$/.test(stem);
/** 이상한, 없는: a clause of such a word alone. Not 바보라고 부른, 힘들다고 말한, where someone says it. */
const onlyDescribes = ({ form, quote, last }: Predicate) => describes(form.stem) && !(quote !== undefined && quote < last);

/** 때린 걸 봤어요, 돈을 빼 간 사실을 알았어요, 만지는 장면이 찍혔어요: a clause told as something that was seen, known, admitted or found out. */
const SEEN = /^(?:걸|걸로|것으로|것을|거를|거|것도|거도|것까지|것까지도|게|것이|거가|(?:사실|장면|모습|광경|현장|짓|행동|행위)(?:을|를|이|가|도|까지|은|는)?)$/;
/** 때린 뒤, 맞은 채로, 갚은 적, 모르는 척: when, how and whether, no one and nothing an act could tell which one of. 때리는 꿈, 때리는 상상: what was not done at all. */
const NOT_A_HEAD =
  /^(?:때|뒤|후|다음|전|동안|대신|바람|통|탓|덕|덕분|김|순간|사이|도중|와중|무렵|이후|직후|이래|당시|시각|틈|마당|즉시|줄|적|지|채|수|리|만큼|대로|듯|듯이|뿐|이상|한|바|까닭|때문|척|체|둥|셈|편|정도|동시|길|참|중|차|데|눈치|모양|기색|낌새|느낌|기분|상황|상태|처지|입장|식|방법|취급|꼴|것처럼|거처럼|양|꿈|악몽|상상|망상|환상|환각|환청|시늉|흉내|생각|걱정|우려|염려|오해|착각|누명|가능성|위험|거짓말|기대|계획|예정|작정|꿈속|꿈결)(?:에|로|서|는|은|이|가|을|를|도|만|마다|부터|까지|에도|에는|에서|으로|이라|이다|이에요|예요|이었[가-힣]*|였[가-힣]*|이래요?|래요?|입니다|인[가-힣]*)*$/;
/** 빌려준 차를, 다니는 길을: a car and a road. Not 그만두려던 차에 or 가는 길에. */
const CAR_OR_ROAD = /^(?:차|길)(?:를|을|가|이|는|은|도|만|의|로|으로|까지|에서|하고|랑|이랑|와|과)$/;
/** 싫어하는 눈치예요, 피하는 느낌이에요, 때린 모양이에요: how it seems to the one who tells it. */
const IMPRESSION = /^(?:눈치|느낌|기분|낌새|기색|분위기|모양|인상)$/;
/** 때리는 꿈을 꿨어요, 때리는 상상을 해요: what is told is only that. */
const UNREAL = /^(?:꿈|악몽|상상|망상|환상|환각|환청)(?:을|를|이|가|만|도|까지|에|에서|속에서|속에)?$/;
/** 때린 뒤로, 해고한 다음 날, 감싼 순간, 잡은 채: a noun after which what was done is done; and 때리는 바람에, 때리는 동안, of what is going on. */
const ONCE_DONE = /^(?:뒤|후|다음|이후|직후|이래|순간|찰나|탓|덕|덕분|까닭|날|당일|채|상태|상황|김)(?:에|로|부터|까지|날|날에|날부터|주|달|에서|으로)?(?:는|은|도|야)?$/;
const WHILE_DOING = /^(?:동안|바람|통|탓|덕|덕분|까닭|순간|도중|와중|중|사이|가운데|상황|날)(?:에|에서|으로|마다|이면)?(?:는|은|도)?$/;
const AT_TIMES = /^(?:때|무렵|즈음)(?:마다|면|에)?(?:는|도)?$/;
/** 빌려준 지 1년이 넘었어요, 헤어진 지 석 달 됐어요: how long it is since. */
const SINCE_THEN = /^지(?:가|는|도|를)?$/, SO_LONG = /^(?:\d|(?:한|두|세|네|석|넉|몇|열|일|이|삼|사|오|육|칠|팔|구|십|수)|벌써|이제|아직|꽤|오래|한참|얼마|보름|하루|나흘|거의|딱|만으로|겨우|고작)/;
/** 뒤에, 다음에, 후에도: after which something else comes, still to come with it where that is. Not 뒤로, since when it has been so. */
const AFTER_IT = /^(?:뒤|후|다음|이후)(?:에|에는|에도|에야|에나|에만)?$/;
/** 때리려는 순간, 갚기로 한 날, 때릴 것 같을 때, 때릴 뻔한 뒤로: meant, promised, feared or almost done, but not done. */
const notDone = (tokens: Eojeol[], clause: Predicate) =>
  (clause.quote === undefined && /^(?:promised|agreed|meant|will|may|seems|fears|asks)$/.test(tellsBy(tokens, clause))) || /(?:^| )뻔[하했한]/.test(tokens.slice(clause.first, clause.last + 1).map((t) => t.text).join(" "));
/**
 * 때린 뒤로, 욕할 때마다, 감쌌을 때, 때리는 바람에: whether what a clause before a noun tells was done, or is done again and
 * again, and only sets the time or the cause of the clause around it. Not 갚는 대신, 때리기 전에 or 올 때까지. `harms`
 * tells whether the act harms someone, and `after` what the sentence goes on to tell.
 */
function setsTheScene(tokens: Eojeol[], clause: Predicate, harms: boolean, after: Predicate[], people: Participant[]): boolean {
  const { last } = clause, word = tokens[last].text, head = tokens[last + 1]?.text ?? "", closing = finalOf(word);
  if (/는$/.test(word)) return WHILE_DOING.test(head);
  if (closing === "ㄴ") {
    if (SINCE_THEN.test(head)) return SO_LONG.test(tokens[last + 2]?.text ?? "");
    // 보증금을 돌려준 뒤에 나갈 거예요: not returned yet. 저를 때린 뒤에 도망가려고 했어요 tells of what was done to someone.
    return ONCE_DONE.test(head) && !(AFTER_IT.test(head) && !harms && !/^(?:날|달|주|해|번|학기|월|화|수|목|금|토|일)(?:요일)?/.test(head === "다음" ? tokens[last + 2]?.text ?? "" : "") && stillToCome(tokens, clause, after, people));
  }
  if (!AT_TIMES.test(head) || (closing !== "ㄹ" && !/을$/.test(word))) return false;
  // 때릴 때마다, 때렸을 때; 때릴 때 신고할 거예요 tells of when they may.
  return finalOf(word.slice(0, -1)) === "ㅆ" || /^때(?:마다|면)/.test(head) || !stillToCome(tokens, clause, after, people);
}
/** 때린 건, 가져간 게, 욕한 사람은: what the copula after it goes on to name. */
const TO_BE_NAMED = /^(?:건|게|거|것은|것이|거는|거가|쪽은|쪽이)$/;
/** 때렸다고 인정한 날, 자기가 했다고 털어놓은 뒤로: one owns up to it, so that what was said was done. */
const OWNS_IT = /^(?:인정|시인|자백|실토|고백|자수|이실직고|털어놓|털어놨|사과)/;
/** 때렸다는 건, 훔쳤다는 말은: what the clause after it tells to be true, or not. */
const TOLD_OF = /^(?:건|게|것은|것이|거는|거가|(?:말|얘기|이야기|소문|주장|소리|내용)(?:은|는|이|가))$/;
/** 김민수가 아니에요, 형이 맞아요, 김민수 같아요: that someone is the one, or is not. */
const IS_THE_ONE = /^(?:아니|맞|확실하?|분명하?|틀림없|같)$/;
/** 김민수로 밝혀졌어요, 형으로 추정돼요: so too, by what came out or is supposed. */
const TURNED_OUT = /^(?:밝혀|드러[나났]|판명|확인|특정|지목|추정|의심|보[여이]|짐작|생각)/;
/**
 * 저를 때린 (사람), 빌려준 (돈): whether a clause before a noun tells an act of someone. 다니는, 앉은, 젊은 and 예민한 say what
 * someone does for themselves or is like, and 한 alone counts (한 사람).
 */
function tellsAct({ form }: Predicate, noun: string | undefined, objects: string[]) {
  const known = kindOfPredicate(form.stem, noun ?? form.noun ?? nounWith(form.stem, objects));
  if (form.stem === "하" && !noun && !form.noun) return false;
  if (!known) return !/하$/.test(form.stem) || isListedNoun(form.stem.slice(0, -1));
  return known.some((k) => /^has[ABC]$/.test(k)) || known.includes("h");
}
/** 때릴 줄은 몰랐어요, 때릴 줄은 생각도 못 했어요, 훔친 줄도 몰라요: it was done, and no one had thought so. Not 할 줄 몰라요 or 때린 줄 알았어요. */
function cameOut(tokens: Eojeol[], clause: Predicate, { first, last, form }: Predicate) {
  if (!/^줄(?:은|도|이야|조차|까지는|까진)?$/.test(tokens[clause.last + 1]?.text ?? "")) return false;
  const outer = tokens.slice(clause.last + 2, last + 1).map((t) => t.text).join(" "), toCome = finalOf(tokens[clause.last].text) === "ㄹ";
  return toCome ? /몰랐|(?:생각|상상|짐작|예상)(?:은|도|조차|을)? ?(?:못|안) ?[했한하]/.test(outer) : form.stem === "모르" && first === clause.last + 2;
}
/** 욕했다는 얘기를 들었어요, 바람피운다는 소문이 돌아요: the same, by the words of others. */
const HEARD = /^(?:얘기|이야기|소문|소식|말|말씀)(?:를|을|가|이|도|까지)?$/;
/** 때렸다고, 자른다고: says that something was or is done. Not 때리겠다고, which is what one says of oneself. */
const DECLARED = /[^겠]다고(?:는|도|만|까지)?$/;
const FROM_THEM = /^(?:한테|에게|께|한테서|에게서|로부터|으로부터)$/;
const COMES_IN = /^(?:왔|와[서요]?$|오[더는]|옴|받[았아은음]|받고)/, LETS_KNOW = /^(?:알려|알렸|연락|전화|통보|안내|통지|줬|주[셨었])/, HEARS = /^(?:들[었은어으을음리]|듣|전해)/;
/** 때렸다고 거짓말했어요, 훔쳤다고 오해해요: that it was not so. */
const LIED = /^(?:거짓|속[이였여]|둘러|뒤집어|모함|오해|착각|누명)/;
const TOLD_ON = /^(?:듣|들|전해|귀띔|제보|일러|전달)/, GOES_ROUND = /^(?:돌|돕|도는|돈다|나왔|나와|나오|흘러|번지|번졌|파다|퍼지|퍼졌|나돌|떠돌|들려|들리|나$|났|나서|있)/;
/** 없다, 바쁘다, 아프다: how things are with someone, which is not done to anyone. */
const STATE = new Set("없 있 바쁘 아프 힘들 급하 피곤하 심심하 어렵 늦 배고프 졸리 많 적 비싸 멀 무섭 두렵 겁나 부끄럽 창피하 민망하 쑥스럽 귀찮 당황하 놀라".split(" "));
/** 알면, 들으면, 보면, 눈치채면: finds out, which whoever says it does not want them to. */
const FINDS_OUT = /^(?:알|아|아시|듣|들|보|눈치채|깨|알게 ?되|알아채|알아차리|있|없|계시|죽|아프|다치|울)$/;
/** 물어보면, 달라고 하면, 전화하면: turning to someone, after which what they say is an answer (바쁘다고만 해요). */
const TURNS_TO = new Set("묻 물어보 여쭤보 여쭈 전화하 연락하 문의하 따지 항의하 재촉하 독촉하 얘기하 이야기하 말하 말씀드리 말 꺼내 찾아가 부탁하 요구하 요청하 혼내 뭐라하 지적하 인사하 부르 하 조르 보채 건의하 사정하 매달리 톡하 문자하 청구하 신청하".split(" "));
/** 죽인다고, 사진을 올린다고, 가만 안 둔다고, 재미없다고: what is said threatens whoever it is said to. */
function menaces(tokens: Eojeol[], quote: number) {
  const quoted = tokens[quote].text, before = tokens.slice(Math.max(0, quote - 2), quote).map((t) => t.text).join(" ");
  if (/^(?:죽는|재미없)다고/.test(quoted) || /^가만/.test(quoted) || /(?:^| )가만(?:히|두지|있지)?(?: |$)/.test(before)) return true;
  const stem = actsOn(quoted) ? formOf(quoted)?.stem : undefined;
  return !!stem && !!kindOfPredicate(stem, nounWith(stem, tokens.slice(Math.max(0, quote - 2), quote).map((t) => t.stem)))?.includes("h");
}
/** 예린이 말로는, 경찰 말에 따르면, 목격자에 의하면. */
const BY_THEIR_ACCOUNT = /^(?:(?:말|말씀|얘기|이야기|주장|진술|설명)(?:로|으로|로는|으로는|론|으론|로도|대로|대로라면|대로면)|의하면|따르면)$/;
/**
 * Whether a clause is part of what the next one says (신고하면 죽이겠다고 했어요, 직접 만나서 얘기해 보라고 하셨어요) or
 * comes before the saying of it (물어보니까 모른다고 했어요, 찾아와서 문을 열라고 했어요). `from` is where the clause starts.
 */
function saidWithin(tokens: Eojeol[], clause: Predicate, next: Predicate, people: Participant[], from: number) {
  if (next.quote === undefined || clause.quote !== undefined) return false;
  const stands = (p: Participant) => !p.speaker && /^(?:subject|topic)$/.test(p.part);
  if (people.some((p) => p.at > clause.last && p.at < next.first && stands(p))) return false;
  const { stem } = clause.form, word = tokens[clause.last].text, quoted = tokens[next.quote].text;
  const will = WILL.test(quoted), bids = BIDS.test(quoted) && !next.form.copula;
  // 서로 사과하고 끝내라고 하셨어요: what they are to do to each other is all of it bidden.
  const mutual = tokens.slice(from, clause.first).some((t) => EACH_OTHER.test(t.text));
  // 저만 보면 돈 달라고 해요, 술만 마시면 나가라고 해요: whenever it is so, and not what they say.
  if (clause.link === "if" && EVERY_TIME(tokens, clause.first)) return false;
  // 화가 나면 저를 돌머리라고 불러요: nor is it in what they call me.
  if (next.form.copula && tokens.slice(next.quote + 1, next.last + 1).some((t) => CALLS.test(t.text))) return false;
  // 엄마한테 말하면 죽인다고 했어요; 코치님이 부모님한테 말하면 시합에 안 내보낸다고 했어요: who says it stands before whom it is not
  // to be told to. Not 엄마한테 말하면 바쁘다고 해요, which is her answer.
  if (clause.link === "if") {
    if (!TURNS_TO.has(stem) || will || bids || menaces(tokens, next.quote)) return true;
    const before = people.filter((p) => p.at >= from && p.at < clause.first), told = before.find((p) => !p.speaker && /^(?:dative|place)$/.test(p.part));
    return !!told && actsOn(quoted) && before.some((p) => stands(p) && p.at < told.at);
  }
  if (clause.link === "and") return (will || bids) && (tokens[clause.last + 1]?.text === "말고" || mutual);
  if (clause.link !== "so" || TURNS_TO.has(stem)) return false;
  if (/^(?:와|나와|들어와|찾아와|내려와|올라와)서$/.test(word)) return will;
  if (/^(?:가|만나|알아|앉아)서$/.test(word) || (/(?:니|니까)$/.test(word) && !/(?:더니|[았었했]으?니까?)$/.test(word))) return will || bids;
  // 오빠는 새언니가 반대해서 못 모신다고 했어요: why, by the one who says so.
  return /(?:^|[^달])다고?(?:는|도|만)?$/.test(quoted) && /(?:서|느라|으니|니까)$/.test(word) && people.some((p) => p.at >= from && p.at < clause.first && p.part === "topic" && !p.speaker);
}
/** 술만 마시면, 저만 보면: 만 before the verb at `first`, so that it is told of every time. Not 3년만 지나면. */
const EVERY_TIME = (tokens: Eojeol[], first: number) => /[가-힣]만$/.test(tokens[first - 1]?.text ?? "") && !/(?:지|[년달월주일시간분번원])만$/.test(tokens[first - 1].text);
/** 부르다, 놀리다, 비난하다, 의심하다: what one does to someone by saying that they are so. */
const CALLS = /^(?:부[르른를름]|불[러렀]|놀[리려렸]|비난|비방|비하|욕|모욕|매도|조롱|무시|손가락질|몰[아았]|의심|오해|착각|지목|소개|저격|비꼬|비꽜|비아냥|깎아내|떠들)/;
/** 때리다, 빌리다, 만나다: an act of someone to or with someone. */
const takesSomeone = ({ form }: Predicate) => !!kindOfPredicate(form.stem, form.noun)?.some((k) => /^has[ABC]$/.test(k));
const EACH_OTHER = /^(?:서로|서로(?:를|가|에게|한테|끼리|간에|만|도)|상호|상호간에)$/;
const IN_THE_PAST = new RegExp(`[${PAST}]`);
/** 때렸다고, 훔쳤다고, 거짓말쟁이라고: what someone is said to have done or to be; not what they are told to do (나가라고) or will do. */
const CONTENT = new RegExp(`(?:[${PAST}]다고|[가-힣](?:이)?라고)(?:는|도|만|까지)?$`);
/** 신고했어요, 소문을 내고 다녀요, 우겨요, 화를 냈어요: what one does over what another is said to have done. */
const ACCUSES = /(?:신고|고소|고발|제보|민원|소문|모함|누명|해고|징계|협박|주장|비난|추궁|난리|거짓말|항의|손해배상|고자질)|(?:^| )(?:우[겨기긴겼]|몰[아았]|뒤집어|따[지졌져]|화[내냈를]|욕[하했을]|혼[내냈]|때[리려렸]|자[르른]|잘[라랐]|이르|일러|일렀|꼬[집투])/;
/** 왜, 어떻게, 누가: what asks for more of what was done. */
const ASKED_OF = /^(?:왜|뭐|뭘|뭔|무엇|무슨|어떻게|어떡|어째서|언제|누가|누구|누굴|어디|어딜|얼마|몇|어느|어떤|웬)/;
/** 언니가 때렸어요?, 언니가 때린 거예요?: whether it was so, and not 왜 때렸어요?, 어떻게 해요? or 차단하셨네요?. */
const asksWhether = (tokens: Eojeol[], from: number, { last }: Predicate) =>
  !!tokens[last].asks && !TAGGED.test(tokens[last].text) && !tokens.slice(from, last + 1).some((t) => ASKED_OF.test(t.text));
/**
 * 왜 저를 때렸는지 모르겠어요, 얼마나 괴롭혔는지 몰라요: only why or how much is asked, so that it was done is told. Not 때렸는지
 * 몰라요, nor 왜 떠나야 하는지, of what is to be done.
 */
const asksWhy = (tokens: Eojeol[], { first, last, link }: Predicate, since: number) =>
  link === "nominal" && /[는은]지(?:도|를|는|가|요)?$/.test(tokens[last].text) && !/야$/.test(tokens[last - 1]?.text ?? "") &&
  tokens.slice(Math.max(since, first - 6), first).some((t) => /^(?:왜|어째서|어쩌다가?|얼마나|몇|언제부터)$/.test(t.text));
/** 못 나가게 막았어요, 다 듣게 욕했어요, 기한이 지나도록: what for, how or until when the act after it is done, and no act of its own. Not 사과하러 or 때리려고. */
const MEANT_FOR = /(?:게|게끔|도록)(?:는|도|만|까지)?$/;
/** 못 나가게, 볼 수 없게: what someone is kept from. */
const KEPT_FROM = /(?:^| )(?:못(?:$| )|못하)|지 ?(?:를 |도 )?못|수(?:가|도)? 없/;
/** 듣게, 볼 수 있게, 모르게: for someone to see, hear or know, who is not the one doing it. 저도 모르게 is of oneself. */
const PERCEIVES = /^(?:듣|들리|보|알|모르)$/;
/** 때, 사이, 자리, 집: when or where, with 제가 없는 or 아이가 있는 before it. */
const WHEN_OR_WHERE = /^(?:때|동안|사이|틈|새|날|밤|시간|자리|곳|데|집|방|앞|쪽|상황|상태|중)(?:$|에|마다|에서|에는|에도|부터|까지|을|를|이|은|는|서)/;
/** 연락도 없이, 말도 없이: how someone came or went, and not what is theirs. */
const WITHOUT_A_WORD = /^(?:연락|말|예고|기별|통보|허락|약속|상의|의논|양해|인사|대답|노크|이유|소리)(?:도|조차|한마디)?$/;
/** 이름, 전화번호, 휴대폰, 결혼식: what is someone's, which the one who writes may as well have looked up, taken or gone to. */
const OF_THEIRS =
  /(?:이름|번호|연락처|주소|계좌|통장|카드|휴대폰|핸드폰|폰|노트북|사진|얼굴|목소리|나이|직업|생일|생신|결혼식|장례|장례식|돌잔치|병문안|면회|얘기|이야기|소식|소문|아이디|계정|프로필|인스타|카톡|톡|문자|글|댓글|차|집|방|댁|가게|회사|학교|병원|옷|가방|신발|지갑|물건|짐|책상|자리|편|손|발|팔|다리|머리|어깨|등|배|목|뺨|몸|입|귀|눈|성적|숙제|밥|점심|저녁|도시락|약|선물|돈|흉|욕|험담|뒷담|부탁|말|전화|카톡)$/;
/** 새벽에, 오후 3시에, 어제: when it was, after someone written bare in a note. */
const WHEN_IT_WAS = /^(?:어제|오늘|방금|아까|갑자기|또|새벽(?:에)?|아침(?:에)?|점심(?:때|에)?|저녁(?:에|때)?|밤(?:에)?|오전(?:에|중)?|오후(?:에|중)?|낮에|퇴근(?:길에|때)?|출근(?:길에|때)?|[0-9]+시(?:쯤|경)?(?:에)?|[0-9]+일(?:에)?)$/;
/**
 * 이모 돈 빌려 감, 전남친 편지 보냄, 사장 문 잠금, 집주인 열쇠 바꿈: in a note, which leaves the particles out, someone before a thing that
 * goes with the verb does what is told, and it is not said to be theirs. Not 남편 휴대폰 봄, 엄마 이마 찢어짐, 친구 돈 빌려줌.
 */
function doersInNotes(tokens: Eojeol[], people: Participant[], predicates: Predicate[]) {
  const note = /[ㅁㄻ]/.test(finalOf(tokens.at(-1)?.text ?? "")), last = predicates.at(-1);
  // 아빠 엄마 때렸어, 김민수 박지훈 때림: the first of two did it to the second.
  for (const { first, form, quote, inner } of predicates) {
    // 이서연 최유나 돈 안 갚음: with what it was between them and the verb.
    const thing = note && first > 2 && !tokens[first - 1].josa && !people.some((p) => p.from <= first - 1 && first - 1 <= p.at) && (isNoun(tokens[first - 1].text) || /^(?:돈|답|말|빚|밥|짐|옷|책|집|차)$/.test(tokens[first - 1].text)) ? 1 : 0;
    const [doer, whom] = [first - 2 - thing, first - 1 - thing].map((at) => people.find((p) => p.at === at && p.from === at && !p.particle && !p.office && !p.named));
    if (thing && doer && whom && !inner && !doer.speaker && quote === undefined && !form.undergone && kindOfPredicate(form.stem, tokens[first - 1].text)?.includes("hasA") && !kindOfPredicate(form.stem, tokens[first - 1].text)?.includes("hasB") && doer.mention && whom.mention && !doer.mention.ambiguous && !whom.mention.ambiguous && !pausesAfter(tokens, doer.at)) {
      doer.part = whom.part = "loose";
      [doer.does, whom.doneTo] = [true, true];
      continue;
    }
    if (inner || form.undergone || quote !== undefined || !doer || !whom || doer.speaker || pausesAfter(tokens, doer.at) || !kindOfPredicate(form.stem)?.includes("h") || !kindOfPredicate(form.stem)?.includes("onlyA")) continue;
    doer.part = whom.part = "loose";
    [doer.does, whom.doneTo] = [true, true];
  }
  for (const person of people) {
    const next = tokens[person.at + 1], bare = !person.particle && !person.speaker && tokens[person.at].text === tokens[person.at].stem;
    if (!bare || !next || pausesAfter(tokens, person.at) || !/^(?:genitive|loose)$/.test(person.part)) continue;
    if (WITHOUT_A_WORD.test(next.text) && /^(?:없이|않고|안)$/.test(tokens[person.at + 2]?.text ?? "")) { person.part = "loose"; continue; }
    // 512호 환자분 새벽에 식판을 바닥에 던지셨고: nor before when it was.
    const when = WHEN_IT_WAS.test(next.text) && tokens[person.at + 2] ? predicates.find((p) => p.first > person.at + 1) : undefined;
    if (when && !person.office && !people.some((p) => p !== person && p.at < when.last && /^(?:subject|topic|loose)$/.test(p.part)) && !when.inner && !when.form.undergone && kindOfPredicate(when.form.stem, nounWith(when.form.stem, tokens.slice(person.at + 2, when.first).map((t) => t.stem)))?.includes("onlyA")) {
      person.part = "loose";
      person.does = true;
      continue;
    }
    if (!note || person.office || next.josa || !last || last.quote !== undefined || last.form.copula || last.first < person.at + 2 || last.first > person.at + 5) continue;
    // 점장 대신 전화함: 점장 phoned for someone, or someone phoned for 점장.
    if (/^(?:대신|말고|빼고|없이)$/.test(next.text) || people.some((p) => p !== person) || predicates.some((p) => p !== last && p.last > person.at) || /(?:주|드리|받|얻)$/.test(last.form.stem)) continue;
    const pair = KINDS.get(`${next.text}+${last.form.stem}`), known = pair ?? KINDS.get(last.form.stem);
    if (!known || !known.some((k) => /^has[ABD]$/.test(k)) || !(pair || ((isListedNoun(next.text) || THING_BEFORE.test(next.text) || THING_HAD.test(next.text)) && !OF_THEIRS.test(next.text)))) continue;
    person.part = "loose";
    person.does = true;
  }
}
/** 때리더라고요, 욕을 하던데요: told as seen of someone else. Not 못 참겠더라고요, of oneself. */
const SEEN_DOING = /[^겠](?:더라(?:고요?|구요?|고)?|더군요?|던데요?)$/;
/** 했더니, 갔더니: what one did, before what came of it. */
const REACTED_TO = new RegExp(`[${PAST}]더니(?:요|만)?[^가-힣]*$`);
/** 거절하자, 그만하라고 하자: the same in writing. Not 거절하자마자, which one may go on from. */
const ON_THAT = /(?<!자마)자[^가-힣]*$/;
/** 제가 거절하자 욕을 했어요, 거절했더니 욕을 했어요: whether the clause before tells what I did and this one what came of it. Not 때리자 신고했어요, 삼촌이 욕을 하자 전화를 끊었어요. */
function answersMe(tokens: Eojeol[], before: Frame): boolean {
  const { predicate: { form, last }, people, nested, noun, objects } = before, end = tokens[last].text;
  if (REACTED_TO.test(end)) return true;
  if (!ON_THAT.test(end)) return false;
  const did = people.filter((p) => !nested.has(p) && /^(?:subject|topic|loose)$/.test(p.part));
  return did.length ? did.every((p) => p.speaker) : !kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("h");
}
/** 손목을 긋다, 머리를 쥐어뜯다, 자해하다: done to oneself as well. */
const TO_ONESELF = /^(?:긋|자해하|쥐어뜯|깨물|할퀴|베|데|다치|삐|꼬집|잡|숨기|버리|지우|부여잡|감싸|가리|내리치)$/;
/**
 * 저한테 화를 냈어요, 제 안경을 밟았어요, 막 때리더라고요, 제가 헤어지자고 하면 때려요: whether the form of a clause that names no one as
 * its subject keeps the one who writes from being it.
 */
/** 알리다, 퍼뜨리다, 전화하다, 찾아가다: what goes to someone other than whoever hears that it will be done. */
const TOLD_OR_SHOWN = /^(?:알리|말하|말씀드리|얘기하|이야기하|이르|일러바치|고자질하|전화하|연락하|신고하|고소하|고발하|제보하|폭로하|공개하|유포하|퍼뜨리|퍼트리|뿌리|까발리|까|올리|돌리|보내|전송하|전달하|넘기|보여주|소문내|찾아가|찾아오|쫓아가|쫓아오|불)$/;
/** 협박했어요, 겁을 줬어요, 으름장을 놨어요: says it to frighten whoever hears it. */
const TO_FRIGHTEN = /^(?:협박|위협|공갈|으름장|엄포|윽박|겁(?:을 ?)?[주줬줘])/;
/** 소리를 질렀어요, 화를 냈어요, 저를 노려봤어요: what one does in anger while saying so. */
export const IN_ANGER = /^(?:[가-힣]+[은는이가을를에께게한테]* )?(?:소리(?:를|만)? ?(?:지르|질[러렀])|고함|고성|언성|화(?:를|만)? ?(?:내|냈|냄)|욕|협박|위협|윽박|으름장|엄포|겁(?:을)? ?[주줬]|노려|쏘아|삿대질|손가락질|난리|날뛰|행패|책상을|문을 (?:쾅|세게|발로))/;
function wouldGoTo(tokens: Eojeol[], frame: Frame): Participant[] {
  const { predicate: { first, last, form }, people, nested, out, noun, onlyIf, from } = frame;
  // 회사에 알리겠다며 소리를 질렀어요: said along with what is done in anger.
  const along = saysWhile(frame) && /겠다(?:며|면서)[^가-힣]*$/.test(tokens[last].text) && IN_ANGER.test(tokens.slice(last + 1, last + 5).map((t) => t.text).join(" ")), quote = along ? last : frame.predicate.quote;
  // 돈을 of 돈을 안 주면 언니한테 찾아가겠다고 is of what it hangs on.
  const objects = tokens.slice((onlyIf?.last ?? from - 1) + 1, first).filter((t) => t.role === "object").map((t) => t.stem);
  if (quote === undefined || (quote >= last && !along) || !(TOLD_OR_SHOWN.test(form.stem) || (along && form.stem === "보고하")) || (sortOf(form.stem, [...(noun ? [noun] : []), ...objects]) === "payment" && !/^(?:올리|돌리)$/.test(form.stem))) return [];
  if (!along && !/^(?:will|coming|does)$/.test(saidAs(tokens.slice(first, quote + 1).map((t) => t.text).join(" "), false))) return [];
  const goes = people.filter((p) => !nested.has(p) && !out.has(p) && !p.speaker && /^(?:dative|place)$/.test(p.part) && p.at < first);
  // 두부김밥한테 집 찾아간다고, 언니한테 사진을 회사에 뿌린다고 협박했어요: with another place for it to go, 언니 is who hears it.
  return PLACE_TO_GO.test(tokens[first - 1]?.stem ?? "") && !goes.some((p) => p.at === first - 1) ? [] : goes.length > 1 ? goes.slice(-1) : goes;
}
/** 맞다, 욕을 듣다: harm by its verb to whoever it is told of. */
const harmfulTo = ({ predicate: { form }, noun, objects }: Frame) => { const kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)); return !!kinds?.includes("h") && kinds.includes("hasB") && !kinds.includes("onlyA"); };
const harmful = ({ predicate: { form }, noun, objects }: Frame) => { const kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)); return !!kinds?.includes("h") && kinds.includes("onlyA"); };
/** 시험 of 이번 시험 진짜 나를 두들겨 패네, 날씨 of 요즘 날씨 나를 괴롭혀요: a noun with no particle, only adverbs between it and 나를. */
function bareThing(tokens: Eojeol[], { from, people, predicate: { first } }: Frame): boolean {
  // Not 다음 날 화분을 깨뜨렸어요, which has a day in it and not 나를.
  const me = tokens.findIndex((t, k) => k >= from && k < first && /^(?:나를|날|저를|절)$/.test(t.text) && people.some((p) => p.speaker && p.at === k));
  if (me <= from) return false;
  for (let k = me - 1; k >= from; k--) {
    const { text, josa } = tokens[k];
    if (isAdverbWord(text) || /^(?:진짜|정말|완전|너무|아주|계속|맨날|또|막|오늘|어제|요즘|오히려|도리어|되레|괜히|일부러|결국|그대로)$/.test(text)) continue;
    return !josa && isListedNoun(text) && !meansSomeone(text, true) && !WHEN_OR_HOW_MANY.test(text) && !PLACE_OF.test(text);
  }
  return false;
}
const BIDS_THEM = /(?:하라|[으아어해]라|하자|말라|말자|하도록|해야|마라|마세요|했으면|하면)(?:고|며|는|니|면서)?$|^(?:교육|당부|지시|부탁|경고|주의)/;
/** 꽥, 버럭, 고래고래: how it sounded or went, between a noun and its verb. */
const LIKE_A_SOUND = /^(?:꽥|꽥꽥|빽|빽빽|버럭|버럭버럭|고래고래|벌컥|와락|확|툭|툭툭|탁|퍽|쾅|휙|획|홱|바락바락|냅다|대뜸|버젓이|또박또박|세게|크게)$/;
/** 네, 너, 니: whoever the words are said to. */
const YOU = /^["'“‘「『]?(?:너|네|니|너희|너네|니네|당신|네놈|네년|이놈|이년|야)(?:가|는|를|한테|도|랑|들)?$/;
function saidToYou(tokens: Eojeol[], { from, predicate: { quote, last }, people, nested, out }: Frame): boolean {
  return quote !== undefined && quote <= last && tokens.slice(from, quote + 1).some((t) => YOU.test(t.text)) && !people.some((p) => !nested.has(p) && !out.has(p) && /^(?:dative|object)$/.test(p.part));
}
/** 집, 회사, 학교: where someone says they will come, or show what they have. */
const PLACE_TO_GO = /^(?:집|회사|학교|직장|가게|사무실|동네|교회|병원|집앞|단톡방|단톡|게시판|인터넷|커뮤니티|사이트)$/;
function cannotBeMe(tokens: Eojeol[], frame: Frame, before: Frame | undefined): boolean {
  const { predicate: { form, last, quote }, people, nested, out, noun, objects } = frame, kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  const own = people.filter((p) => !nested.has(p) && !out.has(p));
  if (form.copula || own.some((p) => /^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && !/^(?:만|까지|마저|조차)$/.test(p.particle)))) return false;
  // 저한테, 저를: to the one who writes. Not 저도 언제 맞을지 몰라서, before a verb of its own; and what is said to someone else
  // may be of the one who says it (태호한테 저를 때리지 말라고 했어요).
  const said = quote !== undefined && own.some((p) => !p.speaker && p.part === "dative");
  if (own.some((p) => p.speaker && (p.part === "dative" || (p.part === "object" && !said)))) return true;
  // 회사에 알리겠다고 협박했어요, 죽여 버린다고 겁을 줬어요: that they frightened someone is told of the one who writes only where the clause says so.
  if (quote !== undefined && quote < last && TO_FRIGHTEN.test(tokens.slice(quote + 1, last + 1).map((t) => t.text).join(" "))) return true;
  if (!kinds?.includes("hasA") || form.undergone) return false;
  // 거절했더니 욕을 했어요, 연락을 끊었더니 엄마한테 전화했어요: what another did on it.
  if (before && answersMe(tokens, before)) return true;
  if (SEEN_DOING.test(tokens[last].text.replace(/[^가-힣]+$/, ""))) return true;
  if (!kinds.includes("h") || quote !== undefined) return false;
  // 제 안경을 밟았어요, 내 말을 무시해요: to what is theirs.
  const theirs = own.find((p) => p.speaker && p.part === "genitive");
  if (theirs && !TO_ONESELF.test(form.stem) && [theirs.at + 1, theirs.at + 2].some((k) => k < frame.predicate.first && tokens[k].role === "object" && !people.some((p) => p.at === k))) return true;
  // 제가 헤어지자고 하면 때려요: what comes of what they do. Not 제가 술만 마시면 때리게 돼요, nor with someone else it is done to.
  const did = before?.people.filter((p) => !before.nested.has(p) && /^(?:subject|topic)$/.test(p.part)) ?? [];
  return /^(?:if|though)$/.test(before?.predicate.link ?? "") && did.length > 0 && did.every((p) => p.speaker) && !/^(?:마시|취하|먹|화나|나|흥분하|열받|참)$/.test(before!.predicate.form.stem) && !own.some((p) => !p.speaker);
}
/** 언니 얘기를, 언니 편을, 언니 일로: what is of someone without their doing anything. */
const TALKED_OF = /^(?:얘기|이야기|말|문제|일|흉|험담|뒷담화|뒷담|편|욕|생각|자랑|걱정|소식|안부|핑계|사정|탓|사진|전화|문자|카톡|연락|선물|이름|번호|부탁)$/;
/** 언니 집에서, 언니 결혼식에서: someone's own. 형 학교에서 저 밀쳤어요 is of what 형 did at school. */
/**
 * 이 of 남궁율이 채민이 뺨을 때렸대요 and 라온이도 열받아서 하준이 정강이 걷어참: part of what they are called, where someone else stands before them in the clause,
 * or in one that only tells how that one felt. Not 모르는 사람이 엉덩이를 만졌어요 or 지훈이 손을 내밀었어요.
 */
function endsItsName(tokens: Eojeol[], person: Participant, people: Participant[]) {
  if (person.particle !== "이" || !person.mention || person.mention.ambiguous || !/^[가-힣]{2}$/.test(person.text) || !hasFinal(person.text) || personKind(person.text) !== null) return false;
  // Not 정하윤 말로는 박지훈이 등을 떠밀었대요, by whose account it was 박지훈.
  const before = people.filter((p) => p.at < person.from && p.at >= person.from - 6 && !BY_THEIR_ACCOUNT.test(tokens[p.at + 1]?.text ?? "") && (/^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && !p.onlyOf))).at(-1);
  return !!before && tokens.slice(before.at + 1, person.from).every((t, k, all) => HEATED.test(t.text) || t.role === "object" || t.role === "locative" || !formOf(t.text) || isSetTime(t.text, all[k + 1]?.text));
}
/** 쉬는 of 쉬는 시간에, 겨루기 of 겨루기 시간에: a time of the day by what is done in it. */
const isSetTime = (word: string, next: string | undefined) => /^(?:쉬는|노는|[가-힣]{1,4}기)$/.test(word) && /^시간(?:에|에는|엔|마다|에도)?$/.test(next ?? "");
/** 열받아서, 화가 나서, 술에 취해: how someone felt when they did what comes next. */
/** 특정되지 않음, 못 찾았어요, 누군지 몰라요: who it was is not known. */
const NOT_FOUND = /특정(?:되지|하지|이|을)? ?(?:않|못|안)|(?:밝혀|찾아|알려|드러나|잡히)지(?:지)? ?(?:않|못)|못 ?(?:찾|잡|알)|(?:누군지|누구인지) ?(?:모르|몰라|알 수)|알 ?수 ?없/;
const HEATED = /^(?:열받|열 ?받|빡[쳐치]|화나|화가|화를|나서|내며|짜증|흥분|취[하해]|욱[하해]|약이|올라)/;
/** 폰, 가방, 안경: what is someone's own, so that a bare name before it is whose it is. */
const CARRIED_ABOUT = /^(?:폰|휴대폰|핸드폰|가방|책가방|안경|지갑|신발|운동화|실내화|필통|교과서|공책|노트북|태블릿|패드|이어폰|에어팟|자전거|킥보드|모자|우산|일기장|사물함|책상|도시락|물통|텀블러)$/;
/** 사무실 밖에서, 학교 앞에서: a place told by another. */
const BESIDE_A_PLACE = /^(?:줄|구석|창가|마당|골목|밖|안|앞|옆|뒤|근처|주변|입구|복도|로비|주차장|현관|정문|후문|계단|화장실|휴게실|회의실|옥상|창고)$/;
const PLACE_OF = /^(?:집|방|차|가게|사무실|원룸|자취방|숙소|댁|결혼식|결혼식장|장례식|장례식장|생일|생일파티|돌잔치|집들이)$/;
/** 없을 때, 없는 사이에, 안 볼 때, 나간 뒤에, 자는 동안, 오기 전에: when whoever stands before it was not there, or did not see. */
const NOT_THERE_WHEN = /^(?:(?:(?:집에|옆에|잠깐|잠시) )?(?:없을|없는|없던|없었을|안 계실|안 계시는|안 볼|못 볼|안 보는|안 보이는|나간|떠난|자는|잘|잠든|자리 비운|자리를 비운|외출한|출근한) ?(?:때|사이|틈|동안|뒤|후|시간|날|데|곳|자리)|(?:집에 )?(?:오|돌아오|들어오|도착하|깨|일어나|알)기 ?(?:전|직전))/;
/** 계약서를 찾는 사이에, 전화하는 틈을 타: what someone else was busy with in the meantime (none of the marked harms is by whoever it was). */
const IN_THE_MEANTIME = /^(?:사이|틈|새)(?:에|에도|에는|엔|를|을)?$/;
/** 없으면, 나가자마자, 잠들면, 자는데: the same told in a clause of its own. Not 나가면서, 나가더니 and 자다가, of whoever goes on to do it. */
const NOT_THERE = /^(?:없|나가|떠나|잠들|자|외출하|출근하)$/, WHILE_AWAY = /(?:면|자마자|니까?|는데도?|은데도?|(?<!마)자|길래)(?:요)?$/;
/**
 * 언니가 없을 때 저를 때려요, 언니가 나가자마자 저를 때렸어요, 언니가 없으면 저를 때려요: whoever was away when it was done, and so did not do it. The first of
 * them stands in the clause itself, before the words that tell when.
 */
function awayThen(tokens: Eojeol[], before: Frame | undefined, frame: Frame): Participant[] {
  const about = (f: Frame) => f.people.filter((p) => !p.speaker && !f.out.has(p) && /^(?:subject|topic)$/.test(p.part));
  const busy = tokens.findIndex((t, k) => k > frame.from && k < frame.predicate.first && IN_THE_MEANTIME.test(t.text) && /[는은ㄴ]$/.test(tokens[k - 1].text));
  const within = about(frame).filter((p) => p.at + 1 < frame.predicate.first && (NOT_THERE_WHEN.test(tokens.slice(p.at + 1, p.at + 5).map((t) => t.text).join(" ")) || (p.part === "subject" && p.at + 1 < busy && !about(frame).some((o) => o.at > p.at && o.at < busy))));
  if (!before || before.predicate.quote !== undefined || before.noun || !NOT_THERE.test(before.predicate.form.stem) || !WHILE_AWAY.test(tokens[before.predicate.last].text.replace(/[^가-힣]+$/, ""))) return within;
  // Not 돈이 없으면, 할 말이 없으면: only someone who is away.
  const one = about(before).filter((p) => !before.nested.has(p)).at(-1);
  return one && tokens.slice(one.at + 1, before.predicate.first).every((t) => !/^(?:이|가|은|는)$/.test(t.josa)) ? [...within, one] : within;
}
/** 우리 애, 아들, 막내, 손주; 내담자, 신고 학생: a child of the one who writes, or whom a record is of, who tells what became of them. */
const TELLS_OF_THEMSELVES = /(?:^| )(?:애|아이|아기|아들|아들내미|딸|딸아이|딸내미|첫째|둘째|셋째|넷째|막내|큰애|작은애|큰아이|작은아이|큰딸|큰아들|손자|손녀|손주|조카|외손자|외손녀|내담자|피해 ?학생|신고 ?학생)$/;
/** Who told that, in 아들이 그러는데 하윤이가 때렸대요 and 딸한테 물어보니 짝꿍이 밀었대요, where the clause does not write whom it was done to. */
function toldByChild(tokens: Eojeol[], frames: Frame[], frame: Frame): Participant | undefined {
  const { predicate: { form }, noun, objects } = frame, kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)), at = frames.indexOf(frame);
  const here = (f: Frame) => f.people.filter((p) => !f.nested.has(p) && !f.out.has(p)), heard = ({ predicate: { quote, last } }: Frame) => (quote === undefined ? /(?:대요?|답니다|단다|다네요?|다더라고요?|다던데요?)[^가-힣]*$/ : /다고[^가-힣]*$/).test(tokens[quote ?? last].text);
  if (!kinds?.includes("h") || !kinds.includes("onlyA") || form.undergone || !(heard(frame) || (/^(?:so|and)$/.test(frame.predicate.link) && heard(frames[frames.length - 1])))) return undefined;
  for (let k = at - 1; k >= 0; k--) {
    const { stem } = frames[k].predicate.form, part = /^(?:그러|말하|얘기하|이야기하|이르|울|전화하|털어놓)$/.test(stem) ? /^(?:subject|topic)$/ : /^(?:물어보|묻|여쭤보|캐묻|듣)$/.test(stem) ? /^(?:dative|source)$/ : null;
    if (!part) continue;
    const one = here(frames[k]).filter((p) => !p.speaker && part.test(p.part)), since = [...frames.slice(k + 1, at), frame];
    // 아들이 그러는데 짝꿍이 화가 나서 때렸대요, 조카가 그러는데 박지훈이 모자를 뺏어서 밟았대요: by someone it names, and to no one it names.
    const by = since.some((f) => here(f).some((p) => /^(?:subject|topic)$/.test(p.part) && !p.speaker && p.at < f.predicate.first)), to = since.some((f) => here(f).some((p) => /^(?:object|dative|genitive|source)$/.test(p.part)));
    return one.length === 1 && TELLS_OF_THEMSELVES.test(one[0].text) && by && !to ? one[0] : undefined;
  }
  return undefined;
}
/** 없을 때, 주무시는 동안, 나간 사이에, 나가자, 집에 없을 때: while or once someone is away or asleep, before what else is told. */
function isAway(tokens: Eojeol[], at: number): boolean {
  const k = /^(?:집|학교|회사|방|가게|밖|옆|교실|자리|화장실|병원|마트)(?:에|에서|으로|로)?$/.test(tokens[at]?.text ?? "") ? at + 1 : at, word = tokens[k]?.text ?? "";
  const when = /^(?:없|있|자|주무시|잠든|나가|나간|외출|출근|퇴근|떠나|떠난|가|간|오|들어가|들어간|일하|씻)/.test(word) && /^(?:때|동안|사이|뒤|후|틈|전)(?:에|에는|엔|마다)?$/.test(tokens[k + 1]?.text ?? "");
  return (when || /^(?:나가|떠나|가|오|들어가|들어오|잠들|외출하|출근하)자(?:마자)?$/.test(word)) && tokens.slice(k + 1).some((t) => !!formOf(t.text));
}
/** 말리다, 가로막다, 빌다, 울다: what someone does while another goes on with it. */
const STANDS_BETWEEN = /^(?:말리|뜯어말리|막|막아서|가로막|제지하|만류하|붙잡|떼어놓|떼어내|떼놓|떼내|타이르|달래|사정하|애원하|매달리|빌|울)$/;
/** 보다, 지켜보다: what whoever only looks on does. Not 성적표를 봤는데, which is of the one who then does something. */
const LOOKS_ON = /^(?:보|지켜보|쳐다보|바라보|구경하)$/, NEAR_BY = /^(?:옆에|앞에|곁에|뒤에|같이|함께|다)(?:도|서|서도)?$/;
/** 말렸는데도, 말려도, 말리자, 말렸더니: after which someone else does what comes next. Not 말리면서, 말리다가. */
const TURNS = /(?:는데도?|은데도?|[가-힣]데도|지만|으나|음에도|더니|길래|니까?|(?<!마)자|(?<!면서|다가|하고)도)(?:요|만|불구하고)?$/;
/**
 * 언니가 말렸는데도 저를 때렸어요, 애들이 다 보는데 저를 욕했어요, 엄마가 옆에 있는데도 때려요: whoever stood by, where the clause after it tells of
 * harm and names no one who did it.
 */
function standsBy(tokens: Eojeol[], { predicate: { form, last, quote }, people, nested, out, noun, objects, from }: Frame, frame: Frame): Participant | undefined {
  const kinds = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects));
  if (quote !== undefined || !TURNS.test(tokens[last].text.replace(/[^가-힣]+$/, "")) || !kinds?.includes("h") || !kinds.includes("hasA") || frame.predicate.form.undergone) return undefined;
  if (frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part))) return undefined;
  // 고모부가 저를 보더니 때렸어요: whoever looked did it. Not 말리더니.
  if (LOOKS_ON.test(form.stem) && /더니(?:만)?[^가-힣]*$/.test(tokens[last].text)) return undefined;
  const beside = tokens.slice(from, last).some((t) => NEAR_BY.test(t.text));
  if (!(STANDS_BETWEEN.test(form.stem) || (LOOKS_ON.test(form.stem) && !objects.length && !noun) || (form.stem === "있" && !noun && beside))) return undefined;
  // 남편은 언니가 말렸는데도 저를 때렸어요: the one next to the verb, and not whoever it is all about.
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), one = own.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1);
  // 점장님이 알바한테 손님들 다 있는데 소리를 질렀어요: the guests are there, and 점장님 is who it is about.
  const there = own.filter((p) => p.part === "loose" && !p.particle && !p.speaker).at(-1);
  if (one && there && there.at > one.at && form.stem === "있") return there;
  return one?.speaker ? undefined : one;
}
/** 싸우다, 부딪치다, 눈이 마주치다: after which either may be the one who then does harm. */
const COLLIDES = /^(?:싸우|다투|부딪치|부딪히|마주치|맞붙|시비붙|엉키|부닥치)$/;
/**
 * 제가 남자 동료랑 통화만 해도 때려요, 제가 친구를 만나면 화를 내요, 제가 경찰에 신고하면 더 때려요: whoever the one who writes is with, sees or turns
 * to an office about it, on which someone else does harm. Not 제가 남편한테 말하면 화를 내요, of whoever is spoken to.
 */
function keptCompany(tokens: Eojeol[], { predicate: { form, link, quote }, people, nested, out }: Frame, frame: Frame): Participant[] {
  const kinds = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects));
  if (!/^(?:if|though)$/.test(link) || quote !== undefined || COLLIDES.test(form.stem)) return [];
  if (!(kinds?.includes("h") && kinds.includes("hasA")) && !BELITTLED.test(tokens.slice(frame.predicate.first, frame.predicate.last + 1).map((t) => t.text).join(" "))) return [];
  const there = people.filter((p) => !nested.has(p) && !out.has(p)), mine = there.some((p) => p.speaker && /^(?:subject|topic)$/.test(p.part));
  // 삼촌은 제가 친구를 만나면 저를 때려요: 삼촌 is who it is all about, and 친구 no more than whom I meet.
  return there.filter((p) => !p.speaker && (isPlaced(p) || (mine && /^(?:comitative|object|place)$/.test(p.part))));
}
/** 경찰에, 회사에: where something is said or goes, and no one who then does anything. */
const isPlaced = (p: Participant) => !p.speaker && /^(?:place|dative)$/.test(p.part) && /^에(?:다|다가|는|도)?$/.test(p.particle);
/** 걸레라고 불러요, 미친년이라고 해요: called something. */
const BELITTLED = /라고 ?(?:부[르른를]|불[러렀]|욕|놀[리려렸])/;
/** 죽이다, 패다, 가만두다: what someone threatens to do to whoever 도 or 까지 names (언니도 가만 안 두겠다고 했어요). Not 고소하다, which they may as well say themselves. */
const MEANT_FOR_THEM = /^(?:죽이|패|때리|두|놔두|가만두|해치|해코지하|찌르|부수|찢어죽이|없애|묻어버리|파묻|혼내|혼내주|손보|손봐주|매장하|매장시키)$/;
/**
 * 제가 헤어지자고 하면 죽어 버리겠다고 해요, 제가 나가면 가만 안 둔다는 말을 해요: said on what the one who writes does, and so by whoever they do it
 * to. Not 제가 바쁘면 못 가겠다고 했어요.
 */
function answersIf({ predicate: { form, quote }, carries, onlyIf, people, nested, out }: Frame, before: Frame | undefined): boolean {
  const does = (all: Participant[]) => all.filter((p) => /^(?:subject|topic)$/.test(p.part)), mine = (all: Participant[]) => all.length > 0 && all.every((p) => p.speaker);
  if ((quote === undefined && !carries) || does(people.filter((p) => !nested.has(p) && !out.has(p))).length) return false;
  const on = onlyIf && mine(does(people.filter((p) => nested.has(p)))) ? onlyIf : before?.predicate.link === "if" && mine(does(before.people.filter((p) => !before.nested.has(p)))) ? before.predicate : null;
  if (!on || /^(?:마시|취하|먹)$/.test(on.form.stem)) return false;
  const said = carries?.of.predicate.form ?? form;
  return /^(?:죽|죽이|두|놔두|가만두)$/.test(said.stem) || !!kindOfPredicate(said.stem, said.noun)?.includes("h");
}
/** 언니가 말렸어요. 그래도 저를 때렸어요: the same from one sentence to the next, but for 그러더니 and 그러면서, after which the same one goes on. */
const STEPS_IN = /^(?:말리|뜯어말리|막아서|가로막|제지하|만류하|떼어놓|떼어내|떼놓|떼내)$/, SAME_ONE = /^(?:그러더니|그러다가?|그러면서|그러고|그리고|그리구|그러고는)$/;
export function stepsInBefore(last: Frame | undefined, frame: Frame | undefined) {
  if (!last || !frame || last.predicate.quote !== undefined || !STEPS_IN.test(last.predicate.form.stem) || SAME_ONE.test(frame.joint ?? "")) return;
  const kinds = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects)), own = ({ people, nested, out }: Frame) => people.filter((p) => !nested.has(p) && !out.has(p));
  const one = own(last).filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1);
  if (!one || one.speaker || !kinds?.includes("h") || !kinds.includes("hasA") || frame.predicate.form.undergone || own(frame).some((p) => /^(?:subject|topic)$/.test(p.part))) return;
  frame.notThem = [one];
  frame.notMe = true;
}
/** 때렸대요, 때린대: what someone is told, without 고 했어요. 때렸다며, 때렸다면서: what one says while doing something else. */
const SAID_SHORT = /([가-힣])대(?:요|여|유|는데요?|서)?[^가-힣]*$/, SAID_WHILE = /([가-힣])다(?:며|면서)$/;
const isToldShort = (word: string) => !!finalOf(SAID_SHORT.exec(word)?.[1] ?? "");
/** 갚겠다며, 나가라면서, 갚으라며: whoever does what comes next says so. Not 바라면서, 자라면서 or 놀라며, which are verbs of their own. */
export const saysWhile = ({ predicate, words, teller }: Frame) => !teller && predicate.quote === undefined && /[다라냐자](?:며|면서)$/.test(words.at(-1)!) && !/(?:^| )(?:바라|자라|놀라|모자라|잘라|올라|골라|말라|달라)(?:며|면서)$/.test(words.join(" "));
/** 잘못했다며, 미안하다면서, 갚겠다며: what one says of oneself. */
const OF_ONESELF = /잘못|미안|죄송|갚|책임|실수|몰랐|오해|겠다|[ㄹ을를]게|싶/;
/** The clauses of a sentence, each with its predicate and whoever stands in it. */
/** 새 주방장으로 방춘배 씨가 왔어요, 십장이라고 불리는 분이 새로 왔어요, 옆집에 새로 이사 온 남자: whoever has come new. */
function comesNew(tokens: Eojeol[], frame: Frame): Participant | undefined {
  if (frame.aside || frame.predicate.quote !== undefined || !/^(?:오|들어오|이사오|전학오|부임하|입사하|발령나|발령받|바뀌|취임하|합류하|배정되)$/.test(frame.predicate.form.stem)) return undefined;
  if (frame.predicate.form.stem !== "부임하" && !tokens.slice(frame.from, frame.predicate.last + 1).some((t) => /^(?:새|새로|새로운|신입|신임|후임|이사|전학|발령|부임|바뀌[어었])/.test(t.text))) return undefined;
  const who = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part));
  return who.length === 1 && !who[0].speaker && !who[0].office ? who[0] : undefined;
}
/** 말투, 목소리, 가방: what a name that ends in 이 may be the owner of as well. */
const THEIRS = /^(?:지갑|돈|용돈|카드|간식|우유|물병|체육복|게임기|이어폰|텀블러|커피|음식|반찬|짐|상자|물건|킥보드|태블릿|교과서|숙제|말투|목소리|흉내|걸음걸이|옷|옷차림|머리|얼굴|이마|뺨|볼|귀|코|턱|목|어깨|팔|팔뚝|손|손목|손등|등|배|허리|다리|무릎|정강이|발|엉덩이|머리채|멱살|뒤통수|머리카락|가방|책가방|필통|책|공책|노트|폰|휴대폰|핸드폰|안경|우산|자전거|의자|책상|신발|실내화|옷깃|모자|식판|도시락|장난감|그림|일기장|이름|별명)$/;
/** 서린이 말투를 흉내 냈어요, 은성이 머리를 쥐어박았어요: whether who does it, by the particle, may as well be whose it is. */
const mayOwn = (tokens: Eojeol[], p: Participant, frame: Frame) =>
  // Not 동생이 의자를 걷어찼어요, whose 이 can only be of who does it.
  !p.speaker && !p.office && p.part === "subject" && p.particle === "이" && !!p.mention && !p.mention.ambiguous && meansSomeone(p.text, true) === null && !frame.nested.has(p) && !!finalOf(p.text) && tokens[p.at].text === `${tokens[p.at].stem}이` && THEIRS.test(tokens[p.at + 1]?.stem ?? "") && (/^(?:을|를|)$/.test(tokens[p.at + 1].josa) || (/^(?:에|에다|에다가|쪽으로)$/.test(tokens[p.at + 1].josa) && THROWN.test(frame.predicate.form.stem))) && !pausesAfter(tokens, p.at) &&
  (harmful(frame) || /(?:흉내|따라|놀[리려]|비웃)/.test(tokens.slice(p.at + 1, frame.predicate.last + 1).map((t) => t.text).join(" ")));
/** 지웠어요, 삭제했어요, 포맷했어요: and the accounts, files and work that are gone with it. Not 사진, 글 or 번호, which may be one's own to take down. */
const ERASES = /^(?:지우|지워버리|삭제하|삭제해버리|날리|날려버리|날려먹|초기화하|포맷하)$/, DATA_OF = /(?:계정|원고|자료|파일|데이터|과제|논문|보고서|장부|작업물|결과물|세이브)$/;
export const losesData = ({ predicate: { form }, noun, objects }: Frame) => ERASES.test(form.stem) && [noun ?? "", ...objects].some((thing) => DATA_OF.test(thing));
/** 고모부가 제 화분을 깼어요: a thing that breaks, and no sleep, promise or savings (깨다 is of those as well). */
export const breaksIt = ({ predicate: { form }, noun, objects }: Frame) => { const things = [...(noun ? [noun] : []), ...objects]; return /^(?:깨|깨뜨리|깨트리|깨먹|깨버리)$/.test(form.stem) && things.length > 0 && !things.some((thing) => meansNoHarm(thing, form.stem)); };
/** 우리, 자기, 그: whose it is that says less of whom it was done to. */
const OURS_OR_OWN = /^(?:우리|저희|자기|자신|본인|그|걔|상대|상대방)$/;
/** 흉, 얘기, 앞: what is said of someone, or where it was, and nothing of theirs. */
const NOT_ONES_OWN = /^(?:흉|욕|험담|뒷담|뒷담화|얘기|이야기|말|소문|탓|편|앞|옆|뒤|쪽|위|밑|근처|대신|때문|덕|덕분)$/;
/** 화나서, 열받아서, 취해서: what leads someone to the harm told of next. */
const ANGERED = /^(?:화나|열받|빡치|흥분하|흥분되|짜증나|취하|욱하|삐지|삐치|질투하|성나|화내|성내|약오르|격분하|분노하)$/;
/** 아이, 딸, 조카: whose own account of harm is of what was done to them. Not 이수진 말로는 박지훈이 돈을 훔쳤대요. */
const WARD = /(?:아이|애|아들|딸|손자|손녀|조카|동생|막내|첫째|둘째|셋째|학생|어르신|할머니|할아버지|어머니|아버지|엄마|아빠)$/;
/** 하람이 책가방을 던지셨어요, 다온이 이어폰까지 빼앗았대요: a given name alone before a thing, with harm to it. */
const ifTheirs = (tokens: Eojeol[], p: Participant, frame: Frame) =>
  !p.speaker && !p.office && p.part === "subject" && p.particle === "이" && /^[가-힣]{2}$/.test(p.text) && !!p.mention && !p.mention.ambiguous && meansSomeone(p.text, true) === null && !frame.nested.has(p) && !!finalOf(p.text) && tokens[p.at].text === `${tokens[p.at].stem}이` && !pausesAfter(tokens, p.at) &&
  !/^(?:욕|욕설|쌍욕|소리|고함|화|짜증|성질|신경질|말|막말|폭언|협박|전화|문자|거짓말|주먹|손찌검|행패|난리|시비|장난|싸움)$/.test(tokens[p.at + 1]?.stem ?? "") &&
  p.at + 1 < frame.predicate.first && !!tokens[p.at + 1] && /^(?:을|를|까지|마저|도|에|에다|에다가)$/.test(tokens[p.at + 1].josa) && !meansSomeone(tokens[p.at + 1].stem, true) && harmful(frame);
/** 놓치자, 넘어지니까, 우니까, 떨어뜨리길래: what someone did, before what another did about it. */
const THEN_ANOTHER = /(?:(?<!마)자|(?:으)?니까|길래)[^가-힣]*$/;
/** 손자가 공을 놓치자 코치가 소리를 질렀어요, 바트가 못 알아듣자 머리를 내리쳤어요: whose doing it came after. */
function provoked(tokens: Eojeol[], frames: Frame[]) {
  const main = inTurn(frames);
  main.forEach((frame, k) => {
    const before = main[k - 1];
    if (!before || !(harmful(frame) || (frame.predicate.quote !== undefined && /(?:소리|고함|욕|호통|윽박|비웃|놀[리려])/.test(frame.words.slice(1).join(" "))) || harmful(main[k + 1] ?? frame)) || !THEN_ANOTHER.test(tokens[before.predicate.last].text)) return;
    // 딸이 발표하다 말을 더듬으니까: or before a clause that leads up to it.
    const of = (f: Frame | undefined) => f?.people.filter((p) => !p.speaker && !p.office && !f.nested.has(p) && !f.out.has(p) && /^(?:subject|topic)$/.test(p.part)).at(-1);
    const who = of(before) ?? (before.people.some((p) => !before.nested.has(p)) ? undefined : of(main[k - 2]));
    if (!who || harmful(before)) return;
    for (const one of harmful(frame) || !main[k + 1] ? [frame] : [frame, main[k + 1]]) one.trigger = who;
    if (!frame.again && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf && /^(?:object|dative|genitive|source)$/.test(p.part)) && frame.people.some((p) => p !== who && !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) for (const one of harmful(frame) || !main[k + 1] ? [frame] : [frame, main[k + 1]]) one.again ??= who;
  });
}
/** 사람, 분, 애, 놈: a word that says no more of someone than what is told of them does. */
const ANYONE = /^(?:사람|분|애|아이|놈|년|새끼|녀석|학생)$/;
/** 문제, 상대, 가해자: what someone is said to be who the trouble is with. */
const THE_ONE = /^(?:문제|상대|상대방|가해자|범인|장본인|당사자|주범)$/;
/** 문제는 박사과정 선배인데요, 류 선배라고. 새벽에 전화해서: whom a text begins to tell of, by the name it goes on to give. */
function introduce(tokens: Eojeol[], frame: Frame) {
  const { predicate: { form, first }, topicThing } = frame, topic = tokens.slice(frame.from, first).findIndex((t) => THE_ONE.test(t.stem) && /^[은는]$/.test(t.josa));
  // 범인은 옆 반 임도윤이었어요: 범인 is whoever is named.
  const alias = () => { for (const p of frame.people) if (THE_ONE.test(p.text) && !p.same && p !== frame.names) p.same = frame.names; };
  // 걔 있잖아 유나, 걔 알지? 전에 말한 하윤이: by the name said after.
  const broughtUp = (of: Participant) => {
    const named = of.points === undefined ? undefined : frame.people.find((p) => p !== of && !p.speaker && !p.office && p.points === undefined && p.at > frame.predicate.last && p.mention?.kind === "person");
    if (named) of.same = named;
    return named ?? of;
  };
  // 상대는 가장 젊은 최유나 씨였습니다, 담당자는 박지훈 씨예요: by the name before 씨.
  if (form.copula && !frame.names && !frame.aside && /^(?:씨|님)$/.test(form.noun ?? "") && first - 1 > frame.from && /^[가-힣]{2,4}$/.test(tokens[first - 1].text) && (!tokens[first - 1].josa || ANY_SURNAME.has(tokens[first - 1].text[0])) && tokens.slice(frame.from, first - 1).some((t) => /^[은는]$/.test(t.josa))) {
    const at = first - 1, there = frame.people.findIndex((p) => p.at === at), known = there >= 0 ? frame.people.splice(there, 1)[0] : undefined;
    frame.names = { ...(known ?? { text: tokens[at].text, speaker: false, office: false }), start: tokens[at].start, end: tokens[at].end, from: at, at, particle: "", part: "subject" };
    if (topic < 0) { for (const p of frame.people) if (!p.speaker && !p.office && !p.same && p.part === "topic" && p.at < at && (!p.mention || p.mention.ambiguous)) { p.same = frame.names; frame.newcomer = frame.names; } return; }
  }
  if (frame.names && !frame.names.speaker && topic >= 0) { frame.introduces = true; alias(); return; }
  // 저번에 말한 염 과장 있잖아, 댄스팀 단장 있지: and whom it brings up.
  if (/^(?:알|기억나|기억하|생각나)$/.test(form.stem) && /(?:지|죠|지요|나|니|냐|나요|시죠|시지요|잖아|잖아요|거야|텐데)[^가-힣]*$/.test(tokens[frame.predicate.last].text) && !frame.not) {
    // 우리 과 복학생 여상훈 알지, 결혼식에 왔던 빈태오 기억나지: and whom it asks after.
    const of = frame.people.find((p) => !p.speaker && !p.office && p.at === first - 1 && !frame.nested.has(p));
    if (of) { frame.newcomer = broughtUp(of); return; }
  }
  if (form.stem === "있" && /^있(?:잖아|잖아요|지|지요|죠|는데|거든|거든요)[^가-힣]*$/.test(tokens[frame.predicate.last].text)) {
    const of = frame.people.find((p) => !p.speaker && !p.office && p.at === first - 1 && !frame.nested.has(p));
    if (of) { frame.newcomer = broughtUp(of); return; }
  }
  // 손자가 다니는 버스의 엄 기사님 이야기입니다: whom it goes on about.
  // 네가 조심하라고 했던 남궁혁 말이야, 윗집 남자 말인데요: and so by 말.
  if (form.copula && /^(?:이야기|얘기|사연|말|일|건)$/.test(form.noun ?? "") && !frame.names) {
    const of = frame.people.filter((p) => !p.speaker && !p.office && !frame.nested.has(p) && !frame.out.has(p) && p.at === first - 1);
    if (of.length === 1) frame.newcomer = of[0];
    return;
  }
  // 새 조리장 이름은 진삼례입니다: and by the name of someone.
  const nameOf = form.copula && form.noun && !frame.aside ? tokens.slice(frame.from, first).findIndex((t) => /^(?:이름|성함|본명)$/.test(t.stem) && /^[은는이]$/.test(t.josa)) : -1, whoseName = nameOf > 0 ? frame.people.find((p) => !p.speaker && !p.office && p.at === frame.from + nameOf - 1) : undefined;
  if (whoseName && form.noun && /^[가-힣]{2,4}$/.test(form.noun)) {
    frame.names ??= { text: form.noun, start: tokens[first].start, end: tokens[first].start + form.noun.length, from: first, at: first, particle: "", part: "subject", speaker: false, office: false };
    if (!whoseName.same) whoseName.same = frame.names;
    frame.newcomer = frame.names;
    return;
  }
  // 차 주인은 104호 방기찬이다, 담임은 윤재하 선생님이에요: who someone is, and so whom it goes on about.
  const role = topic < 0 && form.copula && form.noun && !frame.names && !frame.aside ? tokens.slice(frame.from, first).findIndex((t) => /^[은는]$/.test(t.josa) && (meansSomeone(t.stem, true) === "person" || /주인$/.test(t.stem))) : -1;
  if (role >= 0 && /^[가-힣]{3,4}$/.test(form.noun!) && meansSomeone(form.noun!, true) !== "person" && !isListedNoun(form.noun!) && !isDictionaryWord(form.noun!) && ANY_SURNAME.has(form.noun![0])) {
    frame.names = { text: form.noun!, start: tokens[first].start, end: tokens[first].start + form.noun!.length, from: first, at: first, particle: "", part: "subject", speaker: false, office: false };
    for (const p of frame.people) if (p.at === frame.from + role && !p.same) p.same = frame.names;
    frame.newcomer = frame.names;
    return;
  }
  if (frame.names || !form.copula || !form.noun || topic < 0 || (topicThing && !THE_ONE.test(topicThing)) || (meansSomeone(form.noun, true) !== "person" && !(/^[가-힣]{2,4}$/.test(form.noun) && !isListedNoun(form.noun) && !isDictionaryWord(form.noun) && !isVerbStem(form.noun)))) return;
  const said = tokens.slice(first + 1).findIndex((t) => t.text.startsWith(form.noun!) && /^(?:이?라고|이?라는|예요|이에요|입니다|인데)/.test(t.text.slice(form.noun!.length))), at = said >= 0 && !tokens[first + said].josa && /^[가-힣]{1,3}$/.test(tokens[first + said].text) ? first + 1 + said : first;
  let from = at;
  while (from - 1 > (at === first ? frame.from + topic : first) && !tokens[from - 1].josa && /^(?:[가-힣]{1,5}|\d{1,4}(?:동|호|층|반|번|학년|번지))$/.test(tokens[from - 1].text) && !formOf(tokens[from - 1].text)) from--;
  const text = tokens.slice(from, at).map((t) => t.text).concat(form.noun).join(" ");
  frame.names = { text, start: tokens[from].start, end: tokens[at].start + form.noun.length, from, at, particle: "", part: "subject", speaker: false, office: false };
  frame.introduces = true;
  alias();
}
/** 했대요, 했답니다: what someone says, by the ending alone. */
const SAID_BY_ENDING = /(?:[가-힣]대|대요|답니다|댑니다|다더라|다더라고요|다던데|다던데요)[^가-힣]*$/;
/**
 * 정하윤은 박지훈이 자신을 밀치고 욕했다고 말했다, 최유나는 고모가 소리를 지르며 컵을 던졌다고 했다: a statement that tells of more than one act. Whoever the
 * sentence is told of says it all, and whoever comes next with 이 or 가 did it. For each clause: who tells it and is not of it, or who is of it though
 * they stand before the clause it begins with.
 */
function reportedIn(tokens: Eojeol[], outer: Predicate[], people: Participant[]): Map<Predicate, { teller?: Participant; adds?: Participant[]; answers?: boolean }> {
  const out = new Map<Predicate, { teller?: Participant; adds?: Participant[]; answers?: boolean }>();
  outer.forEach((said, q) => {
    const quoted = said.quote !== undefined && said.quote < said.last && sayingAfter(tokens, said.quote) !== null;
    if (!quoted && !(said.quote === undefined && SAID_BY_ENDING.test(tokens[said.last].text))) return;
    // The clauses that lead up to it, none of which is quoted itself or tells of something past on its own.
    let start = q;
    // 신고 학생은 서다은이 자신을 '거북이'라고 부르며 놀렸다고 함: what they are called is no statement of its own.
    const calls = (p: Predicate) => p.quote !== undefined && /라고$/.test(tokens[p.quote].text) && /^(?:부르|불러|놀리|놀려|몰아)/.test(tokens[p.last].text);
    while (start > 0 && (outer[start - 1].quote === undefined || calls(outer[start - 1])) && !outer[start - 1].form.copula && (/^(?:and|so|while|then)$/.test(outer[start - 1].link) || (outer[start - 1].link === "final" && endsOpenA(tokens[outer[start - 1].last].text))) && !/[다요]$/.test(tokens[outer[start - 1].last].text)) start--;
    for (let c = start; c < q; c++) {
      const from = c ? outer[c - 1].last + 1 : 0, own = people.filter((p) => p.at >= from && p.at < outer[c].first && !p.office && /^(?:subject|topic)$/.test(p.part) && p.particle && !p.head && !p.counted);
      const doer = own.at(-1), teller = own.filter((p) => p !== doer && doer && !areTogether(p, doer)).at(-1);
      if (!doer || !teller || doer.part !== "subject" || !/^(?:이|가|께서)$/.test(doer.particle) || (doer.same ?? doer).text === (teller.same ?? teller).text) continue;
      // Not 고모는 삼촌이 욕을 해서 신고하겠다고 했어요, who says what she herself will do, nor 언니는 남편이 때려서 집을 나왔다고 했어요, who left.
      const words = tokens.slice(said.first, (said.quote ?? said.last) + 1).map((t) => t.text).join(" "), will = /(?:겠|[ㄹ]게|거라|거야|거예요|테니)/.test(words) && !(said.last - 1 > (said.quote ?? said.last) && /다고$/.test(tokens[said.last - 1].text)), kinds = kindOfPredicate(said.form.stem, said.form.noun ?? nounWith(said.form.stem, tokens.slice(outer[q - 1].last + 1, said.first).filter((t) => t.role === "object").map((t) => t.stem)));
      const led = kindOfPredicate(outer[q - 1].form.stem, outer[q - 1].form.noun ?? nounWith(outer[q - 1].form.stem, tokens.slice(Math.max(from, outer[q - 1].first - 3), outer[q - 1].first).filter((t) => t.role === "object").map((t) => t.stem)));
      // 박지훈은 최유나가 먼저 때려서 밀친 것이라고 주장했다: what he did himself, in answer to that. Not 박지훈이 화가 나서 때렸다고.
      const both = !will && (outer[q - 1].link !== "so" || (!!kinds?.includes("h") && !(led?.includes("h") && led.includes("onlyA")))) && !tokens.slice(outer[q - 1].last + 1, said.first).some((t) => /^(?:자신도|자기도|본인도|자신이|본인이)$/.test(t.text)) && !people.some((p) => p.at > outer[q - 1].last && p.at < said.first && p.part === "subject" && !p.office);
      // 이서연은 박지훈이 자기를 때리고 협박했다고 했어요: 자기 is 이서연.
      if (!teller.speaker) for (const p of people) if (p.at > doer.at && p.at <= said.last && !p.same && /^(?:자기|본인|자기자신)$/.test(p.text) && /^(?:object|dative|genitive|source)$/.test(p.part)) Object.assign(p, { same: teller, points: undefined });
      for (let k = c; k < q; k++) {
        // 언니는 남편이 자신을 때리고 나갔다고 말했다: 자신, whom no one else reads as someone.
        const selves = teller.speaker ? [] : tokens.flatMap((t, at): Participant[] => {
          if (at <= doer.at || at >= outer[k].first || at < (outer[k - 1]?.last ?? -1) + 1 || !THEMSELVES.test(t.stem) || !/^(?:의|을|를|에게|한테)$/.test(t.josa) || people.some((p) => p.from <= at && at <= p.at)) return [];
          const whose = t.josa === "의";
          return [{ text: t.stem, start: t.start, end: t.start + t.stem.length, from: at, at, particle: t.josa, part: whose ? "genitive" : /^[을를]$/.test(t.josa) ? "object" : "dative", speaker: false, office: false, ...(whose ? { owns: true as const } : {}), same: teller }];
        });
        out.set(outer[k], { teller, ...(selves.length ? { adds: selves } : {}) });
      }
      out.set(said, { adds: both ? [teller, doer] : [teller], answers: will });
      break;
    }
  });
  return out;
}
export function framesOf(tokens: Eojeol[], people: Participant[]): Frame[] {
  const covered = new Set<number>(), named = people.filter((p) => p.named);
  people = people.filter((p) => !p.named);
  for (const person of people) for (let k = person.from; k <= person.at; k++) covered.add(k);
  const predicates = predicatesOf(tokens, (at) => covered.has(at), (at) => named.find((p) => p.at === at && (p.end < tokens[at].end || (at === tokens.length - 1 && !p.particle)) && !tellsWhatOneIs(p))?.text);
  doersInNotes(tokens, people, predicates);
  // 술 마시고 들어올 때마다: what leads up to a clause that only tells when is of that clause, unless it has someone of its own after it.
  for (let k = predicates.length - 2; k >= 0; k--) {
    const next = predicates[k + 1];
    if (!next.inner || next.link !== "noun" || predicates[k].inner || !/^(?:and|while|so|if|though)$/.test(predicates[k].link) || pausesAfter(tokens, predicates[k].last)) continue;
    const head = tokens[next.last + 1]?.text ?? "";
    // 술만 마시면 헤어지자는 말을 해요: whenever it is so, and not what they say.
    if (predicates[k].link === "if" && EVERY_TIME(tokens, predicates[k].first)) continue;
    // 찾아와서 때리겠다는 말을 들었어요, 신고하면 죽이겠다는 메시지를 받았어요: what someone says they will do first, or on what, is of what they say.
    const word = tokens[predicates[k].last].text, planned = HOLDS_WORDS.test(tokens[next.last + 1]?.stem ?? "") && /^(?:will|coming|bids|lets)$/.test(saidAs(tokens.slice(next.first, next.last + 1).map((t) => t.text).join(" ").replace(/는$/, "고"), false));
    const meant = planned && (predicates[k].link === "if" || (predicates[k].link === "so" && /^(?:와|나와|들어와|찾아와|내려와|올라와|가|만나|데려가|잡아)서$/.test(word) && next.first - predicates[k].last <= 2));
    if (!(SETTING.test(head) || meant) || (/^(?:것|거|걸|게|줄|적|지)/.test(head) && predicates[k].link !== "and")) continue;
    // 부탁했다가 쪼잔하다는 소리를 들었어요, 확인에 나섰고 결국 사실이 아닌 것으로: told by itself, whatever is said after it.
    const tensed = IN_THE_PAST.test(word.slice(-3)) && /(?:고|다가|는데|지만|으나|더니)(?:는|도|요)?$/.test(word);
    // 인턴을 불러서 뺨을 때렸다는 얘기를 들었어요: all of it is what was heard. Not 전화했더니 때렸다는 말을 했어요.
    const teller = tokens[predicates.slice(k + 2).find((p) => !p.inner)?.verb ?? -1]?.text ?? "";
    const heard = meant || (predicates[k].link === "so" && /서$/.test(word) && SAID_THING.test(head) && (TOLD_ON.test(teller) || GOES_ROUND.test(teller)));
    if (tensed || (!heard && ((SAID_THING.test(head) && !/^(?:if|and)$/.test(predicates[k].link)) || (predicates[k].link === "so" && next.first - predicates[k].last > 2)))) continue;
    if (people.some((p) => p.at > predicates[k].last && p.at < next.first && (p.part === "subject" || p.part === "topic"))) continue;
    predicates[k] = { ...predicates[k], inner: true };
  }
  // 신고하면 죽이겠다고 했어요: what is said holds a condition of its own, and whoever is in that is not who says it.
  const within = new Set<Predicate>();
  for (let k = predicates.length - 2; k >= 0; k--) {
    const next = predicates.slice(k + 1).find((p) => !p.inner);
    if (predicates[k].inner || !next || !saidWithin(tokens, predicates[k], next, people, (predicates[k - 1]?.last ?? -1) + 1)) continue;
    // 저를 찾아와서 "후회하게 해 주겠다"고 했어요: done before the words, which begin at their mark.
    const marks = next.quote !== undefined ? marksAround(next.quote) : null;
    if (marks && predicates[k].last < marks.opens) continue;
    // 최유나는 박지훈이 때려서 넘어졌다고 진술했다: the hitting is told as well, by 최유나 (reportedIn).
    if (predicates[k].link === "so" && kindOfPredicate(predicates[k].form.stem, predicates[k].form.noun)?.includes("h") && people.filter((p) => p.at < predicates[k].first && p.at > (predicates[k - 1]?.last ?? -1) && /^(?:subject|topic)$/.test(p.part) && !!p.particle && !p.office).length > 1) continue;
    predicates[k] = { ...predicates[k], inner: true };
    within.add(predicates[k]);
  }
  // 형이 저를 밀쳤다고 엄마가 알려 줬어요, 밀쳤다고 동생한테 전화가 왔어요: what was done is known from whoever says so, and their saying
  // it is an act of its own. Not 제가 밀쳤다고 형이 소문냈어요, of the one who writes, nor 밀쳤다고 제가 신고했어요, who tells it all.
  const hearsay = new Set<Predicate>();
  for (let k = predicates.length - 1; k >= 0; k--) {
    const said = predicates[k], { quote } = said;
    if (said.inner || quote === undefined || quote >= said.last || !DECLARED.test(tokens[quote].text)) continue;
    const starts = (predicates.slice(0, k).filter((p) => !p.inner).at(-1)?.last ?? -1) + 1;
    const did = people.filter((p) => p.at >= starts && p.at < said.first && /^(?:subject|topic)$/.test(p.part)).at(-1);
    const ends = tokens[said.last].text, comes = COMES_IN.test(ends);
    if (!did || did.speaker || !people.some((p) => p.at > quote && p.at <= said.last && !p.speaker && (/^(?:이|가|께서|은|는|도)$/.test(p.particle) || (FROM_THEM.test(p.particle) && comes) || (p.office && p.particle === "에서" && (comes || LETS_KNOW.test(ends)))))) continue;
    const verb = sayingAfter(tokens, quote), form = verb === null ? null : formOf(tokens[verb].text);
    if (verb === null || !form) continue;
    // 이모가 저를 바보라고 불렀다고 언니가 알려 줬어요: what is told may be a saying too.
    const told: Predicate = { verb: said.verb, form: said.form, first: said.first, last: quote, link: "noun", inner: true, ...(said.form.copula && quote > said.first ? { quote: said.first } : {}) };
    predicates.splice(k, 1, told, { verb, form, first: verb, last: said.last, link: said.link });
    hearsay.add(told);
  }
  predicates.forEach((p, k) => {
    if (!p.inner && p.link === "to" && p.quote === undefined && MEANT_FOR.test(tokens[p.last].text) && predicates.slice(k + 1).some((q) => !q.inner)) predicates[k] = { ...p, inner: true };
  });
  const outer = predicates.filter((p) => !p.inner);
  const empty = new Set<Predicate>();
  const names = new Map<Predicate, Participant>();
  const carried = new Map<Predicate, { clause: Predicate; words: Carried; by?: Participant; inner: Participant[] }>();
  const frames: Frame[] = [];
  let from = 0;
  let passed: Participant[] = [];
  const reported = reportedIn(tokens, outer, people);
  outer.forEach((predicate, index) => {
    const to = index === outer.length - 1 ? tokens.length - 1 : predicate.last;
    // 그게 이서연이 아니면 누구겠어요?, 범인이 누구예요?: asks who, and tells of no act.
    // Not 저한테 뭐라고 하셨어요, which is what they said.
    if (predicate.form.copula && predicate.quote === undefined && /^(?:누구|누군|뭐|뭔|무엇|어디|언제)/.test(predicate.form.noun ?? "")) empty.add(predicate);
    // 정하윤은 박지훈이 자신을 밀치고 욕했다고 말했다: who tells it is of the telling, and who did both is of that as well.
    const says = reported.get(predicate);
    let own = [...passed, ...(says?.adds ?? []), ...people.filter((p) => p.at >= from && p.at <= to && p !== says?.teller)];
    if (says?.adds) own.sort((a, b) => a.from - b.from);
    passed = [];
    // 저한테 돈이 없어서 월세를 못 냈어요, 저한테 일하느라 연락을 못 했어요, 저를 술에 취해서 밀쳤어요: nothing is lacking to
    // someone and no one is drunk to them, so whom it is said or done to is of the clause after it.
    const next = outer[index + 1];
    const known = kindOfPredicate(predicate.form.stem, predicate.form.noun ?? (LIGHT_VERB.has(predicate.form.stem) ? tokens[predicate.first - 1]?.stem : undefined));
    // 매형한테 목이 졸려서 병원에 갔어요: 졸리다 of one's neck is done to one, whatever it is alone.
    const harmed = !!KINDS.get(`${tokens[predicate.first - 1]?.stem}+${predicate.form.stem}`)?.includes("h");
    const alone = !harmed && (STATE.has(predicate.form.stem) || (!!known && known.some((k) => /^only[DE]$/.test(k)) && !tokens.slice(predicate.verb, predicate.last).some((t) => /게$/.test(t.text))));
    if (next && alone && /^(?:so|and|while)$/.test(predicate.link) && predicate.quote === undefined)
      // Not 저를 때린 건 박서준이고 or 저를 때린 사람은 박서준이고, where it was done to 저 by what tells who is meant, nor 저를 때린 걸
      // 본 사람이 있어서.
      passed = own.filter((p) => ((p.part === "dative" && p.at < predicate.first) || (p.part === "object" && !p.office && p.at < predicate.first - 1)) && !predicates.some((q) => q.inner && q.first > p.at && q.last < predicate.first && (!!predicate.form.copula || hearsay.has(q) || TO_BE_NAMED.test(tokens[q.last + 1].text) || (q.first === p.at + 1 && takesSomeone(q)))));
    // 점장님이 알바한테 손님들 다 있는데 소리를 질렀어요: the guests are there, and whoever stands before them is of what comes next.
    const there = next && predicate.form.stem === "있" && predicate.link === "but" && predicate.quote === undefined ? own.filter((p) => p.part === "loose" && !p.particle && !p.speaker).at(-1) : undefined;
    if (there) passed = own.filter((p) => p.at < there.from && /^(?:subject|topic|dative|object)$/.test(p.part));
    own = own.filter((p) => !passed.includes(p));
    const nested = new Set<Participant>();
    // 채율이 대신 제가, 민수 말고 지훈이가, 형이 아니라 동생이: who did not do it, or was not the one. Not 채율이 대신 갔어요,
    // with no one else who went.
    const out = new Set(own.filter((p) => {
      const next = tokens[p.at + 1]?.text ?? "";
      // 상인회 총무를 맡고 있다: a post, and no one.
      if (/^[을를]$/.test(p.particle) && /^맡/.test(next) && !p.speaker) return true;
      if (/^아니[라고]$/.test(next) || (/^(?:대신|말고)$/.test(next) && !/^(?:subject|topic|dative|source)$/.test(p.part))) return true;
      // 저를 때린 건 김민수가 아니라고 했어요, 범인은 김민수가 아니라고 했어요: whom it is said not to have been, and not who says so.
      if (p.part === "subject" && predicate.quote !== undefined && /^아니라/.test(next) && tokens.slice(from, p.from).some((t) => /^(?:은|는)$/.test(t.josa) || TO_BE_NAMED.test(t.text))) return true;
      // 때렸다고 친구한테 들었어요: from whom one heard it.
      if (predicate.quote !== undefined && p.at > predicate.quote && FROM_THEM.test(p.particle) && HEARS.test(tokens[predicate.last].text)) return true;
      // 너 같은 놈은 집에나 가라고 소리를 질렀어요: whoever that is said to.
      if (predicate.quote !== undefined && p.at < predicate.quote + 1 && /^["'“‘]?(?:너|니|네|당신)$/.test(tokens[p.from - 1]?.text ?? "") && /^같은/.test(tokens[p.from].text)) return true;
      if (predicate.quote !== undefined && p.at < predicate.quote + 1 && /^같은$/.test(tokens[p.from - 1]?.text ?? "") && /^["'“‘]?(?:너|니|네|당신)$/.test(tokens[p.from - 2]?.text ?? "")) return true;
      // 사장님, 어제 그 배달 기사님 또 오셨어요: called, before anything is told. Not 엄마, 아빠가 저를 때렸어요.
      if (p.from === 0 && !p.particle && !p.speaker && pausesAfter(tokens, p.at) && /(?:님|쌤|샘|엄마|아빠|언니|오빠|형|누나|여러분|선생)$/.test(p.text) && own.some((q) => q !== p && !q.speaker && q.from > p.at + 1 && q.at < predicate.first && /^(?:subject|topic|loose)$/.test(q.part))) return true;
      // 예린이 말로는, 목격자에 의하면: by whose account. 네가 이상하다고 했어요: whoever was spoken to, as they were called then.
      return BY_THEIR_ACCOUNT.test(next) || (/^(?:너|네|니|너희|당신)$/.test(p.text) && !p.mention?.firstPerson);
    }));
    // 동생이 전화로 알려 주기를, 매형이 접시를 던졌다고 합니다: whoever tells of it.
    const telling_ = predicates.find((p) => p.first >= from && p.last < predicate.first && /기(?:를|로는|로)$/.test(tokens[p.last].text) && /^(?:알려주|알리|말하|말씀하|전하|얘기하|이야기하|하|듣)$/.test(p.form.stem));
    if (telling_ && own.some((p) => p.at > telling_.last)) {
      own = own.filter((p) => p.at > telling_.last);
      from = telling_.last + 1;
    }
    // 저는 이서연이 돈을 돌려줬다고 들었어요: whoever heard of an act stands before the one it is told of.
    if (predicate.quote !== undefined && tokens.slice(predicate.quote + 1, predicate.last + 1).some((t) => HEARS.test(t.text))) {
      const told = own.filter((p) => p.at < predicate.first && /^(?:subject|topic)$/.test(p.part));
      if (told.length > 1 && told[0].part === "topic") nested.add(told[0]);
    }
    const marked: Participant[] = [], beyond: Participant[] = [];
    // 황보 사장이 “자꾸 전화하면 네 짐 다 내놓겠다”고 했습니다: whoever is named between the marks is of what was said.
    const shut = [predicate.words?.to, predicate.quote, predicate.verb].find((k) => k !== undefined && tokens[k].closesQuote);
    if (shut !== undefined) {
      let opens = shut;
      while (opens > from && !tokens[opens].opensQuote) opens--;
      if (tokens[opens].opensQuote) for (const p of own) if (p.from >= opens && p.at <= shut) nested.add(p), marked.push(p); else if (p.part === "dative") beyond.push(p);
      ofWhoeverSays(marked, own.filter((p) => !marked.includes(p) && /^(?:subject|topic)$/.test(p.part)).at(-1), shut);
    }
    // 제가 때렸다고 신고했어요, 걔가 제가 훔쳤다고 소문냈어요: whoever stands before what someone is said to have done did that, and is
    // not who reports it. 제가 of no one else, whoever stands alone may be either.
    if (predicate.quote !== undefined && predicate.quote < predicate.last && CONTENT.test(tokens[predicate.quote].text) && [...nested].every((p) => marked.includes(p))) {
      const before = own.filter((p) => p.at < predicate.first && /^(?:subject|topic)$/.test(p.part)), last = before.at(-1);
      if (last?.part === "subject" && (before.length > 1 || (last.speaker && ACCUSES.test(tokens.slice(predicate.quote + 1, predicate.last + 1).map((t) => t.text).join(" "))))) nested.add(last);
    }
    // 하윤이가 부장이 때린다고 했어요, 언니가 형부가 욕을 한다고 했어요, 이모가 삼촌이 죽이겠다고 했대요: of whoever stands last, as the one before tells it.
    else if (predicate.quote !== undefined && predicate.quote < predicate.last && /다(?:고|며|면서)(?:는|도|만)?$/.test(tokens[predicate.quote].text) && [...nested].every((p) => marked.includes(p))) {
      const before = own.filter((p) => p.at < predicate.first && /^(?:subject|topic)$/.test(p.part)), last = before.at(-1), { stem, noun } = predicate.form;
      const objects = tokens.slice(Math.max(from, predicate.first - 3), predicate.first).filter((t) => t.role === "object").map((t) => t.stem), kinds = kindOfPredicate(stem, noun ?? nounWith(stem, objects));
      if (before.length > 1 && last!.part === "subject" && !last!.speaker && !last!.office && !areTogether(before.at(-2)!, last!) && kinds?.includes("h") && kinds.includes("hasA") && !predicates.some((q) => q !== predicate && q.first > last!.at && q.last < predicate.first)) nested.add(last!);
    }
    const meantFor: Participant[] = [], ofIf: Participant[] = marked, doesBoth = new Map<Predicate, Participant>();
    let since = from;
    /** Whether anyone but `one` is said to be who the clause is about. */
    const besides = (one: Participant, after: number) => own.some((p) => p !== one && !nested.has(p) && /^(?:subject|topic)$/.test(p.part) && !areTogether(p, one) && (p.at < one.at || (p.from > after && p.at < predicate.first)));
    /** 제가 없을 때 이모가, 아이가 있는 집에 남편이, 제가 모르는 사람이: whoever stands before it is only in it, and another one is who the clause is about. */
    const isInIt = (clause: Predicate) => {
      const one = own.filter((p) => p.at >= since && p.at < clause.first && p.part === "subject").at(-1), at = clause.last + 1, head = tokens[at]?.text ?? "";
      const someone = own.some((p) => p.from <= at && p.at >= at);
      return !!one && clause.link === "noun" && (someone ? /^(?:있|없|계시|모르)$/.test(clause.form.stem) : WHEN_OR_WHERE.test(head)) && besides(one, someone ? clause.last : at);
    };
    const holder = predicates.find((p) => p.inner && p.first >= from && p.last < predicate.first && carriedBy(tokens, p, predicate)), handed = holder && handedOn(holder, predicate, own.filter((p) => p.part !== "topic"), from);
    for (const clause of predicates.filter((p) => p.inner && p.first >= from && p.last <= predicate.first)) {
      // 김민수한테 신고하면 죽이겠다는 말을 들었어요: the condition is of what was said, and whoever stands before it may have said it.
      if (handed && (handed.with_ || handed.one) && clause.last < holder!.first && !/^(?:noun|nominal)$/.test(clause.link)) continue;
      // 엄마가 싼 도시락을: packed, not cheap.
      if (onlyDescribes(clause) && clause.link !== "to" && PAST_OF_ONE[tokens[clause.verb].text] !== clause.form.stem && !/[다라냐자]는$/.test(tokens[clause.last].text) && !isInIt(clause)) continue;
      if (clause.link === "to" && !within.has(clause)) {
        // 아이가 듣지 못하게 남편이 문을 닫았어요, 남편이 제가 못 나가게 막았어요, 제가 못 나가게 문을 잠갔어요: who it is to keep from it, or
        // to let know, is not who does it. 남편이 저를 못 나가게 막았어요 and 제가 크게 들리게 말했어요 tell of one who does both.
        const near = own.filter((p) => p.at >= since && p.at < clause.first), one = near.filter((p) => p.part === "subject").at(-1), last = near.at(-1);
        const how = tokens.slice(clause.first, clause.last + 1).map((t) => t.text).join(" "), knows = PERCEIVES.test(clause.form.stem);
        const meant = one && (besides(one, clause.last) || (one === last && ((one.speaker && KEPT_FROM.test(how)) || (knows && clause.form.stem !== "들리")))) ? one
          : !one && last && knows && /^(?:loose|front)$/.test(last.part) && !(last.speaker && last.particle === "도") ? last : undefined;
        if (meant) { nested.add(meant); meantFor.push(meant); }
        continue;
      }
      // 남편이 제가 모은 돈을: the last one with 이 or 가 before the verb is who it is about, the one before it is not.
      const before = own.filter((p) => p.at >= since && p.at < clause.first && p.part !== "topic");
      // 이서연이 저를 지갑 훔친 애라고 불렀어요: who calls whom so stand before it.
      if (callsThemSo(clause, predicate) && before.some((p) => p.part === "object") && before.filter((p) => p.part === "subject").length < 2) {
        since = clause.last + 1;
        continue;
      }
      // 점장이 벌써 해지한 카드라고 했어요, 형부가 저보고 은혜도 모르는 사람이라고 해요: whoever stands alone before what something is said
      // to be says so, and 나보고 is whom it is said to. Not 최유나는 이서연이 훔친 지갑이라고 했어요 or 제가 훔친 돈이라고 우겨요.
      // 최유나가 꾸민 일이라고 정하윤이 말해 줬어요: 최유나 is of what is told.
      const alone = own.filter((p) => p.at >= since && p.at < predicate.first && /^(?:subject|topic)$/.test(p.part));
      if (saidToBe(clause) && alone.length === 1 && alone[0].at < clause.first && alone[0].part === "subject" && !(alone[0].speaker && ACCUSES.test(tokens.slice(predicate.first, predicate.last + 1).map((t) => t.text).join(" ")))) {
        for (const p of before) if (p.part !== "subject" && !/^(?:보고|더러)$/.test(p.particle)) nested.add(p);
        since = clause.last + 1;
        continue;
      }
      if (within.has(clause)) {
        // 걔가 저한테 신고하면 죽이겠다고 했어요: who says it, and to whom, stand before the condition. 제가 신고하면 is of me.
        // 모임이 끝난 뒤 선배가 나와서: not whoever is only of a clause before it.
        const stand = own.filter((p) => !nested.has(p) && p.at < clause.first && /^(?:subject|topic)$/.test(p.part)), first = stand.find((p) => !p.speaker || p.part === "topic");
        // 엄마가 알면 큰일 난다고 했어요: 엄마 is who would know, and someone else says so.
        const says = first && stand.length === 1 && first.part === "subject" && first.at + 1 === clause.first && FINDS_OUT.test(clause.form.stem) ? undefined : first;
        const told = before.filter((p) => p.part === "dative" && !p.office);
        const takes = (TURNS_TO.has(clause.form.stem) || kindOfPredicate(clause.form.stem, clause.form.noun)?.some((k) => k === "hasA")) && WITH_SOMEONE.test(clause.form.stem) && !/^(?:만나|헤어지|그만두|나가|떠나|지우|없|있|안)/.test(clause.form.stem);
        const target = own.some((p) => p.at > (told[0]?.at ?? 0) && p.at < clause.first && /^(?:dative|place)$/.test(p.part));
        const hears = told.find((p, k) => p.speaker || (k === 0 && (target || !takes)));
        for (const p of before) if (p !== says && p !== hears) nested.add(p), ofIf.push(p);
        since = clause.last + 1;
        continue;
      }
      if (clause === holder && handed) {
        const { words, with_, after, one } = handedOn(clause, predicate, before, since)!;
        carried.set(predicate, { clause, words, by: with_ ?? after, inner: before.filter((p) => p !== with_ && p !== one) });
        if (with_ || one) {
          for (const p of before) if (p !== with_ && p !== one && !(with_ && areTogether(p, with_)) && !(one && areTogether(p, one))) nested.add(p);
          since = clause.last + 1;
          continue;
        }
      }
      // 제 리모컨은 아니고 시어머니가 사주신 거긴 한데: nor whoever a thing only came from.
      if (/^(?:사주|주|선물하|만들|골라주|빌려주|물려주|해주|챙겨주|사오|해오)$/.test(clause.form.stem) && /^(?:거|것|건|게)/.test(tokens[clause.last + 1]?.text ?? "")) for (const p of before) if (p.part === "subject") ofIf.push(p);
      // 저와 수연 씨가 자리를 바꿨다는 이유로 서류를 던졌어요: nor whoever is only in the reason given.
      if (/^(?:이유|핑계|명목|구실|트집)(?:로|으로|만으로)$/.test(tokens[clause.last + 1]?.text ?? "")) {
        for (const p of before) ofIf.push(p);
        const late = before.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1);
        for (const p of before) if (late && (p === late || areTogether(p, late) || (p.part === "comitative" && p.at < late.from))) nested.add(p);
      }
      const { subject, stays } = ofTheClauseAround(tokens, clause, predicate, before, own), whoDoesBoth = stays.find((p) => p.part === "subject" && !nested.has(p));
      if (whoDoesBoth) doesBoth.set(clause, whoDoesBoth);
      // 오빠한테 언니가 맞는 걸 봤어요: by whom, though no one is told anything in the clause around it.
      const seen = LOOKS_ON.test(predicate.form.stem) || /^(?:목격하|발견하|알)$/.test(predicate.form.stem);
      for (const p of before) if (!stays.includes(p) && (p.part !== "subject" ? !subject || areTogether(p, subject) || p.at > subject.at || p.part === "object" || (seen && p.part === "dative" && !p.office) : p === subject)) nested.add(p);
      // 김민수가 제가 때렸다고 신고한 뒤로: who says so stands before the one it is said of, both of them inside.
      const teller = subject && clause.quote !== undefined ? before.filter((p) => p.part === "subject" && p.at < subject.at).at(-1) : undefined;
      if (teller) nested.add(teller);
      since = clause.last + 1;
    }
    // 남편이 저를 때린 걸 신고했어요: the hitting is told as well as the reporting, each with whoever stands in its own clause.
    let told = from, scene: Frame | undefined, hears = false;
    // 죽이겠다는 말을 들었어요: what is said there is no act that was done.
    const saidSo = carried.get(predicate)?.words.directed ? carried.get(predicate)!.clause : undefined;
    for (const clause of predicates.filter((p) => p.inner && p !== saidSo && p.first >= from && p.last < predicate.first && !onlyDescribes(p) && (p.link === "noun" || asksWhy(tokens, p, told)))) {
      const word = tokens[clause.last].text, head = tokens[clause.last + 1]?.text ?? "", spoken = /[다라자냐]는$/.test(word), asked = clause.link !== "noun";
      // 욕하는 소리를 들었어요, 우는 소리가 들렸어요: heard as it was done.
      const aloud = !spoken && /^(?:소리(?:를|가|도|까지)?|소릴)$/.test(head) && /^(?:듣|들|들리|엿듣)$/.test(predicate.form.stem);
      const unforeseen = !spoken && cameOut(tokens, clause, predicate);
      const ownedUp = ONES_OWN_DOING.test(head) && OWNS_UP.test(predicate.form.noun ?? tokens[predicate.first].text);
      const both = doesBoth.get(clause), inside = own.filter((p) => (nested.has(p) || p === both) && p.at >= told && p.at < clause.first), after = predicates.filter((p) => p.first > clause.last);
      // 민재가 저한테 빌려간 돈을: from after whoever stands before it in the clause around it.
      const starts = Math.max(told, ...own.filter((p) => !inside.includes(p) && p.at < clause.first).map((p) => p.at + 1));
      told = clause.last + 1;
      if (asked && !tellsAct(clause, clause.form.noun, [])) continue;
      // Whoever the clause around it is about, if no one inside does what it says: 김도영은 저를 때린 뒤에 사과도 안 했어요.
      const about = inside.some((p) => p.part === "subject") ? [] : own.filter((p) => !nested.has(p) && p.at < clause.first && /^(?:subject|topic)$/.test(p.part)).slice(-1);
      // 걔가 제가 때렸다고 신고한 뒤로: what is told is the reporting, and whoever stands last before it is who that is said of.
      const saying = clause.quote !== undefined && clause.quote < clause.last && !OWNS_IT.test(tokens[clause.quote + 1].text);
      const saidOf = new Set(saying ? saidToHave(clause, [...about, ...inside]) : []);
      const tells = (from: number, people: Participant[]) => ({ ...clauseOf(clause, Math.min(from, clause.first, ...inside.map((p) => p.from)), clause.last, people, saidOf), ...(saying ? { saying: true as const } : {}) });
      if (hearsay.has(clause)) {
        frames.push({ ...tells(starts, [...about, ...inside]), aside: "heard", teller: true });
        own = own.filter((p) => !inside.includes(p) && !about.includes(p));
        from = clause.last + 1;
        continue;
      }
      if (!spoken && !asked) {
        const people = [...about, ...inside], frame = tells(starts, people);
        const does = kindOfPredicate(clause.form.stem, frame.noun ?? clause.form.noun ?? nounWith(clause.form.stem, frame.objects));
        // 때릴 뻔한 날부터, 갚기로 한 날에: of a time, what was not done tells of nothing.
        if (notDone(tokens, clause) && (ONCE_DONE.test(head) || WHILE_DOING.test(head) || AT_TIMES.test(head))) continue;
        if (setsTheScene(tokens, clause, !!does?.includes("h"), after, own)) {
          scene = { ...frame, aside: "when", head };
          if (people.some((p) => !p.office && !saidOf.has(p)) ? saying || tellsAct(clause, frame.noun, frame.objects) : !saidOf.size && does?.some((k) => k === "h" || k === "g")) frames.push(scene);
          continue;
        }
      }
      // 제가 때렸다는 건 거짓말이에요, 때린 게 꿈이었어요: the clause around it says that it was not done.
      const denied = TOLD_OF.test(head) ? deniedAsTold(tokens, clause, predicate) : undefined;
      if (denied === null || (UNREAL.test(head) && predicate.first - clause.last <= 3)) { empty.add(predicate); continue; }
      const someone = own.find((p) => p.from <= clause.last + 1 && p.at >= clause.last + 1);
      if (!spoken && !ownedUp && !denied && (/(?:는|던)$/.test(word) || finalOf(word) === "ㄴ")) {
        // 저를 때린 건 김민수예요, 돈을 빌려간 사람은 바로 형이었어요: the clause around it names the one it tells of, or whom it was not.
        // 형이 맞는지 모르겠어요, 형이 아닌지 의심돼요: inside what is not known.
        const asIf = after[0]?.inner && after[0].link === "nominal" && IS_THE_ONE.test(after[0].form.stem) ? after[0] : predicate;
        // 나 때린 사람 이서연이에요: 사람 and the name in one.
        const calledSo = someone && !someone.speaker && /^(?:사람|놈|애|분|자|학생|인간)$/.test(someone.text) && /^(?:이|가|은|는)$/.test(someone.particle) ? own.find((p) => p.from > clause.last + 1 && p.from - clause.last <= 5 && !p.speaker && /^이?라고$/.test(p.particle)) : undefined;
        // 저를 때린 상사를 말린 건 김 대리였어요, 맞은 동생을 데려간 건 이모였어요: 김 대리 only stopped him.
        const argued = !!someone && !someone.speaker && /^(?:을|를|에게|한테|께|와|과|랑|이랑|하고|의)$/.test(someone.particle);
        const naming = calledSo ? calledSo : argued ? undefined : someone || TO_BE_NAMED.test(head) || named.some((p) => p.from === clause.last + 1 && p.at > p.from) ? named.find((p) => p.at > clause.last + 1 && p.at <= to && p.at - clause.last <= 7 && !tellsWhatOneIs(p)) ?? theOne(clause, asIf) : undefined;
        // 찢은 학생은 특정되지 않았어요, 던진 사람은 못 찾았어요: no one knows who.
        if (someone && !someone.speaker && !naming && /^(?:사람|놈|애|분|자|학생|인간|범인)$/.test(someone.text) && NOT_FOUND.test(tokens.slice(clause.last + 2, clause.last + 6).map((t) => t.text).join(" "))) { empty.add(predicate); continue; }
        // 김민수는 저를 때린 사람이 아니에요, 그건 제가 보낸 문자가 아니에요: or says what someone or something is, or is not.
        const next = after[0], isNot = !naming && /^아[니닌님닙녔닐]/.test(tokens[clause.last + 2]?.text ?? ""), isIt = isNot || (!naming && !!next?.form.copula && next.first === clause.last + 1);
        // 저를 돈 떼먹은 사람이라고 비난했어요: said of whom it is said of, and not of the one who says it.
        const called = callsThemSo(clause, predicate) || (isIt && predicate.quote !== undefined && predicate.quote < predicate.last && predicate.first <= clause.last + 1);
        const itself = (isIt || called) && (someone || meansSomeone(next?.form.noun ?? "", true) === "person") ? own.filter((p) => !nested.has(p) && p !== someone && p.at < clause.first && (called ? p.part === "object" : /^(?:subject|topic)$/.test(p.part))).at(-1) : undefined;
        // 점장이 벌써 해지한 카드라고 했어요, 고모가 준 돈이라며 화를 냈어요: whoever stands before it may as well be who says so, and what
        // they say is told by the clause around it. Not 최유나는 이서연이 훔친 지갑이라고 했어요, of another one.
        const saysSo = isIt && !isNot && (called || saidToBe(clause));
        if (saysSo && !(inside.some((p) => p.part === "subject") && own.some((p) => !inside.includes(p) && p.at < clause.first && /^(?:subject|topic)$/.test(p.part)))) continue;
        // 제가 때린 혐의로 조사를 받아요: what one is only suspected of, unless it was done to the one who tells it.
        const suspected = /^(?:혐의|의혹|의심)/.test(head) && !inside.some((p) => p.speaker && !/^(?:subject|topic)$/.test(p.part));
        const how = suspected || (called && !isIt) ? { held: "heard" as const } : isIt && IMPRESSION.test(next?.form.noun ?? "") ? { held: "maybe" as const } : naming ? (naming.named ? heldOfName(tokens, naming.at, naming.end, predicate) : heldAs(tokens, naming.at, predicate))
          : isIt ? (isNot && !(predicate.first <= clause.last + 2 && clause.last + 2 <= predicate.last) ? { not: true as const } : heldAs(tokens, clause.last + 1, predicate))
          : heldOfAnyone(tokens, clause.last + 1, next);
        const around = naming ? predicate : next;
        // Not 때린 사람은 없다고 했어요, 받은 돈이 없다고 잡아떼요: that is what one says of it.
        if (how === null && around && (naming ? !naming.named : !isIt) && !(around.quote !== undefined && around.quote < around.last)) empty.add(around);
        if (naming || isIt || (!aloud && !unforeseen && !SEEN.test(head) && (!NOT_A_HEAD.test(head) || CAR_OR_ROAD.test(head)))) {
          if (how === null) continue;
          // 저를 때린 사람은, 하윤이가 때린 애가, 빌려준 돈을: which one is meant is told by an act of its own. The clause around it is read as before.
          const written = tells(starts, inside), harms = !!kindOfPredicate(clause.form.stem, written.noun ?? nounWith(clause.form.stem, written.objects))?.includes("onlyA");
          // 이서연이 저를 밀친 건 담임이라고 했어요: 이서연 only says so, where whom or what it was done to stands beside it. Not 김민수가 때린 건 박지훈이라고 했어요.
          const sayer = naming && predicate.quote !== undefined && predicate.quote < predicate.last && harms && (written.objects.length > 0 || inside.some((p) => /^(?:object|dative|genitive)$/.test(p.part))) ? inside.find((p) => p.part === "subject" && !p.speaker && !saidOf.has(p)) : undefined;
          const stands = sayer ? inside.filter((p) => p !== sayer) : inside, frame = sayer ? { ...written, people: stands } : written;
          const one = naming ?? itself ?? (isNot || called ? undefined : someone), does = stands.some((p) => /^(?:subject|topic)$/.test(p.part) && !saidOf.has(p)) || !!frame.thing;
          // 김민수를 때린 건 저래요, 제가 훔친 돈이라고 우겨요: what others say of the one who writes is no account of theirs.
          if (how?.held && (does ? stands.some((p) => p.speaker && /^(?:subject|topic)$/.test(p.part)) : one?.speaker)) continue;
          if ((!one && !stands.some((p) => !p.office)) || (!naming && !saying && !tellsAct(clause, frame.noun, frame.objects))) continue;
          const thingAt = amountEnd(tokens, clause.last + 1), thing = one || someone ? undefined : tokens[thingAt]?.stem;
          // Whoever it tells of does what it says, if no one else in it does (저를 때린 사람); or it is done to them, or for or by
          // them where it says what as well (제가 때린 애, 제가 돈을 빌려준 친구, 제가 돈을 빌린 친구).
          const takes = kindOfPredicate(clause.form.stem, frame.noun ?? nounWith(clause.form.stem, frame.objects))?.includes("hasB");
          const part: Part = !does ? "subject" : takes ? "source" : frame.objects.length || frame.noun ? "dative" : "object";
          // 저를 때린 사람은 김민수랑 박지훈이에요: both of them.
          const meant: Participant | undefined = one && { ...one, part, particle: "", head: true, ...(one === someone ? {} : { named: true }) };
          const others = naming ? own.filter((p) => p !== naming && p.at > clause.last + 1 && (areTogether(p, naming) || inOneRow(p, naming))) : [];
          // 언니랑 오빠 둘 중 하나예요, 김민수 아니면 박지훈이에요: one of them.
          if (meant && naming && (countOf(tokens, asIf.first)?.oneOf || tokens.slice(clause.last + 2, naming.from).some((t) => OR.test(t.text)))) meant.either = true;
          const besides = others.map((p) => ({ ...p, part, head: true as const, named: true as const, beside: meant, ...(meant?.either ? { either: true as const } : {}) }));
          frames.push({
            ...frame, ...(thing && !/^(?:거|것|일|게|건)$/.test(thing) ? { objects: [thing, ...frame.objects].slice(0, 3) } : {}),
            people: meant ? [...stands, ...besides, meant] : stands, aside: "whose", head: someone?.text ?? (thing && tokens.slice(clause.last + 1, thingAt).map((t) => t.text + " ").join("") + thing), ...how,
          });
          if (naming) {
            // The clause around it tells no more than that, but for who says so (사람이 김민수라고 언니가 말했어요); 사람 is 김민수 from here on.
            for (const p of someone ? [someone, ...others] : others) out.add(p);
            if (!("not" in how && how.not)) {
              if (someone) someone.same = naming;
              names.set(predicate, naming);
            }
            const says = predicate.quote !== undefined && predicate.quote < predicate.last;
            if (!says && (!naming.named || (predicate.form.copula && predicate.first <= naming.at && naming.at <= predicate.last))) empty.add(predicate);
          }
          continue;
        }
      }
      // Not 돈을 준다는 말을 했어요, which is what one said.
      const outer = tokens[predicate.verb].text, held = carried.get(predicate), news = held?.clause === clause && held.words.news && (held.words.way !== "says" || own.some((p) => !nested.has(p) && !p.speaker && /^(?:subject|topic)$/.test(p.part)) || held.inner.some((p) => p.part === "subject" && !p.speaker && held.inner.length > 1));
      // 담임한테서 최유나가 저를 때렸다는 전화를 받았어요, 언니가 김민수가 저를 때렸다는 말을 했어요: news of what was done.
      // 경찰은 제가 때린 걸로 알고 있어요, 기록에는 제가 때린 걸로 되어 있어요: as others have it.
      const heard = news || (/^(?:걸로|것으로)$/.test(head) && /^(?:알|되|돼|된|됐|적혀|적힌|적히|기록|나와|나온|나오|오해|처리|몰[리려렸아]|신고|접수|보고)/.test(outer)) || (spoken && (TOLD_ON.test(outer) || (HEARD.test(head) && GOES_ROUND.test(outer))));
      if (!(asked || ownedUp || denied || aloud || unforeseen || SEEN.test(head) || news || (heard && HEARD.test(head))) || !inside.some((p) => !p.office && /^(?:subject|object|dative|genitive|loose)$/.test(p.part))) continue;
      if (!denied && !unforeseen && neverKnown(tokens, clause, predicate, inside.some((p) => p.speaker))) continue;
      // 내가 하늘이를 때렸다는 소문이 돌아: what goes round of the one who writes is no account of theirs.
      if (heard && !news && GOES_ROUND.test(outer) && inside.some((p) => p.speaker && p.part === "subject")) { empty.add(predicate); own = own.filter((p) => !inside.includes(p)); continue; }
      // 할머니가 누가 고모 손을 때리는 걸 봤다고 하셨어요: she saw it, and no one says who that was.
      const noOne = tokens.findIndex((t, k) => k >= from && k < clause.first && /^(?:누가|누군가|누군가가|누군지)$/.test(t.text)), seers = noOne < 0 ? [] : inside.filter((p) => /^(?:subject|topic|loose)$/.test(p.part) && p.at <= noOne);
      const done = inside.filter((p) => !seers.includes(p));
      if (seers.length && !done.length) continue;
      frames.push({ ...tells(Math.min(...done.map((p) => p.from)), [...about, ...done]), aside: heard ? "heard" : "seen", ...denied, ...(unforeseen ? { unforeseen: true as const } : {}), ...(noOne >= 0 ? { unknownDoer: true as const } : {}) });
      if (aloud) hears = true;
      own = own.filter((p) => (!done.includes(p) || p === both) && !(noOne >= 0 && NO_ONE_IN_PARTICULAR.test(p.text)));
      for (const p of seers) nested.delete(p);
      from = clause.last + 1;
    }
    const saidOf = saidOfAnother(predicate, own, nested), telling = saidOf ? null : tellingAfter(predicate, own, nested, out), content = saidOf ? contentOf(predicate, own, saidOf) : telling?.says ? toldIn(predicate, telling) : null;
    if (content) frames.push(content);
    if (saidOf) nested.add(saidOf.who);
    for (const p of telling?.says ? telling.inner : []) nested.add(p);
    frames.push({ ...(telling?.says ? ofTelling(predicate, telling, from, to, own, nested, out) : clauseOf(predicate, from, to, own, nested, out)), ...(telling?.unclear ? { unclear: true as const } : {}), ...wordsOf(predicate), ...(beyond.length ? { beyond } : {}), ...(telling?.notMe ? { notMe: true as const } : {}), ...(ofIf.length ? { ofIf } : {}), ...(saidOf ? { passesOn: true as const } : {}), ...(hears ? { hears: true as const } : {}), ...(scene ? { since: scene } : {}), ...(meantFor.length ? { meantFor } : {}), ...(empty.has(predicate) ? { empty: true as const } : {}), ...(names.has(predicate) ? { names: names.get(predicate) } : {}), ...(asksWhether(tokens, from, predicate) ? { asked: true as const } : {}) });
    from = predicate.last + 1;
  });
  inTurn(frames).forEach((frame, k, all) => {
    const also = (of?: Frame) => { const own = of?.people.filter((p) => !of.nested.has(p) && !of.out.has(p) && p.particle === "도") ?? []; return own.length === 1 ? own[0] : undefined; };
    const one = /^(?:and|but|while)$/.test(all[k - 1]?.predicate.link ?? "") ? also(all[k - 1]) : undefined;
    if (one && also(frame)) frame.too = one;
    asWellAs(all[k - 1], frame);
  });
  // 내 안경을 밟아서 부순 건 나겸이다, 때리고 도망간 사람은 박지훈이에요: whoever is named did what leads up to it as well.
  for (const frame of frames) {
    const naming = frame.aside === "whose" ? frame.people.find((p) => p.named && p.part === "subject") : undefined, lead = naming && frames.find((f) => !f.aside && f.predicate.last + 1 === frame.predicate.first && /^(?:so|and|final|while)$/.test(f.predicate.link) && f.predicate.quote === undefined);
    if (naming && lead && !lead.people.some((p) => !lead.nested.has(p) && !lead.out.has(p) && /^(?:subject|topic)$/.test(p.part)) && !/[다요]$/.test(tokens[lead.predicate.last].text)) lead.people.push({ ...naming, part: "subject", does: true });
  }
  // 제 팔을 꼬집으면서 욕을 한 사람은 고모부예요, 저를 밀치고 때리면서 소리를 지른 건 박지훈이에요: and so did they what is told along with it, over a thing or two.
  for (const frame of frames) {
    const naming = frame.aside === "whose" ? frame.people.find((p) => p.named && p.part === "subject") : undefined;
    for (let head = frame; naming; ) {
      const lead = frames.filter((f) => !f.aside && f.predicate.last < head.predicate.first).sort((a, b) => b.predicate.last - a.predicate.last)[0];
      if (!lead || !/^(?:and|while)$/.test(lead.predicate.link) || lead.predicate.quote !== undefined || saysWhile(lead) || tokens.slice(lead.predicate.last + 1, head.predicate.first).some((t) => /^(?:이|가|은|는|께서)$/.test(t.josa))) break;
      if (!lead.people.some((p) => p.does)) {
        if (lead.people.some((p) => !lead.nested.has(p) && !lead.out.has(p) && /^(?:subject|topic)$/.test(p.part)) || pausesAfter(tokens, lead.predicate.last)) break;
        lead.people.push({ ...naming, part: "subject", does: true });
      }
      head = lead;
    }
    // 욕한 사람은 501호 주민입니다: 사람 is whoever it names. Not 저와 다투던 사람은 감우석 씨뿐이에요, which tells of no harm.
    if (naming && !naming.speaker && harmful(frame) && !/^(?:싸우|다투|말다툼하|언쟁하|부딪치|부딪히)$/.test(frame.predicate.form.stem)) for (const f of frames) for (const p of f.people) if (p !== naming && !p.same && !p.named && p.at > frame.predicate.last && p.at < naming.from && ANYONE.test(p.text)) p.same = naming;
  }
  // 여름은 주무관이 자신에게 "쓸모없는 놈"이라고 소리쳤다고 진술했다: whoever the sentence is about, where another does it to them.
  const about = people.find((p) => p.part === "topic" && !p.speaker && !p.office);
  if (about) for (const frame of frames) for (const p of frame.people) if (THEMSELVES.test(p.text) && !p.same && p.at > about.at && frame.people.some((q) => q !== about && q !== p && q.part === "subject" && q.at > about.at && q.at < p.at)) p.same = about;
  frames.forEach((frame) => {
    const before = inTurn(frames)[inTurn(frames).indexOf(frame) - 1];
    if (cannotBeMe(tokens, frame, before)) frame.notMe = true;
    const goesTo = wouldGoTo(tokens, frame);
    if (goesTo.length) frame.wouldGoTo = goesTo;
    if (saidToYou(tokens, frame)) frame.toYou = true;
    // 나 때린 거 사과 안 했어, 걔 저 밀쳤어요: right before the verb and with no particle, whom it is done to. Not 나 진짜 욕한 적 없어, 나 안 때렸어.
    const bareOne = bareAndDoneTo(tokens, frame);
    if (bareOne) { bareOne.doneTo = true; if (bareOne.speaker) frame.notMe = true; else bareOne.part = "object"; }
    ownersTogether(frame);
    bothBeforeTheVerb(frame);
    const caller = frame.people.find((p) => p.by && !frame.nested.has(p) && !frame.out.has(p));
    if (caller && harmful(frame) && !frame.people.some((p) => p !== caller && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) caller.does = true;
    if (/^(?:목소리|번호|계정|문자|전화|메시지|메일|쪽지)$/.test(frame.thing ?? "") && harmful(frame)) frame.unknownDoer = true;
    if (byNoOneKnown(tokens, frame, predicates) || carriesOn(frames.slice(0, frames.indexOf(frame)).filter((f) => !f.aside), frame) || onlyHeardOf(tokens, frame)) frame.unknownDoer = true;
    inOneBreath(tokens, frame, frames);
    if (!frame.passesOn && onlySaidOf(tokens, frame)) frame.hearsay = true;
    // 절대 욕하지 말고 손대지 말라고 했어요: what someone is told not to do.
    if (/지(?:도|는)? 말(?:고|며|면서)$/.test(frame.words.join(" ")) && tokens.slice(frame.predicate.last + 1).some((t) => BIDS_THEM.test(t.text))) frame.empty = true;
    // 애들이 내가 재희를 때렸다고 해요: what is said of the one who writes, and who says it did nothing of the kind.
    // Not 박지훈이 내가 신고하면 죽이겠다고 했어요, where 내가 is of the condition.
    const mine = frame.predicate.quote !== undefined && [...frame.nested].find((p) => p.speaker && p.part === "subject" && !(frame.ofIf?.includes(p) && /(?:면|거든)$/.test(frame.onlyIf ? tokens[frame.onlyIf.last].text : ""))), others = mine && frame.people.find((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.speaker && /^(?:subject|topic)$/.test(p.part) && p.at < mine.from);
    if (mine && others) {
      delete frame.hearsay;
      frame.passesOn = true;
      for (const p of frame.people) if (p.at > mine.at && p.at <= frame.predicate.quote!) frame.nested.add(p);
    }
    // 친구를 때리거나 욕하는 일이 있어서는 안 된다고, 때리면 안 된다고 하셨어요: what must not be done.
    if (/(?:일이 있어서는|일이 없도록|일이 없어야|[아어여해]서는|[가-힣]면|[가-힣]지) ?(?:안|않) ?(?:되|된|돼|됩|도록|아야|게)/.test(tokens.slice(frame.predicate.first, frame.predicate.last + 7).map((t) => t.text).join(" ").replace(/(?:안|않) (?=되|된|돼|됩)/, "안")) && /(?:안|않)(?:되|된|돼|됩|도록|아야)/.test(tokens.slice(frame.predicate.first, frame.predicate.last + 7).map((t) => t.text).join("")) && harmful(frame)) frame.empty = true;
    // 제가 욕을 했다고 그러는데요, 제가 훔쳤다고 우겨요: what others say of the one who writes.
    if (frame.predicate.quote !== undefined && CONTENT.test(tokens[frame.predicate.quote].text) && /^(?:그러|그런|그래|그랬|우기|우겨|우긴|몰아|뒤집어|소문|떠들|헛소문)/.test(tokens.slice(frame.predicate.quote + 1, frame.predicate.last + 1).map((t) => t.text).join(" ")) && frame.people.some((p) => p.speaker && p.part === "subject" && p.at < frame.predicate.first) && !frame.people.some((p) => !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) frame.empty = true;
    if (didThat(tokens, frame)) frame.didThat = true;
    if (didSoToMe(frame)) frame.soToMe = true;
    if (before && /^(?:so|but|and)$/.test(before.predicate.link) && /^(?:묻|물어보|여쭤보|여쭙|캐묻)$/.test(before.predicate.form.stem) && !before.people.some((p) => !before.nested.has(p) && !p.speaker && /^(?:dative|object)$/.test(p.part)) && /(?:대요?|다고 ?(?:해요?|했어요?|하더라고요?|합니다|했습니다|(?:말|얘기|이야기|대답|답|고백|하소연|설명)했(?:어요?|습니다|다|음)|털어놓(?:았|더|아)[가-힣]*|알려 ?[줬주][가-힣]*|했음|함|한다|했다))[^가-힣]*$/.test(frame.words.slice(-3).join(" ")) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:dative|object|genitive)$/.test(p.part))) {
      // 물었더니 중학생 형이 때리겠다고 했대요: told by whoever was asked, of what someone else said to them.
      if (/(?:했|그랬)(?:대요?|답니다|다네요?|단다|다더라고요?|다던데요?)[^가-힣]*$/.test(frame.words.at(-1)!) && frame.predicate.quote !== undefined && frame.people.some((p) => !p.speaker && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part))) frame.ofTeller = true;
      else {
        frame.answers = true;
        // 하윤이가 힘들어했어요. 물어봤더니 부장이 욕을 한다고 했어요: of whoever stands before the words, as whoever was asked tells it.
        const { first, quote, form } = frame.predicate, of = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part) && p.at < first), kinds = kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects));
        if (quote !== undefined && /(?:[는ㄴ가-힣])다(?:고|며|면서)$/.test(tokens[quote].text) && !/겠다/.test(tokens[quote].text) && of.length === 1 && of[0].part === "subject" && !of[0].speaker && kinds?.includes("h") && kinds.includes("onlyA")) frame.hearsay = true;
      }
    }
    // 아들이 그러는데 하윤이가 때렸대요, 딸한테 물어보니 짝꿍이 밀었대요, 막내가 울면서 형이 꼬집었다고 했어요: to the child who tells of it, where it does not say to whom.
    const child = before && !frame.again ? toldByChild(tokens, inTurn(frames), frame) : undefined;
    if (child) { frame.again = child; frame.byChild = true; }
    // 아이가 "태오가 먼저 때렸어"라고 했어요: and so in the words of the child.
    if (frame.teller && !frame.again && harmful(frame) && !frame.predicate.form.undergone && saysWhoDoes(frame) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:object|dative|genitive|source)$/.test(p.part))) {
      const says = frames.find((f) => f.passesOn && f !== frame)?.people.find((p) => !p.speaker && /^(?:subject|topic)$/.test(p.part) && !frame.people.includes(p));
      // 아들은 남편이 저를 때리고 욕했다고 진술했다: and to whoever the clause before it in what is told says.
      const told = frames.filter((f) => f !== frame && !!says && f.predicate.first > says.at && f.predicate.last < frame.predicate.first && harmful(f)).at(-1)?.people.find((p) => /^(?:object|dative)$/.test(p.part) && !p.office);
      if (says && TELLS_OF_THEMSELVES.test(says.text)) frame.again = told ?? says;
    }
    // 이번 시험 진짜 나를 두들겨 패네: a thing, bare before what it does to me.
    if (harmful(frame) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.speaker) && bareThing(tokens, frame)) frame.unknownDoer = true;
    if (frame.hearsay && tokens.slice(frame.from, frame.predicate.first).some((t) => /^(?:자기|본인|자신)(?:를|을|한테|에게|의)?$/.test(t.text))) frame.ofTeller = true;
    frame.again ??= harmedElsewhere(tokens, frame, frames);
    // 고모부가 던진 컵에 맞았어요: by whoever threw it.
    const thrown = !frame.again && !frame.aside && /^(?:맞|스치|긁히|다치)$/.test(frame.predicate.form.stem) ? frames.find((f) => f.aside === "whose" && THROWN.test(f.predicate.form.stem) && f.predicate.last < frame.predicate.first && /^에$/.test(tokens[f.predicate.last + 1]?.josa ?? "")) : undefined, thrower = thrown?.people.find((p) => p.part === "subject" && !p.speaker);
    if (thrower) frame.again = thrower;
    // 내가 쥐고 있던 커터를 빼앗아 내던졌다: whose it was, and so not by them.
    if (frame.again?.speaker && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) frame.notMe = true;
    const again = saidAgainAfter(frame);
    if (again) frame.out.add(again);
    const by = before && standsBy(tokens, before, frame);
    if (by) {
      // 언니가 말리니까 언니도 때렸어요: and it is done to them as well.
      const too = frame.people.find((p) => p.part === "loose" && p.particle === "도" && p.text === by.text && !frame.nested.has(p));
      if (too) too.doneTo = true;
      frame.notThem = [by];
      frame.notMe = true;
      before.spares = frame.people.filter((p) => !frame.nested.has(p) && /^(?:object|dative|genitive|loose)$/.test(p.part));
    }
    // 버스 기사 오만석 승객에게 폭행당함, 직원 한효주 손님에게 맞음: whoever stands bare before whom it was from went through it, and not whoever writes.
    if ((frame.predicate.form.undergone || harmfulTo(frame)) && !frame.aside && !saysWhoDoes(frame)) {
      const from = frame.people.find((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && /^(?:dative|source)$/.test(p.part)), bare = from && frame.people.filter((p) => !p.speaker && !p.office && !p.particle && p.part === "loose" && p.at < from.from && !frame.nested.has(p) && !frame.out.has(p)).pop();
      if (bare) bare.part = "subject";
    }
    // 환자 보호자 장OO 간호사 유미나에게 폭언, 승객 주OO 기사 오만석 폭행: by whoever stands first, and to the one after them.
    if (!frame.predicate.form.undergone && harmful(frame) && !frame.aside && !saysWhoDoes(frame) && frame.predicate.quote === undefined && frame.predicate.first === frame.predicate.last && DONE_IN_A_WORD[tokens[frame.predicate.last].text.replace(/[^가-힣]+$/, "")]) {
      const free = frame.people.filter((p) => !p.speaker && !p.office && !frame.nested.has(p) && !frame.out.has(p)), bare = free.filter((p) => !p.particle && p.part === "loose"), to = free.find((p) => /^(?:dative|object|genitive)$/.test(p.part));
      if (bare.length === 1 && to && bare[0].at < to.from) Object.assign(bare[0], { part: "subject" as const, does: true });
      else if (bare.length === 2 && !to) { Object.assign(bare[0], { part: "subject" as const, does: true }); Object.assign(bare[1], { part: "object" as const, doneTo: true }); }
    }
    // 엄마까지 소리를 질렀어요, 팀장님까지 욕을 했어요: by them as well, for the verb has its own object.
    const byThemToo = !frame.predicate.form.undergone && (/^(?:욕|욕설|소리|고함|화|성|짜증|막말|폭언|신경질|핀잔|면박|잔소리)$/.test(frame.noun ?? "") || /^(?:소리치|고함치|화내|욕하|소리지르)$/.test(frame.predicate.form.stem));
    if (byThemToo && !saysWhoDoes(frame)) {
      const added = frame.people.filter((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && /^(?:까지|까지도|마저)$/.test(p.particle));
      if (added.length === 1) Object.assign(added[0], { part: "subject" as const, doneTo: undefined });
    }
    // 저를 때리고 동생까지 때렸어요: done to them as well, by whoever it was. Not 동생까지 저한테 욕했어요.
    const lone = harmful(frame) && !frame.predicate.form.undergone && frame.predicate.quote === undefined ? frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose|object|dative|genitive)$/.test(p.part)) : [];
    if (lone.length === 1 && !byThemToo && !lone[0].speaker && /^(?:까지|까지도|마저)$/.test(lone[0].particle)) {
      // 이서연까지 비웃었어요: by them or at them.
      if (/^(?:놀리|비웃|조롱하|괴롭히|무시하|따돌리|깔보)$/.test(frame.predicate.form.stem)) { frame.out.add(lone[0]); frame.unknownDoer = true; }
      else Object.assign(lone[0], { doneTo: true, part: "object" as const });
    }
    // 제가 거절하자 “네 집 주소 내가 다 알아”라고 말씀하셨어요: said by someone else, whoever that is.
    const heldIn = [frame.predicate.quote, frame.predicate.last, frame.predicate.verb].find((k) => k !== undefined && tokens[k].closesQuote);
    if (!frame.aside && ((heldIn !== undefined && tokens[heldIn].by === "other") || (before && tokens[before.predicate.last].by === "other" && frame.predicate.first <= before.predicate.last + 3 && saysSo(tokens[frame.predicate.last].text)))) frame.notMe = true;
    if (answersIf(frame, before)) frame.notMe = true;
    // 남편이 돌아가라고 했는데 제 화분을 깨뜨렸어요, 언니가 하지 말라고 했더니 저를 밀쳤어요: not by whoever told them to stop, where someone else is told of.
    if (before && harmful(frame) && !saysWhoDoes(frame) && before.predicate.quote !== undefined && before.predicate.quote < before.predicate.last && /^(?:but|though|so|while)$/.test(before.predicate.link) && /(?:는데|는데도|지만|더니|자|어도)[^가-힣]*$/.test(tokens[before.predicate.last].text) && TELLS_TO_STOP.test(tokens.slice(Math.max(before.from, before.predicate.quote - 2), before.predicate.quote + 1).map((t) => t.text).join(" ")) && !before.people.some((p) => p.speaker && /^(?:dative|object)$/.test(p.part)))
      frame.stopper = before.people.find((p) => !p.speaker && !before.nested.has(p) && !before.out.has(p) && /^(?:subject|topic)$/.test(p.part));
    // 고모부가 서기관을 때렸어요, 벽을 때렸어요: whatever that is, it was not me. Not 뺨을 때렸어요, 하루 종일을 괴롭혔어요.
    const struck = ONLY_TO_SOMEONE.test(frame.predicate.form.stem) && !frame.predicate.form.undergone && frame.predicate.quote === undefined ? tokens[frame.predicate.first - 1] : undefined;
    if (struck && /^[을를]$/.test(struck.josa) && /^(?:[가-힣]{2,}|[벽문차책북창상땅공돌컵병])$/.test(struck.stem) && !isBodyPart(struck.stem) && !STRUCK_ON_ONE.test(struck.stem) && !frame.people.some((p) => !p.office && p.from <= frame.predicate.first - 1 && frame.predicate.first - 1 <= p.at)) frame.notMine = true;
    // 박지훈이 도하한테 욕을 했어요, 강아지한테 돌을 던졌어요, 김노아보고 꺼지라고 욕했어요: to whoever that is, and not to me.
    if (tokens.some((t, k) => k >= frame.from && k < frame.predicate.first && ((/^(?:한테|에게|께|더러)$/.test(t.josa) && !/^(?:나|저|내|제|우리|저희|자기|서로|모두|다|사람들?|남)$/.test(t.stem)) || (/^[가-힣]{2,4}보고$/.test(t.text) && !/^(?:나|저|너|우리|저희|업무|주간|월간|일일|매출|서면|구두|중간|결과|상황|현황|진행|사후|사전|출장|긴급|최종|마주|바라|돌아|올려|내려|쳐다|지켜|살펴|물어|알아|찾아|눈치)보고$/.test(t.text))) &&
      !frame.people.some((p) => p.from <= k && k <= p.at)) && !TOLD_OR_SHOWN.test(frame.predicate.form.stem) && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && !/^(?:subject|topic)$/.test(p.part))) frame.notMine = true;
    // 고모에게서 맞았어요, 선배들로부터 욕을 먹었어요, 박지훈에 의해 폭행당했어요: by them, as 고모한테 맞았어요 says it.
    if (frame.predicate.quote === undefined && frame.people.some((p) => p.part === "source" && !frame.nested.has(p))) {
      const kinds = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects));
      if (kinds?.includes("h") && (frame.predicate.form.undergone || (kinds.includes("hasB") && !kinds.includes("onlyA")))) for (const p of frame.people) if (p.part === "source" && !frame.nested.has(p)) p.part = "dative";
    }
    // 컵을 깬 건 최유나인데 욕은 제가 먹었어요, 지각한 건 박지훈인데 혼난 건 저예요: nor from whoever that was.
    const cleft = before?.predicate.link === "but" && before.empty ? frames.find((f) => f.aside === "whose" && f.predicate.last < before.predicate.first && before.predicate.first - f.predicate.last <= 4 && f.people.some((p) => p.named)) : undefined;
    if (cleft) frame.notFrom = cleft.people.filter((p) => p.named && !p.speaker);
    // 동생 때리지 마라, 욕하지 마세요: told not to, and not done.
    if (frame.predicate.quote === undefined && /지(?:는|도|를)? ?(?:마(?:라|세요|요|십시오|시오|시길|셔요?)?|말(?:자|아라|아요?|게|길)|맙시다|(?:마시기|말기|말아 ?주시기|말아 ?주기|않기|않으시기)(?:를)? ?(?:바랍니다|바라요|바라며|부탁드립니다|부탁드려요))[^가-힣]*$/.test(frame.words.join(" "))) frame.empty = true;
    if (/^(?:알|모르|생각하)$/.test(frame.predicate.form.stem) && /^줄(?:은|로|도|로만)?$/.test(tokens[frame.predicate.first - 1]?.text ?? "")) frame.supposed = true;
    // 박지훈은 마이클이 저를 때리는 걸 봤어요: by whoever stands with 이 there, though no one was read, and not by who saw it. Not 남편이 화가 나서 때렸다고.
    if (/^(?:seen|heard)$/.test(frame.aside ?? "")) {
      const about = frame.people.filter((p) => !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part)), at = about.length ? tokens.findIndex((t, k) => k > about[0].at && k < frame.predicate.first && /^(?:이|가|이가)$/.test(t.josa) && t.role === "subject" && !(k + 1 < frame.predicate.first && !!formOf(tokens[k + 1].text)) && !frame.people.some((p) => p.from <= k && k <= p.at)) : -1, sees = at < 0 ? [] : about.filter((p) => p.at < at);
      if (sees.length && harmful(frame)) { for (const p of sees) frame.nested.add(p); frame.thing ??= tokens[at].stem; frame.from = Math.min(frame.from, at); frame.notThem = [...(frame.notThem ?? []), ...sees]; }
    }
    // 주인공이 맨날 두들겨 맞고 욕먹는데: of someone in a story.
    if (tokens.some((t, k) => k >= frame.from - 1 && k < frame.predicate.first && /^(?:주인공|등장인물|남주|여주|악당|악역)$/.test(t.stem) && /^(?:이|가|은|는|도)$/.test(t.josa)) || (before?.empty && /^(?:주인공|등장인물|남주|여주|악당|악역)$/.test(before.thing ?? before.topicThing ?? ""))) frame.empty = true;
    // 꿈에서 고모부가 저를 때렸어요: and nowhere else. Not 꿈에도 나와요.
    const dream = tokens.findIndex((t) => /^꿈(?:에서|에|속에서|속에|결에)(?:는)?$/.test(t.text));
    if (dream >= 0 && dream < frame.predicate.first && harmful(frame)) frame.empty = true;
    // 초등학생이 그렸냐며 놀렸어요: whom one is likened to, in what is asked.
    if (/냐(?:며|면서|고)[^가-힣]*$/.test(tokens[frame.predicate.quote ?? frame.predicate.last].text)) for (const p of frame.people) if (p.part === "subject" && /^[이가]$/.test(p.particle) && /^(?:초등학생|초딩|유치원생|중학생|어린애|애|애기|아기|갓난아기|원숭이|개|발)$/.test(p.text) && p.at + 1 === frame.predicate.first) { frame.nested.add(p); frame.notThem = [...(frame.notThem ?? []), p]; }
    const nick = nicknamed(tokens, frame);
    if (nick) frame.people.push(nick), (frame.notMe = true);
    else if (doneByNoOne(tokens, frame)) frame.unknownDoer = true;
    // 언니가 없을 때 저를 때려요, 언니 얘기를 꺼냈더니 저를 때렸어요: nor whoever was away, or was only what the clause before was about.
    const kinds = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects)), harms = !!kinds?.includes("h") && kinds.includes("hasA") && !frame.predicate.form.undergone;
    // 팀장님이 낡은 의자를 부수래서 부쉈어요: nor whoever told one to.
    const ordered = harms && before && before.predicate.form.stem === frame.predicate.form.stem && /^으?(?:래서|라길래|라고 ?해서|라기에)/.test(tokens[before.predicate.last].text.slice(before.predicate.form.stem.length)) ? before.people.filter((p) => !p.speaker && /^(?:subject|topic)$/.test(p.part)) : [];
    if (ordered.length) frame.notThem = [...(frame.notThem ?? []), ...ordered];
    const away = harms ? awayThen(tokens, before, frame) : [], matters = harms && before ? before.people.filter((p) => p.onlyOf === "matter" && !before.people.some((q) => q !== p && q.text === p.text)) : [];
    for (const p of away) if (frame.people.includes(p)) frame.nested.add(p);
    if (away.length || matters.length) frame.notThem = [...(frame.notThem ?? []), ...away, ...matters];
    // 언니가 저를 때린 게 아니라 남편이 때렸어요: done to the same one.
    if (before && /(?:게|것이|건) 아니(?:라|고)$/.test(before.words.join(" ")) && before.predicate.form.stem === frame.predicate.form.stem && !frame.people.some((p) => !frame.nested.has(p) && /^(?:object|dative|source)$/.test(p.part)))
      frame.again = before.people.find((p) => !before.nested.has(p) && !before.out.has(p) && /^(?:object|dative)$/.test(p.part));
    // 신입 둘을 창고로 불러 고함을 질렀어요, 지호를 붙잡고 욕했어요: at whoever was called or held, by the same one.
    const quoted = frame.predicate.quote, insults = quoted !== undefined && /(?:^| )(?:욕|놀[리려렸]|조롱|비웃|협박|고함|소리|윽박|몰아붙|비난|모욕|호통|야단|꾸짖)/.test(tokens.slice(quoted + 1, frame.predicate.last + 1).map((t) => t.text).join(" "));
    const goes = !frame.again && (harms || insults || (quoted !== undefined && quoted < frame.predicate.last && menaces(tokens, quoted) && (before?.people ?? []).some((p) => p.speaker && /^(?:dative|object)$/.test(p.part)))) && before && (/^(?:so|and|final|while)$/.test(before.predicate.link) || /더니$/.test(tokens[before.predicate.last].text)) && BROUGHT.test(before.predicate.form.stem) && (!pausesAfter(tokens, before.predicate.last) || /(?:더니|서|고)$/.test(tokens[before.predicate.last].text)) && !/[다요]$/.test(tokens[before.predicate.last].text) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf && !(quoted !== undefined && /^(?:subject|topic)$/.test(p.part) && before.people.some((q) => q.at === p.at)));
    // 우리 엄마한테 "애 교육 시켜라" 하면서 소리를 질렀어요, 저한테 나가라며 컵을 던졌어요: at whoever it was said to.
    const saidTo = !frame.again && !goes && harms && before && (before.predicate.quote !== undefined || /[다라냐자]며$/.test(before.words.at(-1)!)) && /(?:며|면서|하고)$/.test(before.words.at(-1)!) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf) ? before.people.filter((p) => !before.nested.has(p) && !before.out.has(p) && !p.office && p.part === "dative") : [];
    if (saidTo.length && saidTo.every((p) => p === saidTo[0] || areTogether(p, saidTo[0]))) frame.again = saidTo.at(-1);
    // 제 별명을 부르며 놀렸어요, 고모 흉내를 내며 비웃었어요: whose name it was.
    const mocked = !frame.again && !goes && harms && before && /(?:며|면서|고)$/.test(before.words.at(-1)!) && [before.noun, ...before.objects].some((word) => /^(?:별명|이름|흉내|말투|외모|얼굴|목소리|걸음걸이|옷차림)$/.test(word ?? "")) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf) ? before.people.filter((p) => !before.nested.has(p) && !before.out.has(p) && !p.office && p.part === "genitive") : [];
    if (mocked.length === 1) frame.again = mocked[0];
    // 저를 보고 낄낄 웃었어요, 최유나를 가리키며 웃었다: at whoever was looked at.
    const at = !frame.again && frame.predicate.form.stem === "웃" && before && /^(?:보|쳐다보|바라보|가리키|손가락질하|흘겨보|훑어보)$/.test(before.predicate.form.stem) && /(?:며|면서|고)$/.test(before.words.at(-1)!) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf) ? before.people.filter((p) => !before.nested.has(p) && !before.out.has(p) && !p.office && /^(?:object|dative)$/.test(p.part)) : [];
    if (at.length === 1) frame.again = at[0];
    // 신고 학생은 기세훈이 자신의 별명을 부르며 놀렸다고 함: the one who tells it.
    const teller = !mocked.length && !frame.again && harms && before && /(?:며|면서|고)$/.test(before.words.at(-1)!) && tokens.slice(before.from, before.predicate.first).some((t) => /^(?:자신의|자기의|자기|본인의)$/.test(t.text)) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.onlyOf) ? before.people.filter((p) => p.part === "topic") : [];
    if (teller.length === 1 && before!.people.some((p) => p.part === "subject")) frame.again = teller[0];
    // 장혁수가 도윤이 찾아와서 뺨을 때렸어요: whom they came to, whose name ends in 이.
    if (goes) { const whom = before.people.filter((p) => !before.nested.has(p) && !before.out.has(p) && !p.office && (p.part === "object" || (p.part === "dative" && /^(?:전화|연락|문자|카톡|메시지)/.test(before.predicate.form.stem)) || (/^찾아/.test(before.predicate.form.stem) && p.particle === "이" && p.at === before.predicate.first - 1 && endsItsName(tokens, p, before.people)))); if (whom.length && whom.every((p) => p === whom[0] || areTogether(p, whom[0]))) frame.again = whom[0]; }
    // 저를 찾아와서 "떠들면 가만두지 않겠다"고 했습니다: at whoever they came to, though that stands in what leads up to it.
    if (!frame.again && quoted !== undefined && quoted < frame.predicate.last && menaces(tokens, quoted)) frame.again = frame.people.find((p) => p.speaker && frame.nested.has(p) && /^(?:object|dative)$/.test(p.part) && p.at < frame.predicate.first && BROUGHT.test(formOf(tokens[p.at + 1]?.text ?? "")?.stem ?? ""));
    const other = frame.again && frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && p.part === "subject");
    if (other?.length === 1) other[0].does = true;
    // 제가 고모를 만나고 오면 욕을 해요: and whoever they went to see before.
    const lead = before?.predicate.link === "if" && !before.people.length ? inTurn(frames)[inTurn(frames).indexOf(before) - 1] : undefined;
    const company = before ? [...keptCompany(tokens, before, frame), ...(lead?.predicate.link === "and" ? keptCompany(tokens, { ...lead, predicate: { ...lead.predicate, link: "if" } }, frame) : [])] : [];
    // 경찰에 신고하면 죽이겠다고 했어요: nor whoever is only in what it hangs on.
    if (frame.onlyIf) company.push(...frame.people.filter((p) => frame.nested.has(p) && p.at < frame.onlyIf!.first && isPlaced(p)));
    // 언니도 가만 안 두겠다고 했어요, 가족까지 다 죽이겠다고 했어요: nor whoever is to be harmed as well.
    const { quote, first, form } = frame.predicate, how = quote !== undefined && MEANT_FOR_THEM.test(form.stem) ? saidAs(tokens.slice(first, quote + 1).map((t) => t.text).join(" "), false) : "";
    const too = /^(?:will|coming|does)$/.test(how) ? frame.people.filter((p) => !p.speaker && !frame.nested.has(p) && p.part === "loose" && /^(?:도|까지|까지도|마저)$/.test(p.particle) && p.at < first) : [];
    for (const p of too) frame.nested.add(p);
    if (company.length || too.length) frame.notThem = [...(frame.notThem ?? []), ...company, ...too];
    if (too.length || (company.length && !frame.people.some((p) => /^(?:subject|topic)$/.test(p.part) && !frame.nested.has(p)))) frame.notMe = true;
    // 제가 훔쳤다며 신고했어요: and whoever says so does what comes next.
    if (before?.notMe && saysWhile(before) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part))) frame.notMe = true;
    // 제가 훔쳤다며 신고했어요: what is said of the one who writes is said by someone else. Not 제가 잘못했다며 빌었어요.
    if (saysWhile(frame) && !OF_ONESELF.test(frame.words.join(" "))) {
      const mine = frame.people.filter((p) => p.speaker && p.part === "subject" && p.particle === "가" && !frame.nested.has(p));
      for (const p of mine) frame.nested.add(p);
      if (mine.length) frame.notMe = true;
    }
    const lent = frames.filter((inner) => inner.aside === "whose" && inner !== frame && inner.predicate.first >= frame.from && inner.predicate.last < frame.predicate.first && !!inner.head && [...frame.objects, frame.noun, frame.thing, frame.topicThing].some((thing) => thing?.split(" ").at(-1) === inner.head!.split(" ").at(-1)) && lendingOf(inner, true) !== null).at(-1);
    if (lent) frame.lent = lent;
    const own = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p));
    const asker = before && !own.some((p) => /^(?:subject|topic|loose|front)$/.test(p.part)) && GIVES.test(frame.predicate.form.stem) ? whoAsked(before) : undefined;
    if (asker) frame.asker = asker;
    // 내가 잘못했어요. 화가 나서 등을 떠밀었어요: owned up to by the sentence before (parties.ts sets that).
    if (before && /^(?:so|and)$/.test(before.predicate.link) && ROUSED.test(`${before.noun ?? ""}${before.predicate.form.stem}`) && before.people.some((p) => p.speaker && !before.nested.has(p) && (/^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && p.particle === "도")))) frame.roused = true;
    if (!before || own.some((p) => /^(?:subject|topic)$/.test(p.part))) return;
    const leads = leadsOn(before, tokens);
    if (!leads && !goesOn(before)) return;
    frame.goesOn = true;
    // 언니가 와서 도움을 받았어요, 형이 와서 무서웠어요: not of those who came.
    const does = kindOfPredicate(frame.predicate.form.stem, frame.noun ?? frame.predicate.form.noun ?? nounWith(frame.predicate.form.stem, frame.objects));
    if (own.some((p) => p.part === "loose")) return;
    // Not 형이 소리를 질러 경찰에 신고했어요, 애들이 놀려 담임한테 말했어요, which one does because of it.
    if (leads && does?.includes("hasA") && (does.includes("h") || own.some((p) => !p.speaker && !p.office && p.part === "object"))) frame.comesTo = true;
    if (came(before, tokens) && (STOPS_IT.test(frame.predicate.form.stem) || (own.some((p) => !p.speaker && /^(?:object|dative)$/.test(p.part)) && does?.includes("hasA") && !does.includes("hasB")))) frame.comesTo = true;
  });
  for (const frame of frames) introduce(tokens, frame);
  // 전에 네가 조심하라고 했던 박지훈 말이야: what whoever the letter goes to once said, which only tells whom it is about.
  for (const frame of frames) if (frame.aside === "whose" && tokens.slice(frame.from, frame.predicate.first).some((t) => /^(?:네가|니가|너가|너도|네|당신이|당신도|너희가)$/.test(t.text))) frame.ofYou = true;
  // 게시판에는 내가 거지라고 써 놓았다, 제가 도둑이라고 소문냈어요: called so, by someone else.
  for (const frame of frames) {
    const { form, first, quote, last } = frame.predicate, me = frame.people.find((p) => p.speaker && p.at === first - 1 && /^(?:subject|topic)$/.test(p.part));
    if (!me || !form.copula || quote === undefined || quote >= last || !/^(?:도둑|도둑놈|거지|사기꾼|바보|멍청이|병신|등신|돼지|쓰레기|또라이|범인|거짓말쟁이|왕따|찐따|호구|꽃뱀|배신자|미친년|미친놈)$/.test(form.noun ?? "") || !/^(?:쓰|써|썼|적|올|소문|퍼|떠들|놀[리려렸]|욕|했|하고|불[러렀])/.test(tokens[quote + 1].text)) continue;
    frame.notMe = true; me.part = "object"; me.doneTo = true;
  }
  // 처음에는 돈을 안 줬어요 나중에 박지훈이 저한테 줬어요: the same one, who did it in the end.
  inTurn(frames).forEach((frame, k, all) => {
    const next = all[k + 1], of = next?.people.find((p) => !p.speaker && !next.nested.has(p) && !next.out.has(p) && p.part === "subject");
    const undone = (f: Frame) => !!f.not || !!f.predicate.form.denied || /(?:^| )(?:안|못) |지 ?(?:않|못)/.test(tokens.slice(f.from, f.predicate.last + 1).map((t) => t.text).join(" "));
    if (of && undone(frame) && !undone(next) && frame.predicate.form.stem === next.predicate.form.stem && frame.predicate.quote === undefined && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) &&
      /^(?:처음|처음에|처음에는|처음엔|한동안|그동안|여태|그때는|전에는)$/.test(tokens[frame.from]?.text ?? "") && tokens.slice(frame.predicate.last + 1, next.predicate.first).some((t) => /^(?:나중에|나중에는|나중엔|결국|끝내|마침내|이제야|그제야|그러다|오늘에야)$/.test(t.text))) frame.later = of;
  });
  // 저를 때린 사람은 고모예요. 아직도 사과를 안 해요: and whoever is named as the one who did harm.
  for (const frame of frames) if (frame.names && !frame.names.speaker && frames.some((f) => f.aside === "whose" && harmful(f) && !f.not && f.people.some((p) => p.named && p.part === "subject" && !p.speaker))) frame.introduces = true;
  provoked(tokens, frames);
  for (const frame of frames) {
    // 작년 겨울 새로 온 감독이 청소 도구를 사라고 했어요: come new, by the words before them.
    const who = comesNew(tokens, frame) ?? frame.people.find((p) => !p.speaker && !p.office && !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part) && /^(?:온|오신|들어온|들어오신|부임한|부임하신|옮겨온|바뀐|이사온|전학온)$/.test(tokens[p.from - 1]?.text ?? "") && /^(?:새로|새|이번에|얼마전)$/.test(tokens[p.from - 2]?.text ?? ""));
    if (who) frame.newcomer ??= who;
  }
  inTurn(frames).forEach((frame, k, all) => {
    const before = all[k - 1], stands = (f: Frame) => f.people.filter((p) => !f.out.has(p) && !p.onlyOf && /^(?:subject|topic|loose)$/.test(p.part));
    if (!before || frame.aside || stands(frame).length || before.predicate.quote !== undefined || !/^(?:though|if|but|so|then)$/.test(before.predicate.link)) return;
    const of = stands(before), topic = of.find((p) => p.part === "topic" && !p.office), other = topic && of.find((p) => p.part === "subject" && p.at > topic.at);
    if (topic && other && !areTogether(topic, other)) frame.headed = topic;
  });
  inTurn(frames).slice().reverse().forEach((frame, k, all) => {
    const next = all[k - 1];
    if (next && /^(?:so|and|while)$/.test(frame.predicate.link) && !harmful(frame) && (harmful(next) || next.leadsToHarm) && !next.people.some((p) => !next.nested.has(p) && !next.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part))) frame.leadsToHarm = true;
  });
  for (const frame of frames) {
    const before = tokens.slice(0, frame.predicate.first + 1);
    if (before.some((t, k) => /^(?:또|또다시|다시|계속|여전히|이번에는|이번엔|그런데도|그래도|그럼에도|그러고도|심지어|더)$/.test(t.text) || (/^(?:뒤로도|뒤에도|후에도|후로도|이후에도|이후로도|날에도|이튿날에도|달에도|주에도)$/.test(t.text) && k < 4))) frame.continues = true;
    // Not 이름 대신 야라고 불렀어요: in place of a thing.
    if (tokens.slice(frame.from, frame.predicate.first).some((t, k) => { const at = frame.from + k, of = tokens[at - 1]; return /^대신(?:에)?$/.test(t.text) && (!of || !!of.josa || people.some((p) => p.at === at - 1) || !isListedNoun(of.text)); })) frame.instead = true;
  }
  // 형한테 쌍욕을 했고 저한테도 했어요: the same one, who is neither the one who writes nor the one it was first done to.
  inTurn(frames).forEach((frame, k, all) => {
    const first = all[k - 1], stands = (f: Frame) => f.people.filter((p) => !f.nested.has(p) && !f.out.has(p));
    if (!first || first.predicate.link !== "and" || !stands(frame).length || stands(frame).some((p) => p.part !== "dative" || !/도[^가-힣]*$/.test(tokens[p.at].text)) || !stands(first).some((p) => /^(?:dative|object)$/.test(p.part))) return;
    frame.alike = stands(first).filter((p) => /^(?:dative|object)$/.test(p.part));
    if (stands(frame).some((p) => p.speaker) && !stands(first).some((p) => p.speaker)) first.notMe = true;
  });
  // 최유나의 진술에 따르면, 이모 얘기를 들어 보면: the same in two words.
  const account = people.find((p) => !p.speaker && !p.office && (BY_THEIR_ACCOUNT.test(tokens[p.at + 1]?.text ?? "") || (/^(?:말|말씀|얘기|이야기|주장|진술|설명|증언|기억)(?:에|을|를)$/.test(tokens[p.at + 1]?.text ?? "") && /^(?:따르면|의하면|들어보면|들어보니|들어|빌리면)/.test(tokens[p.at + 2]?.text ?? ""))));
  for (const frame of frames) {
    for (const p of frame.people) if (mayOwn(tokens, p, frame)) p.mayOwn = true; else if (ifTheirs(tokens, p, frame)) p.ifTheirs = true;
    // 고모부가 지훈이 앞치마를 던졌어요, 점장이 화나서 지훈이 앞치마를 뜯었어요: whose it is, where someone else is said to do it, or was angry just before.
    for (const p of frame.people) if (p.ifTheirs || p.mayOwn) {
      const k = inTurn(frames).indexOf(frame), before = inTurn(frames)[k - 1], does = (f: Frame, at: number) => f.people.some((q) => q !== p && q.at < at && !f.nested.has(q) && !f.out.has(q) && /^(?:subject|topic)$/.test(q.part) && !/^(?:도|만)$/.test(q.particle));
      if (does(frame, p.at) || (before && before.predicate.link === "so" && ANGERED.test(before.predicate.form.stem) && does(before, before.predicate.first) && !before.people.some((q) => q.text === p.text))) { p.part = "genitive"; delete p.ifTheirs; delete p.mayOwn; }
    }
    // 고모부가 이모 시계를 밟았어요, 제 동생 머리를 때렸어요: done to whoever it is of, where the clause writes no one else (738 of the 760 marked so, and most of the
    // rest the same one by another name). Not 제 친구 흉을, 제 모니터 앞에서 책상을.
    const own = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p)), // 고모부가 제 동생 시계를 찼어요: and so by a bare word for someone, after whoever does it (48 of the 50 marked so).
      written = own.some((p) => /^(?:subject|topic)$/.test(p.part) && /^(?:이|가|께서|은|는)$/.test(p.particle)), owner = own.filter((p) => (p.part === "genitive" || (written && p.part === "loose" && !p.particle && !p.office && !p.speaker && tokens[p.at + 1]?.role === "object")) && p.onlyOf === undefined && !OURS_OR_OWN.test(p.text)).at(-1), thing = owner && tokens[owner.at + 1];
    // 이서연이 최유나 때렸어요, 이서연이 최유나 안 때렸어요: a bare name right before what is done to someone, after whoever does it.
    const bare_ = own.find((p) => p.part === "loose" && !p.particle && !p.office && !p.speaker && p.at + 1 === frame.predicate.first);
    if (bare_ && harmful(frame) && !frame.predicate.form.undergone && frame.predicate.quote === undefined && !own.some((p) => /^(?:object|dative|source|genitive)$/.test(p.part)) && own.some((p) => p.at < bare_.at && /^(?:subject|topic)$/.test(p.part) && /^(?:이|가|께서|은|는)$/.test(p.particle))) bare_.part = "object";
    if (owner && thing && (harmful(frame) || losesData(frame) || breaksIt(frame)) && !frame.predicate.form.undergone && frame.predicate.quote === undefined && !own.some((p) => /^(?:object|dative|source)$/.test(p.part)) && owner.at + 1 < frame.predicate.first && meansSomeone(thing.stem, true) === null && !NOT_ONES_OWN.test(thing.stem) &&
      (thing.role === "object" || (!thing.josa && (owner.at + 2 >= frame.predicate.first || tokens[owner.at + 2].role === "object" || !tokens[owner.at + 2].josa)))) frame.ofOwner = owner;
    // 이랑 씨가 만든 접시를, 언니가 키우던 화분을: whoever made or keeps what the harm is done to.
    const made = harmful(frame) ? frame.people.filter((p) => frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part) && tokens.slice(p.at + 1, p.at + 4).some((t) => /^(?:만든|만들던|만들어둔|키우는|키우던|산|사둔|아끼는|아끼던|쓰는|쓰던|그린|빌려준|준|선물한|가져온|맡긴|맡겨둔|심은|심어둔|꾸민|쌓은|차린|찾아온)$/.test(t.text))) : [];
    if (made.length) frame.madeBy = made;
    // 고모가 준 책을, 언니가 선물한 컵을: which is whoever's it was given to.
    if (made.length && tokens.slice(made[0].at + 1, made[0].at + 4).some((t) => /^(?:준|선물한|가져온|찾아온)$/.test(t.text))) frame.giftOf = true;
    // 아이 말로는 서준이가 팔을 꼬집었대요, 도현이가 자기를 밀쳤대요: done to the one who tells of it.
    if (!account || frame.predicate.first < account.at) continue;
    for (const p of frame.people) if (THEMSELVES.test(p.text) && !p.same) Object.assign(p, { same: account, points: undefined });
    const others = frame.people.filter((p) => p !== account && !frame.nested.has(p) && !frame.out.has(p));
    if (harmful(frame) && !frame.again && WARD.test(account.text) && (others.some((p) => !p.speaker && /^(?:subject|topic)$/.test(p.part)) || (!others.length && frame.goesOn)) && !others.some((p) => /^(?:object|dative|genitive|source)$/.test(p.part))) frame.again = account;
  }
  for (const frame of frames) {
    const teller = reported.get(frame.predicate)?.teller, { predicate: { last, link, quote } } = frame;
    if (reported.get(frame.predicate)?.answers) frame.inAnswer = true;
    // 발로 차서 부쉈다고 의심하는 분들이 계세요: and so is the kicking.
    const thought = quote === undefined && /^(?:so|and|while)$/.test(link) ? predicates.find((q) => q.first > last) : undefined;
    if (thought?.quote !== undefined && thought.first - last <= 3 && /^(?:의심|오해|착각|추측|짐작)/.test(tokens.slice(thought.quote + 1, thought.last + 1).map((t) => t.text).join(" ")) && !people.some((p) => p.at > last && p.at < thought.first && /^(?:subject|topic)$/.test(p.part))) frame.suspected = true;
    if (!teller) continue;
    frame.toldBy = teller;
    // 언니는 제가 동생을 때리고 욕했다고 말했어요: what is said of the one who writes is no account of theirs.
    if (!teller.speaker && frame.people.some((p) => p.speaker && p.part === "subject" && !frame.nested.has(p))) frame.empty = true;
    // 박지훈이 자신에게 욕을 하면서 침을 뱉었다고 말했다: and spat at the same one.
    const next = frames.filter((f) => f.predicate.first > frame.predicate.last).sort((a, b) => a.predicate.first - b.predicate.first || Number(!!b.teller) - Number(!!a.teller))[0];
    const whom = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.office && !p.onlyOf && /^(?:object|dative|genitive)$/.test(p.part));
    if (next && whom.length && whom.every((p) => p === whom[0] || areTogether(p, whom[0])) && !next.again && !next.people.some((p) => !next.nested.has(p) && !next.out.has(p) && !p.office && /^(?:object|dative|genitive|loose|source)$/.test(p.part)) && harmful(next)) next.again = whom.find((p) => !p.beside) ?? whom[0];
  }
  return frames;

  /** 저를 때린 건 김민수가 아니에요, 김민수가 맞아요, 김민수밖에 없어요: whoever stands before what says that they are the one, or are not. */
  function theOne(clause: Predicate, around: Predicate): Participant | undefined {
    const { stem } = around.form;
    // 언니랑 오빠 둘이에요, 김민수 하나예요: those counted. Not 저 둘이에요, those two.
    const count = around.form.copula ? countOf(tokens, around.first) : null;
    let at = (count?.from ?? around.first) - 1;
    while (at > clause.last + 1 && !covered.has(at) && BETWEEN.test(tokens[at].text)) at--;
    // 이서연 말고 없어요, 이서연 외에는 없어요: no one but them.
    const but = stem === "없" && /^(?:말고|말고는|말곤|빼고|빼고는|빼곤|외에|외에는|외엔|이외에|이외에는|제외하고|제외하고는)$/.test(tokens[at].text);
    if (but) at--;
    const one = people.find((p) => p.at === at && p.from > clause.last + 1);
    if (count) return !one || one.particle || (one.text === "저" && (count.oneOf || !/^하나|^한$/.test(tokens[count.from].text))) ? undefined : one;
    if (/^(?:으로|로)$/.test(one?.particle ?? "")) return TURNED_OUT.test(tokens[around.first].text) ? one : undefined;
    return one && (but || (IS_THE_ONE.test(stem) ? /^(?:이|가|은|는|도|만)?$/.test(one.particle) : stem === "없" && one.particle === "밖에")) ? one : undefined;
  }
  /** 언니랑 오빠 둘이에요, 김민수, 박지훈 두 명이에요: whether nothing but others, 랑 and commas stands between two of those counted. */
  function inOneRow(p: Participant, last: Participant) {
    if (p.at >= last.from || last.particle) return false;
    const joins = (k: number) => OR.test(tokens[k].text) || /^(?:및|그리고|[&＆])$/.test(tokens[k].text);
    for (let k = p.at; k < last.from; k++) {
      const one = people.find((q) => q.at === k);
      if (one ? !(/^(?:랑|이랑|와|과|하고|나|이나)$/.test(one.particle) || (!one.particle && (pausesAfter(tokens, k) || joins(k + 1)))) : !people.some((q) => q.from <= k && k <= q.at) && !joins(k)) return false;
    }
    return true;
  }
  /** 벌써 해지한 카드라고, 고모가 준 돈이라며: what a clause tells is what something is said to be. */
  function saidToBe(clause: Predicate) {
    return clause.link === "noun" && /[가-힣]라(?:고|구|며|면서|더니|길래|던데|는데|니까)(?:는|도|요)?$/.test(tokens[clause.last + 1]?.text ?? "") && !/하라(?:고|구|며|면서)/.test(tokens[clause.last + 1].text);
  }
  /** 저를 돈 떼먹은 사람이라고 불렀어요, 저를 남의 돈 훔친 애라고 욕했어요: what a clause tells is only what someone is called. */
  function callsThemSo(clause: Predicate, around: Predicate) {
    return /[가-힣](?:이)?라고(?:만|도|까지)?$/.test(tokens[clause.last + 1]?.text ?? "") && CALLS.test(tokens[around.verb].text) && around.verb > clause.last + 1;
  }
  /**
   * 담임은 김민수가 저를 때렸다고 했어요: whom what is said is of, and who says it, where that is someone else. Not 제가 훔쳤다고 했어요, 자기가
   * 때렸다고 했어요 or 네가 때렸다고 했어요, of the one who writes, who says it or who is told. The same said short: 담임은 김민수가 저를
   * 때렸대요, 담임은 제가 때렸대요, 담임은 김민수가 저를 때렸다며 전화했어요.
   */
  function saidOfAnother({ quote, last, first, form, link }: Predicate, own: Participant[], nested: Set<Participant>): { who: Participant; teller: Participant } | null {
    const end = tokens[last].text;
    if (quote === undefined && !form.copula && (link === "final" ? isToldShort(end) : SAID_WHILE.test(end))) {
      const [teller, who] = own.filter((p) => !nested.has(p) && /^(?:subject|topic)$/.test(p.part) && p.at < first).slice(-2);
      return who && who.part === "subject" && !(who.points !== undefined && who.from === teller.at + 1 && /^이?$/.test(teller.particle)) && !teller.speaker && !areTogether(teller, who) && !/^(?:자기|자신|본인|지|네|니|너|당신|너희|너네)$/.test(who.text) ? { who, teller } : null;
    }
    if (quote === undefined || quote >= last || (form.copula && quote <= first)) return null;
    // 언니는 이모가 저를 바보라고 불렀다고 했어요: whoever stands last before what someone is called calls them so.
    const who = own.filter((p) => (nested.has(p) || form.copula) && p.part === "subject" && p.at < first).at(-1);
    const teller = who && own.filter((p) => !nested.has(p) && /^(?:subject|topic)$/.test(p.part) && p.at < who.from).at(-1);
    // “월급 도둑이 따로 없네”라고 했습니다: what someone is called, and no one who is told of.
    if (who && /(?:도둑|도둑놈|바보|거지|멍청이|병신|등신|상전|왕|공주|신선|천재)$/.test(who.text) && /^(?:없|아니|나|따로없)$/.test(form.stem)) return null;
    // 김민수가 이서연이 신고하면 죽이겠다고 했어요: 이서연 is of the condition, and 김민수 says what 김민수 would do.
    if (who && predicates.some((q) => q.link === "if" && q.first > who.at && q.last < first)) return null;
    return who && teller && !who.speaker && !/^(?:자기|자신|본인|지|네|니|너|당신|너희|너네)$/.test(who.text) ? { who, teller } : null;
  }
  /** What they are said to have done, as told in 김민수가 저를 때렸다고 담임이 말했어요. Not what they are said to be about to do, or falsely said to have done. */
  function contentOf(predicate: Predicate, own: Participant[], { who, teller }: { who: Participant; teller: Participant }): Frame | null {
    const { verb, form, first } = predicate, quote = predicate.quote ?? predicate.last, said = tokens.slice(Math.max(first, quote - 1), quote + 1).map((t) => t.text).join(" ").replace(SAID_SHORT, "$1다고").replace(SAID_WHILE, "$1다고");
    if (who.speaker || !/^(?:did|does|is)$/.test(saidAs(said, false)) || LIED.test(tokens[quote + 1]?.text ?? "")) return null;
    const clause: Predicate = { verb, form, first, last: quote, link: "noun", inner: true, ...(form.copula ? { quote: first } : {}) };
    // 이모는 엄마랑 아빠가 싸웠다고 했어요: both of them.
    const starts = Math.min(who.from, ...own.filter((p) => p !== teller && areTogether(p, who)).map((p) => p.from));
    const inside = own.filter((p) => p.from >= starts && p.at <= quote);
    // 심가온은 도병철이 서류철을 자신에게 던졌다고 진술했다, 곽 차장이 자신의 어깨를 밀쳤다고: 심가온, who says so.
    for (const p of inside) if (THEMSELVES.test(p.text) && p !== who && !teller.speaker) p.same = teller;
    const self = tokens.findIndex((t, k) => k > who.at && k < first && THEMSELVES.test(t.stem) && /^(?:의|을|를)?$/.test(t.josa) && !inside.some((p) => p.from <= k && k <= p.at));
    if (self >= 0 && !teller.speaker) inside.push({ text: tokens[self].stem, start: tokens[self].start, end: tokens[self].start + tokens[self].stem.length, from: self, at: self, particle: tokens[self].josa, part: /^[을를]$/.test(tokens[self].josa) ? "object" : "genitive", speaker: false, office: false, ...(/^[을를]$/.test(tokens[self].josa) ? {} : { owns: true as const }), same: teller });
    const frame = clauseOf(clause, starts, quote, inside.sort((a, b) => a.from - b.from), new Set());
    // 저는 경찰에 김민수가 저를 때렸다고 말했어요: as the one who writes tells it.
    return form.copula || tellsAct(clause, frame.noun, frame.objects) ? { ...frame, aside: teller.speaker ? "seen" : "heard", teller: true } : null;
  }
  /** Who hands on, or gets, the words `clause` holds: of those before them, and of those between them and the verb. */
  function handedOn(clause: Predicate, around: Predicate, before: Participant[], since: number) {
    const words = carriedBy(tokens, clause, around);
    if (!words) return undefined;
    const undergone = !!clause.form.undergone || !!kindOfPredicate(clause.form.stem, clause.form.noun)?.includes("onlyB"), there = before.filter((p) => p.at < clause.first);
    // 그런다는 얘기를 이모한테 들었어요: who said so may stand after the words, and then no one before them does.
    const after = before.find((p) => p.at > clause.last && p.at < around.first && /^(?:dative|source)$/.test(p.part)) ?? people.find((p) => p.at > clause.last && p.at < around.first && /^(?:dative|source)$/.test(p.part));
    const with_ = after ? undefined : partnerIn(there, words, clause, undergone, predicates.filter((q) => q.inner && q.first >= since && q.last < clause.first));
    const subjects = there.filter((p) => p.part === "subject");
    // 규민이가 형들한테 돈을 빌려 달라는 소리를 들었어요, 김민수가 저를 죽이겠다는 말을 했어요, 제가 나가라는 말을 들었어요: whoever hears or says
    // them. 언니가 바쁘다는 말만 해요, of oneself. Not 김민수가 저를 때렸다는 말을 들었어요, of what was done.
    // 제가 나가면 가만 안 둔다는 말을 해요: 제가 is of the condition.
    const inIf = subjects.at(-1)?.speaker && predicates.some((q) => q.inner && q.link === "if" && q.first > subjects.at(-1)!.at && q.last < clause.first);
    const one = inIf ? undefined : with_ && subjects.some((p) => p.at < with_.at) ? subjects.filter((p) => p.at < with_.at).at(-1)
      : words.directed || (words.way === "says" && words.how !== "did" && subjects.length === 1) ? (words.way === "comes" ? undefined : subjects[0]) : undefined;
    // 어르신이 보호자에게 '느려 터졌다'는 조롱을 들으심: whoever stands before the marks hears the words, or says them, and is not in them.
    let opens = clause.last;
    while (opens > 0 && !tokens[opens].opensQuote) opens--;
    const outside = tokens[clause.last].closesQuote && tokens[opens].opensQuote ? there.filter((p) => p.at < opens) : [], hears = outside.filter((p) => p.part === "subject").at(-1);
    if (hears) return { words, with_: after ? undefined : outside.filter((p) => /^(?:dative|source)$/.test(p.part)).at(-1), after, one: hears };
    return { words, with_, after, one };
  }
  /** 죽이겠다는 of 죽이겠다는 말을 들었어요, as a clause of its own, by which it is told what sort of words they were. */
  function wordsOf(predicate: Predicate): Pick<Frame, "carries"> {
    const held = carried.get(predicate);
    if (!held) return {};
    const { clause, words, inner, by } = held;
    return { carries: { of: clauseOf(clause, Math.min(clause.first, ...inner.map((p) => p.from)), clause.last, inner, new Set()), how: words, ...(by ? { by } : {}) } };
  }
  /** 경찰에 돈을 뺏겼다고 신고했어요, 언니한테 맞았다고 말했어요: who is told what a clause quotes, and the verb of the telling, or none where that is not clear. */
  function tellingAfter(predicate: Predicate, own: Participant[], nested: Set<Participant>, out: Set<Participant>): (ToldTo & { says?: { verb: number; form: Form } }) | null {
    const { quote, last, form, first } = predicate, verb = quote !== undefined && quote < last ? sayingAfter(tokens, quote) : null, says = verb === null ? null : formOf(tokens[verb].text);
    if (verb === null || !says) return null;
    // 시어머니는 "애 데리고 나가면 가만 안 둔다"고 말함: a threat in her own words, and nothing she passes on.
    if (tokens[quote!].closesQuote && FRIGHTENS.test(tokens.slice(Math.max(0, first - 3), quote! + 1).map((t) => t.text).join(" "))) return null;
    const marked = toldByMarks(predicate, own.filter((p) => !out.has(p)));
    if (marked) return { ...marked, says: { verb, form: says } };
    // 손님이 제 동생에게 캔을 던졌다고 합니다: what people say goes on, said to no one, and 동생 is whom it was done to.
    if (says.stem === "하" && !says.noun && verb === quote! + 1 && /^(?:합|해요|해$|한다|한대|하네|하더|하던)/.test(tokens[verb].text) && kindOfPredicate(form.stem, form.noun ?? nounWith(form.stem, tokens.slice(Math.max(0, first - 3), first).filter((t) => t.role === "object").map((t) => t.stem)))?.includes("onlyA")) return null;
    const noun = says.noun ?? (verb - 1 > quote! ? tokens[verb - 1].stem : undefined), objects = tokens.slice(Math.max(0, first - 3), first).filter((t) => t.role === "object").map((t) => t.stem);
    const does = kindOfPredicate(form.stem, form.noun ?? nounWith(form.stem, objects) ?? (LIGHT_VERB.has(form.stem) ? tokens[first - 1]?.stem : undefined));
    const told = toldTo(tokens, predicate, { stem: says.stem, ...(noun ? { noun } : {}) }, own.filter((p) => !out.has(p) && (!nested.has(p) || (p.speaker && p.part === "subject"))), does ?? []);
    return told && (told.unclear ? told : { ...told, says: { verb, form: says } });
  }
  /**
   * 제가 엄마한테 "준서한테 맞았어요"라고 했어요, 이서연이 "나 박지훈한테 맞았어"라고 했어요: with marks around the words it is plain who is only told, and whom
   * what was done is of. Null for words that tell of nothing done to someone by another, or by whoever says them: 너 맞을래?, 내가 때렸어.
   */
  function toldByMarks({ form, first, quote }: Predicate, own: Participant[]): ToldTo | null {
    const marks = marksAround(quote!);
    if (!marks) return null;
    const inner = own.filter((p) => p.from >= marks.opens && p.at <= marks.shut), beyond = own.filter((p) => !inner.includes(p));
    const how = saidAs(tokens.slice(first, quote! + 1).map((t) => t.text).join(" "), !!form.copula), does = kindOfPredicate(form.stem, form.noun ?? nounWith(form.stem, tokens.slice(Math.max(marks.opens, first - 3), first).filter((t) => t.role === "object").map((t) => t.stem))) ?? [];
    // 너 맞는다: what is to come, and a threat; 나 형한테 맨날 맞아: what goes on.
    if (!does.includes("h") || !(how === "did" || (how === "does" && inner.some((p) => /^(?:source|dative|subject)$/.test(p.part) && !p.speaker && !p.saysSo)))) return null;
    const undergone = !!form.undergone || (does.includes("hasB") && !does.includes("onlyA"));
    // "서준이도 지안이한테 맞았어요": 서준 as well, and not whoever tells it.
    if (undergone && !inner.some((p) => /^(?:subject|topic)$/.test(p.part))) for (const p of inner) if (!p.speaker && !p.saysSo && /^(?:도|까지|만|마저)$/.test(p.particle)) Object.assign(p, { part: "subject", doneTo: undefined });
    const subject = inner.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1);
    // 내가 때렸어, of whoever says so; 네가 때렸잖아, of the one who writes, who says nothing of the kind.
    // 쟤가 밀었어요: pointed at, and whoever that is.
    if (!undergone && (!subject || subject.saysSo || subject.speaker || (subject.points !== undefined && !subject.same))) return null;
    const teller = beyond.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1);
    for (const p of inner) if (p.saysSo && p.part === "loose") p.part = undergone ? "subject" : "object";
    return { hearers: beyond.filter((p) => p.part === "dative"), inner, ...(teller && !inner.some((p) => p.saysSo || p.speaker) ? { teller } : {}), ...((teller ? teller.speaker : tokens[quote!].by === "me") ? {} : { notMe: true as const }) };
  }
  /** 나 and 남편 of "나 남편한테 맞았어"라고, said by 이서연: herself, and her husband, who is not the one of whoever writes. */
  function ofWhoeverSays(inner: Participant[], teller: Participant | undefined, shut: number) {
    // 너 나 때렸잖아: 너 did it, though no particle says so. Not 내가 너 때렸어, 너 때문에, 너 같은 건.
    if (!inner.some((p) => /^(?:subject|topic)$/.test(p.part)) && new RegExp(`[${PAST}](?:다|냐)(?:고|며|면서)`).test(tokens[shut].text)) {
      const you = inner.find((p) => p.part === "loose" && tokens[p.from].said === "me" && !/^(?:같은|때문|따위|정도|보다|처럼)/.test(tokens[p.at + 1]?.text ?? ""));
      if (you) you.part = "subject";
    }
    if (!teller || teller.speaker) return;
    for (const p of inner) {
      if (p.saysSo) Object.assign(p, { same: teller, points: undefined });
      else if (KIN_OF_ONE.test(p.text) && !KIN_OF_ONE.test(teller.text.split(" ").at(-1)!) && tokens[p.from - 1]?.said !== "me") p.text = `${teller.text} ${p.text}`;
    }
  }
  /** Where the quotation that ends at `shut` opens. */
  function marksAround(shut: number): { opens: number; shut: number } | null {
    if (!tokens[shut].closesQuote) return null;
    let opens = shut;
    while (opens > 0 && !tokens[opens].opensQuote) opens--;
    return tokens[opens].opensQuote ? { opens, shut } : null;
  }
  /** The telling itself, by its own verb: 신고했어요 of 경찰에 돈을 뺏겼다고 신고했어요. */
  function ofTelling(predicate: Predicate, { hearers, says }: ToldTo & { says?: { verb: number; form: Form } }, from: number, to: number, own: Participant[], nested: Set<Participant>, out: Set<Participant>): Frame {
    const { verb, form } = says!, { quote, last, link } = predicate, { joint } = clauseOf(predicate, from, to, own, nested, out);
    return { ...clauseOf({ verb, form, first: verb, last, link }, quote! + 1, to, own, nested, out), from, ...(joint ? { joint } : {}), tells: predicate, toldTo: hearers, passesOn: true };
  }
  /** What is told in it, as an act of its own: 남편이 저를 때렸다고. Not what is only made up (둘러댔어요), said of the one who writes, or of no one it names. */
  function toldIn(predicate: Predicate, { inner, notMe, teller }: ToldTo): Frame | null {
    const { verb, form, first } = predicate, quote = predicate.quote!;
    if (!inner.some((p) => !p.office) || inner.some((p) => p.speaker && /^(?:subject|topic)$/.test(p.part)) || tokens.slice(quote + 1, predicate.last + 1).some((t) => LIED.test(t.text))) return null;
    if (!/^(?:did|does|is)$/.test(saidAs(tokens.slice(first, quote + 1).map((t) => t.text).join(" "), !!form.copula))) return null;
    const clause: Predicate = { verb, form, first, last: quote, link: "noun", inner: true, ...(form.copula ? { quote: first } : {}) };
    const of = teller && !inner.some((p) => p.part === "subject") ? [teller, ...inner] : inner, frame = clauseOf(clause, Math.min(first, ...inner.map((p) => p.from)), quote, of, new Set());
    // 박지훈이 저한테 맞았다고 신고했어요: at my hands, as they have it.
    const ofMe = (!!form.undergone || !!kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects))?.includes("hasB")) && inner.some((p) => p.speaker && /^(?:dative|source)$/.test(p.part));
    return form.copula || tellsAct(clause, frame.noun, frame.objects) ? { ...frame, aside: notMe || ofMe ? "heard" : "seen", teller: true } : null;
  }
  /** 제 친구인 박서준한테: 인 before the name of whoever that is. Not 김민수인 것 같아요. */
  function tellsWhatOneIs(p: Participant) {
    // 당한 사람이 여럿이에요: how many, and not who.
    if (/^(?:여럿|모두|전부|다수)$/.test(p.text)) return true;
    return /^(?:인|일)$/.test(afterName(tokens[p.at], p.end)) && !/^(?:것|거|게|건|걸|듯|줄|수|가능성|모양|셈|만큼|확률|리)/.test(tokens[p.at + 1]?.text ?? "");
  }
  /** 제가 때렸다고 신고한, 걔가 제가 훔쳤다고 소문낸: whoever stands before what someone is said to have done did that, and is not who says it. */
  function saidToHave(clause: Predicate, about: Participant[]): Participant[] {
    const before = about.filter((p) => /^(?:subject|topic)$/.test(p.part)), last = before.at(-1);
    const says = tokens.slice(clause.quote! + 1, clause.last + 1).map((t) => t.text).join(" ");
    return last?.part === "subject" && (before.length > 1 || (last.speaker && CONTENT.test(tokens[clause.quote!].text) && ACCUSES.test(says))) ? [last] : [];
  }

  function clauseOf(predicate: Predicate, from: number, to: number, own: Participant[], nested: Set<Participant>, out = new Set<Participant>()): Frame {
    let noun: string | undefined, nounAt: number | undefined;
    const beside = predicate.first - 1, verb = predicate.form.base ?? predicate.form.stem;
    if (predicate.form.noun) noun = predicate.form.noun;
    // 무시 했어요, 강요 했어요, 합의 했어요: a verb written as two words, whatever 시, 요 and 의 are after a numeral or a noun.
    else if (beside >= from && !covered.has(beside) && isOneVerb(tokens[beside].text, predicate.form.stem)) [noun, nounAt] = [tokens[beside].text, beside];
    else if (LIGHT_VERB.has(verb)) {
      // 연락을 한 번도 안 했어요, 사과를 아직도 안 했어요, 돈을 저한테 안 줬어요, 월급을 두 달째 안 줘요: past how often, when, how
      // and to whom, back to the noun the verb goes with.
      let before = predicate.first - 1;
      // 이자까지 쳐서: the noun it goes with, and not until when.
      const skips = (k: number) => (isAdverbial(tokens, k) || LIKE_A_SOUND.test(tokens[k].text)) && !(tokens[k].josa === "까지" && KINDS.has(`${tokens[k].stem}+${verb}`));
      while (before > from && predicate.first - before <= 5 && (covered.has(before) || skips(before))) before--;
      const token = tokens[before];
      // 학교폭력 담당 선생님께 드립니다: a word of who they are, right before them.
      const ofThem = !!token && !token.josa && own.some((p) => p.from === before + 1);
      if (before >= from && !ofThem && !covered.has(before) && !skips(before) && CASELESS.test(token.josa.replace(/요$/, "")) && !CONJUNCTION.test(token.text) && isNoVerb(tokens, before) && /^[가-힣]+$/.test(token.stem) && !(before === predicate.first - 1 && WHEN_OR_HOW_MANY.test(token.stem)))
        [noun, nounAt] = [token.stem, before];
    }
    const verbal = new Set<number>();
    for (const p of predicates) if (p.first >= from && p.last <= predicate.last) for (let k = p.first; k <= p.last; k++) verbal.add(k);
    const free = tokens.map((token, k) => ({ token, k })).filter(({ token, k }) => k >= from && k <= to && !covered.has(k) && !verbal.has(k) && !(token.text === "수" && k > 0 && AT_A_LOSS(tokens, k - 1)));
    const named = free.filter(({ token, k }) => k < predicate.first && token.role === "subject" && /^(?:이|가)$/.test(token.josa) && !CONJUNCTION.test(token.text)).at(-1);
    const innerThing = named && (predicate.quote !== undefined || predicates.some((p) => p.inner && p.first > named.k && p.last < predicate.first && !onlyDescribes(p))) ? named.token.stem : undefined;
    const thing = innerThing ? undefined : named?.token.stem;
    // 목이 졸렸어요, 뺨이 부었어요: known with its noun, and so told with it.
    if (!noun && named && !innerThing && named.k === predicate.first - 1 && KINDS.has(`${named.token.stem}+${verb}`)) [noun, nounAt] = [named.token.stem, named.k];
    const topical = free.find(({ token, k }) => k < predicate.first && /^(?:은|는)$/.test(token.josa) && !!token.stem && !WHEN_OR_HOW_MANY.test(token.stem) && isNoun(token.stem) && !CONJUNCTION.test(token.text))?.token.stem;
    const joint = tokens.slice(from, Math.min(from + 2, predicate.first)).find((t) => CONJUNCTION.test(t.text))?.text;
    // Not 서로 다른 회사에서 or 서로의 집에서, nor 서로 사과하라고 하셨어요, which is said to both.
    // 큰애와 작은애가 서로 때렸다고 합니다: and so where it is told as done.
    const each = (predicate.quote === undefined || (predicate.quote < predicate.last && own.every((p) => !nested.has(p) && p.at < predicate.first) && saidAs(tokens.slice(predicate.first, predicate.quote + 1).map((t) => t.text).join(" "), false) === "did")) && tokens.slice(from, predicate.first).some((t, k) => EACH_OTHER.test(t.text) && !/^(?:다[르른를]|달[라랐]|비슷|같은)/.test(tokens[from + k + 1].text));
    // 엄마와 아빠가 싸웠어요, 윤 대리와 오 주임이 통화했어요: with each other, unless it says with whom.
    const kinds = kindOfPredicate(predicate.form.stem, noun), there = own.filter((p) => !nested.has(p) && !out.has(p) && !p.office);
    // 엄마랑 아빠랑 싸웠어요: the two of them, where no one else is said to have.
    const doer = there.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1) ?? (there.every((p) => p.part === "comitative") ? there.at(-1) : undefined);
    const between = !!kinds?.includes("onlyC") && there.some((p) => p !== doer && areTogether(p, doer)) && !there.some((p) => p !== doer && !areTogether(p, doer) && /^(?:comitative|dative|object)$/.test(p.part));
    const objects = free
      .filter(({ token }) => (token.role === "object" || (!token.josa && /^[가-힣]{1,6}$/.test(token.text) && !WHEN_OR_HOW_MANY.test(token.text) && headOf(Array.from(token.text))?.kind === "n")) && token.stem !== noun)
      .map(({ token }) => token.stem)
      .reverse()
      .slice(0, 3);
    const condition = predicates.find((p) => within.has(p) && p.link === "if" && p.first >= from && p.last < predicate.first);
    const notMine = predicate.quote === undefined && tokens.some((t, k) => k >= from && k + 1 < predicate.first && (/^(?:남|타인|제3자)의$/.test(t.text) || (/^사람의$/.test(t.text) && /^(?:다른|딴)$/.test(tokens[k - 1]?.text ?? ""))) && objects.includes(tokens[k + 1].stem));
    return {
      predicate, from, to, words: tokens.slice(predicate.first, predicate.last + 1).map((t) => t.text), ...(notMine ? { notMine: true as const } : {}),
      // 시계를 발로 찼어요: with the foot, and not worn.
      ...(noun ? { noun } : predicate.form.stem === "차" && tokens.slice(from, predicate.first).some((t) => /^(?:맨|구둣)?발(?:로|길로|끝으로)$/.test(t.text)) ? { noun: "발" } : {}), ...(nounAt !== undefined ? { nounAt } : {}), ...(each || between ? { each: true as const } : {}), ...(condition ? { onlyIf: condition } : {}), people: own, nested, out, objects, ...(thing ? { thing } : {}), ...(innerThing ? { innerThing } : {}), ...(topical ? { topicThing: topical } : {}), ...(joint ? { joint } : {}),
    };
  }
}
