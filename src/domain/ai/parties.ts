/**
 * Who does what to whom in each clause, the one a clause leaves out included.
 *
 * A clause of a statement names its people with particles (남편이 저를 때렸어요) or leaves them to what was said before
 * (때려서 신고했어요). Both are read here by the same three small log-linear models, trained on statements whose every
 * predicate was marked with its subject, its counterpart and the direction of the act (scripts/train-acts.ts):
 * one picks the subject among the speaker, the people of the text, a thing and no one; one the counterpart; one the
 * direction. Whoever no word of the clause names is marked `here: false`.
 */
import { breaksIt, losesData, NO_ONE_IN_PARTICULAR, areTogether, formOf, inTurn, isBodyPart, isDoneTo, saysWhile, standsApart, stepsInBefore, COUNTLESS, FAMILY, framesOf, headNoun, kindOfPredicate, nounSort, nounWith, participantsOf, RANK, SELF, sortOf, type Frame, type Part, type Participant, type Predicate } from "./acts";
import { finalOf, PAST } from "./hangul";
import { verbConcepts } from "./lexicon";
import type { Mention } from "./mentions";
import { fromBase64, hashFeature } from "./softmax";
import { isLoan, lendingOf, paysOf, sameThing, sidesOf, type Loan } from "./lending";
import { INSULT, isThreatening, kindOfWords, namedForHarm, threatens, wordsSaid, type Said } from "./promises";
import type { FormRole } from "./form-labels";
import { noHarmMeant, onlyActed } from "./play";
import { bothWays, namedAsSaid, toldAsSaid } from "./quoted-words";
import { isListedNoun } from "./spacing-lattice";
import { atOnce, type Steps } from "./steps";
import { Accounts, IN_TRUTH } from "./taken-back";
import { keepsFrom, saidAs, tellsBy, type TellsBy } from "./telling";
import weights from "./models/acts.json";
import { netScores, unpackNet, type Net, type StoredNet } from "./party-net";
import type { Eojeol } from "./text";
import { kindsWith, opinionsOf, weighedWith, type Asked, type WholeText } from "./whole-text";

export type Party = {
  /** As the text writes them where they were last told of; 나 for a speaker no word stands for. */
  text: string;
  /** What the text first called them: 윗집 아저씨 for a later 그 사람. */
  name: string;
  speaker: boolean;
  office: boolean;
  /** Written in the clause of the act. Otherwise worked out from the clauses around it. */
  here: boolean;
  /** Written in another clause of the sentence (남편이 술만 마시면 저를 때려요): the words for them there. */
  near?: { text: string; start: number; end: number; part: Part };
  /** Who they are among the people of the text. */
  key: string;
  /** Where the words for them stand in the sentence, when they do. */
  span?: { start: number; end: number };
  particle?: string;
  mention?: Mention;
  /** Named by the one who wrote the text when asked who it was, and by no word of the text there. */
  answered?: true;
};
/** ">": the subject did it to the other; "<": the other did it to the subject; "=": the two did it together. */
export type Direction = ">" | "<" | "=";
export type Act = {
  frame: Frame;
  predicate: Predicate;
  subject: Party | null;
  /** What the predicate is about is a thing or an event (휴대폰이 깨졌어요). */
  thing: boolean;
  other: Party | null;
  dir: Direction | null;
  /** How sure the choice of the subject and of the other is, from 0 to 1. */
  sure: { subject: number; other: number };
  /** What sort of act it is, whether it is told as a fact, heard, planned, guessed or supposed, and whether it is denied. */
  /** `harm`: how likely it is harm of either sort, where the label is one of them. */
  kind: { label: ActKind; sure: number; harm?: number };
  telling: { label: Telling; sure: number };
  denied: { is: boolean; sure: number };
  /** Who did it to whom, however the clause puts it (남편이 때렸어요, 남편한테 맞았어요), and how likely that is; null when no two people are likely. */
  edge: { from: Party; to: Party; both: boolean; sure: number } | null;
};

export const ACT_KINDS = ["payment", "violence", "threat", "communication", "family", "work", "other"] as const;
export type ActKind = (typeof ACT_KINDS)[number];
/** 했어요; 했대요; 할 거예요, 하려고; 한 것 같아요; 하면: how an act is told. */
export const TELLINGS = ["fact", "heard", "plan", "maybe", "if"] as const;
export type Telling = (typeof TELLINGS)[number];

/** Someone the text tells of, under the words it last used for them. */
export type Person = { key: string; text: string; speaker: boolean; office: boolean; seen: number; aka: Set<string>; mention?: Mention };
/** What the text has told so far. */
export type Discourse = {
  people: Person[]; subject: string | null; other: string | null; stem: string; clock: number;
  /** Whom the text last named as the subject or the topic of a clause. */
  topic: string | null;
  /** The same, of any clause and before anything is chosen. */
  doing?: string | null;
  /** Who each participant of the clause being read is, as far as the text has told. */
  who: Map<Participant, string>;
  /** Whoever the clauses after the one being read name, with how far off: 1 the next clause, 2 the same sentence, 3 the next. */
  ahead: Array<{ person: Participant; far: number; helps?: boolean }>;
  /** Whether the one who writes may be someone in it where no word says so: not in a record of others that never says 저 or 나. */
  writer: boolean;
  /** How the whole text is told (styleOf), which every clause of it shares. */
  style: string[];
  /** The clauses told so far, the last first: what each says, and who was its subject and its other. */
  past: Array<{ facts: string[]; subject: string | null; other: string | null }>;
  /** Everyone the whole text names. */
  cast: Cast;
  /** What was last told to be lent, to whom and by whom. */
  loan: Loan | null;
  /** Whether each was told of with 시 when a clause last wrote them as who did something: 시아버지가 말씀하셨어요, 시누이가 전화했어요. */
  polite: Map<string, boolean>;
  /** 언니 of 언니가 말려 줬어요, 캡처는 언니가 해 줬어요: whoever has helped, stepped in or told someone to stop, and done no harm. */
  helpers: Set<string>;
  /** 눈치 보다 나가버림, 연차라 없었어요: whoever is no longer there, or was not. */
  gone: Set<string>;
  /** 커피를 사 줬어요, 설명함, 의자로 모심: whoever did something for someone, and no harm so far. */
  kindly: Set<string>;
  /** 저희 아이, 어머니: the first one told of whom the one who writes looks after, to whom most of what is only heard was done. */
  ward?: string | null;
  /** 민원인 황OO 방문, 고객 환불 요구: whom a note began with, until it tells of someone else than those who see to them. */
  came?: string | null;
  /** 전 남자 친구 of 전 남자 친구가 회사 앞에서 기다렸어요: the last one told to do something who neither only stood by nor helped. */
  lead: string | null;
  /** 최유나 of 최유나가 다가왔어요, 최유나가 전화했어요: whoever, since the last harm, has come up to someone, called or talked, and so may be the next. */
  rivals: Set<string>;
  /** 고모부 of 문제는 고모부예요: whom the text said the trouble is with, until it tells of someone else. */
  introduced: string | null;
  /** 하나음 of 하나음은 옆에서 들었어요: whoever was only there, until they do something. */
  onlookers: Set<string>;
  /** Whoever has been told of as doing something, in order, and not as helping. */
  leads: string[];
  /** 방춘배 of 새 주방장으로 방춘배 씨가 왔어요, until someone has done harm. */
  newcomer: string | null;
  /** 기사님 of 은찬이가 기사님이 고함을 질렀다고 말했어요: who, by someone's account, has done harm, and whose account it is. */
  accused: { by: string | null; who: string } | null;
  /** 운영진 of 운영진께 알립니다, 선생님 of 담당 선생님께 드립니다: whom the text is written to, and does nothing in it for that. */
  addressed: Set<string>;
  /** 경찰 of 경찰에 신고했더니, 회사 of 회사로 찾아와서: told of only as where one went or whom one turned to. */
  placed: Set<string>;
  /** 조카 of 조카가 보고 있었어요: whoever the last clause tells of as only there. */
  idle: string | null;
  /** 최민석 of 다음 날 최민석을 만났어요: whomever the one who writes has just met, and when, by the clauses told; and when 경찰 or the like was last called. */
  met: { key: string; at: number } | null;
  called: number | null;
  /** 호진이 of 제가 호진이한테 따졌어요: whom I last took something up with, where it is written. */
  spokenTo: string | null;
  /** 따지 of "왜 그러세요"라고 따졌어요: the last verb, past whatever was said. */
  spoke: string;
  /** Whether the last harm told was of someone the text does not name, with no one else told of since: 누가 제 차를 긁어 놨어요. */
  nobody: boolean;
  /** 꼬집 of 저를 꼬집었어요: the verb of the last harm told. */
  struck: string | null;
  /** 나래 of 나래가 돈을 달래서: whoever asked for something in the last clause, and so is not the one who refuses. */
  asking: string | null;
  /** 점장님 of 점장님이 월급을 안 줬어요: whoever withheld from the one who writes what was due. */
  wronger: string | null;
  /** Whether the last clause is of the one who writes taking something up with someone: 따졌더니, 달라고 했더니. */
  tookUp: boolean;
  /** Whoever was last told to have done someone harm, and to whom. */
  harmer: string | null;
  victim: string | null;
  /** How often each has been told to have done harm, and to have had it done to them. */
  did: Map<string, number>; had: Map<string, number>;
  /** 복순 언니 of 복순 언니와 저를 다른 층으로 갈라놓았어요: whoever something was done to together with the one who writes. */
  fellows: Set<string>;
};
/** Whether the text first names them, after the clause being read, as someone told, written to or helped (언니한테 얘기함). */
function toldAfterwards(key: string, { ahead, cast }: Discourse) {
  const first = ahead.find(({ person }) => (cast.who.get(person) ?? keyOf(person)) === key)?.person;
  return !!first && /^(?:dative|source)$/.test(first.part);
}
/** 보다, 있다, 자다, 모르다: what whoever is only there does. */
const ONLY_THERE = /^(?:계시|서계시|앉아계시|누워계시|보|지켜보|쳐다보|바라보|구경하|있|없|서있|앉아있|누워있|자|모르|몰라보)$/;
/** 말리다, 도와주다, 달래다: what whoever steps in does. */
const HELPS = /^(?:떼어놓|떼어내|진정시키|말리|뜯어말리|도와주|돕|달래|위로하|다독이|치료하|챙기|챙겨주|일으키|닦|감싸|지키|편들|데려다주|주워주|줍|안아주|해주|막아주|신고하|나와주|와주|찾아주|알려주)$/;
/** 하지 말라고, 때리지 말라고, 그만하라고, 놓으라고, 뭐 하는 거냐고, 너무하다고: what one says to stop someone. Not 신고하지 말라고, 말대꾸하지 말라고. */
const TELLS_TO_STOP = /(?:^| )(?:하|때리|싸우|그러|이러|건드리|만지|밀|밀치|욕하|던지|괴롭히|놀리|소리 ?지르|소리 ?치|손 ?대)지(?:는|도|를|들)? ?(?:좀 |그만 )?말(?:시)?(?:라|자)고|(?:^| )(?:그만(?:들)?(?: ?좀)?(?: ?하)?|진정하|참|놓으|놔주|조용히 ?하)(?:시)?(?:라|으라|자)고|(?:심하|너무하|너무 ?하시|지나치)(?:시)?다고|뭐 ?하(?:냐|는 거냐|는 짓이냐)고|왜 그러(?:냐|시냐)고/;
/** 나가라고, 비키라고, 사과하라고: and so it is to whoever did harm. To anyone else it may as well be harm itself. */
const SENDS_OFF = /(?:^| )(?:나가|비키|떨어지|돌아가|사과하)(?:시)?(?:라|으라)고/;
/** 괜찮냐고, 힘내라고, 걱정하지 말라고, 미안하다고: meant well by whoever says it. */
const MEANS_WELL = /(?:미안하|죄송하|안됐|괜찮)(?:다|냐)고|괜찮냐고|힘내라고|걱정하지/;
/** 도와 달라고, 살려 달라고, 아프다고, 싫다고: a cry for help, or that it hurts. */
const CRIES_OUT = /(?:살려|도와|구해) ?(?:달라|주세요|줘)|(?:싫|아프)다고/;
/**
 * 그만하라고 소리쳤어요, 나가라고 했어요: whether what is said keeps harm off someone. It does where someone else has done harm and it is said to
 * them, or to no one named; and so does what I cry out myself. Not 저한테 나가라고 소리쳤어요, with no harm of anyone else's told before it.
 */
function keepsOff({ predicate: { quote }, words, people, nested, out }: Frame, { harmer, cast }: Discourse, subject: string | null): boolean {
  const said = words.join(" ");
  if (quote === undefined) return false;
  if (CRIES_OUT.test(said)) return true;
  const hearer = people.find((p) => !nested.has(p) && !out.has(p) && /^(?:dative|object)$/.test(p.part)), to = hearer ? cast.who.get(hearer) ?? keyOf(hearer) : null;
  if (harmer !== null && harmer !== subject) return (to === null || to === harmer) && (TELLS_TO_STOP.test(said) || SENDS_OFF.test(said));
  return TELLS_TO_STOP.test(said) && subject === ME && harmer !== ME;
}
/** 뭐 하는 짓이야, 누구야, 미쳤어?, 왜 때려, 누가 그랬어?: what whoever comes upon harm calls out at it. */
const REBUKES = /뭐 ?(?:하|야|예요|에요|냐|니|죠|임|인데)|뭡니까|뭔 ?짓|무슨 ?(?:짓|일)|누구(?:야|세요|냐|신|예요)|미쳤|제정신|(?:^| )왜 |(?:^| )어디서 |누가 ?(?:그|이)|(?:^| )(?:놔|비켜|저기요|이봐요?|여보세요|거기)/;
/** 사장님!, 형!, 야!: no more than whoever is called. */
const ONLY_CALLS = /^(?:야|얘|저기|이봐|[가-힣]{1,4} ?(?:님|씨|아|야)?)$/;
/**
 * "너 미쳤어?"라고 소리쳤어요, "사장님!" 하고 소리쳤어요: whether what is called out only takes someone to task, where another has done harm. Not where it is said to
 * the one who writes, or insults or frightens.
 */
function rebukes(tokens: Eojeol[], { predicate: { quote }, people, nested, out }: Frame, { harmer, cast }: Discourse, subject: string | null): boolean {
  if (quote === undefined || harmer === null) return false;
  // 박지훈이 저를 때렸어요. 박지훈이 "왜 쳐다봐?"라고 소리를 질렀어요: by the one who did the harm, it is no rebuke. Not where who it was is left out.
  if (subject === harmer && (people.some((p) => !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part) && (cast.who.get(p) ?? keyOf(p)) === harmer) || /^(?:그러면서|그리고|그러고|이어서|이어|또|그러더니)$/.test(tokens[0].text) || tokens.slice(0, quote).some((t) => /(?:때리|밀치|치|던지|차)(?:면서|며)$/.test(t.text)))) return false;
  // "사장님!" 하고 소리쳤어요: 하고 written apart.
  const shut = tokens[quote].closesQuote ? quote : quote > 0 && tokens[quote - 1].closesQuote ? quote - 1 : -1;
  if (shut < 0) return false;
  let opens = shut;
  while (opens > 0 && !tokens[opens].opensQuote) opens--;
  const said = tokens.slice(opens, shut + 1).map((t) => t.was ?? t.text).join(" ").replace(/[!?.~]*["'”’」』].*$|[!?.~]+$/, ""), hearer = people.find((p) => !nested.has(p) && !out.has(p) && p.part === "dative");
  if (hearer && (cast.who.get(hearer) ?? keyOf(hearer)) !== harmer) return false;
  return !isThreatening(said) && !/너도|니가|네가/.test(said) && (REBUKES.test(said) || (opens === shut && ONLY_CALLS.test(said)));
}
/** 경찰, 보안팀, 관리소장, 구급대원, 담임 선생님: whom one calls for against someone who does harm. */
const COMES_TO_HELP = /(?:경찰|경찰관|형사|순경|112|119|보안|보안팀|보안 ?요원|경비|경비원|경비 ?아저씨|구급대|구급대원|소방관|관리자|관리소|관리소장|관리 ?사무소|선생님|선생|교사|담임|교감|교장|원장|매니저|점장|역무원|청원경찰)(?:님)?$/;
/** 강퇴시키다, 내쫓다, 끌어내다: to be rid of whoever did harm, by someone else. Not 저를 강퇴시켰어요. */
const PUTS_OUT = /^(?:강퇴시키|강퇴하|내쫓|쫓아내|끌어내|내보내|퇴장시키|돌려보내|차단하|격리하|격리시키)$/;
const putsOut = (frame: Frame, { harmer }: Discourse, subject: string | null) => harmer !== null && harmer !== ME && subject !== null && subject !== ME && subject !== harmer && !frame.aside && (PUTS_OUT.test(frame.predicate.form.stem) || PUTS_OUT.test(`${frame.noun ?? ""}${frame.predicate.form.stem}`)) && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:object|dative)$/.test(p.part));
/** 따지다, 묻다, 말리다: what I say to whoever did harm, whether or not it is written whom I said it to. */
/** 월급, 보증금, 외상값: what is owed to someone. */
const DUE = /^(?:월급|급여|임금|수당|알바비|시급|주급|일당|품삯|돈|빌린돈|보증금|전세금|월세|방세|외상값|외상|생활비|양육비|원고료|강의료|과외비|회비|관리비|공과금|수리비|치료비|약값|병원비|대금|잔금|물건값|밥값|점심값|택배비|배송비|퇴직금|이자|원금|합의금|위자료|환불|환불금|계약금|정산금|수고비|사례비|출연료|레슨비|[\d,]+(?:만|천|백)? ?원)$/;
/** 월급을 안 줬어요, 외상값을 안 갚아요; 보증금을 못 받았어요: whether what was due was withheld, and who is told of: the one who withheld it, or the one it was due to. */
const withholds = (frame: Frame, facts: string[]): "gives" | "gets" | null => {
  const { form: { stem } } = frame.predicate;
  if (!(facts.includes("denied") || frame.not) || ![frame.noun, frame.thing, ...frame.objects].some((noun) => noun && DUE.test(noun))) return null;
  return /^(?:주|갚|돌려주|지급하|입금하|송금하|보내|보내주|내|물어내|물어주|정산하|정산해주|돌려보내)$/.test(stem) ? "gives" : /^(?:받|돌려받|받아내)$/.test(stem) ? "gets" : null;
};
/** 따졌더니, 말했더니, 전화하면: what one does about it. */
const TAKES_IT_UP = /^(?:따지|묻|물|물어보|항의하|말하|말씀드리|얘기하|이야기하|꺼내|달라하|요구하|재촉하|독촉하|전화하|연락하|문자하|찾아가)$/;
const takesItUp = (frame: Frame) => TAKES_IT_UP.test(frame.predicate.form.stem) || TAKES_IT_UP.test(formOf(frame.words.at(-1)!)?.stem ?? "") || /(?:^| )(?:달라고|달라는|돌려달라고|갚으라고|내놓으라고|왜 [^ ]+냐고)/.test(frame.words.join(" "));
const TAKEN_UP_WITH = /^(?:따지|묻|물|물어보|항의하|소리치|말리|뭐라하|뭐라고하|그만하라하)$/;
/** 연행되다, 체포되다: of whoever did the harm. 끌려 나가다, 쫓겨나다: and so are these, once someone has been called for. */
const TAKEN_IN = /^(?:연행되|체포되|구속되|입건되|검거되|붙잡혀가|잡혀가)$/, TAKEN_OFF = /^(?:끌려가|끌려나가|끌려나오|끌려|쫓겨나|쫓겨나가|퇴장당하|제압당하|제압되|잡히|붙잡히)$/, LEAVES = /^(?:나가|나오|내리|돌아가|타)$/;
/** 다가오다, 찾아오다, 부르다, 전화하다: what someone does who may go on to do harm themselves. */
const COMES_UP = /^(?:오|다가오|찾아오|들어오|따라오|쫓아오|올라오|내려오|나오|나타나|돌아오|불러내|만나|마주치|전화하|연락하|끼어들|일어나|일어서|붙잡|잡|웃|비웃|화나|취하|마시|시작하|시키|대들|따지|노려보)$/;
/** Whether the subject of a clause helps someone in it: by its verb, or by 주다 after another (나와 줬어요, 닦아 주셨어요). */
const helpsIn = (frame: Frame, discourse: Discourse, subject: string | null) => { const { predicate: { form, quote }, words, not, instead } = frame; return (
  !not && (!!instead || (quote !== undefined && /(?:말|얘기|이야기|설명|증언|알려|일러|귀띔)(?:을|를)? ?(?:해 ?)?(?:줬|주셨|주었|줘서|주셔서|줌$|주심$)/.test(words.slice(1).join(" "))) || (quote === undefined && (HELPS.test(form.stem) || (!/^주$/.test(form.stem) && /(?:^| )(?:줬|주셨|주었|준 ?거|줘서|주셔서|주더라|주시더라|줌$|주심$)/.test(words.slice(1).join(" "))))) || (quote !== undefined && (MEANS_WELL.test(words.join(" ")) || keepsOff(frame, discourse, subject))))); };
/** 사 주다, 데려다주다, 갖다드림, 모심, 설명함: done for someone. Not 욕을 해 주다, which is told as harm. */
const DONE_FOR = /[아어해려여와춰줘켜라러워커져겨녀셔봐내돼써꿔나가쳐펴] ?(?:주[^먹]|주$|줬|줌|준|줘|드리|드림|드렸|드려)|^모[시셨심]|(?:설명|안내|위로|응대|치료|부축|간호|배웅|마중)(?:함|하|했|해|드|$)|도와|챙겨|데려다|가져다|갖다/;
/** 나가 버림, 퇴근했어요, 휴무라, 연차였어요: is not there any more. Not 끌고 나갔어요, 들고 갔어요, which go on. */
const IS_GONE = /^(?:(?:먼저|그냥|바로|집에|밖으로|눈치)? ?(?:나가 ?버[렸림리]|나가[셨심]|나갔|나감|나가버|퇴근|퇴장|귀가|자리를? ?(?:떴|뜨|비[웠우]|피)|가 ?버[렸림]|돌아갔|돌아감|돌아가[셨심]|들어가 ?버)|(?:휴무|연차|휴가|외출|출장|부재|결근|조퇴))/;
/** 괴롭히다, 따돌리다, 훔치다, 망가뜨리다: against someone, though it strikes no one and says nothing. Not 벨을 누르다, 따라오다, 내보내다, 떼어 놓다. */
const AGAINST_THEM = /괴롭|따돌|왕따|스토킹|쫓아다니|미행|훔치|훔쳐|뺏|빼앗|갈취|속이|사기|가로채|험담|뒷담|퍼뜨리|퍼트리|유포|몰카|도촬|감금|가두|못살게|부려먹|망가|부수|깨[^우]|깨$|찢|밟|쏟|엎|자르|쫓아내|내쫓|강퇴|방치|굶기/;
/** Whether what a clause tells was harm that someone did: true by its sort, false where it was none, whatever the verb may be elsewhere, and undefined where the verb tells. */
export function harmTold({ noun, predicate: { form, quote, last } }: Frame, kind: string, way: string, denied: boolean): boolean | undefined {
  // 왜 부쉈냐고 물었어요: only spoken of.
  if (denied || way === "if" || (kind === "communication" && quote !== undefined && quote < last)) return false;
  if (way === "plan" || way === "maybe") return undefined;
  if (kind === "violence" || kind === "threat") return true;
  return kind === "payment" || kind === "work" || AGAINST_THEM.test(`${noun ?? ""}${form.stem}`) ? undefined : false;
}
/** Whether someone has done harm so far. */
const discourseHits = ({ did }: Discourse, key: string) => !!did.get(key);
/** Who of the two did harm, by the verb: 때렸어요 its subject, 맞았어요 and 욕을 들었어요 the other. */
function harmerOf({ predicate: { form }, noun, objects }: Frame, subject: string | null, other: string | null): string | null {
  const does = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  return !does?.includes("h") ? null : form.undergone || (does.includes("hasB") && !does.includes("onlyA")) ? other : does.includes("onlyA") ? subject : null;
}
/** Who a text names, read through once before any clause is weighed: who each word stands for, how many clauses name each, and the one named most. */
export type Cast = { who: Map<Participant, string>; named: Map<string, number>; lead: string | null; form?: Form | null };
/** How many clauses back who was the subject or the other of one still counts, and how many people a clause is weighed of besides those it names. */
const REMEMBERED = 40, WEIGHED = 9;
const emptyDiscourse = (writer = true, style: string[] = []): Discourse => ({ people: [], subject: null, other: null, stem: "", clock: 0, topic: null, who: new Map(), ahead: [], writer, style, past: [], cast: { who: new Map(), named: new Map(), lead: null }, loan: null, wronger: null, tookUp: false, idle: null, met: null, called: null, spokenTo: null, spoke: "", asking: null, nobody: false, struck: null, harmer: null, victim: null, introduced: null, newcomer: null, accused: null, did: new Map(), had: new Map(), fellows: new Set(), polite: new Map(), helpers: new Set(), kindly: new Set(), gone: new Set(), lead: null, leads: [], onlookers: new Set(), rivals: new Set(), addressed: new Set(), placed: new Set() });
/** 옆팀 과장, 큰도련님: words that end in one for someone, or as a name with a post does. */
const meansSomeoneHere = (words: string) => { const last = words.split(" ").at(-1)!; return classOf({ text: last, speaker: false, office: false }) !== "one" || /(?:도련님|아가씨|서방님|사람|애|분|놈|년|여자|남자|학생)$/.test(last) || (/^[가-힣]{3}$/.test(last) && FAMILY.test(last[0])); };
/** 달래서, 달라고 했는데, 사귀자고 해서, 나오라길래: what someone asks for, as they said it. */
const HAS_ASKED = /(?:달래(?:서|요)?|달라길래|달라는데|(?:달라|자|라)고 ?(?:해|하|했|함|한|그[래랬])[가-힣]*|자길래|재서|재요|자해|라길래|래서)[^가-힣]*$/;
/** 못 준다고 했어요, 싫다고 했더니, 거절했어요: and how it is refused. Not 안 주면 온다고. */
const REFUSES = / (?:(?:못|안) ?(?:[가-힣]+ )?[가-힣]+다고|싫다고|됐다고|없다고|바쁘다고|어렵다고|힘들다고|곤란하다고|거절)[가-힣]* /;
/** 누가 그랬는지는 아무도 몰라요, 범인은 아직 못 잡았어요, 누군지 말을 안 해요: that no one knows, or will say, who did it. */
const NO_TELLING_WHO = /(?:누가 ?(?:그랬|그런|했|한|그리했)[가-힣]*|누군지(?:는|도)?|누구인지(?:는|도)?|범인(?:은|이|도)?(?: 누군지(?:는)?)?) ?(?:[가-힣]+ ){0,2}(?:모르|몰라|모름|모른|모릅|모를|알 ?수 ?없|못 ?(?:찾|잡|알)|안 ?(?:잡|말|알)|말을? ?안|말해 ?주지|알지 못)/;
/**
 * 아이 안경을 밟아서 부러뜨렸대요. 누가 그랬는지는 말을 안 해요: the last harm told before it, where no one is written to have done it, is of someone the text does not
 * name (all of the 9 marked so). 한별이 안경을 밟았대요 is of 한별's glasses, then.
 */
function leaveUnknown(text: Told[]) {
  text.forEach(({ tokens }, s) => {
    const said = tokens.map((t) => t.text).join(" "), hit = NO_TELLING_WHO.exec(said);
    if (!hit) return;
    const upTo = said.slice(0, hit.index).split(" ").length - 1;
    for (let k = s; k >= Math.max(0, s - 6); k--) {
      const harms = inTurn(text[k].frames).filter((frame) => !(k === s && frame.predicate.first >= upTo) && frame.predicate.quote === undefined && !frame.predicate.form.undergone && !frame.not && harmerOf(frame, "A", "B") === "A");
      if (!harms.length) continue;
      const does = (frame: Frame) => frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part));
      // 제가 문을 걷어찼어요: unless one of them says who did it.
      if (harms.some((frame) => does(frame).some((p) => !p.ifTheirs && !p.mayOwn))) return;
      for (const frame of harms) { for (const p of does(frame)) { p.part = "genitive"; delete p.ifTheirs; delete p.mayOwn; } frame.unknownDoer = true; }
      return;
    }
  });
}
/** 팀장이 서류를 던졌어요. 아니 팀장이 아니라 과장이요, 오 과장: who it was after all, put right by the one who tells it. */
function settleCorrections(text: Told[]) {
  text.forEach(({ tokens }, s) => {
    // 팀장이 나보고 도둑이래. 아 그 팀장 말고 옆팀 과장; 도련님이 왔어. 작은도련님 말고 큰도련님: another one than was named, or which of the two.
    const but = tokens.findIndex((t, k) => k > 0 && k <= 5 && t.text === "말고" && !tokens[k - 1].josa);
    if (s > 0 && but > 0 && but + 1 < tokens.length && tokens.length - but <= 7 && !text[s].frames.some((f) => harmerOf(f, "A", "B"))) {
      // 그 팀장 말고 옆팀 엄 차장ㅋㅋ 헷갈렸네: up to the word that says who.
      const upTo = tokens.findIndex((t, k) => k > but && k <= but + 3 && meansSomeoneHere(t.text.replace(/[^가-힣]+$/, "").replace(/(?:이요|요|이에요|예요|이야|야|임)$/, "")));
      const wrong = tokens[but - 1].stem, right = tokens.slice(but + 1, upTo < 0 ? undefined : upTo + 1).map((t) => t.text).join(" ").replace(/[^가-힣]+$/, "").replace(/(?:이요|요|이에요|예요|이었어요|였어요|입니다|이었습니다|이야|야|임|이|가|은|는)?[.!]*$/, "");
      if (right && right !== wrong && meansSomeoneHere(right)) for (const told of [text[s - 1], text[s - 2]]) for (const frame of told?.frames ?? []) for (const p of frame.people) {
        const last = p.text.split(" ").at(-1)!;
        if (p.speaker || !(p.text === wrong || last === wrong || (wrong.endsWith(last) && right.endsWith(last))) || !/^(?:subject|topic|loose|dative|source)$/.test(p.part)) continue;
        Object.assign(p, { text: right, mention: undefined, aka: [], same: undefined });
        return;
      }
    }
    const not = tokens.findIndex((t, k) => k > 0 && k <= 4 && /^아니(?:라|고)$/.test(t.text) && /^[이가]$/.test(tokens[k - 1].josa)), said = tokens[not + 1];
    if (s === 0 || not < 0 || !said || !/^(?:아니|아|어|아뇨|잠깐|참)$/.test(tokens[0].text)) return;
    const wrong = tokens[not - 1].stem, right = /^(.+?)(?:이요|요|이에요|예요|이었어요|였어요|입니다|이었습니다)?$/.exec(said.text)?.[1].replace(/이$/, (last) => (said.josa === "이" ? "" : last)) ?? said.stem;
    if (!right || right === wrong || text[s].frames.some((f) => harmerOf(f, "A", "B"))) return;
    // 오 과장: the name that follows says it more fully.
    const fuller = tokens.slice(not + 2).findIndex((t) => t.text.replace(/(?:이요|요|이에요|예요|입니다)$/, "") === right), name = fuller > 0 ? `${tokens[not + 1 + fuller].text} ${right}` : right;
    for (const told of [text[s - 1], text[s - 2]]) for (const frame of told?.frames ?? []) for (const p of frame.people) {
      if (p.speaker || !(p.text === wrong || p.text.split(" ").at(-1) === wrong) || !/^(?:subject|topic|loose|dative|source)$/.test(p.part)) continue;
      Object.assign(p, { text: name, mention: undefined, aka: [], same: undefined });
      return;
    }
  });
}
/** 고함쳤어. 우리 엄마한테; 컵을 던졌어요. 고모부가요: to whom, or who, said after the sentence it is of. */
function settleAfterthoughts(text: Told[]) {
  text.forEach(({ tokens, people }, s) => {
    if (!tokens.length) return;
    // 엄시후 말고 반채원이: and not the one it was not.
    const meant = people?.filter((p) => !/^(?:말고|아니라|아니고)$/.test(tokens[p.at + 1]?.text ?? ""));
    const last = s > 0 ? inTurn(text[s - 1].frames).at(-1) : undefined, one = meant?.at(-1), more = (meant?.length ?? 0) > 1 && !meant!.every((p) => p === one || areTogether(p, one)), instead = (people?.length ?? 0) > (meant?.length ?? 0);
    // 상대는 최유나, 피해자는 최유나예요: whom the sentence before leaves out.
    const names = /^(?:상대|상대방|대상|피해자|피해자분)$/.test(tokens[0].stem) && /^[은는]$/.test(tokens[0].josa);
    if (!one || !last || last.aside) return;
    if (names && !one.speaker && one.at === tokens.length - 1) {
      if ((harmerOf(last, "A", null) || last.words.some((word) => SAID_IN_HARM.test(word)) || /^(?:소리|고함)$/.test(last.noun ?? "")) && !last.people.some((p) => !last.nested.has(p) && !last.out.has(p) && /^(?:dative|object|genitive|source)$/.test(p.part))) last.again ??= one;
      return;
    }
    if (more || one.at !== tokens.length - 1 || (!instead && !/^(?:dative|object)$/.test(one.part) && (tokens.length > one.at - one.from + 2 || (tokens.length > one.at - one.from + 1 && !/^(?:그것도|바로|글쎄|또)$/.test(tokens[0].text))))) return;
    const own = last.people.filter((p) => !last.nested.has(p) && !last.out.has(p)), harms = !!harmerOf(last, "A", null) || last.words.some((word) => SAID_IN_HARM.test(word)) || /^(?:소리|고함)$/.test(last.noun ?? "");
    if (!harms) return;
    if (/^(?:dative|object)$/.test(one.part) && !own.some((p) => /^(?:dative|object|genitive|source)$/.test(p.part))) last.again ??= one;
    else if (one.part === "subject" && !one.office && !own.some((p) => /^(?:subject|topic|loose)$/.test(p.part))) last.later ??= one;
  });
}
/** 둘, 두 사람: the last two told of together. */
const TWO = /^(?:(?:그|이) ?)?(?:둘|두 ?(?:사람|분|명|학생|친구|아이|애))(?: 다)?$/;
/** 병태랑 우식이는 똑같다. 둘이 같이 나를 놀렸다; 강이든, 오태율 둘이서 필통을 던짐: each of the two who were named together. */
function settlePairs(text: Told[]) {
  let pair: [Participant, Participant] | null = null;
  const pairIn = (people: Participant[]): [Participant, Participant] | null => {
    const free = people.filter((p) => !p.speaker && !p.office && !TWO.test(p.text)), one = free.filter((p) => p.beside && free.includes(p.beside) && !p.either).at(-1);
    return one && free.filter((p) => areTogether(p, one)).length === 2 ? [one, one.beside!] : null;
  };
  /** 꽃집 사장님이 분식집 사장님에게 욕을 했어요. 두 분이 서로: the one who did it and the one it was done to. */
  const against = (frame: Frame): [Participant, Participant] | null => {
    const free = frame.people.filter((p) => !p.speaker && !p.office && !p.onlyOf && !frame.nested.has(p) && !frame.out.has(p)), by = free.find((p) => /^(?:subject|topic)$/.test(p.part)), to = free.find((p) => p !== by && /^(?:dative|object|comitative|genitive)$/.test(p.part));
    return by && to && free.length === 2 && (harmerOf(frame, "A", "B") || frame.words.some((word) => SAID_IN_HARM.test(word))) ? [by, to] : null;
  };
  for (const { frames, tokens } of text) for (const frame of inTurn(frames)) {
    const two = frame.people.find((p) => TWO.test(p.text) && !p.same && !frame.nested.has(p) && !frame.out.has(p)), near = two && (pairIn(frame.people.filter((p) => p.at < two.from)) ?? pair);
    if (two && near) {
      two.same = near[0];
      frame.people.push({ ...two, same: near[1], beside: two });
      // 두 분이 서로 고소하겠다고 해서: each of them the other.
      if (tokens.slice(two.at + 1, frame.predicate.first).some((t) => /^서로(?:가|를|한테|에게)?$/.test(t.text)) && !/(?:라고|으라고|자고)$/.test(tokens[frame.predicate.quote ?? 0].text)) frame.each = true;
      // 강이든, 오태율 둘이서: named right before, and counted.
      for (const p of near) if (frame.people.includes(p)) frame.out.add(p);
    }
    pair = pairIn(frame.people) ?? against(frame) ?? pair;
  }
}
/** A text about to be read, of which nothing has been told yet. */
export function freshDiscourse(text: Told[], own = true): Discourse {
  settleSelf(text);
  settleCorrections(text);
  leaveUnknown(text);
  settleAfterthoughts(text);
  settlePairs(text);
  text.forEach(({ frames }, s) => s > 0 && stepsInBefore(inTurn(text[s - 1].frames).at(-1), inTurn(frames)[0]));
  // 내가 잘못했어요. 화가 나서 영감 등을 떠밀었어요: what one owns up to is told right after.
  text.forEach(({ frames }, s) => {
    const sorry = s > 0 && text[s - 1].frames.some((f) => /^(?:잘못하|후회하|반성하|미안하|죄송하)$/.test(f.predicate.form.stem) && !(f.predicate.quote !== undefined && /^(?:미안하|죄송하)$/.test(f.predicate.form.stem)) && !f.not && f.people.some((p) => p.speaker && !f.nested.has(p) && /^(?:subject|topic|loose)$/.test(p.part))) ||
      // 나 솔직히 잘못한 거 있음: by a word that describes it.
      (s > 0 && text[s - 1].tokens.some((t, k, all) => /^잘못(?:한|했던)$/.test(t.text) && /^(?:거|게|것|건|일|점|부분)/.test(all[k + 1]?.text ?? "")) && text[s - 1].frames.some((f) => f.people.some((p) => p.speaker && /^(?:subject|topic|loose)$/.test(p.part))) && !text[s - 1].frames.some((f) => f.people.some((p) => !p.speaker)));
    if (sorry) for (const frame of inTurn(frames)) { if (frame.people.some((p) => !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) break; frame.roused = true; }
  });
  const discourse = emptyDiscourse(namesWriter(text, own), styleOf(text));
  discourse.cast = castOf(text);
  discourse.ward = wardOf(text, discourse.cast);
  // 딸이 "유나가 내 공책 찢었어. 그래서 나도 밀었어"라고 했어요: whoever says so did it to whoever did it to them.
  text.forEach(({ frames }, s) => frames.forEach((frame) => {
    const self = frame.people.find((p) => p.saysSo && p.particle === "도" && p.part !== "object"), first = s > 0 && self && !frame.again && harmerOf(frame, "A", null) ? text[s - 1].frames.find((f) => f.teller && harmerOf(f, "A", null) && f.predicate.form.stem) : undefined;
    const did = first?.people.find((p) => !p.saysSo && !p.speaker && !first.nested.has(p) && /^(?:subject|topic)$/.test(p.part));
    if (did) frame.again = did;
  }));
  // 팔을 꺾었대요, 컵을 던지고 욕했답니다: told as others have it.
  for (const { tokens, frames } of text) {
    const main = inTurn(frames), closing = main.at(-1);
    if (closing && !closing.passesOn && tellsBy(tokens, closing.predicate) === "said") for (const frame of main) if (!frame.aside) frame.retold = true;
  }
  const { form } = discourse.cast;
  if (form) {
    discourse.people.push(...form.people);
    if (form.lead) { discourse.leads.push(form.lead); discourse.lead = form.lead; }
    if (form.sufferer) discourse.victim = discourse.cast.who.get(form.sufferer) ?? keyOf(form.sufferer);
    for (const key of form.seers) discourse.onlookers.add(key);
    // 피해자: 제 딸 … 머리가 나쁘다고 소리를 질렀습니다: at whoever the form says it was done to, unless the clause says whom.
    if (form.sufferer) for (const { frames } of text) for (const frame of frames) if (!frame.again && (harmerOf(frame, "A", null) || frame.menaces || (frame.predicate.quote !== undefined && !frame.passesOn && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part) && (discourse.cast.who.get(p) ?? keyOf(p)) !== form.accused))) && !frame.people.some((p) => !frame.out.has(p) && (p.speaker || (!frame.nested.has(p) && /^(?:object|dative|genitive|source|loose)$/.test(p.part))))) frame.again = form.sufferer;
  }
  // 동호회 운영진께 알립니다, 학생부장 선생님께 말씀드립니다: by the first sentences.
  for (const { frames } of text.slice(0, 2)) for (const frame of inTurn(frames)) {
    if (!/^(?:알리|말씀드리|드리|문의드리|문의하|보고드리|보고하|요청드리|요청하|부탁드리|건의드리|신고드리|여쭙|여쭈|전하|전해드리|올리)$/.test(frame.predicate.form.stem) || !/(?:니다|습니다|려고요|싶습니다|글입니다)[^가-힣]*$/.test(frame.words.join(" ")) && frame.aside !== "whose") continue;
    if (frame.people.some((p) => !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) continue;
    for (const p of frame.people) if (!p.speaker && /^(?:께|에|에게|한테)$/.test(p.particle)) discourse.addressed.add(discourse.cast.who.get(p) ?? keyOf(p));
  }
  return discourse;
}
export const ME = "나";
/** 7번 손님 of 7번 테이블 손님, and either without its spaces or its title. */
const bare = (text: string) => text.replace(/^(\d{1,3}번) ?(?:테이블|좌석|자리) ?/, "$1").replace(/\s+/g, "").replace(/(?:님|씨|분)$/, "") || text;
export const keyOf = (p: { text: string; speaker: boolean }) => (p.speaker ? ME : bare(p.text));

// ---- who a word stands for ----------------------------------------------------------------------------------------

const SEVERAL = /(?:들|네|무리|패거리|일행)$/;
/** 그 사람, 그분, 그놈: a noun that says no more than that it is someone. */
const ANYONE = /^(?:사람|사람들|분|분들|애|애들|아이|아이들|놈|놈들|녀석|녀석들|인간|새끼|자식|양반|자|남자|여자|친구|이|년|)$/;
/** 김도윤, 채율: by name, not by what they are. */
const isNamed = ({ mention }: { mention?: Mention }) => mention?.kind === "person" && !mention.ambiguous;
/** 이 과장, 김 대리: a surname before a post. */
const SURNAMED = new RegExp(`^(?:${FAMILY.source.slice(4, -2)}) (?:${RANK.source.slice(4)}`);
/** 다른, 새, 예전, 옆집: before a word for someone who is not whom the word alone was said of. */
const ANOTHER = /^(?:그 |이 |저 )?(?:또 |다른|딴|새 |새로 |예전|옛|이전|전 |전에 |현 |구 |첫 ?번째|두 ?번째|세 ?번째|네 ?번째|첫째|둘째|셋째|넷째|막내|어떤|어느|웬|모르는|낯선|처음 |옆|앞|뒷|윗|아랫|아래|위층|건너편|이웃|집 |방 |동 |층 |반 |자기|본인|헤어진|이혼한|돌아가신|큰|작은)/;
/** 엄마, 남편, 딸: alone, the one of whoever writes; and 언니, 형, whom others are called too. */
const ONES_OWN = /^(?:엄마|아빠|어머니|아버지|어머|아버|부모|남편|아내|와이프|신랑|집사람|애인|남친|여친|남자친구|여자친구|아들|딸|며느리|사위|시어머니|시아버지|시부모|장모|장인|장인어른)$/;
const ALSO_CALLED = /^(?:언니|오빠|형|누나|동생|남동생|여동생|할머니|할아버지|이모|고모|삼촌|사촌|조카)$/;
/** 우리 엄마, 친정 아빠, 예비 신랑, 애 아빠, 학생 어머니: words that leave the one after them who the word alone means. */
const STILL_OURS = /^(?:우리|저희|제|내|울|친|큰|작은|첫째|둘째|셋째|막내|친정|시댁|예비|재혼한|우리집|애|아이|애들|아이들|아기|학생|원생|환자)$/;
/** 친구, 남편, 걔: who has kin of their own, and is not called 언니 by it as 사장 언니 is. */
const HAS_KIN = /^(?:친구|남친|여친|남자친구|여자친구|남편|아내|와이프|신랑|애인|짝꿍|상대|상대방|가해자|피해자|고소인|피고소인|걔|쟤|얘|자기|본인|엄마|아빠|언니|오빠|형|누나|동생|집|다른|사장님|팀장님|부장님|과장님|선생님|교수님|상사)$/;
/** 친구 엄마, 언니 남편, 그 집 아들: whether whoever is told of so is someone else's, whom 엄마, 남편 or 아들 alone does not mean. */
function isAnothers(text: string): boolean {
  const words = text.split(" "), kin = bare(words.at(-1)!), whose = words.slice(0, -1);
  if (!whose.length) return false;
  const last = whose.at(-1)!;
  if (ONES_OWN.test(kin)) return !whose.every((word) => STILL_OURS.test(word));
  return ALSO_CALLED.test(kin) && (/[가-힣]의$/.test(last) || HAS_KIN.test(last));
}
/** The person of the text a participant is, `others` being taken: the same word, its other name, the one 걔 or 그 사람 points at, or null for someone new. */
function known(p: Participant, discourse: Discourse, others: string[]): string | null {
  const word = bare(p.text);
  const people = discourse.people.filter((k) => !k.speaker).sort((a, b) => b.seen - a.seen);
  // 시누이 남편 강석우 씨가 와서 남편을 때렸어요: another 남편, for no one does it to themselves.
  const same = people.find((k) => k.key === word || (k.aka.has(word) && !others.includes(k.key)));
  if (same) return same.key;
  const last = (k: Person) => bare(k.text.split(" ").at(-1)!);
  if (p.points !== undefined) {
    const free = people.filter((k) => !others.includes(k.key));
    // 이 법원은, 그 회사가: an office is no person told of before.
    if (p.office) return free.find((k) => k.office && (last(k) === bare(p.points!) || last(k).endsWith(bare(p.points!))))?.key ?? null;
    const crowd = SEVERAL.test(p.text) && !/^(?:자기네|자기들)$/.test(p.text);
    const noun = bare(p.points);
    if (noun && !ANYONE.test(p.points) && !ANYONE.test(noun)) {
      // 이 과장: by a surname, unless whoever was called 과장 before was called so by none.
      const surnamed = SURNAMED.test(p.text);
      // 그 아주머니, 그 학생: the last one called so, or one the word may stand for.
      const called = free.find((k) => (last(k) === noun || last(k).endsWith(noun) || k.aka.has(noun)) && !(surnamed && (SURNAMED.test(k.text) || isNamed(k))));
      if (called || surnamed) return called?.key ?? null;
      const kind = classOf({ text: noun, speaker: false, office: false });
      return (free.find((k) => classOf(k) === kind) ?? (free.filter((k) => !k.office).length === 1 ? free.filter((k) => !k.office)[0] : undefined))?.key ?? null;
    }
    const fit = free.filter((k) => !k.office && SEVERAL.test(k.text) === crowd);
    return (fit.find((k) => k.key === discourse.subject) ?? fit.find((k) => k.key === discourse.topic) ?? fit[0] ?? free.find((k) => !k.office))?.key ?? null;
  }
  // 둘째 오빠 … 오빠에게, 옆집 아저씨 … 아저씨가: the word alone, of the last one told of by more. Not 친구 엄마 … 엄마.
  // 김도훈 … 도훈이가: nor 새아빠 … 아빠, 전남친 … 남친, 부팀장 … 팀장, which only end alike.
  const own = discourse.style.some((s) => /^d:me/.test(s));
  const shorter = people.find((k) => (k.text.includes(" ") && last(k) === word && !(own && isAnothers(k.text))) || (isNamed(k) && classOf(p) !== "kin" && k.key.length === 3 && word.length === 2 && k.key.endsWith(word)));
  if (shorter) return shorter.key;
  // 도훈이가 … 김도훈은: and the longer.
  if (isNamed(p) && word.length === 3) { const longer = people.find((k) => k.key.length === 2 && word.endsWith(k.key) && isNamed(k)); if (longer) return longer.key; }
  // 애들이 … 같은 반 애들이: told of with more of who they are. Not 다른 애들이, who are not those.
  if (p.text.includes(" ") && !isNamed(p) && !ANOTHER.test(p.text) && !isAnothers(p.text) && !SURNAMED.test(p.text)) { const noun = bare(p.text.split(" ").at(-1)!), before = people.find((k) => k.key === noun && k.office === p.office); if (before) return before.key; }
  return null;
}
/** 과장님은 본인이 직접, 남편은 자기가 안 그랬대요: whom the clause tells of before 본인 or 자기. */
function holderOf(p: Participant, frame: Frame, discourse: Discourse) {
  if (p.points !== "" || !/^(?:본인|자기|자기네|자기들)$/.test(p.text)) return undefined;
  const holder = frame.people.filter((o) => o.at < p.at && !o.speaker && o.points === undefined && /^(?:topic|subject)$/.test(o.part)).at(-1);
  return holder && discourse.who.get(holder);
}
/**
 * 본인: whoever writes, where a formal letter never says 저 (본인은 귀하 소유 건물의 임차인입니다) or says 본인 before it tells of
 * anyone else; and everywhere else whoever was just told of (본인은 아니래요, 팀장님이 제 기획안을 본인 이름으로 올렸어요).
 */
function settleSelf(text: Told[]) {
  const people = [...new Set(text.flatMap(({ frames }) => frames.flatMap((frame) => frame.people)))], selves = people.filter((p) => SELF.test(p.text));
  if (!selves.length) return;
  const others = people.filter((p) => !SELF.test(p.text)), first = people.find((p) => SELF.test(p.text) || !p.speaker);
  const writes = /^ds:(?:da|nida|ham)$/.test(styleOf(text)[1]) && (!others.some((p) => p.speaker) || SELF.test(first!.text));
  for (const p of selves) { p.speaker = writes; if (writes) delete p.points; else p.points = ""; }
}
/** 내가 of 제가 거절하자 "내가 다 알아"라고 하셨어요: whoever says so, of whom the text has told nothing. */
const isNoOneYet = (p: Participant, key: string) => !!p.saysSo && !p.same && key === bare(p.text);
/** Finds out who each participant of a clause is, before anything is chosen among them. */
function identify(frame: Frame, discourse: Discourse) {
  const named: string[] = [];
  discourse.who = new Map();
  for (const p of [...frame.people].sort((a, b) => Number(a.points !== undefined) - Number(b.points !== undefined))) {
    // 관리인이 달려와서 그 사람을 말렸어요: nor does 그 사람 point at whoever did both.
    const undergoes_ = /^(?:object|dative|source)$/.test(p.part), taken = frame.goesOn && discourse.subject && p.points !== undefined && !/^(?:subject|topic|loose)$/.test(p.part) ? [...named, discourse.subject] : undergoes_ && frame.from > 0 && discourse.doing && !frame.people.some((o) => !frame.nested.has(o) && !frame.out.has(o) && /^(?:subject|topic)$/.test(o.part)) ? [...named, discourse.doing] : named;
    const key = p.speaker || p.same?.speaker ? ME : holderOf(p, frame, discourse) ?? known(p.same ?? p, discourse, taken) ?? keyOf(p.same ?? p);
    discourse.who.set(p, key);
    if (isNoOneYet(p, key)) { frame.out.add(p); continue; }
    if (!p.speaker) named.push(key);
  }
  const one = frame.names, does = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part)).pop();
  if (one) discourse.who.set(one, one.speaker ? ME : known(one, discourse, []) ?? keyOf(one));
  if (does) discourse.doing = whoIs(does, discourse);
}
const whoIs = (p: Participant, discourse: Discourse) => discourse.who.get(p) ?? keyOf(p);
function castOf(text: Told[]): Cast {
  const discourse = emptyDiscourse(true, styleOf(text)), who: Cast["who"] = new Map(), named = new Map<string, number>(), offices = new Set<string>(), form = whoTheFormNames(text, discourse, who);
  for (const { frames } of text) for (const frame of inTurn(frames)) {
    identify(frame, discourse);
    for (const [p, key] of discourse.who) who.set(p, key);
    advance(discourse, frame, [], null, null);
    for (const key of new Set(frame.people.filter((p) => !p.speaker).map((p) => whoIs(p, discourse)))) named.set(key, (named.get(key) ?? 0) + 1);
    for (const p of frame.people) if (p.office) offices.add(whoIs(p, discourse));
  }
  let lead: string | null = null;
  for (const [key, count] of named) if (!offices.has(key) && (lead === null || count > named.get(lead)!)) lead = key;
  return { who, named, lead, form };
}
/** 아이, 둘째, 시어머니, 할아버지: whom one looks after, and writes for. */
const LOOKED_AFTER = /^(?:(?:큰|작은)?(?:애|아이|아들|딸)|아들내미|딸내미|딸아이|아들아이|첫째|둘째|셋째|넷째|막내|손자|손녀|손주|외손자|외손녀|조카|시?어머니|시?아버지|시?어머님|시?아버님|친정어머니|친정엄마|엄마|아빠|외?할머니|외?할아버지|장모님?|장인어른?|내담자|피해학생)$/;
function wardOf(text: Told[], cast: Cast): string | null {
  for (const { frames, people } of text) {
    const all = [...new Set([...frames.flatMap((frame) => frame.people), ...(people ?? [])])].sort((a, b) => a.at - b.at), one = all.find((p) => !p.speaker && !p.office && LOOKED_AFTER.test(p.text.split(" ").at(-1)!));
    if (one) return cast.who.get(one) ?? keyOf(one);
  }
  return null;
}
/** 부장 of 최유나 부장, 상사 of 직장 상사: the words someone may be called by. */
const callings = (p: Participant) => [p.text.split(" ").at(-1)!, ...(p.aka ?? [])].map(bare);
/**
 * Who the lines of a form name, before a word of what happened is read, with everyone in them put among the people of the text. 직장 상사의 폭언, where
 * the form names 최유나 부장 and a colleague, is the doing of 최유나.
 */
function whoTheFormNames(text: Told[], discourse: Discourse, who: Cast["who"]): Form | null {
  const lines = text.flatMap(({ form }) => form ?? []);
  if (!lines.length) return null;
  const enter = (p: Participant, ...aka: string[]) => {
    const key = p.speaker ? ME : known(p, discourse, []) ?? keyOf(p), before = discourse.people.find((k) => k.key === key);
    who.set(p, key);
    if (key === ME) return key;
    const words = [bare(p.text), ...(p.aka ?? []).map(bare), ...aka];
    if (before) for (const word of words) before.aka.add(word); else discourse.people.push({ key, text: p.text, speaker: false, office: p.office, seen: 0, aka: new Set(words), mention: p.mention });
    return key;
  };
  const of = (role: FormRole) => lines.filter((line) => line.role === role).flatMap((line) => line.people), one = <T,>(list: T[]) => (list.length === 1 ? list[0] : null);
  const doers = of("doer"), bore = of("sufferer"), listed = of("people"), matter = of("matter").find((p) => !p.speaker);
  const did = [...new Set(doers.map((p) => enter(p)).filter((key) => key !== ME))], hurt = [...new Set(bore.map((p) => enter(p)))], all = [...new Set(listed.map((p) => enter(p)))].filter((key) => key !== ME && !hurt.includes(key));
  const seers = [...new Set(of("seer").map((p) => enter(p)).filter((key) => key !== ME))];
  let accused = one(did);
  // 가해자: 모름, 가해자: 김 대리, 김 과장: of no one, or of either.
  if (!accused && !lines.some((line) => line.role === "doer") && matter) {
    const free = listed.filter((p) => !p.speaker && !hurt.includes(who.get(p)!)), words = callings(matter), kind = (p: Participant) => callings(p).map((word) => classOf({ text: word, speaker: false, office: false }));
    const same = free.filter((p) => callings(p).some((word) => words.includes(word))), alike = free.filter((p) => kind(p).some((k) => k !== "one" && k !== "name" && kind(matter).includes(k)));
    const it = one(same) ?? one(alike) ?? (alike.includes(free[0]) ? free[0] : null) ?? (free.length === 1 ? free[0] : null) ?? (free.length ? null : matter);
    if (it) accused = enter(it);
  }
  if (accused) for (const p of discourse.people) if (p.key === accused) for (const word of ["가해자", "상대방", "상대", ...(matter && !all.some((key) => key !== accused && key === bare(matter.text)) ? [bare(matter.text)] : [])]) p.aka.add(word);
  const sufferer = bore.length && hurt.length === 1 && hurt[0] !== ME ? bore[0] : null;
  if (sufferer) discourse.people.find((p) => p.key === hurt[0])?.aka.add("피해자");
  return { accused, sufferer, lead: accused ?? all[0] ?? null, seers, people: discourse.people.map((p) => ({ ...p, aka: new Set(p.aka) })) };
}

// ---- what is known of a clause ------------------------------------------------------------------------------------

const ENDINGS: Array<[string, RegExp]> = [
  ["asks", /(?:주세요|주십시오|줘요?|바랍니다|부탁드려요|부탁드립니다|달라고)$/],
  ["want", /싶(?:어요?|습니다|은데요?|다|음|네요?|지만|은|어서)$/],
  ["will", /(?:[가-힣]게요?|려고요?|려구요?|겠어요?|겠습니다|래요?|을게요?|까요?|려고\s?합니다|예정이에요|예정입니다)$/],
  ["said", /(?:[다라자냐]대요?|대요|래요|재요|냬요|답니다|랍니다|다던데요?|다네요?|[가-힣]대)$/],
  ["saw", /(?:더라고요?|더라구요?|더라|던데요?|더군요?|더라니까요?|더니)$/],
  ["seems", /(?:같아요?|같습니다|봐요?|듯해요?|듯|모양이에요?)$/],
  ["notes", /(?:네요?|군요?|구나)$/],
  ["asked", /(?:나요|가요|까|니|냐|습니까)$/],
];
const PAST_OR_WILL = new RegExp(`[${PAST}겠]`);
/** What the last word of a predicate says of how it is told. */
export function endingOf(word: string) {
  // 할게요, 갈게요: before 게, ㄹ. 찾을래요 asks or wills, and 온대요 tells on.
  for (const [name, pattern] of ENDINGS) if (pattern.test(word)) return name;
  return PAST_OR_WILL.test(word.slice(-4)) ? "past" : "told";
}
/**
 * What a clause ends in, close enough to tell how it goes on: 했더니 (I did, and saw) from 하더니 (they did, and then), 하길래,
 * 하니까, 하자, 하다가, 하면서, 하려고. The tense before it is told apart, since 았더니 and 더니 are said of different people.
 */
const TAILS = [
  "자마자", "더니만", "더니", "길래", "기에", "으니까", "니까", "으니", "니", "는데도", "은데도", "는데", "은데", "던데", "ㄴ데", "데", "다가도", "다가", "면서도", "으면서", "면서", "려고", "러", "지만", "으면", "면", "거든", "도록", "게", "어도", "아도", "여도", "해도", "도",
  "고서는", "고서", "고는", "고도", "고", "어서", "아서", "해서", "여서", "서", "자", "든지", "든", "느라", "느라고", "므로", "으며", "며", "거나", "나", "던", "는", "ㄴ지", "지",
  "대요", "래요", "냬요", "재요", "대", "래", "더라고요", "더라고", "더라구요", "더라", "거든요", "잖아요", "네요", "네", "나요", "까요", "을까", "까", "어요", "아요", "해요", "에요", "예요", "습니다", "입니다", "음", "함", "됨", "임", "다", "어", "아", "해", "지요", "죠",
].sort((a, b) => b.length - a.length);
export function tailOf(word: string): string {
  const said = word.replace(/[ㅋㅎㅠㅜ~.!?]+$/, "");
  const tail = TAILS.find((t) => said.endsWith(t) && said.length > t.length) ?? "";
  const before = said.slice(0, said.length - tail.length).slice(-1);
  const tense = /^(?:니|니까|으니|더니|더니만|는데|데|지만|거든|거든요|다|다가|다가도|던|어요|어|습니다|음|고|네요|네|는데도|더라고요|더라고|더라구요|더라|던데|죠|지요|면|으면|나요|잖아요)$/.test(tail) && before && finalOf(before) === "ㅆ" ? "았" : "";
  return tense + tail;
}
/** 그랬더니, 그래서, 그러자: a sentence that goes on from the one before it as a clause ending would. */
const JOINTS: Array<[string, RegExp]> = [
  ["았더니", /^그랬더니/], ["더니", /^그러더니/], ["자", /^그러자/], ["면서", /^그러면서/], ["니까", /^(?:그러니까|그니까|그러니)/], ["아서", /^(?:그래서|그래가지고|그래갖고|이래서|저래서|따라서)/],
  ["는데", /^(?:그런데|근데|근대)$/], ["는데도", /^(?:그런데도|그래도)/], ["다가", /^(?:그러다|이러다)/], ["고", /^(?:그러고|그리고|그리구|또한|게다가)/], ["지만", /^(?:하지만|그러나|그렇지만|그치만)/], ["면", /^(?:그러면|그럼)/],
];
/** 마시고, 모시고, 적셨어요, 눈부신: 시 of the verb itself, and no honour. */
const OWN_SI = /(마|모|적|부|쑤|다)(?:시|셔|셨|신|실|심|십)(?!시|셨|셔|세|십|신|심)/g;
/** 오심, 던지심, 고함치심: honour at the end of a note. Not 의심, 결심, 진심. */
const HONOURED_NOTE = /(?:하|치|지|가|오|보|주|계|우|이|기|리|으|키|르|내|나|드|되|서|타|차|쓰|끄|누|두|추|꾸|구|부|자|사|피|펴|켜)심[^가-힣]*(?: |$)/;
const honoured = (said: string) => { const bare = said.replace(OWN_SI, "$1"); return HONORIFIC.test(`${bare} `) || HONOURED_NOTE.test(bare); };
const HONORIFIC = /(?:시고|시는|시던|시면|시니|시길|시더|시네|시죠|시지|신다|신대|셔서|셨|세요|십니|실\s|신\s|시잖|시거든)/;
const QUOTE_KIND = /([다라자냐대래재달])(?:라)?고(?:는|도|만)?$/;

const flags: Array<[string, RegExp]> = [
  // 때려 줬어요, 빌려줬어요, 말해 줬어요: done for someone.
  ["for", /[려해여와어아켜쳐춰] ?(?:주|줘|줬|준|줄|드리|드려|드렸)/],
  // 빌려 갔어요, 뺏어 갔어요, 가져갔어요.
  ["off", /[려해여어아져] ?(?:가|갔|간|갈)(?:$|[^가-힣]|[고서요는던더니면지])/],
  ["undergone", /당(?:하|해|했|함|한|할|합)|(?:욕|한소리|잔소리)(?:을|도)? ?먹/],
  ["go on", /(?:고|구) ?(?:있|계시|계셨|계세)/],
  ["try", /려고 ?(?:하|했|해|들|그러|그랬)/],
  ["fear", /까 ?봐/],
];

/** Who someone is to the one who writes, by the word for them; 고소인 and 피고소인 are who they are in a case. */
const CLASSES: Array<[string, RegExp]> = [
  ["accused", /(?:피고소인|피진정인|피신청인|피청구인|피고발인|피고|피고인|피의자|가해자|수신인|상대방|귀하|귀사|귀측|가해 ?(?:학생|아동|직원))(?:들|측)?$/],
  ["claimant", /(?:고소인|진정인|신청인|청구인|고발인|원고|피해자|민원인|발신인|신고인|제보자|피해 ?(?:학생|아동|직원|여성|남성|근로자))(?:들|측)?$/],
  ["crowd", /(?:들|네|무리|패거리|일행|식구|가족|부부|남매|형제|자매)$/],
  ["partner", /(?:남편|아내|와이프|남친|여친|남자친구|여자친구|애인|신랑|신부|연인|영감|마누라|집사람|배우자|썸남|썸녀|애아빠|애엄마)$/],
  ["child", /(?:아들|딸|애|아이|아기|손주|손자|손녀|조카|며느리|사위|딸내미|아들놈|막내|첫째|둘째|셋째|꼬마)$/],
  ["kin", /(?:엄마|아빠|어머니|아버지|어머님|아버님|할머니|할아버지|언니|오빠|누나|형|형님|동생|이모|이모부|고모|고모부|삼촌|숙모|사촌|시누이|시누|시동생|처남|처제|매형|형부|올케|부모님|부모|장모님|장인어른|큰아버지|작은아버지|큰엄마|작은엄마)$/],
  ["school", /(?:선생님|선생|쌤|샘|담임|교수님|교수|교장|교감|코치|감독|강사|조교)$/],
  ["boss", /(?:사장|사장님|팀장|팀장님|부장|부장님|과장|과장님|대리|대리님|차장|차장님|원장|원장님|점장|점장님|실장|실장님|이사|이사님|대표|대표님|본부장|상사|상무|전무|국장|소장|반장|주임|매니저|선배|사수|점주|본부장님|소장님)$/],
  ["peer", /(?:친구|동료|동창|동기|후배|룸메|룸메이트|짝꿍|동업자|지인|팀원|회원|신입|알바생|알바|직원)$/],
  ["home", /(?:집주인|주인|세입자|임대인|임차인|아저씨|아줌마|아주머니|이웃|옆집|윗집|아랫집|앞집|뒷집|위층|아래층|관리소장|경비원|경비)$/],
  ["trade", /(?:판매자|구매자|손님|고객|기사|업자|업체|중개사|상담원|직원분|설계사|브로커|채권자|채무자|보증인|투자자|거래처)$/],
];
export function classOf(person: { text: string; speaker: boolean; office: boolean; mention?: Mention }): string {
  if (person.speaker) return "me";
  // 김준형, 남주인: a name may end as a word for kin does.
  if (isNamed(person)) return "name";
  const word = person.text.split(" ").at(-1)!;
  for (const [name, pattern] of CLASSES) if (pattern.test(word)) return name;
  return person.office ? "office" : "one";
}
/**
 * How a text is told: whether anyone in it is 저 or 나, whether it calls those in it by their part in a case (고소인,
 * 피해자), and how its sentences end. A complaint or a ruling that never says 저 is about the people it names, and leaves
 * them out of a clause as a letter leaves out 저.
 */
export function styleOf(text: Told[]): string[] {
  const people = text.flatMap(({ frames }) => frames.flatMap((frame) => frame.people));
  const me = people.some((p) => p.speaker), parties = people.some((p) => !p.speaker && /^(?:accused|claimant)$/.test(classOf(p)));
  const ends: Record<string, number> = {};
  for (const { tokens } of text) {
    const last = tokens.at(-1)?.text.replace(/[ㅋㅎㅠㅜ~.!?…]+$/, "") ?? "";
    const end = /(?:니다|니까|십시오)$/.test(last) ? "nida" : /요$/.test(last) ? "yo" : /[다]$/.test(last) ? "da" : finalOf(last) === "ㅁ" ? "ham" : "plain";
    ends[end] = (ends[end] ?? 0) + 1;
  }
  const most = Object.entries(ends).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "none";
  return [`d:${me ? "me" : "no"}${parties ? "+case" : ""}`, `ds:${most}`, `d:${me ? "me" : "no"}${parties ? "+case" : ""} ${most}`];
}
/** The two sides of a case or a contract, by the words for them. */
const SIDES: Array<[string, string]> = [
  ["원고", "피고"], ["피해자|피해 ?학생|피해 ?아동|피해 ?관련 ?학생", "가해자|가해 ?학생|가해 ?관련 ?학생|피고소인|피고"], ["임차인|전차인", "임대인|전대인"], ["매수인|양수인", "매도인|양도인"],
  ["근로자", "사업주|사용자|대표이사"], ["채권자|대여인", "채무자|차용인"], ["도급인|발주자", "수급인|하수급인"],
];
/**
 * Whether the one who writes may be someone in a text where no word says so. A complaint that calls them 고소인 or
 * 신청인, or a ruling, tells everything of those it names, and never of an unnamed 나.
 */
export function namesWriter(text: Told[], own: boolean) {
  const people = text.flatMap(({ frames }) => frames.flatMap((frame) => frame.people));
  if (people.some((p) => p.speaker)) return true;
  if (!own) return false;
  // 피고인은 … 하였다, 임차인은 … 임대인에게: a formal account that names both sides, or who is tried, is of others. Not
  // 노동청에서 진정인 출석하라고 문자가 왔어요, 임차인이 많아요, told by someone of the case themselves.
  const style = styleOf(text).find((s) => s.startsWith("ds:")) ?? "";
  if (!/^ds:(?:da|nida|ham)$/.test(style)) return true;
  const acting = new Set(text.flatMap(({ frames }) => frames.filter(({ predicate }) => !/^(?:있|없|많|적)$/.test(predicate.form.stem)).flatMap((frame) => frame.people.filter((p) => !/^(?:loose|genitive|place|front)$/.test(p.part)))));
  const party = (words: string) => people.some((p) => acting.has(p) && new RegExp(`^(?:${words})(?:들|측)?(?:$| )`).test(p.text));
  if (party("고소인|진정인|신청인|청구인|고발인|발신인|신고인|신고자|내담자|민원인|신고 학생|피해 학생|상대 학생|가해 학생|목격 학생|\\d{1,4}호 [가-힣]+")) return false;
  if (style === "ds:ham") return true;
  const letters = new Set(people.filter((p) => /^(?:[A-Zㄱ-ㅎ]|갑|을|병|정)$/.test(p.text)).map((p) => p.text));
  return !(party("피고인|피의자|피해자 [A-Z]") || letters.size > 1 || SIDES.some(([one, other]) => party(one) && party(other)));
}
/** Whether what a clause tells harms whom it is done to, helps them, or neither. */
function meantAs({ predicate: { form }, noun, objects }: Frame): "h" | "g" | "n" {
  const does = kindOfPredicate(form.stem, noun ?? form.noun ?? nounWith(form.stem, objects));
  return does?.includes("h") ? "h" : does?.includes("g") ? "g" : "n";
}
/** The facts of a clause a choice may turn on, whoever is chosen. */
export function factsOf(frame: Frame, tokens: Eojeol[], discourse: Discourse, before: Frame | null): string[] {
  identify(frame, discourse);
  // 그날 밤에는 하람이 책가방을 던지셨어요, 다온이 이어폰까지 빼앗았대요: whose it is, where someone else was told to have done harm and they were not.
  for (const p of frame.people) if (p.ifTheirs) {
    const key = whoIs(p, discourse), { harmer } = discourse;
    if (discourse.people.some((one) => one.key === key) && !discourse.did.get(key) && ((!!harmer && harmer !== key && harmer !== ME) || (discourse.polite.get(key) === false && honoured(frame.words.join(" "))))) p.mayOwn = true; else delete p.mayOwn;
  }
  const { predicate, noun } = frame;
  const { stem } = predicate.form;
  const facts = [`v:${stem}`];
  if (noun) facts.push(`n:${noun}`, `nv:${noun}+${stem}`);
  // 부당해고 is a 해고 and 사진유포 a 유포, whether or not the training had the two as one.
  const head = noun ? headNoun(noun) : "";
  if (head) facts.push(`n:${head}`, `nv:${head}+${stem}`);
  if (predicate.form.copula) facts.push("copula");
  for (const object of frame.objects) { facts.push(`o:${object}`); if (headNoun(object)) facts.push(`o:${headNoun(object)}`); }
  const does = kindOfPredicate(stem, noun ?? nounWith(stem, frame.objects)) ?? ["?"];
  // 던져졌어요, 맡겨졌대요: done to its subject, whatever the verb without 어지다 does.
  for (const k of predicate.form.undergone ? ["hasB", "onlyB", "m", "Bm", does.find((k) => /^[hgn]$/.test(k)) ?? "n"] : does) facts.push(`k:${k}`);
  if (predicate.form.undergone) facts.push("f:undergone");
  if (frame.retold) facts.push(discourse.ward ? "tb:retold/ward" : "tb:retold");
  const words = frame.words;
  const concepts = new Set(words.flatMap((word) => verbConcepts(word)));
  if (noun) for (const concept of verbConcepts(noun + "하다")) concepts.add(concept);
  for (const concept of concepts) facts.push(`c:${concept}`);
  // 때린 게 한두 번이 아니에요: often, not never.
  const said = words.join(" ").replace(COUNTLESS, "");
  for (const [name, pattern] of flags) if (pattern.test(said)) facts.push(`f:${name}`);
  if (honoured(said) && !/주(?:세요|시|십)/.test(said)) facts.push("honour");
  const last = tokens[predicate.last].text;
  facts.push(`e:${endingOf(last)}`);
  if (keepsFrom(words)) facts.push("f:keeps");
  else if (/^(?:안|못)$/.test(words[0]) || predicate.form.denied || /(?:지|지를|지도|지는) ?(?:않|못|말)/.test(said) || /없/.test(said)) facts.push("denied");
  if (predicate.quote !== undefined) {
    facts.push("quoting", `q:${QUOTE_KIND.exec(tokens[predicate.quote].text)?.[1] ?? "“"}`, `sv:${last.slice(0, 2)}`);
  }
  facts.push(`x:${tailOf(last)}`, `tb:${tellsBy(tokens, predicate)}`);
  if (before) facts.push(`lx:${tailOf(tokens[before.predicate.last].text)}`);
  // 괴롭혀서 연락을 끊었어요, 괴롭힌 뒤로 잠을 못 자요: whoever was harmed acts on it; after 고 or 더니, whoever did it goes on.
  if (before) facts.push(`l:${before.predicate.link}`, `lv:${before.predicate.form.stem}`, `lh:${meantAs(before)}/${tailOf(tokens[before.predicate.last].text)}`);
  else facts.push(discourse.clock ? "l:sentence" : "l:first");
  if (frame.since) facts.push(`lh:${meantAs(frame.since)}/${/^(?:때|뒤|후|이후|다음|날|바람|통|탓|동안|사이|순간|적|지|덕)/.exec(frame.since.head ?? "")?.[0] ?? "~"}`);
  for (const person of frame.people) if (person.speaker) facts.push(`me@${frame.nested.has(person) ? "nested" : person.part}`);
  const others = frame.people.filter((p) => !p.speaker && !frame.nested.has(p));
  for (const part of new Set(others.map((p) => p.part))) facts.push(`they@${part}`);
  if (frame.thing) facts.push("thing", `t:${frame.thing}`, `tv:${frame.thing}+${stem}`);
  if (frame.innerThing) facts.push("inner-thing");
  if (frame.topicThing) facts.push("topic-thing", `tt:${frame.topicThing}`);
  if (frame.objects.length) facts.push("obj");
  if (frame.onlyIf) facts.push("only-if");
  // 저를 때린 사람, 빌려준 돈: what the act tells which one of.
  if (frame.aside === "whose") facts.push("whose", `wh:${frame.head?.split(" ").at(-1)}`, `wh:${frame.people.some((p) => p.head) ? "someone" : "thing"}`);
  facts.push(...discourse.style);
  if (frame.joint) facts.push(`j:${JOINTS.find(([, words]) => words.test(frame.joint!))?.[0] ?? "other"}`);
  // 두 달 됐는데, 2년 지났어, 12월까지인데: a length of time goes by, and no one does it.
  {
    const near = tokens.slice(Math.max(frame.from, predicate.first - 2), predicate.last + 1).map((t) => t.text).join(" ");
    if (/(?:년|달|개월|주|주일|일|시간|분|해|학기|째)(?:이|은|도|가|를|을|은요)? ?(?:넘|지나|지났|됐|되|돼|된|흘|걸)/.test(near) || /(?:년|달|개월|주일|일|시간|분|번|째|월|까지|부터|쯤|만원|만 원)(?:인데|이에요|예요|입니다|이었|이고|이라|임|이야|이다)/.test(near)) facts.push("lapse");
  }
  return facts;
}

// ---- the choices ---------------------------------------------------------------------------------------------------

export type Choice = { key: string; kind: "me" | "person" | "office" | "thing" | "unknown" | "none"; person?: Person; here?: Participant; /** Given by the one who wrote the text, when asked. */ answered?: true; features: number[]; states: number[] };
const PART_RANK = ["subject", "topic", "loose", "object", "dative", "source", "comitative", "genitive", "place", "front"];

type Standing = { person: Person; here: Participant[]; nested: boolean; recency: number; later: number };
/** Everyone the text has told of up to this clause, and whoever the clause itself names, the last told first. */
function standings(frame: Frame, discourse: Discourse): Standing[] {
  const here = new Map<string, Participant[]>();
  for (const p of frame.people) here.set(whoIs(p, discourse), [...(here.get(whoIs(p, discourse)) ?? []), p]);
  const known = new Map(discourse.people.map((p) => [p.key, p]));
  for (const [key, list] of here) if (!known.has(key)) {
    // 자신에게: named as whoever it stands for.
    const one = list.find((p) => !p.same) ?? list[0].same ?? list[0];
    known.set(key, { key, text: one.text, speaker: one.speaker, office: one.office, seen: -1, aka: new Set(one.aka), mention: one.mention });
  }
  if (!known.has(ME) && discourse.writer) known.set(ME, { key: ME, text: ME, speaker: true, office: false, seen: -1, aka: new Set() });
  // 그만두겠다고 했더니 사장님이: whom the text names only later may be the one told or acted on here.
  const later = new Map<string, number>();
  for (const { person, far } of discourse.ahead) {
    if (person.speaker) continue;
    const key = discourse.cast.who.get(person) ?? keyOf(person);
    if (!later.has(key)) later.set(key, far);
    if (!known.has(key) && person.points === undefined) known.set(key, { key, text: person.text, speaker: false, office: person.office, seen: -1, aka: new Set(person.aka), mention: person.mention });
  }
  // 고함쳤어. 우리 엄마한테: whoever is only named after it.
  for (const p of [frame.again, frame.later, frame.answered]) if (p && !p.speaker && !known.has(whoIs(p, discourse))) known.set(whoIs(p, discourse), { key: whoIs(p, discourse), text: p.text, speaker: false, office: p.office, seen: discourse.clock, aka: new Set(p.aka), mention: p.mention });
  // 채율이 대신 제가 혼났어요: 채율 is not one the clause is about.
  // Not 막내 말로는 형이 소매를 찢었대요, which was done to 막내.
  for (const p of frame.out) { const key = whoIs(p, discourse); if (key !== ME && p !== frame.again && here.get(key)?.every((other) => frame.out.has(other))) known.delete(key); }
  const told = [...known.values()].filter((p) => !p.speaker && p.seen >= 0).sort((a, b) => b.seen - a.seen).map((p) => p.key);
  // Of a long record with many people in it, those told of last and those told of soonest.
  const near = new Set([...here.keys(), ...told.slice(0, WEIGHED), ...[...later.keys()].slice(0, WEIGHED)]);
  return [...known.values()].filter((person) => person.speaker || near.has(person.key)).map((person) => {
    const written = (here.get(person.key) ?? []).slice().sort((a, b) => PART_RANK.indexOf(a.part) - PART_RANK.indexOf(b.part));
    // 아이 말로는 … 아이의 팔을 꼬집었다고: the one the clause tells of, and not the one whose words they are.
    // 최유나의 동거인 박지훈이 최유나의 안경을 벗겨 부러뜨림: as the owner of the glasses, and not as whose 박지훈 is.
    const open = written.filter((p) => !frame.nested.has(p)), inIt = open.filter((p) => !frame.out.has(p)), main = inIt.some((p) => !p.onlyOf) ? inIt.filter((p) => !p.onlyOf) : inIt, free = main.length ? main : open;
    return { person, here: free.length ? free : written, nested: !free.length && !!written.length, recency: told.indexOf(person.key), later: later.get(person.key) ?? 0 };
  });
}
/** What a clause passes on to the one after it. */
const PASSED_ON = /^(?:(?:v|n|nv|k|c|e|f|x|q|sv):|they@|me@|copula|denied|thing|quoting)/;
/**
 * What only the networks read of a clause: the words it is written in, and what it is told among — who the two clauses
 * before it were of and what the last one said, what the next one says, and where in the text it stands.
 */
export function around(text: Told[], s: number, f: number, discourse: Discourse): string[] {
  const out: string[] = [], { tokens, frames } = text[s], { words, people, from, predicate: { first, form } } = frames[f];
  // Its verb as it is written, and its first and last syllables where it is one the training never saw; the nouns before it.
  const last = words.at(-1)!.replace(/[ㅋㅎㅠㅜ~.!?]+$/, "");
  out.push(`w3:${last.slice(-3)}`, `w2:${last.slice(-2)}`, `v1:${form.stem.slice(-1)}`, `v0:${form.stem.slice(0, 1)}`);
  for (let k = from; k < first; k++) if (!people.some((p) => k >= p.from && k <= p.at)) out.push(`b:${tokens[k].stem}`);
  const kind = (key: string | null) => (key === null ? "none" : key === ME ? "me" : "one");
  discourse.past.slice(0, 2).forEach((clause, k) => {
    out.push(`p${k + 1}:S=${kind(clause.subject)}`, `p${k + 1}:O=${kind(clause.other)}`, `p${k + 1}:${kind(clause.subject)}>${kind(clause.other)}`);
    if (!k) for (const fact of clause.facts) if (PASSED_ON.test(fact)) out.push(`p1:${fact}`);
  });
  const same = inTurn(frames.slice(f + 1))[0], after = same ?? (text[s + 1] && inTurn(text[s + 1].frames)[0]);
  if (after) {
    const at = same ? "n" : "N", { predicate, noun } = after;
    out.push(`${at}:v:${predicate.form.stem}`, `${at}:e:${endingOf((same ? tokens : text[s + 1].tokens)[predicate.last].text)}`);
    if (noun) out.push(`${at}:n:${noun}`);
    for (const k of kindOfPredicate(predicate.form.stem, noun) ?? ["?"]) out.push(`${at}:k:${k}`);
    for (const p of after.people) out.push(`${at}:${p.speaker ? "me" : "they"}@${after.nested.has(p) ? "nested" : p.part}`);
  } else out.push("N:end");
  out.push(`at:${Math.min(2, s)}`, `in:${Math.min(3, f)}/${Math.min(4, frames.length)}`);
  return out;
}
/** How someone has stood in the text so far, and where the clauses after this one name them. */
function stoodAs(person: Person, discourse: Discourse): string[] {
  return [...stoodIn(person, discourse), ...partIn(person, discourse)];
}
/** The part someone has had in what is told so far: who did the last harm and whom it was done to, who helped or only stood by, who has just come, who an account is of. */
function partIn({ key }: Person, discourse: Discourse): string[] {
  const { harmer, victim, lead, idle, newcomer, introduced, accused, helpers, rivals, polite, did, had } = discourse, out: string[] = [];
  const is: Array<[string, boolean]> = [["harmer", harmer === key], ["victim", victim === key], ["leads", lead === key], ["idle", idle === key], ["newcomer", newcomer === key], ["introduced", introduced === key], ["ward", discourse.ward === key], ["kindly", discourse.kindly.has(key)], ["accused", accused?.who === key], ["helper", helpers.has(key)], ["rival", rivals.has(key)]];
  for (const [name, so] of is) if (so) out.push(`+${name}`);
  if (harmer) out.push(harmer === key ? "+of-harm:did" : victim === key ? "+of-harm:had" : "+of-harm:neither");
  const [times, suffered] = [did.get(key) ?? 0, had.get(key) ?? 0];
  if (times || suffered) out.push(`+did${Math.min(3, times)}`, `+had${Math.min(3, suffered)}`);
  if (polite.has(key)) out.push(`+polite${polite.get(key) ? 1 : 0}`);
  return out;
}
function stoodIn(person: Person, discourse: Discourse): string[] {
  const { key } = person, { past } = discourse, upTo3 = (part: "subject" | "other") => Math.min(3, past.filter((c) => c[part] === key).length);
  const was = (clause?: Discourse["past"][number]) => (!clause ? "" : clause.subject === key ? "S" : clause.other === key ? "O" : "-");
  const out = [`+S${upTo3("subject")}`, `+O${upTo3("other")}`, `+2${was(past[1])}`, `+1${was(past[0])}2${was(past[1])}`];
  out.push(person.seen >= 0 ? `+far${Math.min(5, discourse.clock - Math.floor(person.seen))}` : "+unseen");
  if (discourse.topic === key) out.push("+topic");
  if (!person.speaker && discourse.people.find((p) => !p.speaker)?.key === key) out.push("+first");
  const next = discourse.ahead.find(({ person: p }) => (p.speaker ? ME : discourse.cast.who.get(p) ?? keyOf(p)) === key);
  if (next) out.push(`+n${next.far}@${next.person.part}`);
  if (!person.speaker) {
    const { named, lead } = discourse.cast, others = [...named.keys()].filter((other) => other !== key).length;
    out.push(`+all${Math.min(4, named.get(key) ?? 0)}`, `+${key === lead ? "lead" : "side"}/${Math.min(3, others)}`);
  } else out.push(`+cast${Math.min(4, discourse.cast.named.size)}`);
  return out;
}
const LOOSE_AS: Array<[string, RegExp]> = [["도", /^(?:도|까지도|마저도?|조차도?)$/], ["만", /^(?:만|만은|만이|밖에)$/], ["까지", /^(?:까지|부터)$/]];
/** How a candidate stands: what it is, the particle it has here and what part it had just before. */
function statesOf(s: Standing, discourse: Discourse, frame: Frame, count = 0): string[] {
  const kind = s.person.speaker ? "me" : s.person.office ? "office" : "one";
  const part = s.here.length ? (s.nested ? `in-${s.here[0].part}` : s.here[0].part) : "no";
  const past = discourse.subject === s.person.key ? "S" : discourse.other === s.person.key ? "O" : s.person.seen >= 0 ? "seen" : s.here.length ? "new" : s.later ? `ahead${s.later}` : "never";
  const states = [kind, `${kind}@${part}`, `${kind}<${past}`, `${kind}@${part}<${past}`];
  if (!s.person.speaker && s.recency >= 0) states.push(`${kind}#${Math.min(2, s.recency)}`);
  if (s.person.key === discourse.ward) states.push(":ward", `:ward@${part}`);
  // 월급을 안 준 사람: of whom more may be told.
  if (s.person.key === discourse.wronger) states.push(":owes", `:owes@${part}`);
  // Who they are, and how many there are to choose from.
  if (!s.person.speaker) states.push(`:${classOf(s.person)}`, `:${classOf(s.person)}@${part}`);
  // 저를 때린 사람: has the part the clause lacks, which no particle says.
  if (s.here[0]?.head) states.push(":head", `:head@${part}`);
  // 민수도 때렸어요, 민수만 빼고, 엄마 저 때렸어요: a particle that tells no part, or none.
  if (s.here[0]?.part === "loose") states.push(`:~${LOOSE_AS.find(([, words]) => words.test(s.here[0].particle))?.[0] ?? "0"}`);
  // 구청에서는 안 된대요, 회사에서도 몰라요: told of as who acts, more than 회사에서 만났어요.
  if (s.here[0]?.part === "place") states.push(`:@${/(?:는|도|선)$/.test(s.here[0].particle) ? "에서는" : /^에서/.test(s.here[0].particle) ? "에서" : "에"}`);
  // 정우가 사고는 제가 낸 거라고 말했어요, 저는 남편이 나가라고 해서 나왔어요: which of those who might be the subject comes first,
  // whether they stand before what was said or after it, and who stands next to the verb.
  if (s.here.length && !s.nested) {
    const p = s.here[0], { quote, first } = frame.predicate;
    const side = quote === undefined ? "" : p.at > quote ? "q>" : "q<";
    if (/^(?:subject|topic)$/.test(p.part)) {
      const rivals = frame.people.filter((o) => !frame.nested.has(o) && /^(?:subject|topic)$/.test(o.part));
      if (side || rivals.length > 1) states.push(`:s${rivals.length < 2 ? "only" : rivals[0] === p ? "first" : rivals.at(-1) === p ? "last" : "mid"}${side}`);
    } else if (side) states.push(`:${p.part}${side}`);
    const last = frame.people.filter((o) => !frame.nested.has(o) && o.at < first).at(-1);
    if (frame.people.length > 1) states.push(last === p ? ":near" : ":far");
  }
  states.push(`${kind}/${Math.min(3, count)}`, `${kind}/${Math.min(3, count)}<${past}`);
  return states;
}
/** The states told apart by the facts of the clause: what the candidate is, its particle here and its part before; and, for the plainer facts, who they are. */
const CROSSES = (state: string, k: number) => k < 3 || state.startsWith(":");
/** The facts a candidate's kind of person is weighed by; the words of the clause are too many to tell apart by that as well. */
const COARSE = /^(?:lh|tb|d|ds|topic-thing|obj|only-if|j|inner-thing|k|c|f|e|l|x|lx|pk|nx|out|q|s|honour|denied|quoting|copula|thing|lapse|who|they@|me@)/;
/**
 * A feature is a number of 24 bits: the hash of its wording, or of a state of a candidate and a fact of the clause
 * together. The models hold these numbers and no words, so they are small, and a clause is weighed quickly.
 */
const HASHES = new Map<string, number>();
export function hashOf(text: string): number {
  let hash = HASHES.get(text);
  if (hash === undefined) {
    hash = hashFeature(text, 0x100000000);
    if (HASHES.size > 60_000) HASHES.clear();
    HASHES.set(text, hash);
  }
  return hash;
}
function together(a: number, b: number): number {
  let hash = Math.imul(a ^ ((b << 13) | (b >>> 19)), 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}
type Hashed = { all: number[]; coarse: number[] };
const hashed = (facts: string[]): Hashed => ({ all: facts.map(hashOf), coarse: facts.filter((f) => COARSE.test(f)).map(hashOf) });
/** The states of a candidate, and the first of them told apart by the facts of the clause. */
function crossed(states: string[], facts: Hashed): number[] {
  const out = states.map(hashOf);
  states.forEach((state, k) => {
    if (CROSSES(state, k)) for (const fact of k < 3 ? facts.all : facts.coarse) out.push(together(out[k], fact));
  });
  return out;
}

/** What a candidate is weighed by: in the tables, its states and the facts of the clause together; in the networks, its states and how it has stood before. */
const weighed = (states: string[], facts: Hashed, stood: string[] = []): Pick<Choice, "features" | "states"> => ({ features: crossed(states, facts), states: [...states, ...stood].map(hashOf) });

/** 고소한다고 연락이 왔어요, 돈을 보내라고 문자가 또 옴: what was said, and how it came. */
const CAME_SAYING = /(?:연락|답장|답|전화|문자|카톡|톡|메시지|메세지|메일|이메일|편지|쪽지|디엠|DM|통보|회신|답변|알림)(?:이|가|도|만|까지|은|는)? (?:[가-힣]+ )?(?:왔|와|오|옵|옴|온|날아|도착)/;
/** 답장이 안 왔어요, 민수 문자 옴, 고소한다고 연락이 왔어요: from someone else, whoever that is. */
const CAME_FROM_OTHERS = ({ noun, thing, objects, words, predicate: { form, first, quote } }: Frame) =>
  quote !== undefined ? CAME_SAYING.test(words.slice(quote - first + 1).join(" ")) : /^(?:오|날아오|도착하)$/.test(form.stem) && [noun, thing, ...objects].some((word) => word && /(?:연락|답장|답|전화|문자|카톡|톡|메시지|메세지|메일|이메일|편지|쪽지|디엠|DM|통보|회신|답변|알림)$/.test(word));
/** 민수한테 만나자고 연락이 왔어요: from him. 친구들한테 보낸다고 연락이 왔어요: it is to them that it would be sent. */
const cameFromThem = (frame: Frame) => {
  const { words, noun, objects, predicate: { form, first, quote } } = frame;
  return CAME_FROM_OTHERS(frame) && (quote === undefined || /[라자냐]고$/.test(words[quote - first]) || !kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("hasA"));
};
/** 엄마 옴, 아빠 또 나감, 할머니 돌아가시고: whoever stands bare before a verb that takes no one else does it. Not 애 낳고, 친정 감, 사장 나오라고 악씀. */
function standsBareBefore({ predicate, noun, nounAt = -1, objects, people, nested }: Frame) {
  const own = people.filter((p) => !nested.has(p)), [bare] = own;
  return own.length === 1 && bare.part === "loose" && !bare.particle && !bare.office && !bare.speaker && bare.at + 1 === predicate.first &&
    (!noun || nounAt < bare.at) && !objects.length && predicate.quote === undefined && predicate.form.stem !== "낳" &&
    !/(?:친정|시댁|처가|본가|외가|집|네|알바)$/.test(bare.text) && (/^(?:(?:찾아|쫓아|따라|몰려|뛰어|달려)?오)$/.test(predicate.form.stem) || !!kindOfPredicate(predicate.form.stem)?.includes("onlyD"));
}
/**
 * 김민수가 문을 걷어찼어요, 언니가 전화를 했어요: whoever has 이 or 가 does it, and the one who writes does not where the clause leaves them out. Not
 * 언니가 보고 싶어요 or 형이 무서워요, of how they feel, nor 선생님이 문제를 틀리면, which leads up to what 선생님 does.
 */
function isOfOthers({ predicate: { form, link, quote }, people, nested, out, noun, objects, words }: Frame) {
  if (quote !== undefined || form.copula || link === "if" || link === "to" || /싶|게 |도록 /.test(words.join(" "))) return false;
  if (!kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.some((k) => /^has[AB]$/.test(k))) return false;
  const own = people.filter((p) => !nested.has(p) && !out.has(p));
  return own.some((p) => !p.speaker && !p.office && p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle)) && !own.some((p) => p.speaker && /^(?:subject|topic|loose|comitative)$/.test(p.part));
}
/** 학교에서 맞았어요, 직장에서 욕을 들었어요, 어린이집에서 때렸대요: where someone was harmed, and not who did it. Not 회사에서 잘렸어요, of what an office does. */
function harmedAt(frame: Frame, p: Participant) {
  const { predicate: { form }, noun, objects } = frame, nouns = [...(noun ? [noun] : []), ...objects];
  return p.office && p.part === "place" && /^에서/.test(p.particle) && /^(?:violence|threat)$/.test(sortOf(form.stem, nouns) ?? "") && !!kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("h");
}
/** 김민수 for the second clause of 김민수도 때리고 박지훈도 때렸어요: the one it says the same of, and no one of this clause. */
const isTheOther = (frame: Frame, s: Standing, discourse: Discourse) => !!frame.too && !s.here.length && s.person.key === whoIs(frame.too, discourse);
/** 최유나 of 담임한테서 최유나가 저를 때렸다는 전화를 받았어요: whoever the news is of neither tells it nor hears it, unless the clause says so. */
const isOfNews = (frame: Frame, s: Standing, discourse: Discourse) =>
  !!frame.carries && !s.person.speaker && !s.here.some((p) => !frame.nested.has(p)) && frame.carries.of.people.some((p) => !p.speaker && (discourse.cast.who.get(p) ?? keyOf(p)) === s.person.key);
/** 때리는 걸 봤어요, 욕하는 걸 들었어요, 나가는 모습을 목격했어요: seen or heard, so what is told before it was done by someone else. */
const seesOthers = ({ noun, objects, predicate: { form } }: Frame) => {
  const what = noun ?? objects[0] ?? "";
  return (/^(?:보|지켜보|엿보|목격하|발견하)$/.test(form.stem) && /^(?:걸|것|거|모습|장면|광경)$/.test(what)) || (/^(?:듣|들|엿듣)$/.test(form.stem) && /^(?:걸|것|거)$/.test(what));
};
/** 걔가 먼저 때렸대요, 사장님이 잘랐대: whoever is said to have done it, and not who says so. Undefined where the clause leaves it open. */
function saidToHaveDone({ predicate, words, people, nested, out, thing, innerThing, each }: Frame) {
  const told = /^(.+)대(?:요|여|유)?$/.exec(words.at(-1)!.replace(/[^가-힣]+$/, ""))?.[1] ?? "";
  if (finalOf(told) !== "ㅆ" || told.endsWith("겠") || predicate.quote !== undefined || predicate.form.copula || thing || innerThing || each) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), [one, another] = own.filter((p) => p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle));
  return one && !another && !one.speaker && !own.some((p) => p.part === "topic" || (p !== one && areTogether(p, one))) ? one : undefined;
}
/** 언니 of 언니가 먼저 때렸다고 엄마한테 일렀어요: whoever has 이 or 가 in what is told is who it is of. Undefined where it names none so, or two. */
function toldToHaveDone({ people, nested, teller, predicate }: Frame) {
  const [one, another] = teller && !predicate.form.copula ? people.filter((p) => !nested.has(p) && p.part === "subject") : [];
  return one && !another ? one : undefined;
}
/** 아빠 of 아빠한테 가만 안 둔다고 협박했어요, 고모 of 고모한테 그만두라고 했어요: whoever the words are said to, where the verb in them takes no one with 한테 itself. */
function hearerOf({ predicate: { form, quote, last }, people, nested, out, noun, objects, tells, carries, passesOn, hearsay, wouldGoTo, unclear, words }: Frame): Participant | undefined {
  if (quote === undefined || quote >= last || tells || carries || passesOn || hearsay || wouldGoTo || unclear || form.undergone || (form.copula && !SAID_IN_HARM.test(words.slice(1).join(" "))) || HEARD_SO.test(words.at(-1)!)) return undefined;
  const kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  if (kinds?.includes("hasB") || /^(?:주|드리|보내|갚|빌려주|알리|말하|전화하|연락하|전하|건네|맡기|넘기|팔|보여주|사주|돌려주|가르치|배우|빌리|꾸|받|듣|들)$/.test(form.stem)) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && !p.onlyOf && !p.office && !p.either && ((p.part === "dative" && /^(?:한테|에게|께|더러|보고)/.test(p.particle)) || (form.copula && p.part === "object" && /^[을를]$/.test(p.particle))));
  return own.length === 1 ? own[0] : undefined;
}
/** 언니가 저를 밀쳤다고 들었어요: only heard, and of the two the act itself is of. */
const HEARD_SO = /^(?:들었|들은|들으|듣고|듣는|듣습|들어)/;
/** 주었다고, 갔다며: what is said to have been. Not 주겠다고, 있다고. */
const saysOfPast = (word: string) => { const verb = /^(.*[가-힣])다(?:고|구|며|면서|는)/.exec(word)?.[1]; return !!verb && finalOf(verb) === "ㅆ" && !/[겠있]$/.test(verb); };
/** …다고 해요, …다고 합니다, …대요: what people say. */
const SAY_SO = /^(?:해요|합니다|한다|하더라고요|하더라|하네요|하던데|하던데요|함|했다|했어요|했습니다)[^가-힣]*$|(?:대요|대|답니다|래요)[^가-힣]*$/;
/** 남편 of 시동생이 남편의 뺨을 때렸어요, 동생 of 형이 동생한테 욕을 했어요: the one person written beside whoever did harm, or whose what was harmed is. */
function harmedHere({ predicate: { form, quote }, people, nested, out, noun, objects, each, hearsay, words }: Frame): Participant | undefined {
  const kinds = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  if ((quote !== undefined && !hearsay && !HEARD_SO.test(words.at(-1)!)) || form.undergone || form.copula || each || !kinds?.includes("onlyA") || !kinds.includes("h")) return undefined;
  // Not 내 of 내 동생 머리카락을, which only tells whose brother.
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && !(p.speaker && p.part === "genitive" && people.some((q) => q.from === p.at + 1)));
  const others = own.filter((p) => !/^(?:subject|topic|front|place)$/.test(p.part) && !p.cause && !p.onlyOf && !p.office), all = others.filter((p) => !p.beside);
  // 후임 두 명, 서이준이랑 문태오 머리를 때림: whose head it was, whoever else is written.
  const sure = all.filter((p) => p.owns === true || (/^(?:object|dative)$/.test(p.part) && !!p.particle)), told = sure.length === 1 && sure[0].owns === true && all.length > 1 ? sure : all;
  const [one] = told;
  return told.length === 1 && !one.office && !one.either && (/^(?:object|dative)$/.test(one.part) || one.owns === true || (one.owns === "may" && own.some((p) => /^(?:subject|topic)$/.test(p.part)))) && others.every((p) => p === one || areTogether(p, one) || (told === sure && p.part === "loose")) ? one : undefined;
}
/** 오빠 of 오빠가 저를 때려요, 언니 of 언니가 저한테 욕을 했어요, 삼촌 of 삼촌이 형을 때렸어요: whoever has 이 or 가 does the harm it tells of, or does it to 저. */
function doesItToMe({ predicate: { form, quote, first }, people, nested, out, noun, objects, words, hearsay }: Frame) {
  // 그 집 아들이 가만 안 두겠다고 나를 협박했다: whoever says it, to 나.
  const threatens = quote !== undefined && words.slice(quote - first + 1).some((word) => SAID_IN_HARM.test(word)) && !/(?:받|당하|당했|들었)/.test(words.at(-1)!);
  if ((quote !== undefined && !threatens && !hearsay && !HEARD_SO.test(words.at(-1)!)) || form.copula || form.undergone || (!threatens && !kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("onlyA"))) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), [one, another] = own.filter((p) => p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle));
  const harms = !threatens && kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("h");
  return one && !another && !one.speaker && !one.office && !own.some((p) => p.part === "topic") && (harms || own.some((p) => p.speaker && /^(?:object|dative)$/.test(p.part))) ? one : undefined;
}
/** What was gone through or received, by the noun that names it (괴롭힘을 당했어요, 위로받았어요), or null where the model has to tell. */
function goneThrough({ predicate: { form, first, quote }, noun, objects, people, nested }: Frame, tokens: Eojeol[]): ActKind | null {
  if (quote !== undefined) return null;
  const got = /^(.*?)(?:당하|받)$/.exec(form.stem), named = got ? got[1] || noun || objects[0] || "" : "";
  if (/^(?:괴롭힘|따돌림|왕따|스토킹|은따)$/.test(named) || /^(?:도움|치료|간호|보살핌)$/.test(named)) return "other";
  if (/^(?:사과|위로|격려|칭찬|응원|축하|인사|충고|조언|해명)$/.test(named)) return "communication";
  // Not 월세가 밀렸어요, 이자가 석 달 밀려서.
  const pushed = form.stem === "밀리" && !noun && ![...objects, tokens[first - 1]?.stem ?? "", tokens[first - 2]?.stem ?? ""].some((word) => nounSort(word) === "payment" || /^(?:\d+|[가-힣]*(?:세|금|비|값|료|이자|월급|급여|일당|수당|치|달|개월))$/.test(word));
  return pushed && people.some((p) => !nested.has(p) && !p.office && /^(?:dative|source)$/.test(p.part)) ? "violence" : null;
}
/** 욕하다, 협박하다, 비웃다, 윽박지르다: to say so is harm in itself. Not 소리치다, 따지다, 나무라다. */
const SAID_IN_HARM = /^(?:욕(?!실|심|구|조)|욕설|막말|폭언|쌍욕|상욕|악담|독설|쌍소리|육두문자|협박|위협|공갈|으름장|엄포|겁(?:을 ?)?[주줬줘]|비웃|윽박|조롱|낄낄|킥킥|키득|비아냥|비꼬|비꼰|빈정|이죽|깐족|쏘아붙|면박|핀잔|야유|놀[리려렸린릴림립]|호통|모욕|헐뜯|저주)/;
/** 털어놓다, 말하다, 하소연하다: what whoever had something done to them does about it. */
const TELLS_OF_IT = /^(?:털어[놓놨]|말[하했]|말씀|얘기|이야기|하소연|고백|알[리려렸]|토로|호소)/;
/** 욕하 of 욕했다는, 욕 안 했어요: what was done, however its noun is written. */
const wordOf = ({ frame: { noun, predicate: { form } } }: Act) => (form.stem.startsWith(noun ?? "-") ? form.stem : `${noun ?? ""}${form.stem}`);
const setRight = (act: Act) => { act.denied = { is: true, sure: 1 }; act.frame.setRight = true; };
/** 나 of 내 노트북 화면이 깨져 있어요, 내 차 옆면이 긁혀 있었어요: whose what was found broken is, in the clause or the sentence before. */
function brokenBefore(text: Told[], at: number): Participant | undefined {
  for (const told of [text[at], text[at - 1], text[at - 2]]) for (const { predicate: { form }, people, nested, out } of told?.frames ?? []) {
    if (!/^(?:깨지|부서지|망가지|찢어지|찢기|부러지|긁히|찌그러지|박살나|뜯기|훼손되|파손되)$/.test(form.stem)) continue;
    const owner = people.find((p) => !out.has(p) && !p.office && p.part === "genitive" && (p.speaker || !nested.has(p)));
    if (owner) return owner;
  }
  return undefined;
}
/** 사장님 of 상자는 사장님 거였어요, 관리사무소 of 기계는 관리사무소 소유예요: whose the thing is that was harmed. */
function ownerToldOf({ objects, noun }: Frame, text: Told[], at: number): Participant | undefined {
  const things = [...(noun ? [noun] : []), ...objects.slice(0, 1)];
  for (const told of [text[at], text[at + 1], text[at + 2], text[at + 3]]) for (const { predicate: { form, first }, from, people, nested, out, topicThing, thing, words } of told?.frames ?? []) {
    if (!things.some((one) => one === topicThing || one === thing || told!.tokens.slice(from, first).some((t) => t.stem === one && /^(?:은|는|이|가)$/.test(t.josa)))) continue;
    const kept = !form.copula && /^(?:아끼|만들|사|해오|사오|가져오|장만하|마련하|물려받|모으|키우)$/.test(form.stem) && /(?:던|ㄴ|신|든|산) ?(?:거|것|건|게)/.test(words.join(" "));
    if (!kept && (!form.copula || !/^(?:거|것|꺼|소유|물건|재산|자산|비품|물품|기물|소유물)$/.test(form.noun ?? ""))) continue;
    const own = people.filter((p) => (kept || !nested.has(p)) && !out.has(p) && (!kept || p.part === "subject"));
    if (own.length === 1) return own[0];
  }
  // 화분은 할머니 화분이었어요, 이모가 아끼는 접시였어요, 최유나가 만들어 둔 상자였어요: whose it is said to have been. Not 엄마가 사 준 컵이었어요, given to someone.
  for (const told of [text[at], text[at + 1], text[at + 2]]) for (const [k, t] of (told?.tokens ?? []).entries()) {
    if (k < 1 || !things.some((one) => t.text.startsWith(one) && /^(?:이었|였|입니|이에요|예요|임(?![가-힣])|인데|이고|이며|이라|이야|라서|야)/.test(t.text.slice(one.length)))) continue;
    const everyone = [...new Set(told!.frames.flatMap((f) => f.people))].filter((p) => !p.office && p.at < k), { tokens } = told!;
    const right = everyone.find((p) => /^의?$/.test(p.particle) && !p.same && (p.at === k - 1 || (p.at === k - 2 && /^(?:개인|새|헌|것인|전용|소유)$/.test(tokens[k - 1].text))));
    if (right) return right;
    const kept = everyone.filter((p) => /^(?:이|가|께서)$/.test(p.particle)).pop();
    if (kept && k - kept.at <= 5 && /(?:는|던|둔|한|온|신|든|린|은|운)$/.test(tokens[k - 1].text) && !/(?:준|주신|드린|빌려 ?간|훔친|가져간|던진|깬|부순)$/.test(tokens[k - 1].text) && /^(?:아끼|만들|준비|쓰|써|가져[오온]|키우|키운|그리|그린|모으|모은|장만|맡기|맡긴|사 ?[오온모두둔]|들고|아낀|꾸민|간직|수집)/.test(tokens.slice(kept.at + 1, k).filter((word) => !/^(?:제일|가장|아주|매우|정말|직접|늘|평소|평소에|오래|새로|어제|미리)$/.test(word.text)).map((word) => word.text).join(" "))) return kept;
  }
  // 이서연 우산이 부러져 있었어요. 박지훈이 우산을 던졌대요, 내 노트북 박살남. 오빠가 던졌어: whose it was told to be before.
  for (let back = at; back >= Math.max(0, at - 3); back--) for (const { people } of (text[back]?.frames ?? []).slice().reverse()) for (const p of people) {
    const next = text[back].tokens[p.at + 1];
    if (next && things.includes(next.stem) && !p.office && /^의?$/.test(p.particle) && !/^(?:subject|topic|dative|object)$/.test(p.part) && next.start - text[back].tokens[p.at].end === 1) return p;
  }
  return undefined;
}
/** 멍청이라고, 월급 도둑이라고, 거지 같다고: a name no one is called in kindness. */
const CALLS_NAMES = new RegExp(`${INSULT.source}|(?:도둑|도둑놈|거지|짐승|사기꾼|노예|하녀|머슴|식충이|굼벵이|거북이|괴물|벌레|잡종|꼴통|폐급|투명 ?인간|왕따|민폐|걸레|창녀|배신자|거짓말쟁이|울보)(?:이)?라고|(?:^| )(?:똥|들|미친)?개(?:이)?라고`);
/** 멱살, 팔목, 머리채, 옷깃: what one takes hold of to hold someone. */
const holdsSomeone = (noun: string) => isBodyPart(noun) || /^(?:멱살|머리채|머리끄덩이|목덜미|뒷덜미|옷|옷깃|소매|손|팔|다리|발|목|칼|흉기|몽둥이|가위|벽돌|돌|병|방망이|각목|야구방망이)$/.test(noun);
/** 병신아 of 이것도 못하냐 병신아, 그랬다: an insult in what was said right before 그랬다, in the clause or between marks in the sentence before. */
function saysInsult(text: Told[], s: number, { from, predicate: { first } }: Frame) {
  const { tokens } = text[s], said = tokens.slice(from, first).map((t) => t.text), before = text[s - 1]?.tokens ?? [];
  // "밤길 조심해라." 퇴근하는데 박창수가 저한테 그랬어요: before it in the same sentence too.
  const opens = tokens.findIndex((t) => t.opensQuote), shuts = tokens.findIndex((t, k) => k >= opens && !!t.closesQuote);
  if (opens >= 0 && shuts >= opens && shuts < first && isThreatening(tokens.slice(opens, shuts + 1).map((t) => t.text).join(" "))) return true;
  // 이것도 못하냐 병신아, 그랬다: past where the clause itself begins.
  if (tokens.slice(Math.max(0, first - 4), first).some((t) => /(?:병신|등신|새끼|놈|년|멍청이|바보|돼지|찌질이|쓰레기)(?:아|야|들아)[^가-힣]*$/.test(t.text))) return true;
  if (said.some((word) => /(?:병신|등신|새끼|놈|년|멍청이|바보|돼지|찌질이|쓰레기)(?:아|야|들아)[^가-힣]*$/.test(word))) return true;
  return !!before[0]?.opensQuote && before.some((t) => t.closesQuote) && isThreatening(before.map((t) => t.text).join(" "));
}
/** 다며, 라면서: said along with what else is done. */
const SAID_ALONG = /[다라자냐](?:며|면서)[^가-힣]*$/;
/** 사진 뿌린다, 회사에 알린다: shown or told to others, which money is asked for. */
const TO_BE_SHOWN = /(?:뿌린|뿌리겠|퍼뜨린|퍼뜨리겠|퍼트린|알린|알리겠|올린|올리겠|까발린|까발리겠|보낸|보내겠|말한|말하겠|이른|이르겠|신고한|신고하겠)다/, ASKS_FOR = /(?:돈|합의금|현금|만 ?원|입금|각서)[^.]*(?:요구|달라|내놓|보내|뜯|갈취)/;
/** Whether the words said along with what a clause tells of frighten or insult: those between marks before it, or those it ends in 다며 with. */
function saysInThreat(tokens: Eojeol[], { from, predicate: { first, last, quote } }: Frame): boolean {
  let shut = -1;
  for (let k = quote ?? last; k >= from; k--) if (tokens[k].closesQuote) { shut = k; break; }
  if (shut >= 0 && !SAID_ALONG.test(tokens[shut].text) && !/^(?:이?라)?(?:며|면서)|^하(?:며|면서)/.test(tokens[shut + 1]?.text ?? "")) return false;
  let opens = shut;
  while (opens > 0 && !tokens[opens].opensQuote) opens--;
  const end = shut >= 0 ? shut : quote ?? last;
  if (shut < 0 && !SAID_ALONG.test(tokens[end].text)) return false;
  const ways = bothWays(tokens.slice(shut >= 0 ? opens : Math.max(from, first - 2), end + 1)).map((words) => words.join(" "));
  return ways.some(isThreatening) || (ways.some((said) => TO_BE_SHOWN.test(said)) && ASKS_FOR.test(tokens.slice(end + 1, end + 6).map((t) => t.text).join(" ")));
}
/** 알리다, 보고하다, 신고하다: what one does to be helped. */
const ASKS_HELP = /(?:알리|신고하|보고하|말하|말씀드리|이야기하|얘기하|전화하|연락하|문의하|상담하|제보하|하소연하|털어놓|부탁하|요청하)$/;
/**
 * 센터장님께 보고함. 센터장님은 날이 밝으면 오겠다고 하심; 소장이 와서 유리값을 청구하겠다고 했다: whoever was just told of it, or has a post where
 * someone else did the harm, says what they will do and frightens no one.
 */
const calmly = (discourse: Discourse, { key, person }: Choice) =>
  !!person && !person.speaker && key !== discourse.harmer && !discourse.did.get(key) &&
  ((discourse.subject === ME && discourse.other === key && ASKS_HELP.test(discourse.stem)) || (!!discourse.harmer && discourse.harmer !== ME && (person.office || /(?:장|선생|경찰|경찰관|교사|직원|담당자?|조사관|형사|변호사|팀장|과장|부장)(?:님)?$/.test(person.text))));
/** 욕했어요 of 받았다고 저를 욕했어요, 협박을 of …다고 협박을 했어요: the words that say something, after what is said. */
const saidWith = ({ predicate: { quote, last } }: Frame, tokens: Eojeol[]) => (quote === undefined ? "" : /^(?:하|했|해|한|할|함|합|받|당)/.test(tokens[last].text) && last - 1 > quote ? tokens[last - 1].text : tokens[last].text);
/** 무섭다, 싫다, 그립다: what one feels about whoever stands right before it with 이 or 가. */
const FELT = /^(?:무섭|두렵|싫|밉|그립|부럽|고맙|원망스럽|역겹|징그럽|지긋지긋하|안쓰럽|불쌍하|걱정되|걱정스럽)$/;
/**
 * 언니 of 언니가 보고 싶어요, 저는 언니가 무서워요: whom the one who writes, or whoever it is told of, feels it about. Undefined where 이 or 가 is of
 * whoever feels it: 동생이 무섭대요, 동생이 무섭다고 해서.
 */
export function feltAbout(frame: Frame): Participant | undefined {
  const { predicate: { form, first, quote }, words, people, nested, out } = frame;
  if (quote !== undefined || form.copula || !(FELT.test(form.stem) || (form.stem === "보" && /보고 ?싶(?!어 ?[하했한해])/.test(words.join(" "))))) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), [one, another] = own.filter((p) => p.part === "subject"), said = /(?:대|대요|대서|다던데|답니다|다더라|다더라고요|댔어|댔어요)$/.test(words.at(-1)!);
  if (!one || another || one.speaker || one.office || !/^(?:이|가|께서)$/.test(one.particle) || one.at + 1 < first - 1) return undefined;
  return said && !own.some((p) => p.part === "topic") ? undefined : one;
}
/** 제 of 제가 돈을 빌린 사람은 이모예요: who did it, where the clause around it names the other. Undefined where it does not say, or says two. */
function doerOfNamed({ people, nested, out }: Frame) {
  if (!people.some((p) => p.named && isDoneTo(p))) return undefined;
  const [one, another] = people.filter((p) => !p.named && !nested.has(p) && !out.has(p) && /^(?:subject|topic)$/.test(p.part));
  return one && !another ? one : undefined;
}
/**
 * 제 of 언니가 말렸는데도 제가 또 때렸어요: the one who writes, where they alone are said to have done it and nothing tells that someone else says so
 * (제가 때렸다고 했어요, 제가 때렸대요) or saw it.
 */
function mineToTell({ predicate: { form, quote }, words, people, nested, out, noun, objects }: Frame) {
  if (quote !== undefined || form.copula || form.undergone || /(?:[다라냐자](?:며|면서|고|는)|[대래](?:요|서|더라[가-힣]*)?)[^가-힣]*$/.test(words.at(-1)!) || [noun, ...objects].some((word) => word && /^(?:걸|것|거|줄|모습|소리)$/.test(word))) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p)), [one, another] = own.filter((p) => p.part === "subject");
  return one?.speaker && !another && one.particle === "가" && !own.some((p) => p.part === "topic") ? one : undefined;
}
/** 고모 of 삼촌은 고모가 말려도: whoever 이 or 가 stands on right before what someone does, past the one it is told of (33 of the 34 marked so). Not 삼촌은 친구가 없어요. */
function nearerDoer({ predicate: { form, quote, first }, words, people, nested, out, noun, objects }: Frame) {
  if (quote !== undefined || form.copula || form.undergone || /[대래](?:요|서|더라[가-힣]*)?[^가-힣]*$/.test(words.at(-1)!) || /^(?:고맙|무섭|싫|좋|그립|부럽|밉)/.test(form.stem)) return undefined;
  if (!kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("onlyA")) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && p.at < first), told = own.filter((p) => p.part === "topic" && /^(?:은|는)$/.test(p.particle)), does = own.filter((p) => p.part === "subject" && /^(?:이|가|께서)$/.test(p.particle));
  return told.length === 1 && does.length === 1 && told[0].at < does[0].at && !does[0].mayOwn && !does[0].ifTheirs ? does[0] : undefined;
}
/**
 * 제가 이모한테 빌려준 돈을 안 갚아요, 언니가 카메라를 빌려갔는데 안 돌려줘요: whose giving back it is and to whom, or whose getting back and from whom, by the clause
 * inside that tells of the lending or else by what the text told before; null for whom neither says.
 */
function loanSides(frame: Frame, discourse: Discourse): { subject: string | null; other: string | null } | null {
  const pays = paysOf(frame);
  // 둘 다 안 돌려줘요: of more than the one last told of.
  if (!pays || frame.people.some((p) => (p.counted || MANY.test(p.text)) && !frame.nested.has(p))) return null;
  const loan = frame.lent ? loanOf(frame.lent, frame.objects, discourse) : discourse.loan && sameThing(frame.objects, discourse.loan.of) ? discourse.loan : null;
  if (!loan || loan.by === loan.to) return null;
  // 삼촌이 준 그림을 동생이 찢었어요: what was given is no longer the giver's.
  if (pays === "keeps") return { subject: loan.by, other: frame.lent && lendingOf(frame.lent) !== null ? loan.to : null };
  return pays === "gives" ? { subject: loan.by, other: loan.to } : { subject: loan.to, other: loan.by };
}
/**
 * 제가 이모한테 빌려준 (돈): the loan such a clause tells of. 이모가 빌려간 돈, 이모한테 빌려준 돈: from or to the one who writes, unless the text is of someone
 * else just then; and so is 빌려준 돈을 안 갚아요.
 */
function loanOf(inner: Frame, of: string[], discourse: Discourse): Loan {
  const sides = sidesOf(inner), key = (p: Participant | undefined) => (p ? whoIs(p, discourse) : null);
  let by = key(sides.by), to = key(sides.to);
  const one = by ?? to, mine = discourse.writer && one !== ME && [discourse.subject, discourse.topic].every((who) => !who || who === ME || who === one || who === "-" || who === "?");
  if (mine && one) { by ??= ME; to ??= ME; } else if (mine && lendingOf(inner) === "lends") to = ME;
  return { by, to, of };
}
/** Who or what the predicate of a clause may be about. */
export function subjectChoices(frame: Frame, said: string[], discourse: Discourse): Choice[] {
  // 깨뜨리셨습니다, 다녀가셨어요: said of someone one looks up to, and never of oneself.
  const facts = hashed(said), honours = said.includes("honour"), others = !!frame.notMe || (!!frame.menaces && discourse.people.some((p) => !p.speaker && !p.office) && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:subject|topic|loose)$/.test(p.part))) || (honours && frame.predicate.quote === undefined && !frame.predicate.form.copula) || CAME_FROM_OTHERS(frame) || standsBareBefore(frame) || isOfOthers(frame);
  const told = standings(frame, discourse), stands = (p: Participant | undefined) => p && told.some((s) => !s.nested && s.here.includes(p)) ? p : undefined;
  const from = frame.carries?.by, comesFrom = from && frame.carries!.how.way === "comes" && !from.speaker ? from : undefined;
  const doer = stands(comesFrom) ?? stands(saidToHaveDone(frame)) ?? stands(toldToHaveDone(frame)) ?? stands(frame.people.find((p) => p.does)) ?? stands(doerOfNamed(frame)) ?? stands(mineToTell(frame)) ?? stands(nearerDoer(frame)) ?? stands(doesItToMe(frame)), named = frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part));
  // 민재가 때리기 전에 제가 밀었어요, 제가 못 나가게 문을 잠갔어요: nor whoever stands only in a clause inside, where someone else is said to
  // be or it was done for them. 이서연이 저를 때리는 걸 봤어요: nor whoever is seen to do it.
  // 언니한테 남편이 때렸다고 말했어요: nor whoever is only in what was told.
  // 엄마한테 이르면 죽인다고 했어요: nor whoever is only in the condition of what is said.
  const onlyInside = (s: Standing) => s.nested && (named || s.here.some((p) => frame.ofIf?.includes(p)) || !!frame.tells || !!frame.carries || !!frame.meantFor?.some((p) => s.here.includes(p)) || ((seesOthers(frame) || !!frame.supposed) && s.here.every((p) => p.part === "subject")));
  // 언니가 말렸는데도 저를 때렸어요: nor whoever only stood by, unless the clause itself says so.
  const isAnother = (s: Standing) => (!s.here.length || s.nested) && (!!frame.notThem?.some((p) => (discourse.cast.who.get(p) ?? keyOf(p)) === s.person.key) ||
    (!!frame.stopper && !discourse.did.get(s.person.key) && (discourse.cast.who.get(frame.stopper) ?? keyOf(frame.stopper)) === s.person.key && discourse.people.some((k) => !k.speaker && !k.office && k.key !== s.person.key)));
  // 김민수한테 죽이겠다는 말을 들었어요, 언니한테 그만하라는 말을 했어요: nor whoever the words came from or went to.
  const isOtherSide = (s: Standing) => (!!from && from !== comesFrom && s.here.includes(from)) || isOfNews(frame, s, discourse);
  // 언니 얘기를 꺼냈어요, 언니 집에서 저를 때렸어요: nor whoever is only talked of, or whose place it only was.
  const isOnlyOf = (s: Standing) => s.here.length > 0 && s.here.every((p) => !!p.onlyOf || (p.owns === true && !p.speaker));
  // 아들이 보는 앞에서 저를 때렸어요: nor whoever only looks on.
  const looksOn = (s: Standing) => s.here.length > 0 && s.here.every((p) => p.part === "front");
  // 저 때문에 동생이 울었어요: nor whoever it is put down to. Not 저 때문에 망했다는 말을 들었어요, who hears it.
  const isCause = (s: Standing) => !s.nested && s.here.length > 0 && s.here.every((p) => p.cause) && !(frame.predicate.quote !== undefined && /^(?:들|듣)/.test(frame.words.at(-1)!));
  // 병원에서 이모가 넘어졌다고 전화가 왔어요: nor whom the call was about, after whoever it came from.
  const sender = frame.predicate.quote !== undefined && CAME_FROM_OTHERS(frame) ? frame.people.find((p) => !frame.nested.has(p) && (p.part === "source" || (p.part === "place" && p.particle === "에서"))) : undefined;
  const isToldOf = (s: Standing) => !!sender && !s.nested && s.here.length > 0 && s.here.every((p) => p.part === "subject" && p.at > sender.at);
  // 학교에서 담임이 화냈어요, 회사에서 팀장 화냄: nor the place, where someone does it there.
  const there = frame.predicate.quote === undefined && frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && (/^(?:이|가|께서|은|는)$/.test(p.particle) ? /^(?:subject|topic)$/.test(p.part) : p.part === "loose" && !p.particle && !p.office && p.at + 1 === frame.predicate.first));
  // 회사에 알리겠다고 문자가 왔어요: and never where something goes.
  const isPlace = (s: Standing) => s.here.length > 0 && s.here.every((p) => harmedAt(frame, p) || p.part === "place" && (there || (p.particle === "에" && !s.nested)));
  // 도윤이한테 그만두라고 했어요: nor whom it was said or given to. 해솔이한테 문자가 왔어요 is from them.
  const isHearer = (s: Standing) => !s.nested && s.here.length > 0 && s.here.every((p) => p.part === "dative") && !/(?:^|[가-힣])(?:오|날아들)$/.test(frame.predicate.form.stem) && !cameFromThem(frame);
  // 성윤서로부터 전달받아, 집주인한테서 돈을 받아 갔어요: nor whoever it was got from.
  const isGotFrom = (s: Standing) => !s.nested && s.here.length > 0 && s.here.every((p) => p.part === "source") && /(?:받|듣|들|얻|구하|빌리|배우|당하)$/.test(frame.predicate.form.stem);
  // 관리인이 달려와서 그 사람을 말렸어요: whoever came, and no one else.
  const comes = !doer && frame.comesTo && told.some((s) => s.person.key === discourse.subject) ? discourse.subject : null;
  // 이모가 빌려간 돈을 안 갚아요: whoever has it, unless the clause names someone of its own; and never whoever it is owed to.
  const loan = doer ? null : loanSides(frame, discourse), writes = (s: Standing) => !s.nested && s.here.some((p) => /^(?:subject|topic)$/.test(p.part));
  const asker = frame.asker ? whoIs(frame.asker, discourse) : null;
  // 언니가 보고 싶어요, 저는 언니가 무서워요: whoever it is told of feels it, or else the one who writes.
  // Asked who did it, the one who wrote the text said: no one else, then.
  const asked = askedFor(frame, "subject", told, facts, discourse);
  if (asked) return [asked];
  const felt = feltAbout(frame), feeler = felt ? told.find((s) => !s.nested && s.here.some((p) => p.part === "topic"))?.person.key ?? told.find((s) => s.person.speaker)?.person.key : null;
  const payer = loan?.subject && !told.some(writes) && told.some((s) => s.person.key === loan.subject) ? loan.subject : null, owed = (s: Standing) => !!loan && s.person.key === loan.other && !writes(s);
  // 저랑 동생을 때렸어요: nor anyone it was done to.
  // 누가 제 차를 긁었어요, 모르는 번호로 문자가 왔어요: no one the text names. 모르는 번호로 문자를 받았어요 is of the one who got it.
  if (frame.unknownDoer && !frame.predicate.form.undergone && !kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects))?.includes("hasB")) {
    // 누군가 뒤에서 쳤어요: and no one who is told of elsewhere.
    const someone = told.filter((s) => !s.nested && s.here.some((p) => NO_ONE_IN_PARTICULAR.test(p.text) && p.part !== "front"));
    if (!someone.length) return [{ key: "?", kind: "unknown", ...weighed(["unknown"], facts) }];
    // 아들은 등 뒤에서 누군가 일부러 밀었는데: whoever that was, and not the one it is told of.
    if (someone.length === 1 && !told.some((s) => !someone.includes(s) && !s.nested && s.here.some((p) => p.part === "subject")))
      return someone.map((s) => ({ key: s.person.key, kind: "person", person: s.person, here: s.here[0], ...weighed(statesOf(s, discourse, frame, told.length), facts, stoodAs(s.person, discourse)) }));
  }
  // 누가 제 자전거를 긁어 놨어요. 어제는 제 사물함을 부숴 놨어요: someone the text does not name again (all of the 10 marked so). Not 박지훈한테 따졌더니 욕을 했어요.
  if (discourse.nobody && !frame.aside && !frame.upon && !!harmerOf(frame, "A", null) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose|source|dative)$/.test(p.part) && !p.speaker) && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part)))
    return [{ key: "?", kind: "unknown", ...weighed(["unknown"], facts) }];
  // 건물 주인한테 욕을 들었다. … 나한테 그랬다: whoever did the harm told before.
  // 전 남자 친구가 기다렸어요. 동료가 나와 줬어요. 그런데도 제 팔을 잡아끌었어요: or whoever was told of before the one who helped.
  // 이모부가 물건을 던지셨어요. 사촌 언니는 이어폰을 끼고 있었어요. 하루는 제 노트북까지 부쉈어요: nor whoever else did something of no matter to anyone.
  // 은찬이가 기사님이 고함을 질렀다고 말했어요. 며칠 뒤에는 은성이 머리를 쥐어박았다고 했어요: whoever that account is of.
  const accused = frame.hearsay && discourse.accused && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.mayOwn && /^(?:subject|topic|loose)$/.test(p.part)) ? discourse.accused.who : null;
  // 갈현주 선생님은 한숨을 쉽니다. 수간호사 선생님은 다 그렇다고 하셨습니다. 제 볼펜을 빼앗아 던졌습니다: of those told of, the last who did not help and is spoken of alike.
  const alikeInTone = (key: string) => frame.predicate.quote !== undefined || !discourse.polite.has(key) || discourse.polite.get(key) === !!honours;
  const leading = discourse.leads.slice().reverse().find((key) => !discourse.helpers.has(key) && !discourse.fellows.has(key) && !discourse.onlookers.has(key) && alikeInTone(key)) ?? discourse.lead;
  const culprit = accused ?? discourse.harmer ?? discourse.newcomer ?? leading;
  const toHarm = !!harmerOf(frame, "A", null) || !!frame.leadsToHarm || !!frame.menaces || (frame.predicate.quote !== undefined && frame.words.slice(1).some((word) => SAID_IN_HARM.test(word) || /^(?:소리|고함|악을|언성|화를|성을)/.test(word))) || (/^(?:화|성|짜증|신경질|역정)$/.test(frame.noun ?? "") && frame.predicate.form.stem === "내");
  // 다음 날 최민석을 만났어요. 어깨를 툭 치면서 괜찮냐고 물었어요: maybe whomever I had just met. Not 그 뒤로도 저를 때렸어요.
  const justMet = !!discourse.met && discourse.met.key !== discourse.harmer && discourse.clock - discourse.met.at <= 2;
  // 점장이 경찰을 불렀어요. 끌려 나가면서 욕을 했어요: whoever did the harm, and not whoever called for help.
  const taken = !!discourse.harmer && discourse.harmer !== ME && (TAKEN_IN.test(frame.predicate.form.stem) || ((TAKEN_OFF.test(frame.predicate.form.stem) || (LEAVES.test(frame.predicate.form.stem) && (!!frame.leadsToHarm || !!frame.menaces))) && discourse.called !== null && discourse.clock - discourse.called <= 4)) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) ? discourse.harmer : null;
  const lone = !!culprit && (culprit === accused || culprit === discourse.introduced || (culprit === discourse.newcomer && !discourse.harmer) || (culprit === discourse.harmer && ((!discourse.rivals.size && !justMet) || !!frame.continues)) || ((!!discourse.idle || discourse.helpers.has(discourse.subject ?? "")) && culprit !== discourse.idle && !discourse.helpers.has(culprit))) && (!!harmerOf(frame, "A", null) || !!frame.menaces ||
    // 저를 솥 앞에 세우고 비웃었습니다: what the same one goes on from. Not 거절하자 고함을 질렀습니다, which someone else did before it.
    (!!frame.leadsToHarm && /^(?:and|while)$/.test(frame.predicate.link) && frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:object|dative|genitive)$/.test(p.part))) ||
    (frame.predicate.quote !== undefined && frame.words.slice(1).some((word) => SAID_IN_HARM.test(word) || /^(?:소리|고함)/.test(word))) || /^(?:사과하|반성하|발뺌하|잡아떼|우기)$/.test(frame.noun === "사과" ? "사과하" : frame.predicate.form.stem)) &&
    !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && !/^(?:dative|object|genitive|place|front)$/.test(p.part) && !(p.speaker && p.part === "loose" && (/^(?:까지|마저|만)$/.test(p.particle) || (p.particle === "도" && discourse.victim !== ME))) && !p.mayOwn) && !frame.people.some((p) => whoIs(p, discourse) === culprit && !frame.nested.has(p));
  const later = frame.later && !frame.later.speaker ? whoIs(frame.later, discourse) : null;
  // 물었더니 중학생 형이 돈 안 가져오면 때리겠다고 했대요: whoever stands before what they said, and not the one who tells of it.
  const sayer = frame.ofTeller && frame.predicate.quote !== undefined ? frame.people.find((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part)) : undefined;
  // 다른 엄마들까지 합세해서 저를 강퇴시켰어요: nor of anyone but whoever came to it in the same sentence.
  const others_ = !!frame.goesOn && !!discourse.subject && discourse.subject !== culprit;
  // 나는 오빠한테 그만 자라고 했어. 그러자 내 팔을 꽉 잡았어: whoever I had just spoken to.
  // 제가 내려가서 왜 그러냐고 따졌어요. 그러자 제 멱살을 잡았어요: and whoever did harm before, where it is not written whom I took it up with.
  const another = discourse.harmer !== null && discourse.harmer !== ME && discourse.other !== discourse.harmer && discourse.spokenTo !== discourse.other, takenUp = !!frame.upon && discourse.subject === ME && another && TAKEN_UP_WITH.test(discourse.spoke) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) ? discourse.harmer : null;
  // 점장님이 월급을 안 줬어요. 최유나는 그만뒀어요. 따졌더니 욕을 했어요: whoever withheld it, once I had taken it up (all of the 10 marked so).
  const owing = toHarm && discourse.harmer === null && discourse.tookUp && discourse.wronger && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) ? discourse.wronger : null;
  const answers = takenUp ?? (frame.upon && !another && discourse.subject === ME && discourse.other && discourse.other !== ME && told.some((s) => s.person.key === discourse.other && !s.person.office) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) ? discourse.other : null);
  const accused_ = discourse.cast.form?.accused ?? null;
  const doer_ = later ?? answers ?? taken ?? (harmedToo(frame, discourse) ? discourse.harmer : null) ?? (sayer && whoIs(sayer, discourse)) ?? (frame.headed && !frame.headed.speaker && (!!harmerOf(frame, "A", null) || !!frame.menaces || !!frame.leadsToHarm) ? whoIs(frame.headed, discourse) : null) ?? owing ?? (lone && !others_ ? culprit : frame.soToMe ? discourse.harmer : null) ??
    // 가해자: 박지훈 … 뺨을 때렸습니다: by whoever the form says did it, until someone else is told to have.
    (accused_ && (toHarm || frame.menaces || (frame.predicate.quote !== undefined && INSULT.test(frame.words.join(" ")))) && !frame.aside && (discourse.harmer === null || discourse.harmer === ME || discourse.harmer === accused_) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part)) ? accused_ : null) ??
    // 고객 환불 요구. 직원 전소민 응대. 컵을 던짐: by the one who came.
    (discourse.came && !discourse.helpers.has(discourse.came) && !frame.aside && (toHarm || frame.menaces) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && (p.speaker || /^(?:subject|topic|loose)$/.test(p.part))) ? discourse.came : null), again = doer_ && doer_ !== ME && told.some((s) => s.person.key === doer_) ? doer_ : null;
  // 나 잘못한 거 있음. 화나서 시우 폰 던져서: the one who owns up to it, and not whose it was.
  const owns = frame.roused && !frame.notMe && !!harmerOf(frame, "A", null) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && (/^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && p.at + 1 === frame.predicate.first))) || inReturn(frame, discourse) ? told.find((s) => s.person.speaker)?.person.key : undefined;
  // 조카가 보고 있었습니다. 그다음에는 저에게도 욕을 했습니다: nor whoever was only there, where someone else was told to have done harm.
  const isAddressed = (s: Standing) => !s.here.length && discourse.addressed.has(s.person.key) && !!harmerOf(frame, "A", "B");
  // 전남편 전화. "…"고 함. 통화 끝나고 언니한테 얘기함: nor whoever is only told of it afterwards.
  const isToldLater = (s: Standing) => !s.here.length && s.recency < 0 && s.later > 0 && !!harmerOf(frame, "A", null) && (toldAfterwards(s.person.key, discourse) ||
    // 고객 환불 요구. 컵을 던짐. 매니저 이광수 사과: nor whoever only comes to settle it.
    !!discourse.ahead.find(({ person }) => (discourse.cast.who.get(person) ?? keyOf(person)) === s.person.key)?.helps);
  // 바트 씨가 못 알아듣자 머리를 내리쳤습니다: nor whoever it came after, where someone else was told to have done harm.
  const isTrigger = (s: Standing) => !s.here.length && !!frame.trigger && s.person.key === whoIs(frame.trigger, discourse) && !!culprit && culprit !== s.person.key;
  // 시아버지는 미안하다고 하셨습니다. 올해 설에는 제 팔을 꼬집었습니다: nor whoever was told of with 시, where the clause has none and someone else was told of so.
  const fits = (s: Standing) => discourse.polite.get(s.person.key) === (honours ? true : false), unlike = !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic)$/.test(p.part)) && toHarm && told.some((s) => !s.here.length && !s.person.speaker && fits(s));
  const isUnlike = (s: Standing) => unlike && !s.here.length && !s.person.speaker && discourse.polite.has(s.person.key) && !fits(s);
  // 저를 때리고 동생까지 때렸어요: nor whoever it is done to next.
  const isNext = (s: Standing) => toHarm && !s.here.length && s.recency < 0 && discourse.ahead.some(({ person, far }) => far <= 2 && isDoneTo(person) && whoIs(person, discourse) === s.person.key);
  // 형한테 욕을 했고 저한테도 했어요: nor whoever the same was just done to.
  const isAlike = (s: Standing) => !s.here.length && !!frame.alike?.some((p) => whoIs(p, discourse) === s.person.key);
  // 복순 언니와 저를 다른 층으로 갈라놓았어요. 1월에는 제 대걸레를 부러뜨렸어요: nor whoever it was done to as well.
  // Not B도 이에 맞서 A의 정강이를 찼으며, 시아버지가 대신 갚고 도련님을 나무라셨어요, which go on of the same one.
  const goesOnOf = (s: Standing) => !!frame.goesOn && discourse.subject === s.person.key;
  // 그런데도 이랑 씨가 만든 접시를 던져 깨뜨렸습니다: nor whoever made it, where someone else was told of before. Not 최유나가 어제 산 우산을 저한테 던졌어요.
  const isMaker = (s: Standing) => s.nested && toHarm && !!culprit && culprit !== s.person.key && culprit !== ME && s.here.some((p) => /^(?:subject|topic)$/.test(p.part) && !!frame.madeBy?.includes(p));
  // 고모부가 던진 컵에 맞았어요: nor is it whoever threw it that was hit.
  const isThrower = (s: Standing) => !!frame.again && harmerOf(frame, null, "B") === "B" && s.person.key === whoIs(frame.again, discourse);
  // 떼어 놓았어요. 그 뒤로도 저를 협박했어요: nor whoever helped, where the text tells of someone else who did not.
  // 견우 쌤은 나가 버림. 계약서를 찢었어: nor whoever had just gone, once someone else was told to have done harm (35 of the 42 marked so, and the rest went on with it).
  // 커피를 사 줬어요. 그 뒤로도 저를 밀쳤어요: nor whoever was kind, once someone else was told to have done harm (none of the 102 marked so).
  const isApart = (key: string) => discourse.helpers.has(key) || discourse.onlookers.has(key) || ((discourse.kindly.has(key) || discourse.gone.has(key)) && !!(discourse.harmer ?? discourse.came ?? accused_) && (discourse.harmer ?? discourse.came ?? accused_) !== key && !discourse.did.get(key));
  const isHelper = (s: Standing) => !s.here.length && !goesOnOf(s) && isApart(s.person.key) && toHarm && told.some((o) => o !== s && !o.person.speaker && !o.person.office && !o.nested && o.recency >= 0 && !isApart(o.person.key));
  const isFellow = (s: Standing) => !s.here.length && !goesOnOf(s) && !s.person.speaker && discourse.fellows.has(s.person.key) && toHarm && !!culprit && culprit !== ME && culprit !== s.person.key;
  // 금희 씨도 당했대요. 둘이 같이 기록하고 있어요. 어제는 저를 도둑이라고 불렀어요: nor the two of them, of whom the one who writes is one.
  const isBoth = (s: Standing) => !s.here.length && !goesOnOf(s) && TWO.test(s.person.text) && toHarm;
  // 나가라고 소리를 질렀어요, 돈이 없어졌다고 화를 냈어요: not the one who writes, unless the clause says so (3 of the 137 marked so, where it does not).
  const { quote: quote_, first: first_, last: end_ } = frame.predicate, shouts = !frame.aside && quote_ !== undefined && quote_ < end_ && LOUD.test(frame.words.slice(quote_ - first_ + 1).join(" ")) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part));
  // 하윤이 책가방을 던지셨어요: nor whose it is, where someone else was told to have done harm. Not 박지훈이, whose 이 is no part of a name.
  const isOwner = (s: Standing) => toHarm && !s.nested && s.here.length > 0 && s.here.every((p) => p.mayOwn && /^[가-힣]{2}$/.test(p.text)) && !!culprit && culprit !== s.person.key;
  const isMeRetold = (s: Standing) => !!frame.retold && s.person.speaker && !s.here.length && (toHarm || !!harmerOf(frame, null, "B"));
  // 고모 저 말고 삼촌한테 전화함: nor the one who writes, for whom someone else was taken and who can have called no one in their own place.
  const isPassedOver = (s: Standing) => s.person.speaker && s.here.length > 0 && s.here.every((p) => frame.out.has(p)) && told.some((o) => !o.person.speaker && !o.nested && o.here.some((p) => /^(?:subject|topic|loose)$/.test(p.part) && !frame.out.has(p)));
  // 나래가 돈을 달래서 못 준다고 했어요: nor is it whoever asked that refuses (none of the 21 marked so).
  const isAsking = (s: Standing) => !s.here.length && discourse.asking === s.person.key && REFUSES.test(` ${frame.words.join(" ")} `);
  // 경찰에 신고했더니 저를 때렸어요: nor whoever was only turned to (none of the marked harms is by one of these).
  const isTurnedTo = (s: Standing) => toHarm && !s.here.length && discourse.placed.has(s.person.key);
  const isMeShouting = (s: Standing) => shouts && s.person.speaker && told.some((o) => !o.person.speaker);
  const isIdle = (s: Standing) => !s.here.length && !goesOnOf(s) && (s.person.key === discourse.idle || discourse.helpers.has(s.person.key)) && !!culprit && culprit !== s.person.key && toHarm;
  const all = told.filter((s) => (owns ? s.person.key === owns : again ? s.person.key === again : isIdle(s) || isAddressed(s) || isToldLater(s) || isTrigger(s) || isUnlike(s) || isAlike(s) || isNext(s) || isFellow(s) || isBoth(s) || isThrower(s) || isHelper(s) || isMaker(s) || isGotFrom(s) || isMeShouting(s) || isMeRetold(s) || isOwner(s) || isPassedOver(s) || isTurnedTo(s) || isAsking(s) ? false : feeler ? s.person.key === feeler : doer ? !s.nested && s.here.includes(doer) : payer ? s.person.key === payer : comes ? s.person.key === comes : !owed(s) && !(asker === s.person.key && !writes(s)) && !(others && s.person.speaker) && !isTheOther(frame, s, discourse) && !onlyInside(s) && !isAnother(s) && !isOnlyOf(s) && !isOtherSide(s) && !looksOn(s) && !isPlace(s) && !isHearer(s) && !isCause(s) && !isToldOf(s) && !(!s.nested && s.here.length && s.here.every(isDoneTo))));
  const count = all.filter((s) => !s.person.speaker).length;
  // 엄마와 아빠가 서로 욕을 했어요: one of the two.
  const own = (s: Standing) => (s.nested ? undefined : s.here[0]), two = frame.each ? all.filter((s) => all.some((t) => t !== s && areTogether(own(t), own(s)))) : [];
  const choices: Choice[] = (two.length ? two : all).map((s) => ({
    key: s.person.key, kind: s.person.speaker ? "me" : s.person.office ? "office" : "person", person: s.person, here: s.nested ? undefined : s.here[0],
    ...weighed(statesOf(s, discourse, frame, count), facts, stoodAs(s.person, discourse)),
  }));
  if ((doer || payer || comes || feeler || again || owns) && choices.length) return choices;
  choices.push({ key: "-", kind: "thing", ...weighed(["thing"], facts) });
  choices.push({ key: "?", kind: "unknown", ...weighed(["unknown"], facts) });
  return choices;
}
/** Which of the two whoever did the harm is, where the one who wrote the text was asked for them: 때렸어요 its subject, 맞았어요 the other. */
function askedFor(frame: Frame, part: "subject" | "other", told: Standing[], facts: ReturnType<typeof hashed>, discourse: Discourse): Choice | undefined {
  const one = frame.answered && (harmerOf(frame, "subject", "other") ?? "subject") === part ? told.find((s) => s.person.key === whoIs(frame.answered!, discourse)) : undefined;
  return one && { key: one.person.key, kind: one.person.speaker ? "me" : one.person.office ? "office" : "person", person: one.person, here: one.nested ? undefined : one.here[0], answered: true, ...weighed(statesOf(one, discourse, frame, told.length), facts, stoodAs(one.person, discourse)) };
}
/** Whoever the rules leave out for the subject or the other of a clause, and may be it all the same where an encoder that has read the whole text is sure of it. */
function leftOut(frame: Frame, said: string[], discourse: Discourse, kept: Choice[], but?: string): Choice[] {
  // 누가 뒤에서 밀었어요, 제가 컵을 던졌어요: not where the clause itself says who, or that no one knows.
  if (frame.unknownDoer || kept.some(({ here }) => here && !frame.nested.has(here) && !frame.out.has(here) && (but === undefined ? /^(?:subject|topic)$/ : /^(?:object|dative|source)$/).test(here.part))) return [];
  const facts = hashed(said), told = standings(frame, discourse).filter((s) => s.person.key !== but), count = told.filter((s) => !s.person.speaker).length, have = new Set(kept.map((choice) => choice.key));
  // 막냇동생한테 두고 보자고 했어, 이모 우산을 꺾음: nor whoever the clause gives another part.
  return told.filter((s) => !have.has(s.person.key) && !s.here.length).map((s) => ({
    key: s.person.key, kind: s.person.speaker ? "me" as const : s.person.office ? "office" as const : "person" as const, person: s.person, here: undefined,
    ...weighed(statesOf(s, discourse, frame, count), facts, stoodAs(s.person, discourse)),
  }));
}
/** An act is no harm, whatever its verb, where an encoder that has read the whole text takes it for none sooner than for harm. */
const NO_HARM = 0.5;
/** How likely all of those the rules leave out are together: of the marked harms, one in twenty is by someone they leave out. */
const LEFT_OUT = 0.1;
/** The scores of the choices the rules keep, and of those they leave out. */
const withLeftOut = (kept: number[], out: number[]): number[] =>
  out.length ? [...shares(kept).map((p) => Math.log((1 - LEFT_OUT) * Math.max(p, 1e-12))), ...shares(out).map((p) => Math.log(LEFT_OUT * Math.max(p, 1e-12)))] : kept;
/** 넘어질 뻔한 저를 잡았어요, 휘청하자 팔을 잡았어요; 팔을 잡아 줘서 안 넘어졌어요; 제 팔을 잡았어요. 안 그랬으면 넘어질 뻔했어요: told before it, or by what would have been. */
function keepsFromFalling(text: Told[], s: number, frame: Frame): boolean {
  const said = (told: Told | undefined, from = 0, to?: number) => told?.tokens.slice(from, to).map((t) => t.text).join(" ") ?? "";
  const FALLS = /(?:넘어|떨어|쓰러|미끄러)(?:질 ?뻔|지려|지는|질 것)|휘청|비틀거/, before = `${said(text[s - 1])} ${said(text[s], 0, frame.predicate.first)}`, after = said(text[s], frame.predicate.last), next = said(text[s + 1]);
  return FALLS.test(before) || /잡아 ?[줘준줬주]/.test(after) || (/(?:안|못) ?(?:넘어|떨어|다[쳤치])|(?:넘어|떨어|다치)지 ?(?:지 )?않/.test(after) && !/려고 ?(?:버|애|했)/.test(after)) || (/^(?:안 그랬으면|아니었으면|그러지 않았으면|하마터면|덕분에)/.test(next) && /뻔|않|안 /.test(next));
}
/** 화를 냈어요, 소리를 질렀어요, 협박했어요: how something was said, in harm. */
const LOUD = /(?:화|성|짜증|신경질|역정)(?:를|을)? ?(?:내|냈|낸|냄)|소리(?:를)? ?(?:지|질|치|쳤|친|침)|고함|욕(?:을|설|했|하|함)|협박|위협|윽박|비웃|호통/;
/** Whoever stands alone in a clause of harm with 도, 까지 or 마저 on them: 저도 때렸어요, 할머니까지 밀쳤어요. */
function aloneToo(frame: Frame): Participant | undefined {
  const own = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && /^(?:subject|topic|loose|object|dative)$/.test(p.part));
  return !frame.aside && own.length === 1 && /^(?:도|까지|까지도|마저)$/.test(own[0].particle) && !frame.predicate.form.undergone && harmerOf(frame, "A", null) === "A" ? own[0] : undefined;
}
/** 박지훈이 저를 때려서 저도 때렸어요: whether I did the same in turn to whoever had just done it to me. */
const inReturn = (frame: Frame, discourse: Discourse) => !!aloneToo(frame)?.speaker && aloneToo(frame)!.particle === "도" && discourse.victim === ME && !!discourse.harmer && discourse.harmer !== ME;
/** 할머니가 말렸어요. 그러다 할머니도 밀쳤어요, 동생까지 때렸어요: whoever it was done to as well, by the one who did the harm before. */
function harmedToo(frame: Frame, discourse: Discourse): string | null {
  const one = aloneToo(frame), key = one && !one.speaker && !one.office ? whoIs(one, discourse) : null;
  // 엄마까지 소리를 질렀어요, 팀장님까지 욕을 했어요: by them as well.
  if (one?.part === "subject" && /^(?:욕|욕설|소리|고함|화|성|짜증|막말|폭언|신경질|핀잔|면박|잔소리)$/.test(frame.noun ?? "")) return null;
  return key && discourse.harmer && discourse.harmer !== key && !discourse.did.get(key) && (one!.particle !== "도" || discourse.helpers.has(key) || discourse.onlookers.has(key)) ? key : null;
}
/** The facts of a clause whose subject is chosen. */
export const factsWith = (facts: string[], subject: Choice, frame: Frame) => [...facts, `s:${subject.kind}`, `s:${subject.kind}@${subject.here?.part ?? "no"}`, `s:${subject.kind}+${frame.predicate.form.stem}`];
/** 일하다, 출근하다: what one does with no one in particular. */
const GOES_TO_WORK = /^(?:일하|근무하|출근하|퇴근하|출퇴근하|알바하|아르바이트하|야근하)$/;
/** 욕, 험담, 흉: what is said about someone, to whoever hears it. 신고하다, 고소하다: and what one does about them, before an office. */
const SAID_ABOUT = /^(?:욕|험담|흉|뒷담|뒷담화|뒷말|뒷얘기|뒷이야기|비방)$/, ACTS_ON = /^(?:욕하|험담하|흉보|뒷담화하|뒷담하|비방하|헐뜯|신고하|고소하|고발하|고자질하|제소하|기소하)$/;
/** 제 of 시어머니가 남편한테 제 욕을 했어요, 박지훈 of 제가 박지훈을 경찰에 신고했어요: whom it is about, where someone else is the one told of it. */
function aboutWhom({ people, nested, out, noun, objects, nounAt, predicate: { form, first } }: Frame): Participant | undefined {
  const own = people.filter((p) => !nested.has(p) && !out.has(p));
  if (!own.some((p) => /^(?:dative|place)$/.test(p.part) || (p.office && !/^(?:subject|topic)$/.test(p.part)))) return undefined;
  const whose = [noun ?? "", ...objects].some((word) => SAID_ABOUT.test(word)) ? own.find((p) => p.part === "genitive" || (p.part === "loose" && !p.particle && !p.office && p.at + 1 === (nounAt ?? first - 1))) : undefined;
  return whose ?? (ACTS_ON.test(form.stem) ? own.find((p) => p.part === "object" && !p.office) : undefined);
}
/** Whom the act may be done to, by or with, the subject chosen. */
/** 때렸을 수도 있어요, 긁은 것 같기도 해요, 때렸을 거예요, 그랬을지도 몰라요. */
const MAY_BE = new RegExp(`[을를ㄹ가-힣] ?수(?:도|가)? 있(?:어요?|습니다|다|죠|지|겠|을|는데요?|거든요?|음)[^가-힣]*$|(?:거|것) ?같기도|[${PAST}]을 ?(?:거|것|겁|테)|[${PAST}]겠(?:죠|지|지요)|[${PAST}]을지도`);
/** 때리겠죠, 때리겠지요, 때릴 거예요, 때릴 겁니다, 때릴 테니까. Not 동전을 확 던지는 거야, as one tells what happened. */
const isYetToBe = (said: string) => /[가-힣]겠(?:죠|지|지요)[^가-힣]*$/.test(said) || finalOf(/([가-힣]) ?(?:거예요|거에요|거야|겁니다|것입니다|거죠|거지요?|텐데요?|테니까?)[^가-힣]*$/.exec(said)?.[1] ?? "") === "ㄹ";
/** 때릴 것 같아서, 밀칠 듯해서: as it seemed it would be. */
const foreseen = (words: string[]) => words.some((word, k) => finalOf(word) === "ㄹ" && (/^(?:것|거|듯)(?:만|은|도|이)?$/.test(words[k + 1] ?? "") ? /^(?:같|하|해|했|싶)/.test(words[k + 2] ?? "") : /^(?:것|거|듯)(?:같|하|해|했|싶)/.test(words[k + 1] ?? "")));
/** 욕을 먹다, 협박을 당하다; 폭행을 당하다; 얻어맞다, 걷어차이다: harm that is named by the word for what one went through. */
const WORDS_TAKEN = /^(?:쌍?욕|욕설|폭언|막말|협박|위협|공갈|놀림|조롱|비웃음|모욕|망신|면박|핀잔|구박|악담|성희롱|인격모독|인신공격|호통)$/, BLOWS_TAKEN = /^(?:폭행|구타|폭력|손찌검|매질|발길질|주먹질|린치|집단폭행|집단구타|추행|성추행|강제추행|성폭행|몰매|뭇매)$/;
const TAKES_IT = /^(?:당하|받|듣|먹|얻어먹|맞)$/, HIT = /^(?:얻어맞|두들겨맞|두드려맞|처맞|걷어차이|꼬집히|할퀴이|밀쳐지|쥐어박히|떠밀리)$/;
function wentThrough({ noun, objects, aside, thing, predicate: { form, quote, first } }: Frame, tokens: Eojeol[]): "violence" | "threat" | null {
  // 사물함이 발로 차여 찌그러졌어요: a thing, and no one.
  if (quote !== undefined || form.copula || aside === "heard" || thing) return null;
  const joined = /^(.+?)(당하|받|듣|먹|맞)$/.exec(form.stem), what = joined && TAKES_IT.test(joined[2]) ? joined[1] : TAKES_IT.test(form.stem) ? noun ?? nounWith(form.stem, objects) ?? tokens[first - 1]?.stem : undefined;
  if (what && WORDS_TAKEN.test(what)) return "threat";
  if ((what && BLOWS_TAKEN.test(what)) || HIT.test(form.stem)) return "violence";
  return form.stem === "차이" && /^(?:발|발길|무릎|구둣발)(?:로|질로)$/.test(tokens[first - 1]?.text ?? "") ? "violence" : null;
}
/** 내담자, 피해 학생, 신고인: whom a record is kept of, by someone who has no part in it. */
const OF_RECORD = /^(?:내담자|상담자|의뢰인|호소인|신고인|고소인|피해자|피해 ?(?:학생|아동|직원|근로자|노인)|신고 ?(?:학생|직원|근로자)|대상자|대상 ?학생|입소자|이용자|수급자|환자|아동)(?:\s?[가-힣A-Z]{1,4})?(?: ?(?:님|씨|군|양))?$/;
export function otherChoices(frame: Frame, facts: string[], discourse: Discourse, subject: Choice): Choice[] {
  const about = hashed(factsWith(facts, subject, frame));
  const all = standings(frame, discourse), count = all.filter((s) => !s.person.speaker).length;
  // 어제 학교에서 맞았어요. Asked by whom: 최유나요.
  const asked = subject.key !== (frame.answered && whoIs(frame.answered, discourse)) ? askedFor(frame, "other", all, about, discourse) : undefined;
  if (asked) return [asked];
  // 박지훈이랑 최유나가 제 가방을 뒤졌어요: both did it, and neither to the other. Not 둘이 싸웠어요, 만났어요.
  const noun = frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects), does = kindOfPredicate(frame.predicate.form.stem, noun);
  // 언니랑 회사를 고소했어요 is done to the company; 동업자랑 가게를 차렸어요 is not done to the shop.
  const toPlace = /^(?:communication|threat|violence)$/.test(sortOf(frame.predicate.form.stem, [...(noun ? [noun] : []), ...frame.objects]) ?? "");
  const other = (s: Standing) => s.person.key !== subject.key, own = (s: Standing) => (s.nested ? undefined : s.here[0]);
  const takes = (s: Standing) => /^(?:object|dative|source)$/.test(own(s)?.part ?? "") && (!s.person.office || own(s)!.part !== "object" || toPlace);
  // 윤 대리와 오 주임이 연락했습니다: with each other, unless it says to whom.
  // Not 남편과 시어머니가 이혼 이야기를 꺼냈어요, which both bring up.
  const talks = TALKS.test(noun ?? frame.predicate.form.stem) && (!noun || /^(?:하|나누|주고받|오가|되)$|(?:^|[가-힣])하$/.test(frame.predicate.form.stem));
  const oneWay = !!does && !does.some((k) => k.endsWith("C")) && !(talks && !all.some((s) => other(s) && takes(s)));
  // 이모한테 빌린 돈을 갚았어요: to whoever lent it, unless the clause says to whom.
  // 이모가 부탁해서 돈을 보내 줬어요: to whoever asked.
  // 점장님이 월급을 안 줬어요. 전화했더니: with whoever withheld it (all of the 26 marked so).
  const loan = loanSides(frame, discourse), due = (frame.again && whoIs(frame.again, discourse)) ?? loan?.other ?? (frame.asker ? whoIs(frame.asker, discourse) : null) ?? (subject.key === ME && takesItUp(frame) ? discourse.wronger : null), payee = due && all.some((s) => other(s) && s.person.key === due) && !all.some((s) => other(s) && s.person.key !== due && takes(s)) ? due : null;
  // 신고했더니 제 동생을 협박했어요: whoever I reported did that, and is not the one they did it to.
  const nextDoneTo = new Set(answered(frame) ? doneToNext(discourse).map((p) => whoIs(p, discourse) ?? "") : []);
  const partners = frame.each ? all.filter((s) => other(s) && (areTogether(subject.here, own(s)) || (own(s)?.part === "comitative" && !!subject.here))) : [];
  // 저만 욕한 게 아니라 제 동생도 욕했어요, 아빠 엄마 때렸어: the form says whom. 경찰에 돈을 뺏겼다고 신고했어요: and so it does who is told.
  // 이모부가 저를 때렸어요. 사촌 동생도 똑같이 맞았어요: by the same one.
  const asWell = !!subject.here && (/^(?:도|까지|마저)$/.test(subject.here.particle) || frame.words.some((word) => /^(?:똑같이|마찬가지로)$/.test(word))) && discourse.harmer !== ME && discourse.harmer !== subject.key && !!harmerOf(frame, null, "?") && !all.some((s) => other(s) && !!own(s)) ? discourse.harmer : null;
  // 7번 손님이 사과했어요. 9번 손님이 욕을 했어요: at whoever just spoke to them, where it does not say (116 of the 129 marked so, and most of the rest told them to stop).
  const spoke = discourse.other === subject.key && discourse.subject && discourse.subject !== subject.key && !frame.again && (!!harmerOf(frame, "A", null) || !!frame.menaces || !!frame.leadsToHarm) && !discourse.helpers.has(discourse.subject) && !discourse.onlookers.has(discourse.subject) && !all.some((s) => other(s) && !!own(s)) ? discourse.subject : null;
  const returned = subject.key === ME && inReturn(frame, discourse) ? discourse.harmer : null, too = harmedToo(frame, discourse);
  const against = aboutWhom(frame);
  // 저를 꼬집었어요. 그런데도 또 꼬집었어요: the same one doing the same again, to the same (all of the 24 marked so).
  const same = discourse.struck === frame.predicate.form.stem && subject.key === discourse.harmer && frame.predicate.quote === undefined && !frame.again && !all.some((s) => other(s) && !!own(s)) ? discourse.victim : null;
  const ofRecord = frame.predicate.quote !== undefined && discourse.victim && discourse.victim !== ME && discourse.victim !== subject.key && (frame.menaces || frame.toYou || !!frame.ofIf || !!harmerOf(frame, "A", null)) &&
    all.some((s) => other(s) && s.person.key === discourse.victim && OF_RECORD.test(s.person.text)) && !all.some((s) => other(s) && s.person.key !== discourse.victim && takes(s)) ? discourse.victim : null;
  const whom = partners.length ? [] : against && all.some((s) => other(s) && s.here.includes(against)) ? all.filter((s) => other(s) && s.here.includes(against)) : returned && all.some((s) => s.person.key === returned) ? all.filter((s) => s.person.key === returned) : same && all.some((s) => s.person.key === same) ? all.filter((s) => s.person.key === same) : frame.ofOwner && all.some((s) => other(s) && s.here.includes(frame.ofOwner!)) ? all.filter((s) => other(s) && s.here.includes(frame.ofOwner!)) : too && too !== subject.key && all.some((s) => s.person.key === too) ? all.filter((s) => s.person.key === too) : asWell && all.some((s) => s.person.key === asWell) ? all.filter((s) => s.person.key === asWell) : spoke && all.some((s) => s.person.key === spoke) ? all.filter((s) => s.person.key === spoke) : all.filter((s) => other(s) && (own(s)?.doneTo || (!!subject.person && !frame.giftOf && !!frame.madeBy?.some((p) => s.here.includes(p))) || (frame.never && own(s)?.part === "object" && !!harmerOf(frame, "A", null)) || (!!own(s)?.mayOwn && !!subject.person) || (!!own(s) && (!!frame.toldTo?.includes(own(s)!) || feltAbout(frame) === own(s) || (!!harmedHere(frame) && s.here.includes(harmedHere(frame)!) && !s.nested) || harmCameFrom(frame) === own(s) || hearerOf(frame) === own(s) || (frame.carries?.by === own(s) && frame.carries!.how.way !== "comes")))));
  const choices: Choice[] = (partners.length ? partners : whom.length ? whom : payee ? all.filter((s) => s.person.key === payee) : all)
    .filter((s) => !isTheOther(frame, s, discourse) && !(loan && s.person.key === loan.subject))
    // 두 사람이 서로 욕을 했어요: among themselves.
    .filter((s) => !(frame.notMine && s.person.speaker && !own(s)))
    .filter((s) => own(s) || !nextDoneTo.has(s.person.key))
    // 저한테 일하느라 연락을 못했어요, 두 달 동안 일했는데: with no one, unless it says with whom.
    .filter((s) => own(s) || !(GOES_TO_WORK.test(frame.predicate.form.stem) && frame.predicate.quote === undefined))
    // 모르는 번호로 협박 문자를 받았어요: from no one the text names.
    .filter((s) => !(frame.unknownDoer && !own(s) && !s.person.speaker))
    // 최유나는 고모가 소리를 지르며 컵을 던졌다고 했다: and it is not me that was shouted at, nor 고모 who was told of it.
    .filter((s) => !(frame.toldBy && !frame.toldBy.speaker && s.person.speaker && !own(s)))
    // 한지민이 정우진이 이서연을 때렸다고 했어요: nor anyone in what is told.
    .filter((s) => !(frame.passesOn && s.nested && !s.person.speaker && !frame.toldTo?.length))
    // 팔을 꺾었대요: what one only heard of was done to someone else (4 of the 171 marked so were done to the one who writes), and by someone else (all of 347).
    .filter((s) => own(s) || !s.person.speaker || !(frame.retold && (harmerOf(frame, "A", null) || harmerOf(frame, null, "B"))))
    // 학교에서 맞았어요: nor is the place whoever did it.
    .filter((s) => !(s.here.length && s.here.every((p) => harmedAt(frame, p))))
    // 언니한테서 남편이 저를 때렸다는 전화를 받았어요: nor is whoever the news is of told it, or tells it.
    .filter((s) => !(frame.carries && s.nested && !s.person.speaker) && !isOfNews(frame, s, discourse))
    // 엄마한테 이르면 죽인다고 했어요: nor is it 엄마 who is threatened with that.
    .filter((s) => !(s.nested && !s.person.speaker && s.here.length > 0 && s.here.every((p) => p.part === "dative" && frame.ofIf?.includes(p))))
    // 모아린이 울길래 물어보니 부태민이 자기 머리카락을 잡아당겼다고 했어요: done to whoever was asked, or tells of it, and not to the one who writes.
    .filter((s) => !(frame.ofTeller || frame.answers) || (!s.person.speaker && (!discourse.other || discourse.other === ME || discourse.other === subject.key || s.person.key === discourse.other)))
    // 아들이 "그래서 나도 밀었어"라고 했어요: whoever he pushed, and not me, whom he would have named.
    .filter((s) => own(s) || !s.person.speaker || !(frame.hearsay && frame.predicate.quote !== undefined && frame.people.some((p) => p.saysSo) && !!harmerOf(frame, "A", null)))
    // 부인도 옆에 서 있었어요. 302호 남자가 차를 긁어 버린다고 협박했어요: nor at whoever only stood there.
    .filter((s) => own(s) || s.person.speaker || !discourse.writer || !(frame.menaces || (frame.predicate.quote !== undefined && SAID_IN_HARM.test(frame.words.at(-1)!))) || !discourse.onlookers.has(s.person.key) || !!discourse.had.get(s.person.key))
    // 어제 팔을 꼬집은 건 곽 대리예요: to whoever was told to be harmed, or else to the one who writes. Not to whoever was only named before.
    .filter((s) => own(s) || s.person.speaker || s.person.key === discourse.victim || !discourse.writer || (!!frame.otherSide && frame.otherSide !== "me" && s.person.key === (discourse.cast.who.get(frame.otherSide) ?? keyOf(frame.otherSide))) || !(frame.aside === "whose" && frame.people.some((p) => p.named) && harmerOf(frame, "A", null)))
    // 새치기한 건 채아인데 욕먹은 건 나예요: from no one it names, unless someone was told to have done harm.
    .filter((s) => own(s) || s.person.key === discourse.harmer || !(frame.aside === "whose" && frame.people.some((p) => p.named) && harmerOf(frame, null, "?")))
    .filter((s) => own(s) || !(frame.notFrom?.some((p) => (discourse.cast.who.get(p) ?? keyOf(p)) === s.person.key) && harmerOf(frame, null, "?")))
    // 부모님 집에 찾아가서 망신을 주겠다고 했어요: nor to those only in what is said.
    .filter((s) => !(frame.predicate.quote !== undefined && frame.predicate.quote < frame.predicate.last && !s.person.speaker && s.here.length > 0 && s.here.every((p) => /^(?:genitive|loose|place)$/.test(p.part) && p.at < frame.predicate.quote!) && !frame.hearsay && !frame.passesOn && /겠(?:다|단|대)|(?:줄|할|올|갈|[가-힣]) ?(?:거|게)/.test(frame.words.join(" "))))
    // “네 짐 다 내놓겠다”고 했습니다: to whoever it calls 너.
    // 손자가 공을 놓치자 코치가 너 같은 놈은 가라고 소리를 질렀어요: unless the clause before says whom it is about.
    .filter((s) => !frame.toYou || !!frame.teller || !discourse.writer || subject.key === ME || s.person.speaker || s.person.key === payee || s.person.key === ofRecord)
    // 박지훈이 내담자의 안경을 부러뜨림. "말하면 죽는다"고 말함: and in a record of someone, to the one it is of, and not to whoever writes it.
    .filter((s) => own(s) || !ofRecord || !s.person.speaker)
    // 회사에 알리겠다고 협박했어요, 제 남편한테 전화하겠다고 했어요: nor whom it would go to.
    .filter((s) => !(frame.wouldGoTo && s.here.length > 0 && s.here.every((p) => frame.wouldGoTo!.includes(p) || frame.nested.has(p)) && !s.person.speaker))
    // 언니가 말렸는데도 저를 때렸어요: and it was not me that she stopped.
    .filter((s) => own(s) || !frame.spares?.some((p) => (discourse.cast.who.get(p) ?? keyOf(p)) === s.person.key))
    // 친구들 앞에서 뺨을 맞았어요, 애들 보는 데서 욕을 들었어요: nor from whoever only looks on.
    .filter((s) => !(s.here.length && s.here.every((p) => p.part === "front") && (frame.predicate.form.undergone || !!does?.includes("hasB"))))
    // 저 때문에 동생이 욕을 먹었어요: nor from whoever it is put down to.
    .filter((s) => !(own(s)?.cause && frame.predicate.quote === undefined && frame.predicate.form.stem !== "시달리" && (frame.predicate.form.undergone || !!does?.includes("hasB"))))
    .filter((s) => other(s) && !(frame.each && !partners.length && !!subject.here && !subject.here.speaker && MANY.test(subject.here.text)))
    .filter((s) => partners.length || !(oneWay && (areTogether(subject.here, own(s)) || (own(s)?.part === "comitative" && all.some((t) => t !== s && other(t) && takes(t))))))
    // 엄마랑 아빠가 저랑 싸웠어요: with 저, both of them.
    .filter((s) => partners.length || !(areTogether(subject.here, own(s)) && all.some((t) => other(t) && !!own(t) && !areTogether(subject.here, own(t)) && (takes(t) || own(t)!.part === "comitative"))))
    .map((s) => ({
      key: s.person.key, kind: s.person.speaker ? "me" : s.person.office ? "office" : "person", person: s.person, here: s.nested ? undefined : s.here[0],
      ...weighed(statesOf(s, discourse, frame, count), about, stoodAs(s.person, discourse)),
    }));
  // 오빠는 불을 지르겠다는 말도 했어요: a threat told of with no one else about is one to the one who tells it.
  const toMe = !!frame.carries && frame.carries.how.way === "says" && frame.carries.how.how === "will" && choices.length === 1 && choices[0].kind === "me" && doesHarm(frame.carries.of);
  if (toMe) return choices;
  if ((!partners.length && !whom.length && !payee) || !choices.length) choices.push({ key: "", kind: "none", ...weighed(["none"], about) });
  return choices;
}
const doesHarm = ({ predicate: { form }, noun, objects }: Frame) => !!kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects))?.includes("h");
/** 신고했더니, 그만하라고 하자, 따지니까: what I did, before what the other one did then. */
const answered = (frame: Frame) => /(?:더니|자|니까)$/.test(frame.words.at(-1) ?? "") && !frame.people.some((p) => !p.speaker && /^(?:subject|topic|loose)$/.test(p.part));
/** Whom the next clause is done to, where it leaves out who does it. */
function doneToNext({ ahead }: Discourse): Participant[] {
  const next = ahead.filter(({ far }) => far === 1).map(({ person }) => person);
  return next.some((p) => /^(?:subject|topic|loose)$/.test(p.part)) ? [] : next.filter((p) => p.part === "object" && !p.speaker);
}
/** 전화하다, 연락하다, 이야기하다: what two may have done with each other as well as to someone. */
const TALKS = /^(?:연락|전화|통화|이야기|얘기|대화|문자|카톡|톡|메시지|상의|의논|논의|상담)(?:하)?$/;
/** 두 사람, 둘, 애들, 부모님: more than one, who can do something to each other. */
const MANY = /(?:^|\s)(?:둘|셋|넷|다섯|두 ?(?:사람|분|명|놈|집)|세 ?(?:사람|분|명|놈)|[가-힣]+ (?:두|세|네|몇) ?(?:명|분|사람)|부모님|부부|형제|자매|남매|양쪽|양측|서로)$|들$/;
/** What tells the direction of an act between a subject and its counterpart. */
export function directionFeatures(frame: Frame, facts: string[], subject: Choice, other: Choice): number[] {
  const part = other.here?.part ?? "no";
  const at = hashOf(`o@${part}`);
  return ["bias", ...facts, `${subject.kind}-${other.kind}`].map(hashOf).concat(at, facts.filter((f) => /^(?:v|nv|n|f|c|q|sv):/.test(f)).map((f) => together(at, hashOf(f))));
}
export const DIRECTIONS: Direction[] = [">", "<", "="];
/** 저를 울게 했어요, 그만두게 만들었어요: what someone makes another do. */
const MADE_TO = /(?:게|도록) (?:계속 |자꾸 |다 |막 )?(?:하|했|해|한|할|함|합|만들|만든|만듦)/;
/** 김민수에게서 돈을 뺏었어요, 피해자로부터 돈을 편취하였다: taken from them, by the subject. */
const TAKES = /(?:뺏|빼앗|갈취하|강취하|강탈하|편취하|교부받|뜯어내|받아내|받아가|훔치|가져가|빌려가)$/;
/** 저한테 맞았다고, 이서연한테 욕을 들었다고: what is said to have been. Not 맞을래?, 맞는다, 맞고 싶냐고, by which whoever hears it is threatened. */
const saidToHaveBeen = ({ predicate: { quote, first, form }, words }: Frame) => quote === undefined || saidAs(words.slice(0, quote - first + 1).join(" "), !!form.copula) === "did";
/** 고객 of 고객에게 욕을 들었어요, 아들 of 아들에게서 심한 욕을 들었다고 진술했다: whoever harm is said to have come from. */
function harmCameFrom(frame: Frame): Participant | undefined {
  const { predicate: { form }, people, nested, out, noun, objects, tells, unclear, carries } = frame;
  const does = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects));
  if (tells || unclear || carries || form.copula || !does?.includes("h") || !(form.undergone || (does.includes("hasB") && !does.includes("onlyA")))) return undefined;
  const own = people.filter((p) => !nested.has(p) && !out.has(p) && !p.speaker && !p.onlyOf && !p.office && !p.either && /^(?:source|dative)$/.test(p.part));
  return own.length === 1 && !frame.beyond?.includes(own[0]) && saidToHaveBeen(frame) ? own[0] : undefined;
}
/** The direction of an act where its form alone tells it, or null. */
function settledWay(frame: Frame, other: Choice): Direction | null {
  if (frame.each) return "=";
  // 죽이겠다는 말을 들었어요, 그만두라는 문자를 받았어요: from whoever said so; 죽이겠다는 말을 했어요: to whoever hears it.
  if (frame.carries && other.kind !== "none" && frame.carries.how.way !== "comes") return frame.carries.how.way === "gets" ? "<" : ">";
  // 옆집 사람이 저한테 맞았다며 신고했어요, 경찰에 맞았다고 신고했어요: whoever says so says it to someone, whatever became of them.
  if (other.kind === "none") return null;
  if (saysWhile(frame) || frame.toldTo || frame.hearsay) return ">";
  const { quote, form } = frame.predicate;
  // 박지훈이 저한테 맞았다고 주장해요: from me, as they say.
  const saysHit = quote !== undefined && other.here?.speaker && !frame.beyond?.includes(other.here) && saidToHaveBeen(frame) && /^(?:source|dative)$/.test(other.here.part) && other.here.at < frame.predicate.first && harmerOf(frame, null, "B") === "B" && frame.people.some((p) => !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part) && p.at < other.here!.at);
  if (saysHit || (other.here && harmCameFrom(frame) === other.here)) return "<";
  // 박지훈이 이서연한테 "한 대 맞을래?"라고, 저한테 맞겠냐고 했어요: said to them, by whoever would hit them.
  if (quote !== undefined && other.here?.part === "dative" && (frame.beyond?.includes(other.here) || (harmerOf(frame, null, "B") === "B" && !saidToHaveBeen(frame)))) return ">";
  if (other.here && hearerOf(frame) === other.here) return ">";
  if (quote !== undefined || form.copula) return null;
  if (MADE_TO.test(frame.words.join(" ")) || (other.here && feltAbout(frame) === other.here)) return ">";
  // 협박을 당했어요, 떠밀려졌어요, 김민수에게서 욕을 들었어요: done to the subject. Not 김민수에게서 전화가 왔어요, of who sent it.
  const from = other.here?.part === "source" && !/(?:오|날아들|들려오)$/.test(form.stem) && !TAKES.test(form.stem);
  if (form.undergone || /당하$/.test(form.stem) || from) return "<";
  // 하윤이 책가방을 던졌어요, 저를 밀쳤어요: by whoever does it (2,432 of the 2,452 marked so). Not 지갑을 뺏었어요, 김민수랑 멱살을 잡았어요.
  const does = kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects));
  return does?.includes("h") && does.includes("onlyA") && !TAKES.test(form.stem) && other.here?.part !== "comitative" && !/(?:^| )(?:서로|맞) /.test(frame.words.join(" ")) ? ">" : null;
}
/** What tells the sort of an act, how it is told and whether it is denied: the facts of its clause and the words of its predicate. */
const SAID_TO_ME = /^(?:p:me(?:@.*)?|me@.*|d:me .*)$/;
export function tellingFeatures(frame: Frame, facts: string[], tokens: Eojeol[], closing: Frame | null): number[] {
  const { predicate } = frame;
  // 때린 게 한두 번이 아니에요: the count says often, and its 아니에요 denies nothing.
  const uncounted = frame.words.join(" ").replace(COUNTLESS, "").trim(), words = uncounted ? uncounted.split(" ") : frame.words;
  const last = words.at(-1)!.replace(/[ㅋㅎㅠㅜ~.!?]+$/, "");
  const next = tokens[predicate.last + 1]?.text;
  const { link } = predicate, own = tellsBy(tokens, predicate), clause = [`tb:${own}/${link}`];
  // 형이 때려서 코뼈가 부러졌대요: said by others up to the last word of the sentence.
  if (closing && closing !== frame) { const end = tellsBy(tokens, closing.predicate); clause.push(`tz:${end}`, `tz:${end}/${link}`); }
  // 야단치다 is no 치다 and 월세를 올리다 no 손을 올리다: what the words alone are mostly said of, apart from what is said in a quotation.
  clause.push(`${predicate.quote === undefined ? "so" : "sq"}:${sortOf(predicate.form.stem, [...(frame.noun ? [frame.noun] : []), ...frame.objects]) ?? "?"}`);
  {
    const people = new Set(frame.people.flatMap((p) => Array.from({ length: p.at - p.from + 1 }, (_, k) => p.from + k)));
    for (let k = frame.from; k <= frame.to; k++) {
      if (people.has(k) || (k >= predicate.first + words.length && k <= predicate.last)) continue;
      const token = tokens[k];
      clause.push(`b:${token.stem}`);
      const sort = k < predicate.first ? nounSort(token.stem) : undefined;
      if (sort) clause.push(`bs:${sort}`);
      if (k < predicate.first) for (const concept of verbConcepts(token.text)) clause.push(`bc:${concept}`);
    }
    for (const p of frame.people) clause.push(`p:${classOf(p)}`, `p:${classOf(p)}@${p.part}`);
  }
  clause.push(...(wordsSaid(frame, tokens, own)?.facts ?? []));
  // Nor that it was said to me: of what someone says to me, one mostly writes down what hurt, and 회의는 세 시라고 is no threat for that.
  const toMe = predicate.quote !== undefined && predicate.quote < predicate.last && !frame.carries;
  return ["bias", ...[...new Set(clause), ...facts].filter((fact) => !(toMe && SAID_TO_ME.test(fact))), ...words.map((w) => `w:${w}`), `w3:${last.slice(-3)}`, `w2:${last.slice(-2)}`, `v1:${predicate.form.stem.slice(-1)}`, `v0:${predicate.form.stem.slice(0, 1)}`, ...(words.length > 1 ? [`ww:${words.at(-2)!.slice(-1)} ${last.slice(0, 2)}`] : []), ...(next ? [`+:${next}`] : ["+."])].map(hashOf);
}

// ---- reading -------------------------------------------------------------------------------------------------------

/** What each feature a model holds is worth. */
export type Weights = { get(feature: number): number | undefined };
type Tables = Record<"subject" | "other" | "direction" | "kind" | "telling" | "denied", Weights>;
/** What the networks read: whose a clause is, and whom it is done to. */
export type NetPart = "subject" | "other";
/** `whose`: what acts that only tell which one is meant (저를 때린 사람) have taught on top of all the others, which it leaves as they are. */
export type ActWeights = Tables & { nets?: Record<NetPart, Net>; whose?: Record<NetPart, Weights> };
const sum = (table: Weights, features: number[]) => {
  let total = 0;
  for (const f of features) total += table.get(f >>> 8) ?? 0;
  return total;
};
/** A feature as it counts for one label of a choice among fixed labels. */
export const forLabel = (label: string, features: number[]) => { const h = hashOf(label); return features.map((f) => together(h, f)); };
const sumFor = (table: Weights, label: string, features: number[]) => {
  const h = hashOf(label);
  let total = 0;
  for (const f of features) total += table.get(together(h, f) >>> 8) ?? 0;
  return total;
};
/**
 * A model as it is stored: its features in rising order, each as how far it is from the one before (seven bits a byte,
 * the lowest first, the eighth set while more follow), and their weights in whole numbers from -127 to 127 of `unit`.
 */
type StoredTable = { unit: number; features: string; weights: string };
export type StoredWeights = Record<keyof Tables, StoredTable> & { nets?: Record<NetPart, StoredNet>; whose?: Record<NetPart, StoredTable> };
export function unpack({ nets, whose, ...stored }: StoredWeights): ActWeights {
  const read = ({ unit, features, weights }: StoredTable) => {
    const steps = fromBase64(features), worth = fromBase64(weights), table = new Map<number, number>();
    let feature = 0, step = 0, shift = 0, at = 0;
    for (const byte of steps) {
      step |= (byte & 127) << shift;
      if (byte & 128) { shift += 7; continue; }
      feature += step;
      table.set(feature, ((worth[at++] << 24) >> 24) * unit);
      step = shift = 0;
    }
    return table;
  };
  const tables = Object.fromEntries(Object.entries(stored).map(([name, part]) => [name, read(part)])) as unknown as Tables;
  return { ...tables, ...(nets ? { nets: { subject: unpackNet(nets.subject), other: unpackNet(nets.other) } } : {}), ...(whose ? { whose: { subject: read(whose.subject), other: read(whose.other) } } : {}) };
}
/** What the table and the networks beside it make of each candidate, each heard as much as the other. */
export function scoresOf(model: ActWeights, part: NetPart, choices: Choice[], facts: string[], whose = false): number[] {
  const scores = choices.map((c) => sum(model[part], c.features)), apart = whose && model.whose ? choices.map((c) => sum(model.whose![part], c.features)) : null;
  const more = model.nets && netScores(model.nets[part], facts.map(hashOf), choices.map((c) => c.states));
  return scores.map((s, k) => (more ? (s + more[k]) / 2 : s) + (apart ? apart[k] : 0));
}
let loaded: ActWeights | null = null;
const trained = () => (loaded ??= unpack(weights as unknown as StoredWeights));
/** Reads with other weights from here on: scripts/check-records.ts scores a model that never saw the writers it is scored on. */
export const useWeights = (model: StoredWeights) => void (loaded = unpack(model));
const shares = (scores: number[]) => { const top = Math.max(...scores), exps = scores.map((s) => Math.exp(s - top)), total = exps.reduce((a, b) => a + b, 0); return exps.map((e) => e / total); };
function best(scores: number[]): { index: number; share: number } {
  let index = 0;
  for (let k = 1; k < scores.length; k++) if (scores[k] > scores[index]) index = k;
  const top = scores[index];
  return { index, share: 1 / scores.reduce((total, s) => total + Math.exp(s - top), 0) };
}
/** Who an act told inside another clause is of, by its particles: 남편 and 나 of 남편이 저를 때린 걸, for a text whose marks leave such acts out. */
export function asideParties(frame: Frame, discourse: Discourse): [string | null, string | null] {
  const by = frame.people.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1), to = frame.people.filter((p) => p !== by && /^(?:object|dative|genitive)$/.test(p.part)).at(-1);
  return [by ? whoIs(by, discourse) : discourse.subject, to ? whoIs(to, discourse) : null];
}
/** Brings what the text has told so far up to date with one act. */
/** 경찰에, 회사로. Not 아랫집에서, which is how a house or a company does something. */
const TO_A_PLACE = /^(?:에|에다|에다가|으로|로)$/;
export function advance(discourse: Discourse, frame: Frame, facts: string[], subject: string | null, other: string | null, harms?: boolean) {
  discourse.clock += 1;
  discourse.past.unshift({ facts, subject, other });
  if (discourse.past.length > REMEMBERED) discourse.past.pop();
  for (const one of [...frame.people, frame.names, frame.answered]) {
    if (!one) continue;
    const key = whoIs(one, discourse), p = one.same ?? one;
    // 도서관 앞에서 만나자고, 너는 귀가 막혔냐고: nowhere, and no one spoken to in what someone said, does what comes after.
    if (isNoOneYet(one, key) || (one.office && one.onlyOf === "place") || (!one.speaker && /^(?:너|네|니|너희|당신|자네)$/.test(one.text))) continue;
    const known = discourse.people.find((k) => k.key === key);
    if (!TO_A_PLACE.test(one.particle)) discourse.placed.delete(key); else if (!known) discourse.placed.add(key);
    const words = [...(p.aka ?? []).map(bare), ...(p.points === undefined && !p.speaker ? [bare(p.text)] : [])];
    if (known) { known.seen = discourse.clock + p.at / 1000; for (const word of words) known.aka.add(word); }
    else discourse.people.push({ key, text: p.speaker ? ME : p.text, speaker: p.speaker, office: p.office, seen: discourse.clock + p.at / 1000, aka: new Set(words), mention: p.mention });
  }
  for (const key of [other, subject]) {
    const known = key && discourse.people.find((k) => k.key === key);
    if (known) known.seen = Math.max(known.seen, discourse.clock + (key === subject ? 0.9 : 0.8));
  }
  if (isLoan(frame)) discourse.loan = lendingOf(frame) === "lends" ? { by: other, to: subject, of: frame.objects } : { by: subject, to: other, of: frame.objects };
  else if (frame.lent && lendingOf(frame.lent)) discourse.loan = loanOf(frame.lent, [...frame.objects, frame.lent.head ?? ""], discourse);
  // 시어머니가 사주신 거예요: nor does whoever a thing only came from.
  discourse.idle = ONLY_THERE.test(frame.predicate.form.stem) || (!!frame.aside && /^(?:사주|주|선물하|만들|골라주|빌려주|물려주|해주|챙겨주)$/.test(frame.predicate.form.stem)) ? subject : null;
  // 다 그렇게 크는 거라고 하셨습니다: by the word that says so, where something is said.
  if (subject && subject !== ME && !frame.aside && !frame.predicate.form.copula && frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && whoIs(p, discourse) === subject)) discourse.polite.set(subject, frame.predicate.quote === undefined ? facts.includes("honour") : honoured(frame.words.at(-1)!));
  // 은찬이가 기사님이 고함을 질렀다고 말했어요: 은찬 only says so.
  // 나가라고 소리쳤어요, 상을 엎으라고 난리를 쳤어요: and so whoever threatens or shouts, by what the clause was read as. Not 활짝 웃었어요.
  const gets = !!frame.predicate.form.undergone || (!!frame.carries && frame.carries.how.way !== "says") || (!!harms && harmerOf(frame, null, "B") === "B");
  // 아주머니가 놓으라고 소리치자: to keep it off, and no harm of theirs.
  const wards = keepsOff(frame, discourse, subject);
  // 김동현이 최서윤을 때리는 걸 봤습니다: told as seen, and so done.
  const seen = frame.aside === "seen" && !facts.includes("denied") && !frame.not;
  // 딸이 "유나가 내 공책 찢었어"라고 했어요: and what whoever it was done to tells of. Not 박지훈이 저한테 맞았다고 해요, of the one who writes.
  const told = frame.aside === "heard" && !!frame.teller && !facts.includes("denied") && !frame.not, whoDid = (frame.aside && !seen && !told) || frame.passesOn || harms === false || wards ? null : harmerOf(frame, subject, other) ?? (harms ? (gets ? other : subject) : null);
  const harmer = told && whoDid === ME ? null : whoDid, someone = subject && subject !== ME ? subject : null;
  if (discourse.came && !frame.aside && subject !== discourse.came && frame.people.some((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && whoIs(p, discourse) === subject) && !SEES_TO.test(frame.words.at(-1)!.replace(/[^가-힣]+$/, ""))) discourse.came = null;
  if (someone && !frame.aside) { if (harmer === someone) discourse.kindly.delete(someone); else if (harms === false && !frame.not && !facts.includes("denied") && DONE_FOR.test(frame.words.join(" "))) discourse.kindly.add(someone); }
  if (someone && !frame.aside) { if (!frame.not && !facts.includes("denied") && IS_GONE.test(`${frame.noun ?? ""} ${frame.words.join(" ")}`.trim())) discourse.gone.add(someone); else discourse.gone.delete(someone); }
  // 팀장 남기훈 면담, 매니저 이광수 사과: nor whoever a note says saw to it.
  if (someone && !harmer && !frame.aside && someone !== discourse.harmer && SEES_TO.test(frame.words.at(-1)!.replace(/[^가-힣]+$/, ""))) { discourse.helpers.add(someone); discourse.rivals.delete(someone); }
  // 언니가 말려 줬어요, 한지우가 하지 말라고 했어요: whoever helps is not the next one to do harm.
  if (someone && !harmer && !frame.aside && someone !== discourse.harmer && !helpsIn(frame, discourse, subject) && (COMES_UP.test(frame.predicate.form.stem) || frame.predicate.quote !== undefined || sortOf(frame.predicate.form.stem, [...(frame.noun ? [frame.noun] : []), ...frame.objects]) === "communication") && frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && whoIs(p, discourse) === someone) && (!other || other === ME || other === discourse.victim)) discourse.rivals.add(someone);
  // 노 여사가 승재 앞을 가로막았다, 구급대원이 다리를 붙들었어요: and so does whoever stops the one who did harm.
  // 두 사람 사이를 막아섰다: and whoever comes between them.
  const between = !!someone && /^(?:막아서|가로막|끼어들|서|들어가)$/.test(frame.predicate.form.stem) && frame.objects.some((object) => /사이$/.test(object));
  const stops = between || putsOut(frame, discourse, subject) || !!someone && !!other && other === discourse.harmer && someone !== other && /^(?:가로막|막아서|막|붙잡|붙들|잡|제지하|끌어내|내보내|데려가|데리|꾸짖|나무라|타이르|훈계하|야단치|혼내)$/.test(frame.predicate.form.stem);
  // 탁 대리도 작년에 비슷한 일을 겪었다고 한다, 금희 씨도 당했대요: it was done to them as well.
  if (someone && !harmer && !frame.aside && /^(?:겪|당하)$/.test(frame.predicate.form.stem) && (frame.people.some((p) => /^(?:도|까지|역시)$/.test(p.particle) && whoIs(p, discourse) === someone) || /(?:비슷한|같은|똑같은|이런|그런) ?일/.test(frame.words.join(" ") + frame.objects.join(" ")))) discourse.fellows.add(someone);
  // Not 술을 드시고, which drinks it.
  const heard = /^(?:듣|들|전해듣|건너듣)$/.test(frame.predicate.form.stem) && /(?:듣|들[었으은음을어])/.test(frame.words.join(" "));
  // 이 얘기는 봉수아한테 들었어요: nor does whoever told of it. 하나음은 이 말을 옆에서 들었음, 염 씨는 방에 있었어요: nor whoever only heard or was there.
  for (const p of frame.people) if (heard && !frame.carries && !facts.includes("denied") && /^(?:dative|source)$/.test(p.part) && !p.speaker && !frame.nested.has(p) && !discourse.did.get(whoIs(p, discourse))) { discourse.helpers.add(whoIs(p, discourse)); discourse.rivals.delete(whoIs(p, discourse)); }
  if (someone && !harmer && !discourse.did.get(someone) && (ONLY_THERE.test(frame.predicate.form.stem) || (heard && !other)) && !frame.aside) { discourse.onlookers.add(someone); discourse.rivals.delete(someone); }
  else if (someone && !frame.aside && (other === ME || frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && whoIs(p, discourse) === someone))) discourse.onlookers.delete(someone);
  if (someone && (stops || (!harmer && helpsIn(frame, discourse, subject)))) {
    discourse.helpers.add(someone); discourse.idle = someone; discourse.rivals.delete(someone);
    discourse.leads = discourse.leads.filter((key) => key !== someone);
    if (discourse.lead === someone) discourse.lead = discourse.leads.at(-1) ?? null;
  }
  else if (someone && !harmer && !frame.aside && discourse.idle !== someone && !discourse.helpers.has(someone)) discourse.leads.push(discourse.lead = someone);
  if (harmer && !stops) { discourse.helpers.delete(harmer); discourse.rivals.clear(); discourse.met = null; }
  if (subject === ME && other && other !== ME && !harmer && !frame.aside && /^(?:만나|마주치|만나뵈|찾아가|찾아뵈)$/.test(frame.predicate.form.stem)) discourse.met = { key: other, at: discourse.clock };
  // 점장이 경찰을 불렀어요, 경찰이 왔어요: and neither they nor whoever comes did the harm.
  const comes_ = /^(?:출동하|오|도착하|나오|찾아오)$/.test(frame.predicate.form.stem);
  const help = frame.people.filter((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && COMES_TO_HELP.test(p.text) && (comes_ ? /^(?:subject|topic|loose)$/ : /^(?:object|dative|place)$/).test(p.part));
  if (help.length && !harmer && !frame.aside && (comes_ || /^(?:부르|호출하|출동시키|불러오|데려오|신고하|연락하|전화하)$/.test(frame.predicate.form.stem))) {
    discourse.called = discourse.clock;
    for (const p of help) if (whoIs(p, discourse) !== discourse.harmer && !discourse.did.get(whoIs(p, discourse))) { discourse.helpers.add(whoIs(p, discourse)); discourse.rivals.delete(whoIs(p, discourse)); }
    if (someone && !comes_ && discourse.harmer && someone !== discourse.harmer && !discourse.did.get(someone)) { discourse.helpers.add(someone); discourse.rivals.delete(someone); }
  }
  if (frame.newcomer) discourse.newcomer = whoIs(frame.newcomer, discourse);
  const did = frame.passesOn && kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects))?.includes("h") ? frame.people.filter((p) => frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part) && !p.speaker).at(-1) : undefined;
  if (did) discourse.accused = { by: subject, who: whoIs(did, discourse) };
  else if (harmer || (!frame.aside && !frame.passesOn && frame.predicate.quote !== undefined && !frame.hearsay)) discourse.accused = null;
  if (harmer && !stops) {
    discourse.harmer = harmer; discourse.victim = harmer === subject ? other : subject; discourse.struck = frame.predicate.form.stem;
    discourse.did.set(harmer, (discourse.did.get(harmer) ?? 0) + 1);
    discourse.fellows.delete(harmer);
    const me = frame.people.find((p) => p.speaker && !frame.nested.has(p) && /^(?:object|dative|genitive)$/.test(p.part));
    if (me && harmer !== ME) for (const p of frame.people) if (!p.speaker && areTogether(p, me)) discourse.fellows.add(whoIs(p, discourse));
    if (discourse.victim && harmer !== ME) discourse.had.set(discourse.victim, (discourse.had.get(discourse.victim) ?? 0) + 1);
  }
  // 동생이 맞았어요: whoever did it is not said.
  else if (!frame.aside && subject && harmerOf(frame, null, "?")) discourse.victim = subject;
  discourse.subject = subject;
  discourse.other = other;
  discourse.stem = frame.predicate.form.stem;
  const due = frame.aside ? null : withholds(frame, facts), by = due === "gives" ? subject : other, to = due === "gives" ? other : subject;
  if (due && by && by !== ME && (to === ME || to === null)) discourse.wronger = by;
  discourse.spoke = (frame.predicate.quote !== undefined && frame.predicate.quote < frame.predicate.last && formOf(frame.words.at(-1)!)?.stem) || frame.predicate.form.stem;
  if (!frame.aside && (subject || harms)) discourse.nobody = harms === true && subject === null && !gets;
  if (!frame.aside) discourse.asking = HAS_ASKED.test(frame.words.join(" ")) ? subject : null;
  discourse.tookUp = subject === ME && !frame.aside && takesItUp(frame);
  const to_ = subject === ME ? frame.people.find((p) => !p.speaker && !frame.nested.has(p) && !frame.out.has(p) && /^(?:dative|object)$/.test(p.part) && whoIs(p, discourse) === other) : undefined;
  discourse.spokenTo = to_ && TAKEN_UP_WITH.test(discourse.spoke) ? other : null;
  const named = frame.people.filter((p) => !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part)).at(-1);
  if (named) discourse.topic = whoIs(named, discourse);
  // 저를 때린 건 김민수예요. 사과도 안 해요: the text goes on about the one it named.
  // 변 여사님이 언짢아하셨습니다. 상대는 이랑 씨였습니다: only the other one of the two.
  const onlyOther = !!frame.introduces && !!discourse.lead && discourse.lead !== whoIs(frame.names!, discourse) && tokensOf(frame).some((word) => /^상대(?:방)?[은는]$/.test(word));
  if (onlyOther) discourse.introduced = null;
  else if (frame.introduces) discourse.introduced = discourse.harmer = whoIs(frame.names!, discourse);
  else if (!frame.aside && frame.people.some((p) => !p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part) && whoIs(p, discourse) !== discourse.introduced)) discourse.introduced = null;
  if (frame.names) discourse.subject = discourse.topic = whoIs(frame.names, discourse);
}
const tokensOf = (frame: Frame) => frame.people.map((p) => `${p.text}${p.particle}`).concat(frame.topicThing ? [`${frame.topicThing}는`] : []);
const partyOf = (choice: Choice): Party => {
  // 범인은 박지훈이에요: by the name it gives them.
  const here = choice.here?.same && WHO_DID_IT.test(choice.here.text) && !choice.here.same.speaker ? choice.here.same : choice.here;
  return {
    key: choice.key, text: here ? here.text : choice.person!.text, name: here !== choice.here ? here!.text : choice.person!.text,
    speaker: choice.kind === "me", office: choice.kind === "office", here: !!here,
    ...(here ? { span: { start: here.start, end: here.end }, particle: here.particle } : {}),
    ...(here?.mention ?? choice.person?.mention ? { mention: here?.mention ?? choice.person?.mention } : {}), ...(choice.answered ? { answered: true } : {}),
  };
};
/** 범인, 가해자: a word for whoever did it, which says less than their name. */
const WHO_DID_IT = /^(?:가해자|범인|진범|장본인|당사자|주범|상대|상대방|사람|분|애|아이|놈|년|새끼|녀석|학생)$/;
/** 501호 주민 of 욕한 사람은 501호 주민입니다, before the text comes to it: never 사람. */
const standsFor = (p: Participant) => (p.same && WHO_DID_IT.test(p.text) ? p.same : p);
/** 매니저 이광수 사과, 팀장 면담, 보안팀 도착: what whoever comes after it does about a harm. */
const SETTLES_IT = /사과|면담|제지|중재|도착|출동|인계|응대|안내|설명|말[렸림]|분리|달[래랬램]|수습|진정|조치|와서|오[셨심]|[왔옴]/;
/** 사람 of 알려 준 사람은 제부예요: no one a clause before could be of. */
const saysNoOne = (p: Participant) => !p.same && !p.speaker && p.points === undefined && (/^(?:사람|분|놈|년|녀석)$/.test(p.text) || (!p.mention && /(?:준|한|던|는|은|린|친|진|간|산|쓴|낸|본|든) (?:사람|분|놈|년|녀석)$/.test(p.text) && !/^(?:모르는|아는|젊은|늙은|나이 든|낯선|키 큰)/.test(p.text)));
/** 제부 of 알려 준 사람은 제부예요, 경비 아저씨 of 가져다준 분은 경비 아저씨고: named for something that is no harm, and so not for the harm told before it. */
const namedForElse = (p: Participant, frames: Frame[]) => frames.some((f) => f.aside === "whose" && f.people.some((q) => q.named && q.at === p.at && !q.speaker) && (harmerOf(f, "A", "B") === null || /^(?:싸우|다투|말다툼하|언쟁하|부딪치|부딪히)$/.test(f.predicate.form.stem)));

/** `people`: whoever stands in a sentence that tells of nothing (저한테요, 우리 엄마한테). */
/**
 * A sentence with its clauses, and whoever it names besides them. For what was read of the whole of a text (whole-text.ts): where in
 * the text it starts, and every name found in it, as one may stand where nothing is told to be done.
 */
export type Told = { tokens: Eojeol[]; frames: Frame[]; people?: Participant[]; form?: FormLine; start?: number; names?: ReadonlyArray<Pick<Mention, "text" | "start" | "end" | "firstPerson">> };
/** What a line of a form says: 가해자: 현장 소장 박지훈, 피해자: 제 딸, 관련된 사람: … (form-lines.ts). */
export type FormLine = { role: FormRole; label: string; people: Participant[] };
/** Who the lines of a form say did the harm and whom it was done to, and everyone they name, by their keys. */
export type Form = { accused: string | null; sufferer: Participant | null; lead: string | null; seers: string[]; people: Person[] };
/** 어깨를 밀쳐서 넘어졌어요. 병원에 갔어요. 남자친구는 장난이었대요: how many sentences on whoever did it may be named. */
const LOOKS_AHEAD = 8;
/** Whoever the clauses after one name: those of its sentence and of the sentences after it. */
export function aheadOf(text: Told[], s: number, f: number): Discourse["ahead"] {
  const out: Discourse["ahead"] = [];
  inTurn(text[s].frames.slice(f + 1)).forEach((frame, k) => out.push(...frame.people.map((person) => ({ person: standsFor(person), far: k ? 2 : 1 }))));
  for (const [k, next] of text.slice(s + 1, s + 1 + LOOKS_AHEAD).entries()) for (const frame of inTurn(next.frames)) out.push(...frame.people.filter((person) => !saysNoOne(person) && !namedForElse(standsFor(person), next.frames)).map((person) => ({ person: standsFor(person), far: Math.min(5, 3 + k), helps: SETTLES_IT.test(frame.words.join(" ")) && /^(?:subject|topic|loose)$/.test(person.part) })));
  return out;
}
/** Whoever the last clause of a sentence that names one is about: the one who writes, or someone else. */
export function aboutAtLast({ frames }: Told): "me" | "other" | null {
  for (const frame of inTurn(frames).reverse()) {
    const one = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.office && /^(?:subject|topic)$/.test(p.part)).at(-1);
    if (one) return one.speaker ? "me" : "other";
  }
  return null;
}
/** The clauses of a sentence with whoever stands in them. `lately` is whoever the sentences before it were about last (aboutAtLast). */
export function toldOf(written: Eojeol[], mentions: Mention[], lately: "me" | "other" | null = null): Told {
  const tokens = toldAsSaid(written, mentions, lately), people = participantsOf(tokens, namedAsSaid(tokens, mentions)), frames = framesOf(tokens, people);
  // 이서연은 김민수에게 자료를 보내겠다고 말했다: a promise is made to whoever gets what is sent. 가족들한테 사진을 보내겠다고 했어요 threatens someone else.
  for (const frame of frames) if (frame.wouldGoTo && !frightens(frame, tokens)) delete frame.wouldGoTo;
  const opens = inTurn(frames)[0];
  if (opens && /^(?:그러자|그랬더니|그러니까|그러니|그랬는데)$/.test(tokens[0]?.text ?? "")) opens.upon = true;
  for (const frame of frames) if (frame.predicate.quote !== undefined && frame.predicate.quote < frame.predicate.last && !frame.carries && !frame.passesOn && /(?:적|일)(?:이|은|도)? ?없다|지(?:는|도)? ?않았다|^안 [가-힣]+[았었했렸쳤]다/.test(tokens.slice(frame.predicate.first, frame.predicate.quote + 1).map((t) => t.text).join(" "))) frame.never = true;
  // 하루에 서른 통씩 전화하고, 안 만나 주면 회사로 찾아가겠다고 문자를 보냈습니다: a threat, and what leads up to it.
  const main = inTurn(frames);
  for (let k = main.length - 1; k >= 0; k--) {
    const frame = main[k], next = main[k + 1], said = frame.predicate.quote !== undefined && !frame.passesOn && !frame.hears ? wordsSaid(frame, tokens, tellsBy(tokens, frame.predicate)) : null;
    // 저를 월급 도둑이라고 불렀어요: and so do names one is called.
    if ((said && threatens(said, false)) || ((/^(?:부르|놀리)$/.test(frame.predicate.form.stem) || (!!frame.predicate.form.copula && frame.predicate.quote !== undefined && /^(?:불[러렀리려렸]|부르|부른|부릅|놀[리려렸])/.test(saidWith(frame, tokens)))) && CALLS_NAMES.test(tokens.slice(frame.from, frame.predicate.last).map((t) => t.text).join(" ")))) frame.menaces = true;
    if (next && (next.menaces || next.leadsToHarm) && /^(?:so|and|while)$/.test(frame.predicate.link) && !next.people.some((p) => !p.office && !next.nested.has(p) && !next.out.has(p) && /^(?:subject|topic|loose)$/.test(p.part))) frame.leadsToHarm = true;
  }
  return { tokens, frames, ...(frames.length || !people.length ? {} : { people }) };
}
function frightens(frame: Frame, tokens: Eojeol[]) {
  if (SAID_IN_HARM.test(saidWith(frame, tokens)) || saysWhile(frame)) return true;
  const said = wordsSaid(frame, tokens, tellsBy(tokens, frame.predicate));
  return !!said && threatens(said, frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) === true;
}

/** 말해, 불러, 신고해, 도망가: what someone is told to do if another does them harm. */
const DOES_FOR_HELP = /^(?:말하|말씀하|얘기하|이야기하|부르|불|신고하|도망가|도망치|피하|오|알리|연락하|전화하|이르|소리지르|소리치|참지말|찾아오|나오|가만있지말)$/;
/** 경치가, 맛이, 여기, 이 집: what is praised with 죽인다. */
const PRAISED = /(?:^| )(?:[가-힣]*(?:경치|맛|솜씨|분위기|노래|목소리|야경|풍경|커피|국밥|음식|요리|냄새|향|향기|몸매|비율|실력|연기|날씨|뷰|전망|화질|음질|가격|디자인|색감|패션|스타일|안주|고기|국물|영화|드라마|공연|무대|곡|춤)(?:이|가|은|는|도)?|여기(?:가|는|도)?|이 ?집(?:이|은|도)?|거기(?:가|는|도)?) (?:(?:진짜|정말|완전|아주|너무|참|그냥|끝내주게|기가) )*죽(?:인|여)/;
const ENDANGERS = /(?:자르|짜르|잘라|죽이|망치|망하게 ?하|망가뜨리|없애|쫓아내|내쫓|매장하|파묻|묻어버리|해고하|내보내|무너뜨리|부수|밟|때리|처리하|보내버리)는 ?(?:건|거|것은|게) ?일도 아니/;
/**
 * Whether what someone is quoted for only looks like a threat: a denial asked back (내가 언제 때렸어?), care (누가 때리면 말해, 모기 죽여 줄까?), praise (경치가 죽인다),
 * a wish for the way home (밤길 조심해서 들어가요), an errand (때리라고 시켰어요) or what comes easy (김장하는 건 일도 아니야).
 */
function saysNoThreat(tokens: Eojeol[], frame: Frame, said: Said | null): boolean {
  const { predicate: { form, first, last, quote }, people } = frame, words = tokens.slice(frame.from, quote! + 1).map((t) => t.was ?? t.text).join(" ").replace(/["'“”‘’「」『』]/g, ""), told = tokens.slice(frame.from, quote! + 1).map((t) => t.text).join(" "), after = tokens.slice(quote! + 1, last + 1).map((t) => t.text).join(" ");
  // Not 가만 안 둔다, 병신아, and nothing said aloud in anger.
  if (/(?:욕|협박|위협|윽박|으름장|엄포|고함|소리를|소리치|악을|화를|놀리|비웃|조롱)/.test(after)) return false;
  if (PRAISED.test(words)) return true;
  if (/밤길(?:을)? ?조심(?:해서|히|하면서|하고) ?(?:오|가|들어|다녀|와|돌아)/.test(words) || (/밤길/.test(words) && /늦었|어두[운우워]|데려다|택시/.test(tokens.map((t) => t.text).join(" ")))) return !/죽|가만|칼|각오/.test(words);
  if (/일도 아니/.test(words)) return !ENDANGERS.test(words) && !/너 ?하나|네까짓/.test(words);
  // 때리라고 시켰어요, 욕하라고 했어요: what they would have someone else do.
  if (said?.how === "bids" && /^(?:시[키켰킨켜킴]|지시|명령|부추|사주|종용|했|하|말|부탁)/.test(after) && kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects))?.includes("h") && !isThreatening(told)) return true;
  const myself = people.some((p) => p.saysSo || (p.speaker && /^(?:subject|topic)$/.test(p.part))) || /(?:^| )(?:내가|제가|나는|저는|난|나|저) /.test(`${words} `);
  // 내가 언제 때렸어?, 제가 언제 협박했습니까, 내가 때렸다고?: asked back, and so denied. Not 내가 왜 못 때려?, 언제까지 참을 것 같아?
  if (myself && !/언제까지|(?:^| )(?:못|안) |지 ?(?:못|않)|줄 ?알아|각오|가만/.test(words) && ((/(?:^| )(?:언제|뭘|어디서|무슨|왜) /.test(words) && (said?.how === "asks" || said?.how === "did" || /냐고$/.test(tokens[quote!].text))) || /다고(?:요)?$/.test(tokens[quote!].was ?? ""))) return true;
  // 누가 때리면 말해, 친구가 욕하면 나한테 와: what to do if someone else does.
  const cue = tokens.findIndex((t, k) => k >= frame.from && k < first && /[가-힣]면$/.test(t.text) && !!formOf(t.text));
  if (cue >= 0 && !kindOfPredicate(form.stem, frame.noun)?.includes("h") && DOES_FOR_HELP.test(form.stem) && tokens.slice(frame.from, cue).some((t) => /^(?:누가|누군가|누구라도|걔가|쟤가|친구가|애들이|또)$/.test(t.was ?? t.text)) && !/죽|가만|각오/.test(words)) return true;
  // 모기 때려 줄까?, 벌레 죽여 줄까?, 고기 두들겨 줄까?: done to what no one minds.
  return /줄(?:까|게)|드릴(?:까|게)/.test(words) && /(?:^| )(?:모기|벌레|파리|바퀴벌레|거미|개미|고기|떡|반죽|이불|먼지|못|장작|얼음|호두|계란|달걀)(?:를|을)? /.test(`${words} `);
}
/** 소리를 질렀어요, 비명을 질렀어요; 무서워서, 깜짝 놀라서, 아파서. */
const CRIES = /소리(?:를)? ?(?:지르|질[러렀])|소리치|소리쳤|소리질|비명|악을/, IN_FRIGHT = /(?:놀라|놀래|무서워|무서우|겁이? ?나|겁먹|아파|아프|깜짝)[가-힣]*$/;
/** 문에 찧었어요, 억지로 태웠어요, 멍이 들었어요, 아팠어요: what is done or comes of it with a hand held by force. */
const HURTS_BY_HAND = /억지로|강제로|세게|찧|눌[렀러]|부딪|멍[이 ]|부[었어]|아[프파팠]|다[쳤치]|상처|꺾|비틀|끌[고었]|안 ?보내|못 ?나가|못 ?가게|태[웠우]|흔들/;
/** 무릎이 까졌어요, 손목을 삐었어요, 멍이 들었어요: what comes of being pushed or hit. */
const HURT = /^(?:까지|삐|삐끗하|접질리|다치|멍들|부러지|찢어지|붓|긁히|데이|넘어지|자빠지|쓰러지|구르|나뒹굴|주저앉|기절하)$/, HURT_AT = /^(?:멍|코피|피|혹|상처|금)$/;
/** 때리다, 걷어차다; 비웃다, 소리를 지르다: harm of the hand and of the mouth. */
const BY_HAND = /^(?:때리|차|걷어차|밀치|밀쳐내|꼬집|할퀴|깨물|물어뜯|후려치|내리치|후려갈기|두들겨패|패|짓밟|밟|넘어뜨리|밀어넘어뜨리|내동댕이치|찌르|찢|부수|깨뜨리|부러뜨리|집어던지|내던지)$/, BY_MOUTH = /^(?:화내|욕하|비웃|비아냥거리|비꼬|조롱하|놀리|협박하|위협하|윽박지르|소리지르|소리치|고함치|고함지르|호통치|악쓰|폭언하|막말하)$/, ALOUD = /(?:^| )(?:화|짜증|신경질|욕|쌍욕|욕설|폭언|막말|험한말|소리|고함|호통|악)(?: |$)/;
/** What harm the verb of a clause is a word for, whatever came of it: 넘어뜨리다, though it was by accident. */
export const looksHarmful = ({ noun, objects, predicate: { form: { stem } } }: Frame): string | null => sortOf(stem, [...(noun ? [noun] : []), ...objects]) ?? (BY_HAND.test(stem) ? "violence" : BY_MOUTH.test(stem) ? "threat" : null);
/** 민원인 황OO 방문, 고객 환불 요구: whom a note begins with; 직원 전소민 응대, 담당자 설명: and who sees to them. */
const AS_NOTED = "(?:함|하심|했음|하셨음|드림|드렸음|해 ?드림|합니다|했습니다|하였음)?";
const TURNS_UP = /^(?:방문|요구|항의|민원|입장|대기|주문|탑승|내원|입실|난입|소란|행패|난동|등장|문의|입점|투숙|승차|재방문)$/, SEES_TO = new RegExp(`^(?:응대|안내|설명|제지|중재|면담|사과|상담|접수|확인|조치|출동|도착|호출|신고|보고|인계|분리|진정|수습|대응|동행|합류)${AS_NOTED}$`);
/** What a sentence that tells no act leaves of who is there. Whoever a line of a form names was put among them from the start (whoTheFormNames). */
export function takeNote({ tokens, frames, people, form }: Told, discourse: Discourse): void {
  if (!frames.length && people && !form) noteDown(tokens, people, discourse);
}
/** What a line of a note that tells no act says of who is there: the one who came may do what comes next, and whoever sees to them does not. */
function noteDown(tokens: Eojeol[], people: Participant[], discourse: Discourse): void {
  const last = (tokens[tokens.length - 1]?.text ?? "").replace(/[^가-힣]+$/, ""), one = people.filter((p) => !p.speaker && !p.office && p.part === "loose")[0];
  if (!one || !(TURNS_UP.test(last) || SEES_TO.test(last))) return;
  const key = discourse.cast.who.get(one) ?? keyOf(one);
  discourse.clock += 1;
  const known = discourse.people.find((k) => k.key === key);
  if (known) known.seen = discourse.clock; else discourse.people.push({ key, text: one.text, speaker: false, office: false, seen: discourse.clock, aka: new Set([bare(one.text), ...(one.aka ?? []).map(bare)]), mention: one.mention });
  if (SEES_TO.test(last)) { if (key !== discourse.harmer) { discourse.helpers.add(key); discourse.rivals.delete(key); } }
  else { discourse.leads.push(key); discourse.lead = discourse.subject = discourse.came = key; }
}
/** 이서연 of 이서연이 다쳤어요, 이서연 얼굴에 멍이 있었어요, in the sentences before the one a child tells of it in. */
function hurtBefore(text: Told[], s: number, child: Participant): Participant | undefined {
  for (let back = s - 1; back >= Math.max(0, s - 3); back--) for (const { predicate: { form: { stem } }, people, nested, out, noun, objects, thing, topicThing } of text[back].frames.slice().reverse()) {
    if (!(HURT.test(stem) || /^(?:울|입원하|실려가|터지|아프|병원가|가)$/.test(stem) || (/^(?:나|들|생기|있|흘리)$/.test(stem) && [noun ?? "", ...objects, thing ?? "", topicThing ?? ""].some((n) => HURT_AT.test(n))))) continue;
    if (stem === "가" && !text[back].tokens.some((t) => /^(?:병원|응급실)/.test(t.text))) continue;
    const one = people.filter((p) => !p.speaker && !p.office && !nested.has(p) && !out.has(p) && /^(?:subject|topic|genitive|loose)$/.test(p.part)).pop();
    if (one) return keyOf(one) === keyOf(child) ? undefined : one;
  }
  return undefined;
}
/**
 * The side of a harm that a clause leaves out, where the text around it says who: 박지훈 of 욕을 들었어요. 상대는 박지훈이었어요, 사촌 동생 of 때린 사람은 고모부이고
 * 맞은 사람은 사촌 동생이에요, and the one who writes of 고모부가 밀어서 무릎이 까졌어요.
 */
function otherSideOf(text: Told[], s: number, at: number): Participant | "me" | undefined {
  const { frames } = text[s], frame = frames[at], own = (f: Frame) => f.people.filter((p) => !f.nested.has(p) && !f.out.has(p) && !p.onlyOf);
  const suffers = harmerOf(frame, null, "B") !== null, does = harmerOf(frame, "A", null) !== null;
  if ((!suffers && !does) || frame.predicate.quote !== undefined || frame.carries || frame.passesOn || own(frame).some((p) => /^(?:object|dative|source|genitive)$/.test(p.part) && !p.named)) return undefined;
  const named = (f: Frame) => (f.aside === "whose" ? f.people.find((p) => p.named && p.part === "subject" && !p.speaker) : undefined);
  const next = [...frames.slice(at + 1), ...(text[s + 1]?.frames ?? []), ...(text[s + 2]?.frames ?? [])];
  if (suffers) {
    // 때린 사람은 고모부이고 맞은 사람은 사촌 동생이에요: by the one named right before.
    const before = named(frame) && frames.slice(0, at).reverse().find((f) => named(f) && harmerOf(f, "A", null) !== null);
    if (before) return named(before);
    for (const f of next) {
      if (f.introduces && f.names && !f.names.speaker && f.people.some((p) => /^(?:상대|상대방|가해자|범인|주범)$/.test(p.text))) return f.names;
      const by = harmerOf(f, "A", null) !== null && !/^(?:싸우|다투|말다툼하|언쟁하|부딪치|부딪히)$/.test(f.predicate.form.stem) ? named(f) : undefined;
      if (by) return by;
      if (harmerOf(f, "A", "B") !== null || own(f).some((p) => p.part === "subject" && !p.speaker)) return undefined;
    }
    return undefined;
  }
  if (named(frame)) {
    // 욕한 사람은 고모부이고 들은 사람은 이모예요: and by 들은 alone, right after the harm.
    const after = next.slice(0, 3).find((f) => named(f) && (harmerOf(f, null, "B") !== null || (/^(?:듣|들|맞|당하|겪)$/.test(f.predicate.form.stem) && !f.noun && !f.objects.length)));
    return after && named(after);
  }
  // 고모부가 밀어서 무릎이 까졌어요, 박지훈이 밀쳐서 손목을 삐었어요: who is hurt of it, where no one else is named. Not 고모부가 밀어서 동생이 넘어졌어요.
  const then = inTurn(frames)[inTurn(frames).indexOf(frame) + 1];
  if (!frame.aside && /^(?:so|and)$/.test(frame.predicate.link) && then && own(frame).some((p) => /^(?:subject|topic)$/.test(p.part) && !p.speaker) && own(then).every((p) => p.speaker) &&
    (HURT.test(then.predicate.form.stem) || (/^(?:나|들|생기|흘리)$/.test(then.predicate.form.stem) && [then.noun ?? "", ...then.objects, then.thing ?? "", then.topicThing ?? ""].some((n) => HURT_AT.test(n))))) return "me";
  return undefined;
}
const heldTo = (meant: Participant | "me" | undefined, others: Choice[], { cast, writer }: Discourse) => {
  if (!meant || (meant === "me" && !writer)) return others;
  const key = meant === "me" ? ME : cast.who.get(meant) ?? keyOf(meant), only = others.filter((c) => c.key === key || c.person?.key === key);
  return only.length ? only : others;
};
/** 최유나 of 컵을 깬 건 최유나예요. 욕은 제가 먹었어요: put against what someone else got for it, and so not at their hands. */
function blamedRightBefore({ frames }: Told, frame: Frame, tokens: Eojeol[]): Participant[] | undefined {
  const cleft = frames.find((f) => f.aside === "whose" && f.people.some((p) => p.named && !p.speaker));
  if (!cleft || frames.some((f) => f !== cleft && !f.empty) || !harmerOf(frame, null, "?")) return undefined;
  const against = tokens.slice(frame.from, frame.predicate.first).some((t) => /^[은는]$/.test(t.josa) && (t.stem === frame.noun || frame.objects.includes(t.stem) || /^(?:욕|혼|벌|매|책임|야단|꾸중|잔소리)$/.test(t.stem)));
  return against ? cleft.people.filter((p) => p.named && !p.speaker) : undefined;
}
/** How many ways of reading a text are followed at once, and how much less likely than the likeliest one of them may be. */
const READINGS = 3, FAR_BEHIND = 0.1;
/** One way of reading the text so far: who each clause was of, the last first, and how likely that is among the ways followed. */
type Reading = { discourse: Discourse; share: number; last: Step | null };
type Step = { subject: Choice; other: Choice; sure: { subject: number; other: number }; who: Map<Participant, string>; before: Step | null };
/** A discourse that goes its own way from here. */
const copyOf = (d: Discourse): Discourse => ({ ...d, leads: [...d.leads], onlookers: new Set(d.onlookers), did: new Map(d.did), had: new Map(d.had), fellows: new Set(d.fellows), polite: new Map(d.polite), helpers: new Set(d.helpers), placed: new Set(d.placed), kindly: new Set(d.kindly), gone: new Set(d.gone), rivals: new Set(d.rivals), people: d.people.map((p) => ({ ...p, aka: new Set(p.aka) })), past: d.past.slice() });
/** 갚기로 한 돈, 때리려던 사람, 낼 예정인 돈: an act that tells which one is meant, promised or meant and not done. */
const NOT_YET = new Set<TellsBy>(["promised", "meant", "will"]);
/** 형이 때린 뒤로 병원에 다닌대요: an act inside a clause that others tell of, and that is not of the one who writes. */
const toldByOthers = (frame: Frame, closing: Frame | null, tokens: Eojeol[]) => !!closing && !frame.people.some((p) => p.speaker) && tellsBy(tokens, closing.predicate) === "said";
/** How sure the model must be of a threat in words that show no sign of one: 물을 끊겠다고 했어요, 짐을 내놓겠다고 했어요. */
const SURE_THREAT = 0.9;
/** How sure the model has to be that words are an insult which no word in them tells to be one: on writers it had not read, 94 of 100 are then, and 68 of 100 by the likelier alone. */
const SURE_INSULT = 0.8;
/** 고맙다고, 미안하다고, 수고했다고: no insult, whatever stands around it. */
const SAID_KINDLY = /^(?:고맙|감사하|미안하|죄송하|축하하|사랑하|반갑|수고하|고생하|응원하|좋아하|괜찮)$/;
/** 제가 훔쳤다고 의심해요, 훔쳤다고 저를 의심해요, 장난이라고 생각했대요: what someone thinks is so. */
const thinksSo = ({ quote, last }: Predicate, tokens: Eojeol[]) => quote !== undefined && /^(?:오해|의심|착각|생각|추측|짐작|믿|여기|여겨|여긴|여겼|판단|확신|예상|걱정|염려|불안|상상)/.test(tokens.slice(quote + 1, last + 1).map((t) => t.text).join(" ").replace(/^(?:(?:계속|자꾸|아직도|혼자|멋대로|다들|[가-힣]{1,4}[을를]) )+/, ""));
/**
 * The acts of each sentence of a text, with who did each to whom, the text read from its first sentence to its last.
 * Whom a clause leaves out is mostly told by the ones before it, so the likeliest few ways of reading those are followed
 * together, and what comes later settles which of them it was: 어깨를 밀쳤어요. 넘어져서 병원에 갔어요 is of one who pushed 나.
 * `own` tells that the one who writes tells what they went through (때렸어요 is mostly of them); a document of a case that
 * never says 저 or 나 is of the people it names alone.
 */
/** What an encoder that has read the whole text is asked (whole-text.ts): each clause by the words of its act, and each person by every place the text names them. */
export function askedOf(text: Told[], cast: Cast, source: string): Asked {
  const people = new Map<string, Array<[number, number]>>();
  const add = (key: string, from: number, to: number) => {
    const places = people.get(key) ?? [];
    if (!places.some(([start]) => start === from)) places.push([from, to]);
    people.set(key, places);
  };
  const keyIn = (p: Participant) => (p.speaker ? ME : cast.who.get(p) ?? keyOf(p));
  for (const { frames, people: others = [], form, names = [], start } of text) {
    if (start === undefined) continue;
    const told = form && form.role !== "matter" ? [] : [...frames.flatMap((f) => (f.names ? [...f.people, f.names] : f.people)), ...others];
    for (const p of told) add(keyIn(p), start + p.start, start + p.end);
    // 가해자: 현장 소장 박지훈: read apart from the line, and looked up in it.
    for (const p of form?.people ?? []) { const at = source.indexOf(p.text, start); if (at >= 0) add(keyIn(p), at, at + p.text.length); }
    for (const m of names) if (!told.some((p) => p.start < m.end && m.start < p.end)) add(m.firstPerson ? ME : keyOf({ text: m.text, speaker: false }), start + m.start, start + m.end);
  }
  return { people, clauses: text.flatMap(({ tokens, frames, start }, s) => (start === undefined ? [] : frames.map((f, k) => ({ id: `${s}.${k}`, start: start + tokens[f.nounAt ?? f.predicate.first].start, end: start + tokens[f.predicate.last].end })))) };
}
export const readActs = (text: Told[], model: ActWeights = trained(), own = true, whole?: WholeText | null): Act[][] => atOnce(readingActs(text, model, own, whole));
/** The same, a sentence at a time. */
export function* readingActs(text: Told[], model: ActWeights = trained(), own = true, whole?: WholeText | null): Steps<Act[][]> {
  text.forEach(({ tokens, frames }, s) => { const by = s > 0 && frames.length ? blamedRightBefore(text[s - 1], frames[0], tokens) : undefined; if (by) frames[0].notFrom = by; });
  // 이서연이 다쳤어요. 딸이 그러는데 박지훈이 때렸대요: done to whoever was told to be hurt, and not to the child who tells of it.
  text.forEach(({ frames }, s) => frames.forEach((frame) => { const hurt = frame.byChild && s > 0 ? hurtBefore(text, s, frame.again!) : undefined; if (hurt) frame.again = hurt; }));
  text.forEach(({ frames }, s) => frames.forEach((frame, at) => { const side = otherSideOf(text, s, at); if (side) frame.otherSide = side; }));
  let readings: Reading[] = [{ discourse: freshDiscourse(text, own), share: 1, last: null }];
  const opinions = whole ? opinionsOf(whole, askedOf(text, readings[0].discourse.cast, whole.text)) : null;
  const told: Array<Omit<Act, "subject" | "thing" | "other" | "dir" | "sure"> & { facts: string[] }> = [];
  for (const [s, sentence] of text.entries()) { const { tokens, frames } = sentence; for (const { discourse } of readings) takeNote(sentence, discourse); frames.forEach((frame, at) => {
    const ahead = aheadOf(text, s, at), before = inTurn(frames.slice(0, at)).at(-1) ?? null, pairs: Pairs = new Map(), whose = frame.aside === "whose", apart = standsApart(frame);
    // 저를 때린 건 김민수예요, 제가 때린 건 동생이에요: who that was is told outright.
    const named = whose ? frame.people.find((p) => p.named) : undefined;
    const opinion = opinions?.get(`${s}.${at}`);
    const whoNamed = (part: "subject" | "other", choices: Choice[]) => {
      const it = named && (named.part === "subject") === (part === "subject") ? choices.filter((c) => c.here === named) : [];
      return it.length ? it : choices;
    };
    const ways: Array<{ from: Reading; subject: Choice; other: Choice; share: number; sure: { subject: number; other: number }; facts: string[] }> = [];
    let facts: string[] = [];
    for (const from of readings) {
      const { discourse } = from;
      discourse.ahead = ahead;
      facts = factsOf(frame, tokens, discourse, before);
      const among = around(text, s, at, discourse), kept = whoNamed("subject", subjectChoices(frame, facts, discourse)), out = opinion ? leftOut(frame, facts, discourse, kept) : [], subjects = [...kept, ...out];
      const scored = (choices: Choice[]) => scoresOf(model, "subject", choices, [...facts, ...among], whose), likely = shares(weighedWith(withLeftOut(scored(kept), scored(out)), subjects, opinion?.subject)), top = Math.max(...likely);
      subjects.forEach((subject, k) => {
        if (likely[k] < 0.01 && likely[k] < top) return;
        const about = factsWith(facts, subject, frame), kept = heldTo(frame.otherSide, whoNamed("other", otherChoices(frame, facts, discourse, subject)), discourse), out = opinion ? leftOut(frame, about, discourse, kept, subject.key) : [], others = [...kept, ...out];
        const scored = (choices: Choice[]) => scoresOf(model, "other", choices, [...about, ...among], whose), odds = shares(weighedWith(withLeftOut(scored(kept), scored(out)), others, opinion?.other)), most = Math.max(...odds);
        others.forEach((other, j) => {
          const share = from.share * likely[k] * odds[j];
          if (odds[j] === most || share > 0.01) ways.push({ from, subject, other, share, sure: { subject: likely[k], other: odds[j] }, facts });
          if (subject.person && other.person && share >= 0.0025) addPair(pairs, frame, facts, subject, other, share, model);
        });
      });
    }
    // Whatever a text is like, a clause no one is left for is of someone unknown, and the reading goes on.
    if (!ways.length) for (const from of readings) ways.push({ from, subject: { key: "?", kind: "unknown", features: [], states: [] } as Choice, other: { key: "", kind: "none", features: [], states: [] } as Choice, share: from.share, sure: { subject: 0, other: 0 }, facts });
    ways.sort((a, b) => b.share - a.share);
    const closing = inTurn(frames).filter((other) => !other.aside).at(-1) ?? null, ending = tellsBy(tokens, frame.predicate), about = tellingFeatures(frame, facts, tokens, closing);
    // 돈을 갚겠다고 한 뒤로: the saying is told, whatever was said of what; it may only threaten. 제가 훔쳤다고 의심해요: what one only thinks
    // is neither.
    const thinks = thinksSo(frame.predicate, tokens), says = frame.saying || saysWhile(frame);
    const kindScores = kindsWith(ACT_KINDS.map((k) => ((thinks || frame.hears ? k !== "other" : frame.passesOn ? k !== "communication" : frame.hearsay ? k === "communication" || k === "other" : says && k !== "communication" && k !== "threat") ? -Infinity : sumFor(model.kind, k, about))), ACT_KINDS, opinion);
    // 돈을 훔쳤다고, 엄마를 속였다고: against someone, and yet more likely no blow or threat than either.
    const odds_ = shares(kindScores), isHarm_ = (k: number) => /^(?:violence|threat)$/.test(ACT_KINDS[k]), harm_ = odds_.reduce((all, o, k) => all + (isHarm_(k) ? o : 0), 0);
    let kind: { index: number; share: number; harm?: number } = best(kindScores);
    if (isHarm_(kind.index)) kind = harm_ < 0.5 ? best(kindScores.map((score, k) => (isHarm_(k) ? -Infinity : score))) : { ...kind, harm: harm_ };
    let telling = best(TELLINGS.map((k) => sumFor(model.telling, k, about))), denial = sum(model.denied, about);
    const said = wordsSaid(frame, tokens, ending), byWriter = !!ways[0].subject.person?.speaker, threat = said && !thinks && !frame.hears && !frame.passesOn && (frame.hearsay ? null : (frame.inAnswer || calmly(readings[0].discourse, ways[0].subject)) && said.cues.every((cue) => /^(?:law|if|tells|comes)$/.test(cue)) ? false : threatens(said, byWriter)), THREAT = ACT_KINDS.indexOf("threat");
    if (threat && kind.index !== THREAT) kind = { index: THREAT, share: 0.9 };
    else if (threat === false && kind.index === THREAT && (byWriter || frame.inAnswer || kind.share < SURE_THREAT || (!!said?.not && said.harm === "h"))) kind = best(ACT_KINDS.map((k) => (k === "threat" || (says && k !== "communication") ? -Infinity : sumFor(model.kind, k, about))));
    // 회의는 세 시라고 했어요, 점심 먹었냐고 했어요: with not a word in it that frightens or insults, only where the model is surer than that.
    else if (threat === null && said && !said.cues.length && said.harm !== "h" && kind.index === THREAT && (kind.share < SURE_INSULT || SAID_KINDLY.test(frame.predicate.form.stem) || /^이[러럼랬럽]/.test(tokens[frame.predicate.last].text))) kind = best(kindScores.map((score, k) => (isHarm_(k) ? -Infinity : score)));
    // 저를 때렸다고 했어요, 욕을 했다고 합니다: by what is said to have been done.
    // 저를 욕했다고 들었어요: and so is what one heard of.
    // 류단비는 천 차장에게 머리를 맞았다고 진술함: and by what someone says was done to them.
    const undergoes = frame.predicate.quote !== undefined && frame.predicate.quote < frame.predicate.last && !frame.carries && !frame.passesOn && saysOfPast(tokens[frame.predicate.quote].text) && (!!frame.predicate.form.undergone || !!harmerOf(frame, null, "B"));
    // 저를 때린 적 없다고 했어요, 때리지 않았다고 했어요: and by what someone says was never done.
    const sort = (frame.hearsay && !frame.passesOn) || undergoes || frame.never || (!!frame.predicate.words && !frame.passesOn) || (frame.predicate.quote !== undefined && !frame.carries && HEARD_SO.test(tokens[frame.predicate.last].text)) ? sortOf(frame.predicate.form.stem, [...(frame.noun ? [frame.noun] : []), ...frame.objects]) ?? (BY_HAND.test(frame.predicate.form.stem) ? "violence" : BY_MOUTH.test(frame.predicate.form.stem) ? "threat" : null) : null;
    if (sort === "violence" || sort === "threat") kind = { index: ACT_KINDS.indexOf(sort), share: 0.9 };
    // "내가 언제 때렸어?"라고 했어요, "누가 때리면 말해"라고 했어요, 경치가 죽인다고 했어요, 때리라고 시켰어요, 고치는 건 일도 아니라고 했어요: and frightens no one.
    if (isHarm_(kind.index) && frame.predicate.quote !== undefined && !frame.hearsay && !frame.passesOn && saysNoThreat(tokens, frame, said)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 같은 말을 또 했어요, 그런 말을 하길래: which words those were, it does not say. Not 못 할 말을 했어요.
    if (isHarm_(kind.index) && frame.predicate.form.stem === "하" && /^(?:말|말씀|얘기|이야기)$/.test(frame.noun ?? "") && /(?:^| )(?:같은|똑같은|그|그런|이런|저런|무슨|다른|별|아무|좋은|뻔한) (?:말|말씀|얘기|이야기)(?:을|를|도|만|은|는)? /.test(tokens.slice(frame.from, frame.predicate.last + 1).map((t) => t.text).join(" "))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 딸이 무서워서 소리를 질렀어요, 놀라서 소리쳤어요, 아파서 비명을 질렀어요: cried out, and at no one. Not 놀라서 저한테 소리를 질렀어요.
    if (ACT_KINDS[kind.index] === "threat" && CRIES.test(tokens.slice(frame.from, frame.predicate.last + 1).map((t) => t.text).join(" ")) && frame.predicate.quote === undefined && ((before && before.predicate.link === "so" && IN_FRIGHT.test(before.words.join(" "))) || (frame.words.length > 1 && IN_FRIGHT.test(frame.words[0]))) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && p.part === "dative")) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 박지훈이 저에게 욕을 했어요. 이서연 씨는 분명히 욕을 했다고 했습니다, 집주인은 둘 다 소리를 질렀다고 했습니다: whoever saw it only tells of it. Not 박지훈은 욕을 했다고 인정했어요.
    if (isHarm_(kind.index) && said?.how === "did" && !frame.hearsay && frame.predicate.quote !== undefined && frame.predicate.quote < frame.predicate.last && !!ways[0].subject.here && !byWriter && !/인정|시인|자백|실토|사과|털어놓|고백|뉘우|반성/.test(saidWith(frame, tokens)) &&
      !frame.people.some((p) => p.speaker && !frame.nested.has(p) && /^(?:object|dative|genitive)$/.test(p.part)) && ((readings[0].discourse.harmer !== null && readings[0].discourse.harmer !== ME && readings[0].discourse.harmer !== ways[0].subject.key) || /(?:^| )(?:둘 다|둘이|서로|분명히|욕도|소리도|욕설도) /.test(tokens.slice(frame.from, frame.predicate.first + 1).map((t) => t.text).join(" ") + " "))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 저를 때린 고모부를 붙잡은 건 이모였어요: whoever holds the one who did the harm keeps them from it.
    if (isHarm_(kind.index) && /^(?:붙잡|잡|제압하|끌어내|붙들|가로막|막아서|떼어내)$/.test(frame.predicate.form.stem) && !byWriter && ![frame.noun ?? "", ...frame.objects].some((n) => /^(?:멱살|머리채|머리|목|목덜미|뒷덜미|머리카락)$/.test(n))) {
      const held = frame.people.find((p) => p.part === "object" && !p.speaker && !frame.nested.has(p)), other = ways[0].other.key;
      if ((readings[0].discourse.harmer !== null && readings[0].discourse.harmer === other && other !== ME) || (held && frames.some((f) => f !== frame && f.aside === "whose" && harmerOf(f, "A", null) !== null && f.people.some((p) => p.head && !p.named && p.at === held.at && p.part === "subject")))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    }
    // 월급이 밀렸어요, 월세가 두 달 밀렸다더라: overdue, and pushed by no one.
    if (isHarm_(kind.index) && frame.predicate.form.stem === "밀리" && [frame.noun, frame.thing, frame.topicThing, ...frame.objects, ...tokens.slice(frame.from, frame.predicate.first).map((t) => t.stem)].some((n) => /^(?:월급|월세|임금|급여|수당|이자|관리비|공과금|세금|빚|카드값|원고료|방세|할부|할부금|요금|일|업무|숙제|주문|예약|진도|등록금|보험료)$/.test(n ?? ""))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 아이가 무서워서 제 팔을 꽉 잡았어요, 겁이 나서 매달렸어요: held on to, and no harm.
    if (isHarm_(kind.index) && /^(?:잡|붙잡|붙들|움켜쥐|움켜잡|매달리|안기|껴안|끌어안|잡아당기)$/.test(frame.predicate.form.stem) && tokens.slice(Math.max(0, frame.predicate.first - 7), frame.predicate.first).some((t) => IN_FRIGHT.test(t.text))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 월척이라고 소리쳤어요, 만세라고 외쳤어요: out of joy, at no one, where no one did harm before.
    const joyful = frame.predicate.quote !== undefined && !!frame.predicate.form.copula && /(?:이라|라)고$/.test(tokens[frame.predicate.quote].text) && /^(?:소리|외[치쳤친]|환호|고함)/.test(tokens.slice(frame.predicate.quote + 1, frame.predicate.last + 1).map((t) => t.text).join(" ")) && !readings[0].discourse.harmer && !ways[0].other.here && !INSULT.test(frame.words.join(" ")) && !/(?:자리|탓|책임|잘못|도둑|거짓말|사기|바보|멍청|놈|년)/.test(frame.words[0]);
    if (joyful && isHarm_(kind.index)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 차근차근 물었어요: asked, where no body or beast is in it.
    if (isHarm_(kind.index) && frame.predicate.form.stem === "물" && /^물(?:었|어|으|은|을)/.test(tokens[frame.predicate.first].text) && !frame.people.some((p) => !frame.nested.has(p) && !frame.out.has(p) && p.part === "object") && ![frame.noun ?? "", ...frame.objects].some((n) => isBodyPart(n)) && !/^(?:개|강아지|고양이|뱀|쥐|벌레|모기|말|맹견)$/.test(frame.thing ?? "")) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 회사에 알리겠다며 소리를 질렀어요: said to frighten.
    if (frame.wouldGoTo && saysWhile(frame)) kind = { index: THREAT, share: 0.9 };
    // "가만 안 둔다"라며 전화를 끊었어요, "이 미친놈아"라며 웃었어요, "사진 뿌린다"라며 돈을 요구했어요: by what is said, whatever is done along with it.
    if (/^(?:communication|other)$/.test(ACT_KINDS[kind.index]) && !frame.passesOn && !frame.carries && !frame.aside && saysInThreat(tokens, frame)) kind = { index: THREAT, share: 0.9 };
    // "나 형한테 맞았어"라며 울었어요: what was done, as whoever it was done to tells it.
    const ofVerb = looksHarmful(frame);
    if (frame.teller && frame.aside && (ofVerb === "violence" || ofVerb === "threat")) kind = { index: ACT_KINDS.indexOf(ofVerb), share: 0.9 };
    // 죽고 싶다고 했어요, 힘들어 죽겠다고 했어요: said of oneself, and no threat to whoever hears it. Not 죽고 싶냐고.
    if (isHarm_(kind.index) && said?.how !== "asks" && (/(?:^| )죽고 ?싶(?!냐|니|은 ?거|으면)/.test(frame.words.join(" ")) || (/^죽겠/.test(frame.words[0]) && /[아어여해파퍼워와려]$/.test(tokens[frame.predicate.first - 1]?.text ?? "")))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    const saying = tokens.slice(frame.from, frame.predicate.last + 1).map((t) => t.text).join(" ");
    // 활짝 웃었어요, 웃으며 새 잡지를 드림: no harm by itself. Not 저를 보고 웃었어요, 낄낄 웃었어요, or 애들도 웃었어요 after someone mocked.
    if (frame.predicate.form.stem === "웃" && frame.predicate.quote === undefined && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && (/웃어 ?(?:주|줬|드)|활짝|환하게|밝게|같이 웃|함께 웃/.test(saying) ||
      !(/(?:보고|보며|보면서|가리키|손가락질|낄낄|킥킥|키득|피식|흉내|놀리|따라 ?하|대놓고|수군)/.test(saying) || (/^(?:threat|violence)$/.test(told.at(-1)?.kind.label ?? "") && /(?:도|다들|모두|덩달아)(?: |$)/.test(saying))))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 저를 보고 낄낄 웃었어요, 손가락질하며 웃었다: in mockery.
    if (frame.predicate.form.stem === "웃" && frame.predicate.quote === undefined && !frame.not && /(?:낄낄|킥킥|키득|피식|손가락질|비웃|흉내 ?내|대놓고)/.test(saying) && !/같이 |함께 |웃어 ?(?:주|줬|드)/.test(saying)) kind = { index: THREAT, share: 0.9 };
    // 나를 멍청이라고 부른다: by what it is. 저를 형이라고 불렀어요: and only called so.
    const calls = /^(?:부르|불리)$/.test(frame.predicate.form.stem) || (!!frame.predicate.form.copula && frame.predicate.quote !== undefined && /^(?:불[러렀리려렸]|부르|부른|부릅|불린)/.test(saidWith(frame, tokens)));
    if (calls && /이?라고 /.test(saying)) {
      if (CALLS_NAMES.test(saying)) kind = { index: THREAT, share: 0.9 };
      else if (ACT_KINDS[kind.index] === "threat" && !/^(?:violence|threat)$/.test(told.at(-1)?.kind.label ?? "") && !/(?:비꼬|비웃|놀리|조롱|비아냥|깔보|무시)/.test(saying)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    }
    // 팔을 잡고 말렸다, 다리를 붙들어 떼어 놓았다, 손을 끌어 옆에 앉히셨다: to stop it, or to help. Not 멱살을 잡고 나갔어요, 저를 떠밀어 내보냈어요.
    const then = frames.slice(at + 1).find((f) => !f.aside);
    const roughly = /멱살|머리채|머리끄덩이|머리카락|목덜미|뒷덜미|질질|억지로|강제로/.test(saying) || (/^(?:떠밀|밀)$/.test(frame.predicate.form.stem) && ways[0].other.key !== ways[0].from.discourse.harmer) ||
      // 제 팔을 잡아끌고 데려갔어요: unless someone else had done harm, and it was to get me away.
      (/^(?:끌|잡아끌|질질끌)$/.test(frame.predicate.form.stem) && (!ways[0].from.discourse.harmer || ways[0].from.discourse.harmer === ways[0].subject.key));
    if (ACT_KINDS[kind.index] === "violence" && then && !roughly && /^(?:so|and|while|final)$/.test(frame.predicate.link) && /^(?:잡|붙잡|붙들|끌|잡아끌|당기|잡아당기|막아서|안|끌어안|떠밀|밀)$/.test(frame.predicate.form.stem) && /^(?:나가|데리고나가|내보내|돌려보내|말리|떼어놓|떼어내|진정시키|앉히|일으키|일으켜세우|데려가|데리|달래|재우|감싸|토닥이|부축하)$/.test(then.predicate.form.stem) && !then.people.some((p) => !then.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 구급대원이 취객 다리를 붙듦, 노 여사가 승재 앞을 가로막았다: nor is it harm to hold whoever did it.
    if (ACT_KINDS[kind.index] === "violence" && /^(?:가로막|막아서|붙잡|붙들|제지하|끌어내)$/.test(frame.predicate.form.stem) && ways[0].other.key && ways[0].other.key === ways[0].from.discourse.harmer) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 가드가 끌어냈어요, 사장이 내쫓았어요: whoever did it, out of there.
    if (isHarm_(kind.index) && putsOut(frame, ways[0].from.discourse, ways[0].subject.key)) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 제가 아버지를 밀어냈어요, 팀장 팔을 잡았어요: nor to push them off someone else, or to hold their arm. Not 멱살을 잡았어요, 밀쳤어요.
    const { harmer: before_, victim: hurt } = ways[0].from.discourse;
    if (ACT_KINDS[kind.index] === "violence" && before_ && ways[0].other.key === before_ && hurt && hurt !== before_ && ways[0].subject.key !== before_ && !roughly && !discourseHits(ways[0].from.discourse, ways[0].subject.key) && (/^(?:밀어내|밀쳐내|떼어내|떼내|끌어내)$/.test(frame.predicate.form.stem) || (/^(?:잡|붙잡|붙들|끌|잡아끌|당기|잡아당기)$/.test(frame.predicate.form.stem) && [frame.noun ?? "", ...frame.objects].some((noun) => /^(?:팔|양팔|팔뚝|손|손목|허리|어깨|몸|옷|옷자락|소매)$/.test(noun))))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 넘어질 뻔한 저를 붙잡았어요, 팔을 잡아 줘서 안 넘어졌어요: to keep someone from falling. Not 멱살을 잡아서 넘어질 뻔했어요.
    if (ACT_KINDS[kind.index] === "violence" && !roughly && /^(?:잡|붙잡|붙들|잡아당기|끌어당기)$/.test(frame.predicate.form.stem) && keepsFromFalling(text, s, frame)) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 어깨를 툭 치면서 괜찮냐고 물었어요, 등을 두드리며 위로했어요: in kindness.
    if (ACT_KINDS[kind.index] === "violence" && then && !/안 ?놓|안 ?놔|놔주지|놓아주지/.test(tokens.slice(frame.predicate.last, frame.predicate.last + 9).map((t) => t.text).join(" ")) && /^(?:while|and|so)$/.test(frame.predicate.link) && /^(?:치|툭치|두드리|토닥이|만지|쓰다듬|잡|쥐|안|끌어안|껴안)$/.test(frame.predicate.form.stem) && !roughly && (MEANS_WELL.test(then.words.join(" ")) || /^(?:위로하|격려하|다독이|달래|칭찬하|웃어주)$/.test(then.predicate.form.stem) || /웃어 ?(?:줬|주)/.test(then.words.join(" ")))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 최유나에게 욕을 했고 저한테도 했어요: the same again.
    if (frame.alike && /^(?:하|그러)$/.test(frame.predicate.form.stem) && !frame.noun && told.length) kind = { index: ACT_KINDS.indexOf(told.at(-1)!.kind.label), share: told.at(-1)!.kind.sure };
    // 동아리에서 겪는 일: gone through. 차를 같이 뒤져 주었습니다, 일으켜 의자에 앉힘: and what is done for someone, or to see to them, is none.
    if (/^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && (/^(?:겪|당하|받)$/.test(frame.predicate.form.stem) && !frame.noun && !frame.carries || (frame.predicate.quote === undefined && helpsIn(frame, readings[0].discourse, ways[0].subject.key) && !/^(?:때리|패|혼내|욕하|죽이|걷어차|밀치|찌르|할퀴|꼬집)/.test(frame.predicate.form.stem)) || (/^(?:앉히|눕히|일으키|업|부축하|데려가|데려오)$/.test(frame.predicate.form.stem) && /(?:일으켜|부축해|업어|안아)/.test(saying)))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    const closes = frame.predicate.quote ?? (frame.passesOn ? frame.tells?.quote : undefined), told_ = closes !== undefined && closes < frame.predicate.last && !frame.carries && !frame.hears && !frame.hearsay ? tokens.slice(closes + 1, frame.predicate.last + 1).map((t) => t.text).join(" ") : "";
    // 차단기를 늦게 올렸다고 저에게 욕을 했다, 안 갚는다고 화를 냈어요: whatever it was for.
    if (told_ && /(?:^| )(?:욕|쌍욕|욕설|고함|호통|막말|폭언|소리)(?:을|를|도)? ?(?:하|했|한|할|함|해|퍼|지르|질|질렀|치|쳤|침)|화(?:를|도)? ?(?:내|냈|낸|냄)|비웃|윽박/.test(told_) && !frame.not && !keepsOff(frame, readings[0].discourse, ways[0].subject.key)) kind = { index: THREAT, share: 0.95 };
    // 그만하라고 소리쳤어요, 도와 달라고 소리를 질렀어요: to stop it, by someone who had not done harm.
    if (/^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && !threat && (keepsOff(frame, readings[0].discourse, ways[0].subject.key) || rebukes(tokens, frame, readings[0].discourse, ways[0].subject.key))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 신고하면 잘린다고 저를 말렸습니다, 그만하라고 꾸짖었어요: to keep someone from it, or to set them right.
    if (/^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && (/(?:^| )말[리려렸린릴림]/.test(told_) || (!threat && /^(?:꾸짖|나무라|타이르|훈계하|야단치|혼내)$/.test(frame.predicate.form.stem) && (!/^(?:혼내|야단치)$/.test(frame.predicate.form.stem) || (!!readings[0].discourse.harmer && readings[0].discourse.harmer !== ME && ways[0].other.key === readings[0].discourse.harmer))))) kind = { index: ACT_KINDS.indexOf(/(?:^| )말[리려렸린릴림]/.test(told_) ? "other" : "communication"), share: 0.9 };
    // 저는 박지훈이 도둑이라고 했어요: what the one who writes takes someone for, and no harm of theirs.
    if (ACT_KINDS[kind.index] === "threat" && byWriter && !!frame.predicate.form.copula && told_ && !/욕|놀[리려렸]|부르|불[러렀]|소리|고함/.test(told_)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 적이 한 명도 없다고 했어요: that there is none, which threatens no one.
    if (ACT_KINDS[kind.index] === "threat" && !threat && !told_.match(/욕|고함|소리|화를|협박|위협/) && frame.predicate.quote !== undefined && /^(?:없|있|많|적)$/.test(frame.predicate.form.stem)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 동생이랑 또 싸웠다: with each other, and no harm of either.
    if (/^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && /^(?:싸우|다투|말다툼하|언쟁하)$/.test(frame.predicate.form.stem) && frame.predicate.quote === undefined && !/주먹|몸싸움|때리|치고/.test(saying)) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 내 손을 잡고 병원에 가 보자고 했다: in kindness.
    if (/^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && /^(?:잡|붙잡|쥐)$/.test(frame.predicate.form.stem) && /손(?:을|도)? (?:[가-힣]+(?:이|히|게|며시)? )?(?:붙|꼭)?(?:잡|쥐|잡아)/.test(saying) && !/억지|비틀|확 |끌|못 |않|안 ?놓|안 ?놔|세게|아프게|거칠게/.test(saying) &&
      // 손을 잡고 문에 찧었어요, 손을 잡아서 멍이 들었어요, 손을 잡았어요. 멍이 들었어요: no kind hand, by what comes of it.
      !HURTS_BY_HAND.test([...tokens.slice(frame.predicate.last + 1), ...(text[s + 1]?.tokens.slice(0, 6) ?? [])].map((t) => t.text).join(" ")) && !/안 ?놓|안 ?놔|놓지|놔주지|놓아주지|가지 ?말/.test(tokens.slice(frame.predicate.last, frame.predicate.last + 9).map((t) => t.text).join(" ")) && (/(?:병원(?!비)|괜찮|고맙|미안|울[었면며음]|위로|걱정|보자고|같이|함께|기도|산책|걸었|걸으|힘내|잘 ?부탁|사과)/.test(tokens.slice(frame.predicate.last, frame.predicate.last + 7).map((t) => t.text).join(" ")) || (!readings[0].discourse.harmer && !/싫|거부|뿌리|만[지졌]|더듬|원치|원하지|허락|밀치|때리|소리|욕|화[를가]/.test(`${tokens.map((t) => t.text).join(" ")} ${text[s + 1]?.tokens.map((t) => t.text).join(" ") ?? ""}`)))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 괴롭힘을 당했어요, 사과받았어요; 언니한테 밀려서 넘어졌어요: by its name, and not by what else 당하다, 받다 and 밀리다 are said of.
    const gone = goneThrough(frame, tokens);
    if (gone) kind = { index: ACT_KINDS.indexOf(gone), share: 0.9 };
    // 고함치셨습니다, 호통쳤어요: whoever it was at.
    if (/^(?:고함치|고함지르|호통치|윽박지르|욕하|욕설하|폭언하|막말하|악쓰)$/.test(frame.predicate.form.stem) && frame.predicate.quote === undefined && !frame.carries && !frame.passesOn && (ACT_KINDS[kind.index] === "communication" || (ACT_KINDS[kind.index] === "threat" && kind.share < 0.9))) kind = { index: THREAT, share: 0.9 };
    // 음식이 늦게 나왔다고 고함, 자리가 없다고 욕설: by how it was said.
    if (frame.predicate.quote !== undefined && /^(?:욕|욕설|폭언|막말|고함|협박|위협|조롱|호통)$/.test(tokens[frame.predicate.last].text)) kind = { index: THREAT, share: 0.9 };
    // 발로 찼어요 is of the hand and 화를 냈어요 of the mouth, whichever of the two the model takes it for.
    if (isHarm_(kind.index) && frame.predicate.quote === undefined && !frame.carries && !frame.menaces) {
      const what = [frame.noun ?? "", ...frame.objects].join(" "), by = BY_HAND.test(frame.predicate.form.stem) ? "violence" : BY_MOUTH.test(frame.predicate.form.stem) || (ALOUD.test(what) && /^(?:내|내버리|내뱉|하|해버리|지르|질러버리|치|퍼붓|퍼부|쏟아붓|쏟아내|질러대|해대|부리)$/.test(frame.predicate.form.stem)) ? "threat" : null;
      if (by && ACT_KINDS[kind.index] !== by) kind = { index: ACT_KINDS.indexOf(by), share: Math.max(kind.share, kind.harm ?? 0) };
    }
    // 때리지 말라고 했어요, 싸우지 말자고 했어요: what is asked not to be done, unless it is shouted.
    if (frame.predicate.quote !== undefined && /지(?:도|는)? ?말(?:라|자|아 ?달라)고$/.test(tokens.slice(frame.predicate.first, frame.predicate.quote + 1).map((t) => t.text).join(" ")) && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && !tokens.slice(frame.predicate.quote + 1, frame.predicate.last + 1).some((t) => SAID_IN_HARM.test(t.text) || /^(?:소리|고함|화)/.test(t.text))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 상혁이가 필립이를 밀쳤어. 필립이가 옛날 별명을 불렀다고: only why.
    if (s > 0 && frames.length === 1 && frame.predicate.quote === undefined && /다고$/.test(tokens.at(-1)!.text) && frame.predicate.last === tokens.length - 1 && inTurn(text[s - 1].frames).some((f) => harmerOf(f, "A", "B"))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 석 과장이 손을 들려고 하는데 대리님이 팔을 잡았어요: to stop what was about to be done.
    const holds = /^(?:잡|붙잡|막|막아서|가로막|떼어놓|떼어내|끌어안|붙들|뜯어말리)$/.test(frame.predicate.form.stem) && frame.people.some((p) => !frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part));
    const calms = /^(?:잡|붙잡|잡아끌|끌|잡아당기|끌어당기|데려가|막|밀어내|떼어놓)$/.test(frame.predicate.form.stem) && tokens.slice(before ? before.from : frame.from, frame.predicate.first).some((t) => /^(?:그만하라(?:며|면서|고)|진정하라(?:며|면서|고)|참으라(?:며|면서|고)|말리(?:며|면서|느라)|하지말라(?:며|면서|고))$/.test(t.text));
    if (calms) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 손님이 주먹을 들자 점장이 팔을 붙잡았어요, 주먹을 들었어요. 점장이 허리를 붙잡았어요: and so is what stops whoever is about to strike.
    const last_ = told.at(-1), about_ = holds && last_ && last_.frame !== frame && /^(?:들|치켜들|쳐들|휘두르|달려들|덤비|덤벼들|때리)$/.test(last_.predicate.form.stem) && (/^(?:달려들|덤비|덤벼들)$/.test(last_.predicate.form.stem) || [last_.frame.noun ?? "", ...last_.frame.objects].some((noun) => /^(?:주먹|손|팔|의자|몽둥이|막대기|방망이|칼|병|술병|컵|물건)$/.test(noun))) && last_.frame.people.some((p) => !last_.frame.nested.has(p) && !p.speaker && /^(?:subject|topic)$/.test(p.part) && !frame.people.some((other) => !frame.nested.has(other) && /^(?:subject|topic)$/.test(other.part) && whoIs(other, readings[0].discourse) === whoIs(p, readings[0].discourse)));
    if (about_) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    if (holds && ((before && tellsBy(tokens, before.predicate) === "meant" && /^(?:but|and|so)$/.test(before.predicate.link)) || /(?:맞|때리|다치|밀치|던지)지(?:는|도|를)? ?(?:않|못|안)|못 ?때리/.test(tokens.slice(frame.predicate.first, frame.predicate.last + 4).map((t) => t.text).join(" ")))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 이것도 못하냐 병신아, 그랬어요. "밤길 조심해라." 저한테 그랬습니다: by what was said right before.
    if (/^(?:그러|이러|하)$/.test(frame.predicate.form.stem) && !frame.noun && frame.predicate.quote === undefined && saysInsult(text, s, frame)) kind = { index: THREAT, share: 0.9 };
    // 죽이겠다는 말을 들었어요, 만나자는 문자를 받았어요: by what the words are.
    if (frame.carries) {
      const words = kindOfWords(frame, tokens);
      kind = words ? { index: ACT_KINDS.indexOf(words), share: 0.9 } : best(ACT_KINDS.map((k) => (k === "threat" || k === "communication" ? sumFor(model.kind, k, about) : -Infinity)));
    }
    // 전화를 받았다고 저를 욕했어요, 신고하면 죽인다고 협박했어요: whatever it was that they said so of.
    if (!frame.carries && !joyful && SAID_IN_HARM.test(saidWith(frame, tokens))) kind = { index: THREAT, share: 0.9 };
    // 뺨을 맞았다고 털어놓았어요: whoever had it done to them only tells of it.
    if (frame.predicate.quote !== undefined && !frame.carries && TELLS_OF_IT.test(saidWith(frame, tokens)) && (frame.predicate.form.undergone || (kindOfPredicate(frame.predicate.form.stem, frame.noun ?? nounWith(frame.predicate.form.stem, frame.objects))?.includes("hasB") && !kindOfPredicate(frame.predicate.form.stem, frame.noun)?.includes("onlyA")))) kind = { index: ACT_KINDS.indexOf("communication"), share: 0.9 };
    // 담당 선생님께 드립니다, 물을 주었어요: a verb of giving and of telling is no harm by itself.
    if (/^(?:드리|주|알리|말씀드리|문의드리|문의하|요청드리|요청하|부탁드리|부탁하|보고하|보고드리|줍|신고하|건네|주워주|챙겨주|데려다주|사주|빌려주|도와주|태워주|찾아주|고쳐주|모셔가|위로하|돌보|내리|태우|재우|씻기)$/.test(frame.predicate.form.stem) && (frame.predicate.quote === undefined || (saysOfPast(tokens[frame.predicate.quote].text) && (HEARD_SO.test(tokens[frame.predicate.last].text) || SAY_SO.test(tokens[frame.predicate.last].text)))) && !frame.carries && !harmerOf(frame, "A", "B") && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index])) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 어떤 분이랑 세게 부딪쳤어요: into each other. 술만 먹으면 그래요: with nothing told before that it could be.
    if (/^부딪[치히]$/.test(frame.predicate.form.stem) && !frame.predicate.form.undergone && !frame.people.some((p) => !frame.nested.has(p) && /^(?:source|dative)$/.test(p.part)) && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index])) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    if (/^(?:그러|이러)$/.test(frame.predicate.form.stem) && !frame.noun && frame.predicate.quote === undefined && !readings[0].discourse.harmer && !saysInsult(text, s, frame) && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index])) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 욕먹었어요, 놀림당했어요, 폭행을 당했어요, 발로 차였어요: what the words themselves say one went through.
    const undergone = wentThrough(frame, tokens);
    if (undergone) kind = { index: ACT_KINDS.indexOf(undergone), share: Math.max(kind.index === ACT_KINDS.indexOf(undergone) ? kind.share : 0, 0.9) };
    // 휠체어를 밀던 실습생이, 카트를 밀고 가다가: what is pushed along. Not 제 휠체어를 발로 밀었어요.
    if (isHarm_(kind.index) && /^(?:밀던|미는|밀고|밀며|밀면서|밀다가)$/.test(tokens[frame.predicate.first].text) && /^(?:휠체어|유모차|카트|쇼핑카트|수레|손수레|리어카|대차|핸드카|킥보드|자전거|오토바이|이동침대|침대|문|출입문|유리문)$/.test(tokens[frame.predicate.first - 1]?.stem ?? "") && !frame.people.some((p) => !frame.nested.has(p) && /^(?:object|dative|genitive)$/.test(p.part))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 제 말을 못 하게 막았어요, 경찰에 잡혔어요: kept from it, and arrested.
    if (isHarm_(kind.index) && ((frame.predicate.form.stem === "막" && /(?:지 못하게|못 ?하게|않게|못 [가-힣]+게)(?: |$)/.test(tokens.slice(Math.max(0, frame.predicate.first - 3), frame.predicate.first).map((t) => t.text).join(" "))) ||
      (/^(?:잡히|붙잡히|잡혀가|검거되|체포되|연행되|끌려가|불려가)$/.test(frame.predicate.form.stem) && frame.people.some((p) => !frame.nested.has(p) && /^(?:경찰|형사|검찰|파출소|지구대|보안|경비)/.test(p.text) &&
        // Not 경비원한테 멱살을 잡혔어요, 보안 직원에게 팔을 잡혔어요.
        ![frame.noun ?? "", ...frame.objects].some((n) => /^(?:멱살|머리채|머리|목|목덜미|뒷덜미|머리카락)$/.test(n) || (/^(?:보안|경비)/.test(p.text) && /^(?:팔|손목|손|다리|옷|옷깃)$/.test(n))))))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 저한테 주먹질을 했어요: blows, and no words.
    if (kind.index === THREAT && frame.predicate.quote === undefined && /^(?:주먹질|발길질|손찌검|몽둥이질|매질|폭행|구타)$/.test(frame.noun ?? "") && /^(?:하|당하|해대|일삼|휘두르)$|(?:질|검|행|타)하$/.test(frame.predicate.form.stem)) kind = { index: ACT_KINDS.indexOf("violence"), share: 0.9 };
    // 색연필만 만짐: a thing.
    const touched = /^(?:만지|만지작거리|만지작대|더듬)$/.test(frame.predicate.form.stem) ? tokens[frame.predicate.first - 1] : undefined;
    if (isHarm_(kind.index) && touched && /^(?:을|를|만|도)$/.test(touched.josa) && isListedNoun(touched.stem) && !isBodyPart(touched.stem) && !frame.people.some((p) => !frame.nested.has(p) && /^(?:object|dative|genitive)$/.test(p.part))) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 합판을 잡고 있었어요, 망치 끝을 잡고: held, and no one's.
    if (ACT_KINDS[kind.index] === "violence" && /^(?:잡|붙잡|쥐|움켜쥐|들)$/.test(frame.predicate.form.stem) && (!!frame.noun || frame.objects.length > 0) && ![frame.noun ?? "", ...frame.objects].some((noun) => holdsSomeone(noun)) && !frame.people.some((p) => !frame.nested.has(p) && p.part === "object")) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 피구하다가 던진 공에 맞았어요, 제가 실수로 컵을 깼어요: in a game, or not meant by whoever did it.
    const doer = harmerOf(frame, null, "B") === "B" ? ways[0].other.key : ways[0].subject.key, isDoer = (p: Participant) => whoIs(p, readings[0].discourse) === doer;
    // 선배가 제 실험 자료를 지웠어요, 고모부가 제 화분을 깼어요: what is someone else's, and gone.
    if (!isHarm_(kind.index) && frame.ofOwner && (losesData(frame) || breaksIt(frame)) && whoIs(frame.ofOwner, readings[0].discourse) !== ways[0].subject.key) kind = { index: ACT_KINDS.indexOf("violence"), share: 0.9 };
    const harmless = ACT_KINDS[kind.index] === "violence" || (ACT_KINDS[kind.index] === "threat" && (frame.noun === "박살" || /박살|때려눕히|이기/.test(frame.predicate.form.stem))) ? noHarmMeant(text, s, frame, isDoer) : ACT_KINDS[kind.index] === "threat" && onlyActed(text, s, frame);
    if (harmless) kind = { index: ACT_KINDS.indexOf("other"), share: 0.9 };
    // 욕설 문자를 받았어요, 협박 전화가 왔어요: whatever is done with it.
    if (!frame.carries && namedForHarm(frame, tokens)) kind = { index: THREAT, share: 0.9 };
    // 머리를 쥐어박았어요: as sure as the dictionary is of the verb, where the two agree.
    if (kind.share < 0.9 && /^(?:violence|threat)$/.test(ACT_KINDS[kind.index]) && sortOf(frame.predicate.form.stem, [...(frame.noun ? [frame.noun] : []), ...frame.objects]) === ACT_KINDS[kind.index]) kind = { index: kind.index, share: 0.9 };
    // 저를 병원에 못 가게 했어요: only keeping someone from something, unless the clause clearly tells more of it.
    if (kind.share < 0.5 && keepsFrom(frame.words)) kind = { index: ACT_KINDS.indexOf("other"), share: kind.share };
    // 설거지를 거들다가 찻잔을 깨뜨렸다, 호신술을 배우며 나를 넘어뜨렸다: a word for harm, and by all the text tells none at all.
    const seen = opinion && Math.exp(opinion.kind.violence) + Math.exp(opinion.kind.threat);
    if (seen !== undefined && isHarm_(kind.index) && seen < NO_HARM) kind = { index: ACT_KINDS.indexOf("other"), share: 1 - seen };
    told.push({
      frame, predicate: frame.predicate, facts, edge: likeliest(pairs, sideBySideBefore(text, s, at, readings[0].discourse.cast.who)),
      kind: { label: ACT_KINDS[kind.index], sure: kind.share, ...(isHarm_(kind.index) ? { harm: Math.max(kind.share, kind.harm ?? 0) } : {}) },
      // 저를 때린 게 맞나요?, 때린 게 맞는지 모르겠어요: asked, and not told.
      telling: [frame, ...(frame.aside ? frames.slice(at + 1).filter((next) => !next.aside && next.predicate.first <= frame.predicate.last + 2) : [])].some(({ words, predicate: { last } }) => /^맞(?:나|나요|을까|을까요|는지|는가요)$/.test(words.at(-1)!) || (!!tokens[last].asks && /^맞(?:죠|지|지요|아요|아|습니까)$/.test(words.at(-1)!))) ? { label: "maybe", sure: 1 }
        // 저는 박지훈이 저를 밀었다고 생각해요: as the one who writes takes it to be.
        : frame.aside && frame.teller && frames.slice(at + 1).some((next) => !next.aside && next.passesOn && next.predicate.first === frame.predicate.first && thinksSo(next.predicate, tokens)) ? { label: "maybe", sure: 1 }
        : frame.aside ? { label: frame.held ?? (frame.aside === "heard" || toldByOthers(frame, closing, tokens) ? "heard" : NOT_YET.has(ending) && !frame.unforeseen ? "plan" : "fact"), sure: 1 }
        // 류단비는 천 차장에게 머리를 맞았다고 진술함: as someone else tells it.
        // 박지훈이 저한테 맞았다고 주장해요: and as they say of me.
        : undergoes && !byWriter && !frame.people.some((p) => p.speaker && !frame.nested.has(p) && !/^(?:source|dative)$/.test(p.part)) ? { label: "heard", sure: 1 }
        // 때리면 어떡하죠, 욕하면 어쩌죠: what might come.
        : ending === "if" || /[가-힣]면 ?(?:요 )?(?:어떡|어쩌|어떻게|어째|큰일)/.test(frame.words.join(" ")) ? { label: "if", sure: 1 }
        // 밀칠 것 같아서 도망쳤어요: what one took to be coming.
        : foreseen(frame.words) ? { label: "maybe", sure: 1 }
        // 저를 때렸을 수도 있어요, 긁은 것 같기도 해요, 때렸을 거예요: as it may have been; 저를 때리겠죠, 때릴 거예요: and as it may yet be.
        : isHarm_(kind.index) && frame.predicate.quote === undefined && !byWriter && MAY_BE.test(frame.words.join(" ")) ? { label: "maybe", sure: 1 }
        : isHarm_(kind.index) && frame.predicate.quote === undefined && !byWriter && isYetToBe(frame.words.join(" ")) ? { label: "plan", sure: 1 }
        // 김도현이 저를 밀었다고 생각했는데, 삼촌이 훔쳤다고 생각해요: what one took, or takes, to be so.
        : thinks && !byWriter && /(?:생각|오해|착각|여[기겼긴]|의심|짐작|추측)/.test(frame.words.slice(frame.predicate.quote! - frame.predicate.first + 1).join(" ")) ? { label: "maybe", sure: 1 }
        : frame.hearsay ? { label: "heard", sure: 1 }
        // 상자를 던지려 했으나 붙잡혔어요: meant, and not done.
        : ending === "meant" && /려(?:고)? ?(?:했|하였|하다가|하던|하는데|하길래|해서|하자|하니|하면서|하며)|려다/.test(frame.words.join(" ")) ? { label: "plan", sure: 1 }
        // 소리를 지르실까 걱정돼요: nor what one worries about.
        : /까$/.test(frame.words.at(-1)!) && /^(?:걱정|겁|두려|두렵|무서|무섭|불안|염려|조마)/.test(tokens[frame.predicate.last + 1]?.text ?? "") ? { label: "maybe", sure: 1 }
        // 또 때릴까 봐 무서워요: what one fears has not been done.
        : { label: ending === "fears" && TELLINGS[telling.index] === "fact" ? "maybe" : TELLINGS[telling.index], sure: telling.share },
      denied: frame.not ? { is: true, sure: 1 } : keepsFrom(frame.words) ? { is: false, sure: 1 } : { is: denial > 0, sure: 1 / (1 + Math.exp(-Math.abs(denial))) },
    });
    const { kind: sort_, telling: way, denied: no } = told.at(-1)!, harm = harmless && sort_.label === "other" ? false : harmTold(frame, sort_.label, way.label, no.is);
    // 저를 때린 사람은: who that is of settles nothing of what comes after, so each way of reading the text goes on with its likeliest.
    const kept = apart ? readings.map((from) => ({ ...ways.find((way) => way.from === from)!, share: from.share })) : ways.slice(0, READINGS).filter((way) => way.share >= ways[0].share * FAR_BEHIND);
    const total = kept.reduce((sum, way) => sum + way.share, 0);
    readings = kept.map(({ from, subject, other, share, sure, facts }) => {
      const discourse = kept.length > 1 ? copyOf(from.discourse) : from.discourse;
      if (!apart) advance(discourse, frame, facts, subject.person ? subject.key : null, other.person ? other.key : null, harm);
      return { discourse, share: share / total, last: { subject, other, sure, who: from.discourse.who, before: from.last } };
    });
  }); yield; }
  // Back from the last clause of the likeliest way to its first.
  const steps: Step[] = [];
  for (let step = readings[0].last; step; step = step.before) steps.unshift(step);
  let n = 0;
  const done: Act[] = [];
  const { cast } = readings[0].discourse;
  const accounts = new Accounts(setRight);
  /** The last harm told, whether or not it was so. */
  let lately: Act | undefined;
  return text.map(({ frames, tokens }, at) => {
    const mine = steps.slice(n, n + frames.length);
    const acts = told.slice(n, n + frames.length).map(({ facts, ...act }, k): Act => {
      const { subject, other, sure } = mine[k];
      const features = other.kind === "none" ? null : directionFeatures(act.frame, facts, subject, other);
      return {
        ...act, subject: subject.person ? partyOf(subject) : null, thing: subject.kind === "thing", other: other.person ? partyOf(other) : null, sure,
        dir: features ? settledWay(act.frame, other) ?? DIRECTIONS[best(DIRECTIONS.map((d) => sumFor(model.direction, d, features))).index] : null,
      };
    });
    // 동생이 누나가 먼저 때렸다고 엄마한테 일렀어요: what someone else tells of another is only heard. Not 남편이 저를 때렸다고 언니한테 털어놨어요, which he owns up to.
    // 최유나는 고모가 소리를 지르며 컵을 던졌다고 했다: and so is what leads up to it. Not 저는 고모가 … 던졌다고 신고했어요, of the one who writes.
    for (const act of acts) if (act.frame.toldBy && !act.frame.toldBy.speaker && act.telling.label === "fact") act.telling = { label: "heard", sure: 1 };
    for (const act of acts) if (act.frame.suspected && act.telling.label === "fact") act.telling = { label: "maybe", sure: 1 };
    const keyOf_ = (p: Participant) => cast.who.get(p) ?? keyOf(p);
    accounts.takeBack(tokens.map((t) => t.text).join(" "), acts, done, new Set([...frames.flatMap((frame) => [...frame.people, ...(frame.names ? [frame.names] : [])]), ...(text[at].people ?? [])].filter((p) => !p.speaker).map(keyOf_)));
    // 처음엔 민준이가 밀었다고 들었는데, 민준이는 아니었습니다: what was only said of them is not so.
    acts.forEach((act, k) => {
      const who = act.frame.predicate.form.stem === "아니" && act.frame.predicate.quote === undefined && !act.frame.aside ? act.frame.people.filter((p) => !p.speaker && !act.frame.nested.has(p)) : [];
      if (who.length !== 1) return;
      const key = cast.who.get(who[0]) ?? keyOf(who[0]);
      for (const one of [...acts.slice(0, k), ...done.slice(-2)]) if (one.subject?.key === key && /^(?:heard|maybe)$/.test(one.telling.label) && !!harmerOf(one.frame, "A", null)) setRight(one);
    });
    acts.forEach((act, k) => { const next = acts[k + 1]; if (act.frame.teller && next?.frame.tells && next.subject && !next.subject.speaker && next.subject.key !== act.subject?.key) act.telling = { label: "heard", sure: 1 }; });
    // 발로 차서 부러뜨렸다고 의심해요, 화를 내며 소리를 지르실까 걱정돼요, 때리고 욕할까 봐: what leads up to it is as sure as what it leads to.
    for (let k = acts.length - 2; k >= 0; k--) {
      const act = acts[k], next = acts[k + 1], { link, last, quote } = act.predicate, way = next.telling.label;
      if (!/^(?:so|and|while|then)$/.test(link) || quote !== undefined || act.frame.aside || act.telling.label !== "fact" || last + 1 < next.frame.from || !/^(?:violence|threat)$/.test(act.kind.label)) continue;
      if (thinksSo(next.predicate, tokens) && !next.frame.people.some((p) => !next.frame.nested.has(p) && !p.head && p.at < next.predicate.first && /^(?:subject|topic)$/.test(p.part))) act.telling = { label: "maybe", sure: 1 };
      if (next.frame.aside || /[았었였했쳤렸겼졌됐팠갔왔샀났봤랐꼈닸]/.test(frames[k].words.at(-1)!) || !next.subject || next.subject.key !== act.subject?.key || next.frame.people.some((p) => !next.frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) continue;
      if (way === "plan" && /^(?:화|짜증|성질|신경질|성)$/.test(act.frame.noun ?? "") && /^(?:while|and)$/.test(link)) act.telling = next.telling;
      if ((way === "maybe" || (way === "heard" && next.predicate.quote !== undefined)) && /^(?:violence|threat)$/.test(next.kind.label)) act.telling = next.telling;
    }
    for (const act of acts) {
      // 누가 페인트를 끼얹었어요. 뒷집 엄 씨가 한 것 같아요: who did what was told right before, to the same one.
      const by = act.subject?.key, last = done.at(-1);
      // 내 노트북 화면이 깨져 있음. 필립이 그랬을 것 같음: who broke what was found broken, of whoever it is.
      const found = act.frame.didThat && !last && act.subject && !act.subject.speaker ? brokenBefore(text, at) : undefined;
      if (found) {
        const key = cast.who.get(found) ?? keyOf(found);
        if (key !== by) {
          const other: Party = { key, text: found.text, name: found.text, speaker: found.speaker, office: found.office, here: false, ...(found.mention ? { mention: found.mention } : {}) };
          Object.assign(act, { other, dir: ">" as const, kind: { label: "violence", sure: 0.9 }, sure: { ...act.sure, other: 0.9 }, edge: { from: act.subject!, to: other, both: false, sure: Math.min(act.sure.subject, 0.9) } });
        }
      }
      if (act.frame.didThat && act.subject && last && !act.subject.speaker) {
        // 한 게 아니에요, 한 거 아니래요: by its form.
        if (/아[니닌닐닙녔]/.test(act.frame.words.join(" "))) act.denied = { is: true, sure: 1 };
        // 언니가 때렸다고 들었는데 사실은 남편이 그랬대요. 언니가 한 게 아니에요: what is said not to be hers is what she was said to have done.
        const of = (act.denied.is && done.slice().reverse().find((one) => one.subject?.key === by)) || last, other = { ...of.other!, here: false, near: undefined, span: undefined };
        Object.assign(act, { other, dir: ">" as const, kind: of.kind, sure: { ...act.sure, other: of.sure.other }, edge: { from: act.subject, to: other, both: false, sure: Math.min(act.sure.subject, of.sure.other) } });
        // 남궁솔이 부러뜨렸다고 하던데, 남궁솔이 한 게 아니야: and so it was not them.
        if (act.denied.is && of.subject?.key === by) setRight(of);
        // 사실은 남편이 그랬대요, 알고 보니 남편이 한 거였어요: nor whoever was said to have done it before.
        else if (!act.denied.is && of.subject?.key !== by && tokens.slice(act.frame.from, act.frame.predicate.first).some((t) => IN_TRUTH.test(t.text))) setRight(of);
      }
      const harm = /^(?:violence|threat)$/.test(act.kind.label);
      // 딸이 무서워서 소리를 질렀어요: cried out at no one, whoever it was that did.
      if (act.kind.label === "other" && CRIES.test(tokens.slice(act.frame.from, act.predicate.last + 1).map((t) => t.text).join(" ")) && tokens.slice(0, act.predicate.last).some((t) => IN_FRIGHT.test(t.text)) && !act.frame.people.some((p) => !act.frame.nested.has(p) && p.part === "dative")) Object.assign(act, { other: null, dir: null, edge: null });
      // 고모가 어제 또 맞았다고 해요, 이모가 욕을 먹었다고 했어요: at the hands of someone it does not name, and no harm to whoever it is told to.
      if (harm && act.dir === ">" && act.predicate.quote !== undefined && act.predicate.quote < act.predicate.last && !act.frame.carries && !act.frame.passesOn && act.subject && !act.subject.speaker && !act.other?.here && saysOfPast(tokens[act.predicate.quote].text) && (!!act.predicate.form.undergone || !!harmerOf(act.frame, null, "B")))
        Object.assign(act, { other: null, dir: null, edge: null });
      // 상자를 발로 찼어요. 상자는 사장님 거였어요: whose what was harmed is, as the text goes on to say.
      const owner = act.kind.label === "violence" && act.subject && !act.other?.here && act.dir !== "<" ? ownerToldOf(act.frame, text, at) : undefined;
      if (owner) {
        const key = cast.who.get(owner) ?? keyOf(owner);
        if (key !== by) {
          const other: Party = { key, text: owner.text, name: owner.text, speaker: owner.speaker, office: owner.office, here: false, ...(owner.mention ? { mention: owner.mention } : {}) };
          Object.assign(act, { other, dir: ">" as const, sure: { ...act.sure, other: 0.9 }, edge: { from: act.subject, to: other, both: false, sure: Math.min(act.sure.subject, 0.9) } });
        }
      }
      if (act.frame.soToMe && last && last.subject?.key === act.subject?.key) act.kind = last.kind;
      // 황 실장님은 저한테 욕한 적 없어요. 욕한 사람은 신 부장이에요: to the same one.
      if (harm && act.frame.aside === "whose" && act.subject?.here && !act.subject.speaker && !act.other && lately?.other && lately.other.key !== by && lately.frame.predicate.form.stem === act.frame.predicate.form.stem) {
        const other = { ...lately.other, here: false, near: undefined, span: undefined };
        Object.assign(act, { other, dir: ">" as const, sure: { ...act.sure, other: lately.sure.other }, edge: { from: act.subject, to: other, both: false, sure: Math.min(act.sure.subject, lately.sure.other) } });
      }
      // 아들이 자기 배를 때렸다고 주장합니다. 하지만 아들은 때리지 않았습니다: what was only said of them is not so.
      if (harm && act.denied.is && act.telling.label === "fact" && act.subject && !act.frame.aside) for (const one of [...done, ...(lately ? [lately] : [])]) if (one !== act && one.subject?.key === by && (one.frame.predicate.form.stem === act.frame.predicate.form.stem || wordOf(one) === wordOf(act)) && (one.telling.label === "heard" || one.telling.label === "maybe" || one.frame.hearsay || /다는(?: ?(?:거|것|걸|게|건))?$/.test(one.frame.words.join(" ")))) setRight(one);
      // 부부가 어머니를 밀어냈어요. 정확히는 석주환 씨가 밀었고: to the same one.
      if (harm && lately?.other && act.subject && lately.dir === ">" && lately.subject?.key !== by && !act.frame.people.some((p) => !act.frame.nested.has(p) && !p.speaker && /^(?:object|dative|genitive)$/.test(p.part)) && tokens.slice(act.frame.from, act.predicate.first).some((t) => /^(?:정확히는|정확하게는|정확히|엄밀히는|엄밀히)$/.test(t.text)))
        Object.assign(act, { other: { ...lately.other, here: false, span: undefined }, dir: ">" as const, sure: { ...act.sure, other: 0.9 }, edge: { from: act.subject, to: { ...lately.other, here: false, span: undefined }, both: false, sure: Math.min(act.sure.subject, 0.9) } });
      // 호진이가 준우를 때렸대요. 제가 물었더니 "안 때렸는데요"라고 했어요: denied of whoever it was told of. Not 가만두지 않겠다고 했어요.
      if (harm && !act.frame.menaces && !act.frame.again && (act.denied.is || /(?:^| )안 |지(?:는|도)? ?않|(?:적|일)(?:이|은|도)? ?없/.test(act.frame.words.join(" "))) && act.predicate.quote !== undefined && act.subject && !act.subject.speaker && !act.other?.here && lately?.other && lately.subject?.key === by && lately.dir === ">" && act.other?.key !== lately.other.key) {
        const other = { ...lately.other, here: false, near: undefined, span: undefined };
        Object.assign(act, { other, dir: ">" as const, sure: { ...act.sure, other: lately.sure.other }, edge: { from: act.subject, to: other, both: false, sure: Math.min(act.sure.subject, lately.sure.other) } });
      }
      accounts.keep(tokens, act, harm);
      if (harm && act.other && act.dir === ">") lately = act;
      if (harm && !act.frame.aside && act.other && act.dir === ">" && !act.denied.is) done.push(act);
    }
    // 때리거나 욕하면, 때리거나 욕할까 봐: told the way the act it is told in one breath with is.
    accounts.within(tokens, acts, keyOf_);
    accounts.next(acts, tokens);
    for (const act of acts) { const next = act.frame.or && acts.find((other) => other.frame === act.frame.or); if (next && !next.frame.aside && next.telling.label !== "fact") act.telling = next.telling; }
    n += frames.length;
    // The first word of the sentence for each one it names, by any of the ways its clauses were read.
    const first = new Map<string, Participant>(), readings = [...new Set(mine.map(({ who }) => who))];
    for (const p of frames.flatMap((frame) => frame.people)) for (const who of readings) { const key = who.get(p); if (key !== undefined && !first.has(key)) first.set(key, p); }
    for (const act of acts)
      for (const party of [act.subject, act.other, act.edge?.from, act.edge?.to]) {
        // 어금철 of 가해자: 어금철, whom no clause names: the form says outright that there is someone of that name.
        if (party && !party.here && party.mention?.tentative && cast.form?.people.some((p) => p.key === party.key)) party.mention = { ...party.mention, tentative: undefined };
        const word = party && !party.here ? first.get(party.key) : undefined;
        if (word) party!.near = { text: word.text, start: word.start, end: word.end, part: word.part };
      }
    return acts;
  });
}
/** How likely each pair of a doer and a receiver of a clause is, over every way it may be read. */
type Pairs = Map<string, { from: Choice; to: Choice; both: boolean; sure: number }>;
function addPair(pairs: Pairs, frame: Frame, facts: string[], subject: Choice, other: Choice, share: number, model: ActWeights) {
  const features = directionFeatures(frame, facts, subject, other), settled = settledWay(frame, other);
  // 민재랑 정우가 서로 때렸어요: each did it to the other.
  const ways = settled ? DIRECTIONS.map((d) => Number(d === settled)) : shares(DIRECTIONS.map((d) => sumFor(model.direction, d, features)));
  DIRECTIONS.forEach((d, w) => {
    const both = d === "=", [from, to] = d === "<" ? [other, subject] : [subject, other];
    const key = both ? "=" + [from.key, to.key].sort().join("\u0000") : [from.key, to.key].join("\u0000");
    const pair = pairs.get(key);
    if (pair) pair.sure += share * ways[w];
    else pairs.set(key, { from, to, both, sure: share * ways[w] });
  });
}
/**
 * 고모 and 삼촌 of 고모랑 삼촌이 찾아왔어요, for the clause after it (저를 밀쳤어요): who stood side by side where the text last said who did something, by
 * their keys. Not 고모랑 삼촌이 싸웠어요, after which either may be the one.
 */
function sideBySideBefore(text: Told[], s: number, at: number, who: Cast["who"]): Set<string> {
  const out = new Set<string>(), earlier = [...(text[s - 1]?.frames ?? []), ...text[s].frames.slice(0, at)].filter((frame) => !frame.aside);
  for (let k = earlier.length - 1; k >= 0; k--) {
    const own = earlier[k].people.filter((p) => !earlier[k].nested.has(p) && !earlier[k].out.has(p)), one = own.find((p) => /^(?:subject|topic)$/.test(p.part));
    if (!one) continue;
    const list = earlier[k].each || own.some((p) => p.part === "comitative" && !areTogether(p, one)) ? [] : own.filter((p) => areTogether(p, one)).map((p) => who.get(p) ?? keyOf(p));
    for (const a of list) for (const b of list) if (a !== b) out.add(`${a}\u0000${b}`);
    break;
  }
  return out;
}
function likeliest(pairs: Pairs, before: Set<string> = new Set()): Act["edge"] {
  let top: { from: Choice; to: Choice; both: boolean; sure: number } | null = null;
  for (const pair of pairs.values()) if (!top || pair.sure > top.sure) top = pair;
  if (!top) return null;
  // 저랑 최유나를 협박했어요, 김민수랑 박지훈이 저를 때렸어요: done to both or by both, so either answers for the two. So does either of
  // those who did it with someone: 저랑 언니가 김민수랑 싸웠어요.
  const { from, to, both } = top, together = (a: Choice, b: Choice) => areTogether(a.here, b.here) || (!a.here && !b.here && before.has(`${a.key}\u0000${b.key}`));
  const asWell = (a: Choice, b: Choice, one: Choice, other: Choice) => (a.key === one.key && together(b, other)) || (b.key === other.key && together(a, one));
  let sure = top.sure;
  for (const pair of pairs.values())
    if (pair !== top && pair.both === both && (asWell(pair.from, pair.to, from, to) || (both && asWell(pair.to, pair.from, from, to)))) sure += pair.sure;
  // 엄마랑 아빠가 싸웠어요: what they did to each other is told of them as they stand in the text.
  const [first, then] = both && from.here && to.here && to.here.start < from.here.start ? [to, from] : [from, to];
  return { from: partyOf(first), to: partyOf(then), both, sure: Math.min(1, sure) };
}
