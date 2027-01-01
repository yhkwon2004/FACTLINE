/**
 * Dialogue manager for the record-keeping conversation.
 *
 * A statement moves through three stages, one question at a time:
 *   1. record   — confirm it and file it as a text record, even with no material yet
 *   2. evidence — look for stored material that backs it up and offer to link it,
 *                 or ask whether there is something to attach
 *   3. detail   — fill in when, where and how the user knows, and write the
 *                 answers onto the record
 * The manager decides what happens; `realize` words it with the language model
 * in ./nn. It returns an `action` for the caller to carry out (the caller owns
 * storage) and an `ask` describing what it is waiting for, which the caller
 * hands back with the next message.
 */
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { answerQuestion, coreOf, timeLabel, type AnswerDocument, type EvidenceQuote, type RecordStatus } from "./answer";
import type { ChatReply } from "./llm/chat";
import { classifyIntent, classifyReply, type ReplyAct } from "./classifiers";
import type { SentenceVectors } from "./understanding";
import type { WholeTexts } from "./whole-text";
import { corroborate, type Material, type SupportStatus } from "./corroborate";
import { parseDate, tellsWhen } from "./dates";
import { ENGINE_NAME, inspectText, type DoerAnswer } from "./inspect";
import { isDenial } from "./labels";
import { isLegalQuestion, legalAnswer } from "./legal";
import { decompose, finalOf, hasTenseFinal } from "./hangul";
import { conceptCounts, ENDS_IN_PLACE, FIRST_PERSON, LOCATION_SUFFIX, PRONOUNS, ROLE_NOUNS, verbConcepts, type Concept } from "./lexicon";
import { realize, seedFrom, type SlotValues } from "./nn/generator";
import type { Act } from "./nn/utterances";
import { tokenize, type Eojeol } from "./text";
import { personKind } from "./people";
import { isCommonWord, isVerbalWord } from "./vocabulary";
import { isVerbStem } from "./names";
import { POINTS, readDoers } from "./who-did-it";

export const INTENTS = ["진술", "정정", "질문", "자료 설명"] as const;
export type Intent = (typeof INTENTS)[number];

/** The topic of who did the harm that a statement tells of without saying. */
export const WHO = "한 사람";
/** Questions the assistant may ask about a statement, by topic. */
export const TOPIC_ACTS: Record<string, Act> = {
  [WHO]: "ASK_WHO",
  시점: "ASK_WHEN",
  장소: "ASK_WHERE",
  "알게 된 경위": "ASK_SOURCE",
  "인물 관계": "ASK_RELATION",
  "이후 변화": "ASK_AFTER",
  "상담 목표": "ASK_GOAL",
};

/** 그만할래요, 건너뛸게요, 이건 넘어갈게요, 패스, 대답 안 할래요: a question put off or left. */
const DECLINE =
  /^(?:(?:지금은?|오늘은|이건|그건|이\s*질문은)\s*)?(?:그만(?:할래요?|할게요)?|건너뛰(?:기|고\s*싶어요|어\s*주세요|죠)|(?:건너뛸|넘어갈|패스할|스킵할)(?:게|께|래)요?|넘어가\s*(?:요|죠|주세요)|패스요?|스킵요?|(?:대?답|말)?\s*안\s*할(?:게|께|래)요?|쉬고\s*싶어요|(?:말|대?답)하(?:기\s*싫어요|고\s*싶지\s*않아요)|잘\s*모르겠어요|모르겠어요|글쎄요?|(?:정확한\s*날짜는\s*)?기억(?:이)?\s*(?:안\s*나요|나지\s*않아요))[.!\s]*$/;
/** A word of yes, repeated or not: 네, 네네, 넵넵, 응응, 예, 넹, 웅, 옙. */
const YES_WORD = "(?:네|예|응|넵|넹|웅|옙|엡)+";
const YES = new RegExp(
  `^(?:${YES_WORD}[,\\s]*)?(?:${YES_WORD}|어|ㅇㅇ|ㅇㅋ|ㄱㄱ+|오케이|ok(?:ay)?|그래요?|그럼요?|좋아요?|좋습니다|맞아요?|물론이죠|당연하죠|부탁해요?|부탁드려요|부탁드립니다|` +
    `${YES_WORD}[,\\s]*(?:감사합니다|감사해요|고마워요|고맙습니다)|(?:기록|연결|저장)\\s*ㄱㄱ+|` +
    `그렇게\\s*해\\s*(?:요|주세요|줘요?)?|${YES_WORD}[,\\s]*.{0,14}(?:주세요|할게요|해요|줘요?|드려요|드립니다|드릴게요)|` +
    `(?:(?:그렇게|그대로|이대로|그걸로|기록|연결|저장)\\s*)?(?:(?:기록|연결|저장)(?:을|를)?\\s*(?:해|남겨)?|남겨)\\s*(?:주세요|줘요?))[.!~\\s]*$`,
  "i",
);
/** A word of yes and what sets it apart from the rest: "네, ", "응 ". */
const YES_LEAD = new RegExp(`^${YES_WORD}(?:[,.!~]+\\s*|\\s+)`);
/** What goes on with a yes: "그렇게", "그대로", "기록", "연결해", "좋아요", "부탁해요". */
const AFTER_YES = /^(?:그렇게|그대로|이대로|그걸로|그럼|좋아|맞아|기록|연결|저장|부탁|확인|알겠|물론|당연)(?:요|해|해요|해줘|합니다|하세요|드려요)?(?:[\s.,!~]|$)/;
/**
 * "예준이가 … 욕해요", "응급실 실려 갔다고 해요", "예약 취소해 주세요": a yes is a word of its own. A first word that only
 * begins like 네, 예 or 응 is another word: a name or a noun with a particle, or, when more words follow it, any word but a
 * repeated yes (네네, 예예, 네엡), a yes run together with what is itself a yes or ends a sentence ("네그럼요 해 주세요",
 * "네알겠어요 해 주세요", "네당연하죠 기록해주세요"), or one before a request that is itself a yes ("네기록 남겨 주세요").
 * 네 with a particle ("네가 해 주세요") and a message of one word ("네기록해주세요", "응해줘") keep their reading. The words
 * are the words as written: the spacing model may split what the writer ran together ("응해 줘").
 */
const opensWithNoun = (text: string) => {
  const [word] = tokenize(text);
  if (!word || !/^[네예응]/.test(word.text)) return false;
  if (word.stem.length > 1 && (word.role !== null || (word.josa !== "" && word.josa !== "요"))) return true;
  const [first, ...more] = text.split(/[\s,]+/).filter(Boolean);
  // The first word as written, less the particle the tokenizer read in it ("네가").
  const rest = (word.text === first && word.josa !== "요" ? word.stem : first).slice(1);
  if (!more.length || !/^[가-힣]/.test(rest) || new RegExp(`^${YES_WORD}$`).test(rest) || YES.test(rest) || closesSentence(rest)) return false;
  return !YES.test([rest, ...more].join(""));
};
const NO = /^(?:아니요?|아뇨|아니에요|ㄴㄴ|됐어요|괜찮아요|싫어요|안\s*할래요|넘어갈게요|하지\s*마세요|(?:아니요?|아뇨)[,\s]*.{0,16})[.!~\s]*$/;
/** "있어요", and what someone else says of it: "있대요", "있다네요", "있다고 했어요". */
const HAS_MATERIAL = /있어요|있습니다|있어$|있을\s*(?:거|걸|겁니다)|있대|있다네|있답니다|있다고\s*(?:해|했|하더|하네|하셨)|첨부할게|올릴게|보낼게|찾았어/;
const NO_MATERIAL = /없어요|없습니다|없어$|없네요|없는데요?|없대|없다네|없답니다|없다고\s*(?:해|했|하더|하네|하셨)|못\s*찾|지웠|지워\s*버렸|지워졌|삭제했|날아갔|안\s*남/;
/** Someone else will send it or look for it: "보내 준대요", "보내 준다고 했어요", "가져다 주기로 했어요", "찾아 본대요". */
const WILL_SEND = /(?:보내|넘겨|전해|올려|건네|가져다|갖다)\s*(?:준대|준다|주기로|줄\s*거|주겠)|찾아\s*(?:본대|본다|보기로|볼\s*거|보겠)/;
/**
 * To come later: "나중에", "찾아 볼게요", "찾으면 올릴게요", "확인해 볼게요", "내일 올릴게요", "지금은 못 올려요", and what
 * someone else will send.
 */
const LATER = new RegExp(
  "나중|다음에|찾아\\s*볼게|찾아\\s*보고|천천히|찾으면|찾는\\s*대로|구하면|구하는\\s*대로|받으면|받는\\s*대로|" +
    "확인해\\s*(?:볼게|보고|본\\s*뒤|봐야)|확인하고|확인하면|확인한\\s*(?:뒤|다음|후)|(?:한번|좀|다시)\\s*(?:볼게|찾아)|" +
    "(?:내일|모레|이따가?|주말에?|다음\\s*주에?|저녁에|밤에|퇴근(?:하고|\\s*후에?)|집에\\s*가(?:서|면))[^.?!]{0,10}(?:올릴|보낼|첨부할|드릴|찾아|찾을)|" +
    `(?:지금은|당장은)\\s*(?:못|안|어려)|${WILL_SEND.source}`,
);
/** "있", not "있었" (there was) nor "수 있" (can): something is there now. */
const THERE_NOW = /(?<!수\s?|수도\s?)있(?!었)/;
/**
 * "사진은 있는데 영상은 없어요", "카톡은 지웠는데 캡처해 둔 게 있어요", "없어요 근데 사진은 있어요": one clause says some
 * material is there, whatever another says is gone. "있었는데 지웠어요" says it was. -고 before 있 is part of the verb
 * ("갖고 있어요"), and what someone else keeps is not there for the speaker ("없어요 준서가 갖고 있어요").
 */
const someThere = (text: string) => {
  const clauses = text.split(/(?<=는데|지만|으나|요|다)[\s.,!~]+|(?<=고)[\s.,!~]+(?!있|계시)/);
  return clauses.length > 1 && clauses.some((clause) => THERE_NOW.test(clause) && !NO_MATERIAL.test(clause) && !keptBySomeoneElse(clause));
};
/** "준서가 갖고 있어요", "엄마가 보관하고 있어요": someone other than the speaker keeps it, whatever they are called. */
const keptBySomeoneElse = (clause: string) =>
  (KEEPS.test(clause) || STORES.test(clause)) &&
  tokenize(clause).some(
    (word) => word.role === "subject" && !FIRST_PERSON.has(word.stem) && !namesMaterial(word) && !NOTHING_ELSE.test(word.stem) && !POINTED_AT.test(word.text),
  );
/** "없어요, 나중에 찾아볼게요", "아니요, 다음에 올릴게요": the answer is to come later, after what is not there now. */
const laterAfter = (text: string, before: RegExp) => {
  const no = text.search(before);
  const later = text.search(LATER);
  return no >= 0 && later > no;
};
/** Still looking for it: "찾고 있어요", "찾는 중이에요". Asked for material, it is to come later. */
const STILL_SEEKING = /찾(?:고\s*있|는\s*중)/;
const GREETING = /^(?:안녕(?:하세요|하십니까)?|반가워요|반갑습니다|처음\s*(?:왔어요|써\s*봐요)|도와\s*주세요|시작(?:할게요|해요|하고\s*싶어요))[.!~?？\s]*$/;
const HELP = /(?:뭘|무엇을|무얼|뭐를?|어떤\s*(?:걸|것을|일을))\s*(?:할\s*수|해\s*줄|해\s*주|도와)|어떻게\s*(?:쓰|써|사용|시작|하면\s*(?:돼|되))|사용법|사용\s*방법|도움말|쓰는지\s*알려/;
/** "I'll tell you what happened": an announcement, not yet a statement. */
const ANNOUNCE = /(?:적어|말해|이야기해|얘기해|써|남겨|기록해|정리해)\s*(?:볼게요|볼께요|드릴게요|볼래요|보려고)|(?:이야기|얘기|말씀)\s*(?:할게요|드릴게요|하려고)|(?:기록|정리)(?:을|를)?\s*(?:하고|남기고)\s*싶어요/;
const THANKS = /^(?:정말\s*|너무\s*)?(?:고마워요?|고맙습니다|감사합니다|감사해요|감사드려요|땡큐|ㄱㅅ)[.!~\s]*$/;
/**
 * "Take that record back": a request to the assistant, in so many words.
 * "그 사람이 통화 기록을 삭제했어요" is a statement about someone else and must not match.
 */
const CANCEL_RECORD =
  /(?:기록|방금\s*(?:거|것|건)|아까\s*(?:거|것|건)|그거|이거|그\s*내용).{0,10}(?:취소(?:해\s*(?:주세요|줘요?|주실래요)|할게요|할래요|하고\s*싶어요)|(?:지워|삭제해|빼)\s*(?:주세요|줘요?|주실래요)|없던\s*(?:걸|것으)로\s*해)|^(?:방금\s*|그\s*)?기록\s*(?:취소|삭제)[.!\s]*$/;
/**
 * Words for how the user feels, as opposed to what happened, and how the body tells it: 숨이 턱 막혀요, 잠을 못 자요,
 * 손이 떨려요, 소름 돋아요.
 */
const FEELING = new RegExp(
  [
    "힘들|무서|무섭|두렵|두려|불안|우울|괴로|괴롭|슬프|슬퍼|억울|속상|막막|외로|지쳤|지쳐|지친|눈물|화가\\s*나|화나|겁나|겁이\\s*나|겁에\\s*질|답답|서러|서럽|미치겠|미칠\\s*것\\s*같",
    "숨이\\s*(?:턱\\s*|콱\\s*)?막|숨\\s*막|숨을\\s*못\\s*쉬|숨쉬기\\s*힘",
    "(?:가슴|심장)이\\s*(?:두근|철렁|쿵|벌렁|뛰|아프|아파|조여|터질)",
    "떨려|떨리|떨렸|소름|식은땀|토할\\s*것|헛구역질|구역질|공황|트라우마|악몽|울컥|무기력",
    "잠(?:을|이)?\\s*(?:잘\\s*)?(?:못\\s*자|안\\s*(?:와|오|온))|잠을\\s*설치|잠\\s*설치",
    "머리가\\s*(?:아파|아프|하얘|하얗|멍)|멍해|멍하|창피|수치스|모욕감|짜증\\s*나|짜증이\\s*나|걱정(?:돼|되|이에요|이야|입니다|스러)",
    "(?:기분|마음)이\\s*(?:나쁘|나빠|안\\s*좋|더럽|무거|아프|아파|불편)",
  ].join("|"),
);
/** What the language model makes of a feeling when it reads one: a feeling, sleeplessness, nerves or tears. */
const FELT = /^(?:feel:|chat:(?:insomnia|nervous|tears)$)/;
/** Signs that the user may be thinking of harming themselves. Answered with fixed wording, never generated. */
const CRISIS = /죽고\s*싶|죽어\s*버리고\s*싶|죽어버리고\s*싶|자살|극단적인?\s*(?:선택|생각)|살고\s*싶지\s*않|살기\s*싫|사라지고\s*싶|목숨을\s*끊|스스로\s*(?:목숨|생을)/;
/** 죽고 싶어요, but not 죽고 싶다고 했어요 or 죽고 싶대요: said of oneself, whatever someone else did to bring it about. */
function wishesToDie(message: string) {
  const said = CRISIS.exec(message);
  return !!said && /(?:싶|싫|않)$/.test(said[0]) && !/^(?:었|았)?(?:다고|다구|다는|다며|다면서|단|대|댔)/.test(message.slice(said.index + said[0].length));
}
const CRISIS_REPLY =
  "지금 많이 힘드시군요. 혼자 견디지 않으셔도 돼요. 자살예방 상담전화 109에서 24시간 이야기를 들어 드려요. 지금 위험한 상황이라면 112나 119에 바로 연락해 주세요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
/** 어떻게 해요, 뭘 해야 돼요, 방법이 있을까요: asking what to do. */
const ASKS_WHAT_TO_DO = /어떻게\s*(?:해|하|할|돼|되)|뭘\s*해야|뭐\s*해야|무엇을\s*해야|방법/;
/** What to do with fear, panic or sleeplessness, asked of a recorder: fixed wording that points to help, never generated. */
const COPING_REPLY =
  "많이 힘드시겠어요. 지금 위험한 상황이라면 112에 바로 연락해 주세요. 불안이나 공황이 몰려올 때는 잠시 안전한 곳에서 천천히 숨을 내쉬며 쉬어 보세요. 자주 그렇거나 견디기 어렵다면 병원이나 정신건강위기상담전화 1577-0199에서 도움을 받으실 수 있어요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
/** A remark made alongside the conversation rather than an answer to what was asked. */
const aside = (message: string) => THANKS.test(message) || GREETING.test(message) || HELP.test(message) || FEELING.test(message) || CRISIS.test(message);
const UPLOAD_INTENT = /(?:자료|파일|캡처|녹음|녹취|사진|문서|영상|문자|카톡)[^.?!]{0,12}(?:올릴게|올릴께|첨부할게|보낼게|올리고\s*싶|올려도|부터\s*올)/;

export type Pending =
  | { type: "record"; turnId: string; text: string }
  | { type: "link"; turnId: string; text: string; evidenceId: string; evidenceName: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "evidence"; turnId: string; text: string }
  | { type: "detail"; topic: string; turnId: string; text: string };

/** What the caller should do to the stored case because of this turn. */
export type TurnAction =
  | { type: "record"; turnId: string }
  | { type: "link"; turnId: string; evidenceId: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "attach"; turnId?: string }
  | { type: "unrecord"; turnId: string }
  | { type: "text-only"; turnId: string }
  | { type: "detail"; turnId: string; datetime?: string; approximate?: boolean; location?: string; basis?: "직접 경험" | "전해 들음" | "자료에서 확인"; /** Who did the harm these sentences of the statement tell of, which they do not say. */ answers?: DoerAnswer[] };

export type InterviewHistory = { text: string; reply?: string };
export type InterviewInput = {
  message: string;
  referenceDate: string;
  /** Id of this turn. With it the manager runs the guided record → evidence → detail flow. */
  turnId?: string;
  /** What the previous reply was waiting for, if anything. */
  pending?: Pending | null;
  /** The day the pending statement was made, when it differs from today: "yesterday" in it counts from then. */
  statementDate?: string;
  /** The statement most recently filed on the timeline, so "take that back" has something to refer to. */
  lastRecorded?: { turnId: string; text: string } | null;
  /** Earlier turns of the same scene, oldest first. */
  history?: InterviewHistory[];
  /** Topics already asked about or already answered in this scene. */
  covered?: Iterable<string>;
  /** Statements of this scene the user confirmed for the timeline. */
  confirmed?: string[];
  /** Optional reference document the user attached to the turn. */
  source?: { name: string; text: string } | null;
  /** Other analysed records of the case, searched when the user asks a question. */
  documents?: AnswerDocument[];
  /**
   * Vectors from the precise understanding model for this turn's texts (the message, the pending statement and
   * their sentences), when that model is loaded. Without them the built-in engine reads the turn alone.
   */
  vectors?: SentenceVectors | null;
  /** The same texts as the model that reads whole texts has read them, by the exact text; without it the built-in reader answers alone. */
  whole?: WholeTexts | null;
  /** Stored material that may back up a statement (not the chat's own text records). */
  materials?: Material[];
  /** Timeline records and what backs each of them, for questions about evidence. */
  records?: RecordStatus[];
  knownNames?: Iterable<string>;
};
export type InterviewReply = {
  answer: string;
  intent: Intent;
  topic?: string;
  inspection: Inspection;
  model: string;
  classifier: string;
  evidenceQuotes?: EvidenceQuote[];
  /** Short replies the user can tap instead of typing. */
  suggestions: string[];
  action?: TurnAction;
  ask?: Pending;
  /** How many sentences of the reply the language model wrote, out of how many. */
  wording?: { model: number; total: number };
  /** Knowledge passages a conversational reply quotes. */
  sources?: Array<{ id: string; title: string }>;
};

export const INTERVIEW_CLASSIFIER = ENGINE_NAME + " · 발화 의도 분류기";
const INTERVIEW_MODEL = ENGINE_NAME + " · 대화 관리자 + 자체 언어 모델(기기 실행)";

export const CHIPS = {
  start: ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"],
  record: ["네, 기록해 주세요", "아니요, 넘어갈게요"],
  link: ["네, 연결해 주세요", "아니요, 연결하지 않을게요"],
  evidence: ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"],
  question: ["지금까지의 일을 정리해 주세요", "근거 자료가 부족한 기록이 있나요?"],
};
const DETAIL_CHIPS: Record<string, string[]> = {
  [WHO]: ["누군지 몰라요"],
  시점: ["어제였어요", "지난주였어요", "정확한 날짜는 기억나지 않아요"],
  장소: ["온라인에서 있었던 일이에요", "기억나지 않아요"],
  "알게 된 경위": ["직접 겪었어요", "다른 사람에게 들었어요", "자료에서 확인했어요"],
  "인물 관계": ["직장 동료예요", "친구 사이예요", "가족이에요"],
  "이후 변화": ["그 뒤로 연락이 없어요", "아직 달라진 건 없어요"],
  "상담 목표": ["어떤 절차가 있는지 알고 싶어요", "기록을 정리하고 싶어요"],
};

/** A question about what the user has recorded, as opposed to a question about how things work. */
const RECORD_CUE =
  /(?:제가|내가|저는|나는).{0,12}(?:말한|말했|적은|적었|기록한|올린|보낸)|지금까지|(?:기록|타임라인|자료)(?:에|에는|에서|을|를)?\s*(?:정리|요약|보여|찾아)|(?:부족한|없는|빠진)\s*기록|기록이\s*(?:있|없|몇)/;
/** Short questions that carry a situation answer on to its other sides. */
const ASPECT_CHIPS: Record<string, string> = { do: "그럼 뭐부터 해야 해요?", evidence: "그럼 증거는 뭘 모아요?", help: "어디에 도움을 요청해요?" };

/**
 * Free conversation: the language model's reply to a message that is not part
 * of filing a record. Null when the model has nothing better than a stock line,
 * so the caller can fall back on the dialogue manager's own wording.
 */
async function converse(input: InterviewInput, message: string): Promise<ChatReply | null> {
  try {
    const { chat } = await import("./llm/chat");
    const history = (input.history ?? []).flatMap((turn) => (turn.reply ? [{ user: turn.text, reply: turn.reply }] : []));
    const reply = await chat({ message, history, referenceDate: input.referenceDate });
    return reply.fixed === "fallback" || reply.fixed === "unavailable" ? null : reply;
  } catch {
    return null;
  }
}

const CORRECTION_CUE = /아니요?[,\s]|아뇨|아니라|아니고|아니었|사실은|실제로는|정정|수정|잘못\s*(?:말|적)|착각|틀렸|바로잡|고칠게|고쳐|다시\s*말하|말실수|헷갈렸|알고\s*보니|정확히는/;
/** Words for material: files, records, and the notes, letters and messages people keep ("쪽지", "반성문", "디엠"). */
const MATERIAL_CUE =
  /자료|파일|캡처|캡쳐|스샷|녹음|녹취|녹화|사진|문서|계약서|각서|차용증|영수증|내역|스크린샷|영상|문자|카톡|톡|디엠|DM|메시지|메일|쪽지|편지|반성문|일기|메모|댓글|게시글|게시물|진단서|기록물|CCTV|씨씨티비|블랙박스/i;

/** Confidence above which the combined reply reading is taken before the fixed phrases. Set on dev sentences (scripts/check-understanding.ts). */
const PRECISE_REPLY = 0.8;

/**
 * What a short answer to the assistant's question means. Fixed phrases are read
 * by rule; anything else goes to the trained classifier, which only answers
 * when it is sure, because "yes" files a record.
 */
export function replyAct(message: string, vector?: ArrayLike<number> | null): ReplyAct {
  const text = message.trim();
  if (text.length > 40 || /[?？]/.test(text)) return "other";
  // With the precise model the learned reading comes first when it is sure: it reads "내일 찾아서 올릴게" as
  // later and "아니 필요 없어" as no, where a fixed phrase inside them says otherwise.
  const precise = vector ? classifyReply(text, vector) : null;
  // A first word that only begins like a yes ("응원 부탁해요") is no yes, whichever reading says so.
  const noun = opensWithNoun(text);
  if (precise && precise.score >= PRECISE_REPLY && !(precise.act === "affirm" && noun)) return precise.act;
  if (DECLINE.test(text)) return "unsure";
  if (YES.test(text) && !noun) return "affirm";
  if (NO_MATERIAL.test(text) && someThere(text)) return LATER.test(text) ? "defer" : "have";
  if (laterAfter(text, NO_MATERIAL) || (NO.test(text) && laterAfter(text, /^/))) return "defer";
  if (NO_MATERIAL.test(text)) return "lack";
  if (NO.test(text)) return "deny";
  if (LATER.test(text)) return "defer";
  if (HAS_MATERIAL.test(text)) return "have";
  if (STILL_SEEKING.test(text)) return "defer";
  const learned = precise ?? classifyReply(text);
  return learned.sure && !(learned.act === "affirm" && noun) ? learned.act : "other";
}

export function detectIntent(message: string, vector?: ArrayLike<number> | null): Intent {
  const top = classifyIntent(message, vector)[0]?.label as Intent | undefined;
  // The combined model reads corrections and descriptions of material from their meaning; the cue words below
  // guard the built-in classifier alone, which has only surface features to go on.
  if (vector) return /[?？]\s*$/.test(message.trim()) ? "질문" : top && (INTENTS as readonly string[]).includes(top) ? top : "진술";
  // A trailing question mark settles what the classifier may leave open.
  if (/[?？]\s*$/.test(message.trim()) && top !== "질문") return "질문";
  // A correction or a description of material has to say so; otherwise it is a statement.
  if (top === "정정" && !CORRECTION_CUE.test(message)) return "진술";
  if (top === "자료 설명" && !MATERIAL_CUE.test(message)) return "진술";
  return top && (INTENTS as readonly string[]).includes(top) ? top : "진술";
}

type Relation = NonNullable<Inspection["relations"]>[number];

/** Determiners, and pronouns run together with a particle (그건, 난): they end like a verb before a noun but are none. */
const NOT_A_VERB = /^(?:[그이저]런|어떤|아무런|무슨|웬|[그이저](?:건|걸)|전|난|넌|절|날|널)$/;
/**
 * 것 run together with a particle ("준 게", "때리는 걸", "쓴 거라") or with the copula and the end of a sentence ("할 거예요",
 * "때릴 거래요", "한 거죠", "찢은 거잖아요", "지운 거였어요", "때린 거고요", "때린 거거든요").
 */
const BOUND_NOUN =
  /^(?:것|거|게|건|걸)(?:이|가|은|는|을|를|도|만|라|라서|라고|이에요|예요|요)?$|^(?:것이?|거)(?:라고요|래요?|란다|랍니다|에요|야|죠|지요?|잖아요?|든요?|거든요?|고요?|였어요?|였다|였죠|였대요|다|네요?|군요)$/;
/** Nouns that only complete the verb before them, of aspect or time: "때린 적이 있어요", "할 수 있어요", "간 뒤에". */
const COMPLETES_VERB = /^(?:적|수|리|줄|척|체|뻔|법|중|때|날|뒤|후|다음|전|동안|이후|직후|무렵)(?:이|가|은|는|을|를|도|만|에|에는|부터|까지|이에요|예요|이요|요)?$/;
/** "아니에요", "맞아요", "같아요": said of the clause before 것, whether or how it is so. */
const SAYS_IT_IS = /^(?:아니|아닙|맞|같)/;
/** The polite or copular ending of a noun given as an answer: "빌라요", "탈의실이요", "빌라에서요". */
const NOUN_ENDING = /(?:에서)?(?:이었어요|였어요|이에요|예요|이요|입니다|요)$/;
/** Nouns for what was done or said, and why: never the place an answer to "where" names. */
const WHAT_WAS_DONE = /^(?:행동|행위|짓|일|말|이유|내용|생각|의도|사건|사실|부분|문제|얘기|이야기|소리|장면|모습|방법|탓|때문)$/;
/** The past of the copula, which ends like a verb: "오피스텔이었어요", "빌라였어요". */
const PAST_COPULA = /(?:에서)?(?:이었|였)(?:어요|습니다|죠|다)$/;
/** Short and long negation: "안 했어요", "못 봤어요", "없어요", "사과하지 않았어요". */
const NEGATION = /^(?:안|못)$|^(?:없|않|아니|아닙|못하|못했)/;
/**
 * The generic nouns for a person that mentions.ts takes as the head of a mention ("그 사람", "옆반 애"); with the pronouns
 * and the role nouns of the lexicon they say a word is about someone: "준서가 때린 애가", "협박한 사람이".
 */
const GENERIC_PERSON = new Set(
  "사람 남자 여자 애 분 친구 놈 년 학생 직원 아이 선배 후배 선생님 선생 아저씨 아주머니 아줌마 할머니 할아버지 손님 동료 형 누나 언니 오빠".split(" "),
);
/** Pupils named by their school or year: "1학년", "중학생", "고등학생", "신입생", "전학생". */
const PUPIL = /^(?:[0-9일이삼사오육]학년(?:생)?|[가-힣]*학생|신입생|전학생|재학생|졸업생|복학생|휴학생|동급생|하급생|상급생|교생|실습생|연습생|수험생|[초중고]딩)$/;

/** The endings that join a verb to the next one: "갖고", "지워서", "보려고", "가면". */
const JOINS_VERB = /(?:고|서|며|면|게|도록|려고|러|자|다가|지만|는데)$/;
/** "There is" and "there is none", whose subject a bare noun before them is: "영상 없어요", "톡 있어요". */
const EXISTS = /^(?:있|없)/;

/** The people a relation's sentence names. */
const namedPeople = (relation: Relation) =>
  (relation.mentions ?? []).filter((mention) => mention.kind === "person").map((mention) => mention.text);

/** A word that names a person: the speaker, a pronoun, a role or a generic noun for people (애들, 친구들), or someone named. */
function namesPerson(word: Eojeol, people: string[]) {
  const stem = word.stem.replace(/(?<=.)들$/, "");
  return (
    FIRST_PERSON.has(stem) || PRONOUNS.has(stem) || ROLE_NOUNS.has(stem) || GENERIC_PERSON.has(stem) || PUPIL.test(stem) ||
    people.some((person) => word.stem.startsWith(person) || person.endsWith(" " + word.stem))
  );
}

/** The speaker's own, as a word before a noun: 제, 내, 저희, 우리, 저의, 나의. */
const SPEAKERS = /^(?:제|내|저희|우리)$/;
/**
 * "제 지갑을", "내 폰을", "저의 일기를", "우리 집 주소를", "제 동생 번호를": a noun after the speaker's 제, 내, 저희, 우리
 * or 저의 is something of theirs, also when bare nouns of the same phrase stand between.
 */
const ownedBySpeaker = (words: Eojeol[], at: number) => {
  for (let k = at - 1; k >= Math.max(0, at - 3); k--) {
    const before = words[k];
    if (SPEAKERS.test(before.text) || (before.josa === "의" && FIRST_PERSON.has(before.stem))) return true;
    if (before.josa || isVerbalWord(before.text)) return false;
  }
  return false;
};

/** The object of the words from `from` to `to` is the speaker, something of theirs or another person: "저를", "제 돈을", "언니를". */
const onSomeone = (words: Eojeol[], people: string[], from = 0, to = words.length) =>
  words.some((word, at) => at >= from && at < to && word.role === "object" && (namesPerson(word, people) || ownedBySpeaker(words, at)));

/** Where the relation's actor stands in its sentence: as a subject if it is one, else wherever it is named. */
function actorAt(words: Eojeol[], relation: Relation) {
  const name = relation.actor.split(/\s+/).at(-1) ?? relation.actor;
  const at = words.findIndex((word) => word.role === "subject" && word.text.startsWith(name));
  return at >= 0 ? at : words.findIndex((word) => word.text.includes(name));
}

/**
 * Words that only stand before a noun: the speaker's 제 and 내, and 그, 이, 그런, 어떤 ("제 폰을", "그 쪽지를"). Not 저 or
 * 우리, which are as often the speaker with the particle left out ("저 찍은 사진").
 */
const DETERMINER = /^(?:제|내|그|이|[그이저]런|어떤|아무런|무슨|웬)$/;
const beforeNoun = (word: Eojeol | undefined) => !!word && DETERMINER.test(word.text);

/**
 * "사는", "찍은", "보낸", "운영하는": a verb in the form it takes before a noun. "사진은", "학원", "도하는" are nouns, and so
 * is any word after a determiner or the speaker's 제 ("제 폰을").
 */
function describesNoun(word: Eojeol, people: string[], before?: Eojeol) {
  const text = word.text;
  if (!/[가-힣]$/.test(text) || NOT_A_VERB.test(text) || people.some((person) => text.startsWith(person)) || beforeNoun(before)) return false;
  // "칼을", "주소를", "캡쳐는": a noun with a particle. The ending of "먹을 게" or "찍은 영상" reads like one, but its stem
  // is a verb's.
  if (word.josa && (word.role === "object" || word.role === "subject") && !isVerbStem(word.stem) && !/하$/.test(word.stem) && !isVerbalWord(text))
    return false;
  if (text.length > 1 && /[는은을던]$/.test(text)) {
    const stem = text.slice(0, -1);
    return isVerbalWord(text) || (!isCommonWord(stem) && !PRONOUNS.has(stem));
  }
  return (finalOf(text) === "ㄴ" || finalOf(text) === "ㄹ") && (isVerbalWord(text) || !isCommonWord(text));
}

/** "한 번도 … 없어요", "한 마디도 안 했어요": the numeral of "not even one", not the verb 하다 before a noun. */
const notEvenOne = (words: Eojeol[], at: number) =>
  words[at].text === "한" && words[at + 1]?.josa === "도" && words.slice(at + 2).some((word) => NEGATION.test(word.text));

/** The index of the noun a describing word stands before ("찍은 영상은", "준 게", "사는 빌라요"), or -1. */
function describedNoun(words: Eojeol[], from: number) {
  for (let k = from; k < words.length; k++) {
    const word = words[k];
    const last = k === words.length - 1;
    // "준서가 때린 적이 있어요", "준서가 할 거예요", "준서가 한 게 아니에요": the clause is what the person did.
    if (k === from && COMPLETES_VERB.test(word.text)) return -1;
    if (BOUND_NOUN.test(word.text)) return last || SAYS_IT_IS.test(words[k + 1].text) ? -1 : k;
    // The noun a short answer ends with, in the past of the copula ("…사는 오피스텔이었어요", "…사는 곳이었어요"), unless
    // it names what the person did or said ("준서가 한 행동이었어요", "준서가 때린 이유였어요").
    if (last && PAST_COPULA.test(word.text)) {
      const noun = word.text.replace(PAST_COPULA, "");
      if ((noun.length > 1 || /^(?:곳|데)$/.test(noun)) && !isVerbalWord(noun) && !WHAT_WAS_DONE.test(noun)) return k;
    }
    // "언니가 찍은 영상 없어요", "준서가 올린 글 있어요": a bare word right before the closing "there is (none)" is its
    // subject with the particle left out, even one that ends like a verb before a noun (글, 돈), for such a verb needs a
    // noun after it. A verb joined to the predicate ("갖고 있어요", "지워서 없어요") is no noun, nor is a word after an
    // object ("칼을 가지고 있어요"): a noun takes none. Before any other verb a bare noun may as well be its object
    // ("준서가 찍은 영상 지웠어요"), like one with 을.
    const beforeExists = !word.josa && k + 1 === words.length - 1 && EXISTS.test(words[k + 1].text) && words[k - 1]?.role !== "object";
    // A noun joined to the next by 하고, 랑 or 와 is no verb, though "각서하고" ends like one.
    const joined = word.role === "comitative" && !isVerbStem(word.stem);
    if (!joined && (isVerbalWord(word.text) || (!beforeExists && describesNoun(word, [], words[k - 1])))) return -1;
    // The noun a short answer ends with, or one the sentence's predicate is about.
    if (last) {
      const noun = word.text.replace(NOUN_ENDING, "");
      return noun && !isVerbalWord(noun) && !/[어아해]$/.test(noun) ? k : -1;
    }
    if (word.role === "subject" || word.josa === "도" || word.josa === "만") return k;
    if (beforeExists && (isCommonWord(word.text) || !JOINS_VERB.test(word.text))) return k;
    // Nouns joined by 랑, 와 or 하고 ("쓴 쪽지랑 편지가") and the nouns of a compound ("카톡 캡처가") go on to the next word;
    // a noun with any other particle ends the search.
    if (word.josa && word.role !== "comitative") return -1;
  }
  return -1;
}

/** A verb, also one before a noun whose ending the tokenizer took for a particle ("찍은", "적은", "먹을"). */
const asVerb = (word: Eojeol) => !word.josa || (/^[은는을]$/.test(word.josa) && isVerbStem(word.stem));
/** Verbs that film or record: what they leave is material, whoever was filmed ("준서를 찍은 게", "녹음한 게"). */
const records = (word: Eojeol) => asVerb(word) && (/^(?:찍|촬영|녹화)/.test(word.text) || verbConcepts(word.text).includes("evidence"));
/** Verbs that make, leave or hand over a thing, also to someone: "쓴 게", "남긴 게", "저한테 준 게", "저한테 보낸 게". */
const HANDS_OVER = /^(?:주|준|줬|줄|보내|보낸|보냈|보낼|건네|건넨|넘기|넘긴|전하|전한|전해|전달|남기|남긴|쓰|쓴|썼|써|적은|적어|올리|올린|맡기|맡긴|보여|돌려준|빌려준)/;

/**
 * Whether 것 after the clause from `from` to `to` stands for what the person did, not for a thing they made or gave: the
 * clause does something to a person or to something of the speaker's ("저를 때린 것", "제 사진을 지운 것"), to any other
 * object but material they make ("돈을 뺏은 것", but "편지를 쓴 게"), or to someone without handing anything over ("저한테
 * 욕한 것", but "저한테 보낸 게"). Filming or recording leaves material whoever was filmed ("준서를 찍은 게").
 */
function namesAnAct(words: Eojeol[], people: string[], from: number, to: number) {
  const clause = words.slice(from, to + 1);
  if (clause.some(records)) return false;
  const at = clause.findIndex((word) => word.role === "object");
  if (at >= 0) {
    const object = clause[at];
    if (namesPerson(object, people) || ownedBySpeaker(words, from + at)) return true;
    const makes = clause.some((word, k) => k !== at && asVerb(word) && (HANDS_OVER.test(word.text) || /^(?:하|한|해|했)/.test(word.text)));
    return !(namesMaterial(object) && makes);
  }
  return clause.some((word) => word.role === "dative" && namesPerson(word, people)) && !clause.some((word) => asVerb(word) && HANDS_OVER.test(word.text));
}

/** Nouns for an act or for words said: what the clause before them describes is something the person did. */
const ACT_NOUN = /^(?:짓|짓거리|행동|행위|만행|폭력|폭행|괴롭힘|잘못|말|막말|욕|얘기|이야기)$/;
/**
 * The noun at `at` is the object of the verb after it: with 을 or 를, as 걸 (것을), or bare before a verb other than "there
 * is (none)" ("때리는 거 봤어요", but "찍은 거 있어요").
 */
const objectOfVerb = (words: Eojeol[], at: number) => {
  const noun = words[at];
  if (noun.role === "object" || noun.text === "걸") return true;
  const next = words[at + 1];
  return !noun.josa && !!next && isVerbalWord(next.text) && !EXISTS.test(next.text);
};

/** A verb before a noun that quotes what was said: "미안하다는 말", "사과한다는 연락", "때리겠다는 톡". */
const QUOTES = /(?:다는|라는|냐는|자는)$/;

/**
 * "준서가 사는 빌라요", "언니가 찍은 영상은 없어요", "언니는 찍은 게 있어요", "준서가 준 게 있어요": the person is the
 * subject of a clause that describes a noun, and what the sentence says is said of that noun. It is not so when the noun
 * is a person ("준서가 때린 애가 또 있어요"), when 것 stands for what the person did ("준서가 저를 때린 것도 있어요"),
 * when someone is named as a subject after the noun ("언니가 찍은 영상은 준서가 지웠어요"), or when the clause only
 * says what the noun says ("준서는 한 번도 미안하다는 말이 없어요"): such a clause has no place for the person, who is
 * then the subject of the sentence, unless the noun is material that says it ("준서가 때리겠다는 톡이 있어요").
 */
function inDescribingClause(relation: Relation) {
  const words = tokenize(relation.quote);
  const people = namedPeople(relation);
  const at = actorAt(words, relation);
  const topic = at >= 0 && words[at].role === "subject" && /^[은는]$/.test(words[at].josa);
  const person = (word: Eojeol) => word.role === "subject" && namesPerson(word, people);
  for (let j = at < 0 ? words.length : at + 1; j < words.length - 1; j++) {
    const word = words[j];
    if (notEvenOne(words, j)) continue;
    if (describesNoun(word, people, words[j - 1])) {
      const noun = describedNoun(words, j + 1);
      if (noun < 0) continue;
      // With the topic marker the person is the subject of the sentence's own verb when the noun is that verb's object
      // ("도하는 때리는 걸 봤어요": 도하 saw it); only a noun that is there or not takes them in ("언니는 찍은 게 있어요").
      if (topic && objectOfVerb(words, noun)) return false;
      // A noun for what was done or said is the person's own act ("준서가 한 짓이 있어요", "준서는 한 말이 있어요").
      if (ACT_NOUN.test(words[noun].stem)) return false;
      if (QUOTES.test(word.text) && !namesMaterial(words[noun])) return false;
      if (namesPerson(words[noun], people) || (BOUND_NOUN.test(words[noun].text) && namesAnAct(words, people, at + 1, j))) return false;
      const later = words.slice(noun + 1).find(person);
      return !later || FIRST_PERSON.has(later.stem);
    }
    // The person's own predicate, or another subject, comes first.
    if (person(word) || isVerbalWord(word.text)) return false;
  }
  return false;
}

/**
 * What a message tells of whoever it names itself. "받았어요" and "어제 맞았어요" tell of someone too, but whom they leave
 * out is whoever the talk was about, so where an answer is awaited they are read as one.
 */
const namedIn = (analysis: Pick<Inspection, "relations">) => (analysis.relations ?? []).filter((relation) => !relation.actorImplied);
/** What someone other than the speaker is said to have done: they are the subject of the sentence's own predicate. */
const doneBySomeone = (analysis: Inspection) =>
  namedIn(analysis).filter(
    (relation) => relation.actorKind === "person" && !FIRST_PERSON.has(relation.actor) && !inDescribingClause(relation),
  );
const tellsOfSomeone = (analysis: Inspection) => doneBySomeone(analysis).length > 0;

/** The -아/-어 form of a verb, which -서 ("지워서") and the polite 요 ("없어요", "몰라요") attach to: its last syllable. */
const endsInInfinitive = (text: string) => {
  const jamo = decompose(text.slice(-1));
  return !!jamo && !jamo.final && "ㅏㅓㅕㅐㅘㅝㅙㅔ".includes(jamo.vowel);
};
/** A clause that gives a reason: "지워서", "지웠으니까", "지웠기 때문에", "삭제하는 바람에". */
const givesReasonAt = (words: Eojeol[], at: number) => {
  const word = words[at];
  // 바람에 and 탓에 follow a verb before a noun, whatever particle the tokenizer took its ending for ("삭제하는 바람에").
  if (/^(?:바람에|탓에)$/.test(words[at + 1]?.text ?? "")) return true;
  if (word.josa) return false;
  if (/니까$/.test(word.text) || words[at + 1]?.text === "때문에") return true;
  return word.text.length > 1 && /서$/.test(word.text) && endsInInfinitive(word.text.slice(0, -1)) && !isCommonWord(word.text);
};

/** Nouns that complete a verb in the clause of "there is (none)", not things that are there: "갈 수 없어요", "본 적 있어요". */
const COMPLETES_EXISTS = /^(?:수|적|데|리|줄|일)$/;
/** Words that say what is gone, or when, but name nothing else: "아무것도", "하나도", "지금은", "이제". */
const NOTHING_ELSE = /^(?:아무것|아무|하나|한\s*개|지금|이제|아직|현재|당장|더|이젠|다|전부|모두)$/;

/**
 * "준서가 지워서 영상이 없어요", "걔가 가져가서 없어요": what the person did is only the reason for the sentence's own
 * predicate, which says the material asked for is there or is gone. What is there or gone is named as material or
 * pointed at; left unsaid, it is the material only when it is gone. It is not so when the predicate says where someone
 * is ("준서가 때려서 지금 병원에 있어요"), what the speaker has ("준서가 밀어서 다리에 멍이 있어요", "준서가 돈을 뺏어서
 * 돈이 없어요"), what cannot be done ("준서가 협박해서 학교에 갈 수 없어요") or what goes on ("정신과 치료를 받고
 * 있어요"): then the person's act is what the sentence tells.
 */
function onlyTheReason(relation: Relation) {
  const words = tokenize(relation.quote);
  const at = actorAt(words, relation);
  if (at < 0) return false;
  const verb = words.findIndex((word, k) => k > at && (givesReasonAt(words, k) || isVerbalWord(word.text)));
  if (verb < 0 || !givesReasonAt(words, verb)) return false;
  const main = words.slice(/^(?:때문에|바람에|탓에)$/.test(words[verb + 1]?.text ?? "") ? verb + 2 : verb + 1);
  const last = main[main.length - 1];
  if (!last || !EXISTS.test(last.text)) return false;
  const before = main.slice(0, -1);
  const people = namedPeople(relation);
  if (before.some((word) => word.role === "locative" || /^에/.test(word.josa) || COMPLETES_EXISTS.test(word.stem) || isVerbalWord(word.text)))
    return false;
  const things = before.filter((word) => word.role === "subject" && !NOTHING_ELSE.test(word.stem));
  if (things.some((word) => namesPerson(word, people))) return false;
  if (!things.length) return /^없/.test(last.text);
  return things.every((word) => namesMaterial(word) || BOUND_NOUN.test(word.text) || POINTED_AT.test(word.text));
}

/** A yes or a no said outright; what follows it explains the answer. */
const OPENS_WITH_ANSWER = /^(?:네네?|넵|예|응|아니요?|아뇨|ㅇㅇ|ㄴㄴ)(?=[\s,.!~]|$)/;
/**
 * A word that ends a sentence: 요 after the -아/-어 form or an ending ("없어요", "몰라요", "올릴게요", "없대요", "아니에요"),
 * 죠, 지요, 예요 and 니다 ("없습니다"). "있는데요", "없거든요" and "있고요" lead on to more.
 */
const closesSentence = (text: string) =>
  /(?:니다|죠|지요|예요)$/.test(text) || (text.length > 1 && /요$/.test(text) && !/데요$/.test(text) && endsInInfinitive(text.slice(0, -1)));
/** "이거", "그걸", "그것을": what is pointed at, not a thing named. */
const POINTED_AT = /^(?:[그이저](?:것|거|걸|건|게))/;

/** A syllable that marks the past (했, 았, 었), not "there is" or "will" (있, 겠). */
const inPast = (text: string) => Array.from(text).some((char) => hasTenseFinal(char) && !/[있겠]/.test(char));
/** A word that names material: one of the cue words, or the lexicon's words for evidence. */
const namesMaterial = (word: Eojeol) => MATERIAL_CUE.test(word.stem) || (conceptCounts([word.text], [word.stem]).get("evidence") ?? 0) > 0;

/** What there is to tell, not to show: "할 말이 있어요", "부탁이 있어요", "일이 하나 더 있어요". */
const TO_TELL = /^(?:말|말씀|얘기|이야기|부탁|문제|고민|걱정|사정|사연|일|질문)$/;
/** The verb before 것 when there is something to say: "말씀드릴 게 있어요", "여쭤볼 게 있어요". */
const TO_SAY = /(?:말씀드릴|말씀할|말할|얘기할|이야기할|여쭤볼|여쭐|물어볼|부탁할|부탁드릴|상의할|의논할|고백할|털어놓을)$/;

/**
 * Whether the first sentence of a longer message answers the question on its own. Said in the past, putting it off
 * tells when something happened ("나중에 알았어요"). What is there is something to tell rather than material when the
 * sentence says so ("할 말이 있어요", "문제가 있어요", "말씀드릴 게 있어요"); then what follows is what is told.
 */
function answersAlone(sentence: string) {
  const act = replyAct(sentence);
  if (act === "other") return false;
  const words = tokenize(sentence);
  if (act === "defer" && words.length && inPast(words[words.length - 1].text)) return false;
  if (act === "have")
    return !words.some(
      (word, k) => (word.role === "subject" && TO_TELL.test(word.stem)) || (BOUND_NOUN.test(word.text) && TO_SAY.test(words[k - 1]?.text ?? "")),
    );
  return true;
}

/**
 * "없어요. 그 애가 전부 삭제했어요", "없어요, 준서가 다 지웠어요": the first sentence answers on its own; what follows
 * explains it. A sentence ends at its full stop, or at an ending that closes it ("없어요 준서가 …").
 */
function opensWithAnswer(message: string, analysis: Inspection, done: Relation[]) {
  if (OPENS_WITH_ANSWER.test(message)) return true;
  const [first, ...rest] = analysis.candidates;
  if (!first) return false;
  if (rest.length) return !done.some((relation) => relation.candidateId === first.id) && answersAlone(first.quote);
  const words = tokenize(first.quote);
  const close = words.findIndex((word, k) => k < words.length - 1 && closesSentence(word.text));
  if (close < 0) return false;
  const clause = first.quote.slice(0, words[close].end).trim();
  const named = (relation: Relation) => clause.includes(relation.actor.split(/\s+/).at(-1) ?? relation.actor);
  return !done.some(named) && answersAlone(clause);
}

/**
 * Having it ("갖고 있어요"), storing it ("보관하고 있어요"), looking for it ("찾고 있어요", "찾는 중이에요", "찾아 볼게요")
 * and sending it on ("보내 준대요").
 */
const KEEPS = /(?:갖|가지)고\s*있/;
const STORES = /(?:보관하|저장하)고\s*있/;
const SEEKS = /찾아\s*[보봐본볼봤봅]|찾(?:고\s*있|는\s*중)/;
/**
 * "언니가 갖고 있어요", "언니가 원본을 보관하고 있어요", "엄마가 사진을 찾고 있어요": someone keeps or looks for the material
 * asked for. What is stored is material whatever it is called; what someone has or looks for is the material only when it
 * is named as such, pointed at ("그 쪽지를", "그걸") or left unsaid, not a knife, money or a key ("준서가 칼을 갖고
 * 있어요"). The speaker, something of theirs or another person is never the material ("준서가 제 지갑을 갖고 있어요",
 * "준서가 언니를 찾고 있어요"). So with sending it on: "언니가 원본을 보내 준대요", but not "준서가 돈을 보내 준대요".
 */
function keepsOrSeeksIt(relation: Relation) {
  const quote = relation.quote;
  const stores = STORES.test(quote);
  if (!stores && !KEEPS.test(quote) && !SEEKS.test(quote) && !WILL_SEND.test(quote)) return false;
  const words = tokenize(quote);
  if (onSomeone(words, namedPeople(relation))) return false;
  return stores || words.every((word, at) => word.role !== "object" || namesMaterial(word) || POINTED_AT.test(word.text) || beforeNoun(words[at - 1]));
}

/** Words that only stress or hedge what is said: "진짜 없대요", "아마 없을 거예요". */
const STRESS = /^(?:진짜|정말|참|전혀|별로|거의|딱히|따로|아마|혹시|그냥|원래|역시)$/;
/** "있다고 했어요", "없다고 하더라고요": what someone else says of whether there is. */
const SAYS_EXISTS = (words: Eojeol[]) =>
  words.length > 1 && /^(?:있|없)다고$/.test(words[words.length - 2].text) && /^(?:했|해|하더|하네|하셨|하시|그랬|그러)/.test(words[words.length - 1].text);
/**
 * "언니는 없대요", "이모는 사진이 있대요", "삼촌은 원본이 없다고 했어요": the person's own predicate only says whether they
 * have the material asked for: there is (none), with nothing else named as there but material or what is pointed at. Not
 * so with anything else there ("준서는 돈이 없대요", "준서는 사과가 없대요") or with more said ("준서는 집에 없대요").
 */
function hasOrLacksIt(relation: Relation) {
  const words = tokenize(relation.quote);
  const end = SAYS_EXISTS(words) ? words.length - 2 : words.length - 1;
  if (end < 1 || !EXISTS.test(words[end].text)) return false;
  const at = actorAt(words, relation);
  if (at < 0 || words[at].role !== "subject") return false;
  return words
    .slice(0, end)
    .every(
      (word, k) =>
        k === at || NOTHING_ELSE.test(word.stem) || STRESS.test(word.text) || POINTED_AT.test(word.text) ||
        (word.role !== "object" && word.role !== "locative" && !/^에/.test(word.josa) && namesMaterial(word)),
    );
}

/** Harm no material can be the reason for: someone hit, insulted, threatened, forced, shamed or shut out the speaker. */
const HARM = new Set(["physical", "touch", "insult", "threat", "coerce", "rumor", "exclude"]);
/**
 * Whether what follows an answer tells of something new rather than explaining the answer: something done to the speaker
 * or to something of theirs ("아니에요, 준서가 저를 때렸어요"), or harm no material explains ("없어요 근데 준서가 어제 또
 * 때렸어요"). "없어요, 준서가 다 지웠어요" only says why there is none, and "나중에 올릴게요. 준서가 제 폰을 갖고 있어요"
 * only where the material is: keeping something is no incident.
 */
function newIncident(relation: Relation) {
  const words = tokenize(relation.quote);
  const keeps = KEEPS.test(relation.quote) || STORES.test(relation.quote);
  return words.some(
    (word, at) =>
      (FIRST_PERSON.has(word.stem) && (word.role === "object" || word.role === "dative")) ||
      (word.role === "object" && !keeps && ownedBySpeaker(words, at)) ||
      // The polite 요 the tokenizer reads as a particle closes a verb ("때렸어요").
      ((!word.josa || word.josa === "요") && verbConcepts(word.text).some((concept) => HARM.has(concept))),
  );
}

/** Words that turn from the answer to something else: "근데", "그런데", "그리고", "게다가". */
const TURNS_AWAY = /^(?:근데|그런데|그러다|그리고|게다가|그리고요|참|아참|그밖에|그\s*외에)$/;
/**
 * "쪽지가 있어요. 준서가 저한테 욕을 썼어요", "CCTV가 있어요. 준서가 제 자전거를 가져갔어요": the answer names the
 * material there is, and what follows says what that material holds. Not so when what follows turns to something else
 * ("사진이 있어요. 근데 준서가 어제 또 때렸어요").
 */
function describesTheMaterial(message: string) {
  const words = tokenize(message);
  const close = words.findIndex((word) => closesSentence(word.text));
  if (close < 0 || close === words.length - 1) return false;
  return words.slice(0, close + 1).some((word) => word.role === "subject" && namesMaterial(word)) && !TURNS_AWAY.test(words[close + 1].text);
}

/**
 * "도하는 사과도 안 했어요", "루아는 못 봤다고 했어요", "서연이가 나중에 사과했어요": what someone else did is a
 * statement of its own, though its ending sounds like "there is none" or "later" to a question about material.
 * A plain yes, a message whose first word or sentence is the answer, one that names the material it speaks of
 * ("친구가 찍은 영상이 있어요"), one in which the person only describes the thing it is about ("언니가 찍은 영상은
 * 없어요", "준서가 사는 빌라요") or only gives the reason for the answer ("준서가 지워서 영상이 없어요"), and, asked
 * for material, who keeps or looks for it stay answers. After an answer, something new done to the speaker is a
 * statement of its own ("아니에요, 준서가 저를 때렸어요").
 */
function ownStatement(message: string, act: ReplyAct, analysis: Inspection, asked: Pending["type"]) {
  if (act === "other" || act === "affirm") return false;
  const done = doneBySomeone(analysis).filter(
    (relation) => !onlyTheReason(relation) && !((act === "have" || act === "lack") && hasOrLacksIt(relation)),
  );
  if (!done.length) return false;
  // The answer comes first and what follows explains it, or says what the material it names holds, unless what
  // follows tells of something new.
  if (opensWithAnswer(message, analysis, done)) return !(act === "have" && describesTheMaterial(message)) && done.some(newIncident);
  // "친구가 찍은 영상이 있어요": the material is what there is, not what someone did something to ("준서가 제 사진을
  // 지운 것도 있어요").
  if (act === "have" && tokenize(message).some((word) => word.role !== "object" && namesMaterial(word))) return false;
  // Who keeps or looks for the material answers a question about it, and is talk of material whatever was asked.
  return done.some((relation) => !((asked === "evidence" || act === "have" || act === "lack") && keepsOrSeeksIt(relation)));
}

/** Topics the scene has not covered yet, in the order they are worth asking. */
export function followUpOptions(analysis: Inspection, covered: Iterable<string>, message: string) {
  const asked = new Set(covered);
  const relations = analysis.relations ?? [];
  // 작년 3월부터, 지난 여름에: said already, though it is no one day.
  if (analysis.candidates.some((c) => c.datetime || tellsWhen(c.quote))) asked.add("시점");
  if (analysis.candidates.some((c) => c.location)) asked.add("장소");
  if (relations.some((r) => r.kind === "family" || r.kind === "work")) asked.add("인물 관계");
  if (/직접\s*(?:봤|보았|들었|겪)|제가\s*(?:봤|보았)|내가\s*(?:봤|보았)/.test(message)) asked.add("알게 된 경위");

  const hearsay = relations.some((r) => r.polarity === "uncertain");
  // 남편 and 팀장님 say what they are to the speaker; 김민수 does not.
  const people = new Set(relations.flatMap((r) => [r.actorIs ?? r.actor, r.targetIs ?? r.target].filter((name): name is string => !!name)));
  const unexplained = [...people].some((name) => !FIRST_PERSON.has(name) && personKind(name.split(" ").at(-1)!) === null);
  // What is most useful to learn next depends on what the statement left open.
  const priority = [
    // Harm that no one is named for is the first thing anyone who reads the record will ask about.
    analysis.candidates.some((c) => c.doer === "unsaid") ? WHO : null,
    hearsay ? "알게 된 경위" : null,
    "시점",
    "장소",
    "알게 된 경위",
    people.size >= 2 && unexplained ? "인물 관계" : null,
    "이후 변화",
    "상담 목표",
  ].filter((topic): topic is string => !!topic);
  return [...new Set(priority)].filter((topic) => !asked.has(topic));
}

/** Composes a reply sentence by sentence and keeps count of who wrote each. */
function composer(seedText: string) {
  const parts: string[] = [];
  const wording = { model: 0, total: 0 };
  return {
    say(act: Act, slots: SlotValues = {}) {
      const realized = realize(act, slots, seedFrom(seedText + act + parts.length));
      parts.push(realized.text);
      wording.total++;
      if (realized.source === "model") wording.model++;
    },
    add(text: string) {
      if (text) parts.push(text);
    },
    // A sentence that ends in a filled slot ("…적어 두었어요: 사무실") still needs its full stop.
    text: () => parts.map((part) => (/[.?!…’”)\n]$/.test(part) ? part : part + ".")).join(" ").replace(/ ?\n ?/g, "\n"),
    wording,
  };
}

function reflectAct(analysis: Inspection, candidateId: string): Act {
  const relation = analysis.relations?.find((r) => r.candidateId === candidateId);
  const polarity = relation?.polarity;
  // "죽이겠다고 협박했다" is worded as a plan, but a threat is something that happened.
  if (polarity === "planned" && relation?.kind === "threat") return "REFLECT";
  // 생활비를 안 줘요 is no denial, and is not to be called one.
  return polarity === "denied" ? (isDenial(relation!) ? "REFLECT_DENIED" : "REFLECT") : polarity === "uncertain" ? "REFLECT_HEARSAY" : polarity === "planned" ? "REFLECT_PLANNED" : "REFLECT";
}

/** The sentences of a statement worth filing: those that say who did what, else the first. */
export function recordable<T extends Pick<Inspection, "candidates" | "relations">>(analysis: T): T["candidates"] {
  const withRelation = analysis.candidates.filter((c) => analysis.relations?.some((r) => r.candidateId === c.id));
  return withRelation.length ? withRelation : analysis.candidates.slice(0, 1);
}

/** 욕 먹었어요, 누가 밀었어: harm, in however few words and by no one who is named. */
const tellsOfHarm = (analysis: Pick<Inspection, "candidates">) => analysis.candidates.some((c) => c.doer);
/** 맞으면 어디에 신고해요, 협박당했을 때 어떻게 하는지: asks what to do about it. */
const ASKS_ABOUT_IT = /어떻게|어디|무엇|뭐|뭘|방법|처벌|(?:나|까|ㄹ까|을까|는지|은지|던가|가)(?:요)?[\s.!~]*$/;
function worthRecording(analysis: Inspection, message: string, intent: Intent, afterDetailQuestion: boolean) {
  if (intent === "질문" || !analysis.candidates.length) return false;
  if (namedIn(analysis).length || tellsOfHarm(analysis)) return true;
  if (afterDetailQuestion) return false;
  if (intent === "진술" && analysis.relations?.length) return true;
  return message.length >= 15 || analysis.candidates.some((c) => c.datetime);
}

function contextDocuments(input: InterviewInput): AnswerDocument[] {
  const documents: AnswerDocument[] = [];
  (input.history ?? []).forEach((turn, i) =>
    documents.push({ id: "turn-" + i, name: "앞선 대화", text: turn.text, date: input.referenceDate }),
  );
  (input.confirmed ?? []).forEach((text, i) => documents.push({ id: "confirmed-" + i, name: "확인한 원문", text, date: input.referenceDate }));
  if (input.source?.text) documents.push({ id: "source", name: input.source.name, text: input.source.text.slice(0, 12000), date: input.referenceDate });
  return [...documents, ...(input.documents ?? [])];
}

/** Telling someone, or reporting what someone said ("…봤다고 했어요"): whoever is told hears of it from the teller. */
/** Telling: "말해 줬어요", "말씀하셨어요", "알려 줬어요". Not 말씀 as a noun ("드릴 말씀이 있어요"). */
const TELLING = /말(?:해|했|하더|하셨|씀(?:하|해))|알려|얘기해|이야기해|전해/;
const REPORTS = /다고\s*(?:했|하더|하셨|그랬)/;
/** Ways of coming to know it: seeing (봤, 보았, the honorific 보셨, or a verb of witnessing in the lexicon) and going through it. */
const SEEING = /봤|보았|보셨/;
const WENT_THROUGH = /당했|겪었/;
/** "-는데", "-던데", "-지만": a clause that leads on to what the sentence goes on to say. */
const LEADS_ON = /(?:는데|던데|지만)$/;

/**
 * "저랑 언니가 같이 봤어요", "저도 봤어요", "이모랑 같이 봤어요": the speaker is one of those the sentence is about. So is
 * one it was done to or in front of ("준서가 저를 때렸어요", "준서가 저한테 욕했어요", "준서가 제 앞에서 말했어요"), but
 * not one who was only told of it, whatever the teller did to them first ("언니가 저한테 말해 줬어요", "선생님이 저를
 * 불러서 말해 줬어요"). 같이 and 함께 take the speaker along unless the sentence
 * names both who did it and who was with them ("이모랑 언니가 같이 봤어요").
 */
function withSpeaker(text: string) {
  const words = tokenize(text);
  const speaker = (word: Eojeol) => FIRST_PERSON.has(word.stem);
  if (words.some((word) => speaker(word) && (word.role === "subject" || word.role === "comitative" || word.josa === "도"))) return true;
  const told = TELLING.test(text) || REPORTS.test(text);
  const there = words.some(
    (word, at) =>
      (!told && speaker(word) && word.role === "object") ||
      (!told && ((speaker(word) && word.role === "dative") || /^(?:제|내)게$/.test(word.text))) ||
      (speaker(word) && !word.josa && /^(?:앞|눈앞|옆|곁)$/.test(words[at + 1]?.stem ?? "") && /^에(?:서)?$/.test(words[at + 1]?.josa ?? "")),
  );
  if (there) return true;
  if (!/같이|함께/.test(text)) return false;
  const partner = words.some((word) => word.role === "comitative" && !speaker(word));
  const subject = words.some((word) => word.role === "subject" && !speaker(word) && word.josa !== "도" && !/^(?:같이|함께)/.test(word.text));
  return !(partner && subject);
}

/**
 * "안 봤어요", "못봤대요", "보지 않았어요": the verb at `at` is denied, by 안 or 못 before it, written apart or not (no verb
 * of seeing, telling or going through begins with either), or by -지 않다 or -지 못하다 after it.
 */
const deniedAt = (words: Eojeol[], at: number) =>
  /^(?:안|못)$/.test(words[at - 1]?.text ?? "") ||
  /^(?:안|못)[가-힣]/.test(words[at].text) ||
  (/지$/.test(words[at].text) && /^(?:않|못)/.test(words[at + 1]?.text ?? ""));

/**
 * The verbs by which someone came to know it, each with whether it counts: not when it is denied ("준서가 안 봤대요"), when
 * what was seen is the speaker's own ("준서가 제 일기를 봤어요" says what 준서 did to them), or when its clause only leads
 * on to what the sentence goes on to say ("이모가 찾아 봤는데 없대요").
 */
function knowingVerbs(words: Eojeol[]) {
  return words.flatMap((word, at) => {
    const kind = TELLING.test(word.text)
      ? "told"
      : WENT_THROUGH.test(word.text)
        ? "went through"
        : SEEING.test(word.text) || verbConcepts(word.text).includes("witness")
          ? "saw"
          : null;
    if (!kind) return [];
    const theirs = kind === "saw" && words.some((other, k) => other.role === "object" && ownedBySpeaker(words, k));
    const leadsOn = at < words.length - 1 && LEADS_ON.test(word.text);
    return [{ kind, counts: !deniedAt(words, at) && !theirs && !leadsOn }];
  });
}

/** Material by which the speaker may have come to know it. */
const MATERIAL_BASIS =
  /자료|캡처|캡쳐|스샷|문자|카톡|녹음|녹취|사진|영상|내역|기록에서|게시물|게시글|올라온|SNS|스토리|단톡|디엠|DM|CCTV|씨씨티비|블랙박스|진단서|서류|문서|각서|쪽지|편지|메모|톡|메시지|메세지|메일|파일/i;
/** Seeing, checking, hearing or being sent it: "보고 알았어요", "확인했어요", "녹음을 들었어요", "캡처를 받았어요". */
const KNOWS_FROM = /보고|봤|보니|보다가|보았|보셨|확인|알았|알게|들었|들어\s*보|읽|받았|받고|받아서|왔어|왔대|보내\s*줬|보내줬|전달/;
/**
 * "경비 아저씨가 목격하셨어요", "옆집 아저씨가 봤대요", "다른 사람이 봤어요": someone the sentence calls by a role or a
 * word for people, not by name, is the subject of the sentence. Not nobody ("아무도 못 봤어요"), nor one who only does
 * what a clause before a noun says ("선생님이 때리는 걸 직접 봤어요", "경비 아저씨가 찍은 영상이 있어요"), unless the
 * topic marker keeps them the sentence's own.
 */
function seenBySomeoneElse(words: Eojeol[]) {
  return words.some((word, at) => {
    if (word.role !== "subject" || FIRST_PERSON.has(word.stem) || /^(?:아무|누구)/.test(word.stem) || !namesPerson(word, [])) return false;
    if (/^[은는]$/.test(word.josa)) return true;
    return !words.slice(at + 1).some((next, k) => describesNoun(next, [], words[at + k]) && describedNoun(words, at + k + 2) >= 0);
  });
}

/** Acts that do harm: taking, forcing, hitting, threatening, insulting, spreading word, leaving out. */
const HARMS = new Set<Concept>(["take", "coerce", "physical", "touch", "threat", "insult", "rumor", "exclude"]);
/** Doing away with material or putting it about: "지웠어요", "부숴서", "찢었어요", "유포했어요", "도용했어요". */
const UNDOES = /^(?:지우|지워|지웠|지운|삭제|부수|부숴|부쉈|부순|찢|버렸|버린|버려|없애|없앴|없앤|날렸|날린|날려|유포|도용|사칭|박제|합성)/;
/** What was sent, called offensive: "이상한 사진을 보냈어요", "야한 영상을". */
const OFFENSIVE = /^(?:이상한|야한|음란한|불쾌한|역겨운|징그러운|끔찍한|모욕적인|성적인|선정적인)$/;
/** Giving or showing it to the speaker: "보내 줬어요", "보여 줬어요", "전달해 줬어요". */
const GIVES = /(?:보내|보여|전해|전달해|넘겨|건네)\s*(?:줬|주셨|줌|준)/;
/** "협박한 적이 있어요", "욕한 적도 있어요": what someone has done before, told as something that happened. */
/** 말, 글, 문자, 댓글: words someone writes or sends, which can be the harm themselves. */
const WORDS_SENT = /^(?:말|글|문자|메시지|메세지|댓글|내용|얘기|이야기|소리|톡|디엠|DM)$/i;
/** Writing, sending or saying them: "썼어요", "보냈어요", "올렸어요", "남겼어요", "했어요", "퍼뜨렸어요". */
const SENDS_WORDS = /^(?:썼|써|쓰|적었|적어|보냈|보내|올렸|올려|올리|남겼|남겨|남기|했|해|하|퍼뜨|퍼트|뿌렸|뿌려|달았|달아|날렸|날려)/;
const hasDone = (words: Eojeol[]) =>
  words.some(
    (word, at) =>
      at > 0 && /^적(?:이|도|은)?$/.test(word.text) && (finalOf(words[at - 1].text) === "ㄴ" || /던$/.test(words[at - 1].text)) &&
      THERE_NOW.test(words[at + 1]?.text ?? ""),
  );
/**
 * Someone else does harm with the material or to what is the speaker's: they destroy or spread it ("민수가 지워서 사진이
 * 없어요", "도하가 제 사진을 퍼뜨렸어요"), threaten or insult through it ("김도하가 문자로 협박한 적이 있어요"), send
 * something offensive ("준서가 이상한 사진을 보냈어요"), take, hold or look at what is the speaker's ("서연이가 제 사진을
 * 갖고 있어요", "준서가 제 카톡을 봤어요"), or are said to have done it before ("도하가 제 사진을 찍은 적이 있어요").
 */
function harmWithMaterial(words: Eojeol[], text: string) {
  // Not what a clause before a noun says ("준서가 욕한 캡처가 있어요", "준서가 저를 때린 날 사진을 찍었어요"), unless
  // the noun is words that were then written or sent: "준서가 저한테 협박하는 말을 썼어요" is the threat itself.
  // Words kept rather than sent ("준서가 욕하는 말을 녹음했어요", "협박하는 문자를 캡처해 뒀어요") are material.
  const sentWords = (at: number) => {
    const noun = words[at + 1];
    if (noun?.role !== "object" || !WORDS_SENT.test(noun.stem)) return false;
    const k = words.findIndex((word, j) => j > at + 1 && isVerbalWord(word.text));
    return k > 0 && SENDS_WORDS.test(words[k].text) && !describesNoun(words[k], [], words[k - 1]);
  };
  const harms = (word: Eojeol, at: number) =>
    (UNDOES.test(word.text) || (isVerbalWord(word.text) && verbConcepts(word.text).some((concept) => HARMS.has(concept)))) &&
    !(describesNoun(word, [], words[at - 1]) && at < words.length - 1 && !sentWords(at));
  if (words.some(harms)) return true;
  // A word for harm as the object of the sentence's own verb: "준서가 저한테 욕을 썼어요", "협박을 했어요".
  const harmNoun = (word: Eojeol, at: number) =>
    word.role === "object" && [...conceptCounts([word.text], [word.stem]).keys()].some((concept) => HARMS.has(concept)) &&
    !words.slice(at + 1).some((next, k) => describesNoun(next, [], words[at + k]) && at + k + 1 < words.length - 1);
  if (words.some(harmNoun)) return true;
  if (words.some((word) => OFFENSIVE.test(word.text))) return true;
  const speakers = words.some((word, at) => word.role === "object" && ownedBySpeaker(words, at));
  return (speakers && !GIVES.test(text)) || hasDone(words);
}

/**
 * What a short answer to "when / where / how do you know" puts on the record. `told` says the answer is a sentence
 * in which someone else does something.
 */
export function readDetail(topic: string, message: string, referenceDate: string, told = false) {
  const text = message.trim();
  if (topic === "시점") {
    // An answer of a month and day with a slash ("12/3", "12/3 저녁 7시쯤이요") names the date; elsewhere such a pair may
    // be anything else (a fraction, a score), so it is read only here.
    const parsed = parseDate(text.replace(/^(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/, "$1월 $2일"), referenceDate);
    if (!parsed.datetime) return null;
    return { datetime: parsed.datetime, approximate: parsed.isApproximateTime, label: timeLabel(parsed) };
  }
  if (topic === "장소") {
    // A yes is no place ("네 당연하죠"); before a place it only leads the answer in ("네, 학교에서요").
    if (YES.test(text)) return null;
    const answer = text.replace(YES_LEAD, "");
    // After a yes, what goes on with the yes is no place either ("네 그렇게", "응 기록", "예 연결해").
    if (answer !== text && AFTER_YES.test(answer)) return null;
    const named = LOCATION_SUFFIX.exec(answer)?.[1]?.trim();
    const bare = answer.replace(/[.!~\s]+$/, "").replace(/(?:에서 있었던 일이에요|에서였어요|에서요?|이었어요|였어요|이었습니다|였습니다|이었죠|였죠|이에요|예요|에요|이요|이죠|요|입니다|죠)$/, "").trim();
    // A short answer is the place itself ("회사 사무실에서요"), and so is one of up to five words that ends by naming a
    // place ("엄마가 일하는 식당 주방이요"); a longer one is searched for a place word. So is a sentence about what
    // someone did ("민수가 웃었어요"), unless it ends by naming a place ("민수가 다니는 학원이요").
    // After a clause that describes it, the noun is no place when it names material or what was done ("준서가 보낸
    // 문자였어요", "준서가 한 행동이었어요").
    // On the way somewhere ("학원 끝나고 집에 가는 길이요"), and the channel something was said through ("인스타 디엠으로요",
    // "전화로요"), are where it happened.
    const way = ON_THE_WAY.exec(bare)?.[1];
    if (way) return { location: way, label: way };
    const channel = told ? undefined : CHANNEL.exec(bare)?.[1];
    if (channel) return { location: channel, label: channel };
    const parts = bare.split(/\s+/);
    const head = parts.length > 1 ? tokenize(parts[parts.length - 1])[0] : undefined;
    const notPlace = !!head && (namesMaterial(head) || WHAT_WAS_DONE.test(head.stem));
    // A short answer that ends in a verb ("문자로 왔어요", "알겠어요") is no place.
    // Nor is what one will do ("건너뛸게요", "나중에 말할게요").
    const last = parts[parts.length - 1], endsInVerb = (isVerbalWord(last) && !ENDS_IN_PLACE.test(bare)) || (/[게께]$/.test(last) && last.length > 1 && finalOf(last.at(-2)!) === "ㄹ");
    const whole =
      (bare.length >= 2 || ONE_SYLLABLE_PLACE.test(bare)) && bare.length <= 24 && (parts.length <= 3 || (parts.length <= 5 && ENDS_IN_PLACE.test(bare))) &&
      (!told || ENDS_IN_PLACE.test(bare)) &&
      !notPlace && !endsInVerb;
    const location = whole ? bare : (named ?? null);
    return location ? { location, label: location } : null;
  }
  if (topic === "알게 된 경위") {
    // The speaker saw or went through it ("직접 봤어요", "제가 당했어요", "목격했어요", "보고 알았어요"), or was there
    // ("현장에 있었어요", "같이 있었어요"), unless someone else is the one said to be there ("준서가 옆에 있었어요").
    // 목격 is the verb, not a witness ("목격자가 있어요").
    const direct = /직접|제가\s*(?:봤|겪|당)|내가\s*(?:봤|겪|당)|겪었|당했|봤어요|보았|목격(?:하|했|한|함|해)|보고\s*알(?:았|게)/;
    const present = /현장에\s*있|그\s*자리에\s*있|(?:옆|곁)에\s*있|(?:같이|함께)\s*있/;
    const words = tokenize(text);
    const verbs = knowingVerbs(words);
    // Someone else saw, went through or told it ("이모가 봤어요", "언니가 말해 줬어요", "경비 아저씨가 목격하셨어요"):
    // the speaker knows it from them, unless the speaker was there too ("저랑 언니가 같이 봤어요", "준서가 저를 때리는
    // 걸 이모가 봤어요"). When none of their seeing or telling counts ("준서가 안 봤대요", "준서가 제 일기를 봤어요"), it
    // is no way of knowing but a statement of its own.
    const someoneElse = told || seenBySomeoneElse(words);
    const through = someoneElse && !withSpeaker(text) && verbs.length > 0;
    // Material is how the speaker knows when they saw, checked or were sent it ("인스타에 올라온 걸 보고 알았어요",
    // "언니가 캡처해서 보내 줬어요"), unless someone else saw what is the speaker's ("준서가 제 카톡을 봤어요"); and when
    // it is there, whoever made or keeps it ("카톡이요", "친구가 녹음했어요", "녹음 파일이 있는데 민수가 갖고 있어요").
    // Not when it is gone ("CCTV는 없어요", "민수가 지워서 사진이 없어요"), nor when someone else did harm with it or to
    // what is the speaker's: that is a statement of its own ("김도하가 문자로 협박한 적이 있어요").
    const gone = NO_MATERIAL.test(text) && !someThere(text);
    const material =
      MATERIAL_BASIS.test(text) &&
      (KNOWS_FROM.test(text)
        ? !(someoneElse && verbs.some((verb) => verb.kind === "saw" && !verb.counts))
        : !gone && !(someoneElse && harmWithMaterial(words, text)));
    const basis =
      /전해|소문|(?:한테|에게|께)\s*들|들었|라고\s*하더|다른\s*(?:사람|애|친구|분)[^.?!]*(?:들었|들어|들은|들음|말해|말했|말씀|알려|얘기|이야기|전해)/.test(text)
        ? ("전해 들음" as const)
        : material ? ("자료에서 확인" as const) :
      through ? (verbs.some((verb) => verb.counts) ? ("전해 들음" as const) : null) :
      direct.test(text) || (!someoneElse && present.test(text)) ? ("직접 경험" as const) : null;
    return basis ? { basis, label: basis } : null;
  }
  return null;
}

type Flow = ReturnType<typeof composer>;

/** Places of one syllable a short answer may be: "집이요", "길에서요", "차 안"이 아닌 "차요". */
const ONE_SYLLABLE_PLACE = /^(?:집|길|방|밖|산|강|숲|차|역|섬|절|밭|논)$/;
/** "집에 가는 길", "학교 끝나고 오는 길": on the way somewhere. */
const ON_THE_WAY = /((?:[가-힣A-Za-z0-9]+(?:에|으로|로)?\s+)?(?:가는|오는|가던|오던|돌아가는|돌아오는|다녀오는|나가는|들어가는)\s*길)$/;
/** The channel something was said or sent through: "카톡으로", "인스타 디엠으로", "전화로". */
const CHANNEL =
  /^((?:(?:인스타(?:그램)?|페북|페이스북|카카오|트위터|텔레그램|틱톡|유튜브|게임|학교|학급|반|회사)\s?)?(?:카톡|카카오톡|디엠|DM|인스타|인스타그램|페북|페이스북|문자|메시지|메일|이메일|전화|통화|영상\s*통화|단톡|단톡방|톡|라인|텔레그램|트위터|틱톡|유튜브|게임|채팅|댓글))(?:으로|로)(?:\s+(?:왔|보냈|받았|연락|했|들었)[가-힣]*)?$/i;

/** Details that end up on the record itself; the guided flow asks only for these. */
const RECORD_DETAILS = new Set([WHO, "시점", "장소", "알게 된 경위"]);

/** Everyone an analysis names, besides the one who writes. */
const othersIn = (analysis: Pick<Inspection, "relations">) => [...new Set((analysis.relations ?? []).flatMap((r) => [
  r.actorImplied ? null : r.actorIs ?? r.actor, r.targetImplied ? null : r.targetIs ?? r.target, ...(r.mentions ?? []).filter((m) => m.kind === "person" && !m.tentative).map((m) => m.text),
]).filter((name): name is string => !!name && !FIRST_PERSON.has(name) && !POINTS.test(name)))];
const withSubject = (name: string) => name + (finalOf(name.at(-1)!) ? "이" : "가");

/** After the evidence stage: ask the next open detail of the statement, or wind down. `around` is whom the scene has told of, for the chips that answer who it was. */
function continueWithDetail(flow: Flow, statement: { turnId: string; text: string }, analysis: Inspection, covered: Iterable<string>, around: () => string[]) {
  const topic = followUpOptions(analysis, covered, statement.text).find((t) => RECORD_DETAILS.has(t));
  if (!topic) {
    flow.say("NO_MORE");
    return { suggestions: CHIPS.question };
  }
  flow.say(TOPIC_ACTS[topic], topic === WHO ? { Q: coreOf(analysis.candidates.find((c) => c.doer === "unsaid")!.quote) } : {});
  return {
    topic,
    ask: { type: "detail", topic, turnId: statement.turnId, text: statement.text } as Pending,
    suggestions: [...(topic === WHO ? around().slice(0, 3).map((name) => `${withSubject(name)} 그랬어요`) : []), ...(DETAIL_CHIPS[topic] ?? [])],
  };
}

export async function interviewTurn(input: InterviewInput): Promise<InterviewReply> {
  const message = input.message.trim();
  if (!message || message.length > 1000) throw new Error("메시지 길이를 확인해 주세요.");
  const guided = Boolean(input.turnId);
  const pending = guided ? (input.pending ?? null) : null;
  const flow = composer(message);
  const empty = (analysis: Inspection): Inspection => ({ ...analysis, candidates: [], relations: [] });
  const inspect = (text: string) => inspectText(text, { referenceDate: input.referenceDate, knownNames: input.knownNames, vectors: input.vectors, whole: input.whole });
  const inspectMaterial = (text: string) => inspectText(text, { referenceDate: input.referenceDate, knownNames: input.knownNames, vectors: input.vectors, whole: input.whole, own: false });
  const finish = (reply: Omit<InterviewReply, "answer" | "classifier" | "model" | "wording"> & { model?: string }): InterviewReply => ({
    ...reply,
    answer: flow.text(),
    classifier: INTERVIEW_CLASSIFIER,
    // Say so when the turn was read with the precise understanding model as well.
    model: (reply.model ?? INTERVIEW_MODEL) + (input.whole?.size ? " + 이야기 읽기 모델" : "") + (input.vectors?.size ? " + 정밀 이해 모델" : ""),
    wording: flow.wording,
  });
  /** Hand the turn to a conversational reply. Nothing is filed; a question that was open stays open. */
  const converseWith = (said: ChatReply, base: Omit<InterviewReply, "answer" | "classifier" | "model" | "wording" | "suggestions">, suggestions: string[]): InterviewReply => {
    const sentences = said.text.split(/(?<=[.?!])\s+/).filter(Boolean).length;
    const sides = said.sources.flatMap((source) => {
      const side = /\.(do|evidence|help)$/.exec(source.id)?.[1];
      return side ? Object.entries(ASPECT_CHIPS).filter(([key]) => key !== side).map(([, chip]) => chip) : [];
    });
    return {
      ...base, answer: said.text, classifier: INTERVIEW_CLASSIFIER, model: said.model,
      wording: { model: said.mode === "fixed" ? 0 : sentences, total: sentences },
      sources: said.sources.length ? said.sources : undefined,
      suggestions: base.ask ? suggestions : sides.length ? sides : suggestions,
    };
  };

  // --- "Take that back" comes before everything else it could be mistaken for --
  if (guided && message.length <= 40 && CANCEL_RECORD.test(message) && !namedIn(inspect(message)).length) {
    const analysis = inspect(message);
    if (pending?.type === "record") {
      // Nothing is filed yet: this is "don't record it".
      flow.say("SKIP_RECORD");
      return finish({ intent: "정정", inspection: empty(analysis), suggestions: CHIPS.question });
    }
    // The record under discussion, or else the one filed most recently.
    const target = pending ? pending.turnId : input.lastRecorded?.turnId;
    if (target) {
      flow.say("UNRECORDED");
      return finish({ intent: "정정", inspection: empty(analysis), action: { type: "unrecord", turnId: target }, suggestions: CHIPS.question });
    }
  }

  // --- A short answer to what the assistant just asked -----------------------
  if (pending && message.length <= 120) {
    const short = message.length <= 40;
    const statement = { turnId: pending.turnId, text: pending.text };
    const about = inspectText(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames, vectors: input.vectors, whole: input.whole });
    const read = replyAct(message, input.vectors?.get(message.trim()));
    const said = inspect(message);
    // Those of the statement first, then whoever was told of before it, the last of them first.
    const around = () => [...new Set([...othersIn(about), ...[...(input.history ?? [])].reverse().filter((turn) => turn.text !== pending.text).flatMap((turn) => othersIn(inspect(turn.text)))])];
    // A sentence about what someone else did is not an answer; it starts its own record below.
    const act: ReplyAct = ownStatement(message, read, said, pending.type) ? "other" : read;
    if (pending.type === "record" && act !== "other") {
      if (act === "have" || act === "lack") {
        // An answer about material does not say whether to file the statement.
        flow.say("CLARIFY");
        return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.record, ask: pending });
      }
      if (act !== "affirm") {
        flow.say("SKIP_RECORD");
        return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.question });
      }
      flow.say("RECORDED");
      // Look through stored material for something that backs the statement up.
      const matches = recordable(about).flatMap((candidate) =>
        corroborate({ candidate, relations: about.relations?.filter((r) => r.candidateId === candidate.id) }, input.materials ?? [], inspectMaterial),
      );
      const best = matches.sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score)[0];
      if (best) {
        flow.say(best.status === "conflict" ? "SUGGEST_CONFLICT" : "SUGGEST_LINK", { F: best.evidenceName });
        const notes = [...best.agrees, ...best.differs];
        flow.add(`\n‘${coreOf(best.quote)}’${notes.length ? " · " + notes.join(" · ") : ""}`);
        return finish({
          intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId }, suggestions: CHIPS.link,
          ask: { type: "link", ...statement, evidenceId: best.evidenceId, evidenceName: best.evidenceName, quote: best.quote, status: best.status, notes },
        });
      }
      flow.say("ASK_EVIDENCE");
      return finish({
        intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId },
        suggestions: CHIPS.evidence, ask: { type: "evidence", ...statement },
      });
    }
    if (pending.type === "link" && act !== "other") {
      if (act === "have") {
        flow.say("CLARIFY");
        return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.link, ask: pending });
      }
      if (act === "affirm") {
        flow.say("LINKED", { F: pending.evidenceName });
        const next = continueWithDetail(flow, statement, about, input.covered ?? [], around);
        return finish({
          intent: "진술", inspection: empty(about), ...next,
          action: { type: "link", turnId: pending.turnId, evidenceId: pending.evidenceId, quote: pending.quote, status: pending.status, notes: pending.notes },
        });
      }
      flow.say("DECLINE_LINK");
      return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.evidence, ask: { type: "evidence", ...statement } });
    }
    if (pending.type === "evidence" && act !== "other") {
      if (act === "lack" || act === "deny") {
        flow.say("TEXT_ONLY");
        const next = continueWithDetail(flow, statement, about, input.covered ?? [], around);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "text-only", turnId: pending.turnId } });
      }
      if (act === "defer" || act === "unsure" || STILL_SEEKING.test(message)) {
        flow.say("LATER");
        const next = continueWithDetail(flow, statement, about, input.covered ?? [], around);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
      flow.say("ASK_ATTACH");
      return finish({
        intent: "자료 설명", inspection: empty(about), action: { type: "attach", turnId: pending.turnId },
        suggestions: ["지금은 없어요", "나중에 할게요"], ask: { type: "evidence", ...statement },
      });
    }
    if (pending.type === "detail" && !/[?？]/.test(message)) {
      // A new statement is not an answer; it starts its own record below.
      const answersOnly = (short || !namedIn(said).length) && !aside(message);
      // Put off in the past, it tells when or how ("나중에 들었어요", "나중에 알았어요"), not that it comes later.
      const last = tokenize(message).at(-1);
      const putOff = act === "defer" && !(last && inPast(last.text));
      if (pending.topic === WHO && !aside(message)) {
        const who = readDoers(message, around(), { knownNames: new Set(input.knownNames ?? []) }), rest = [...(input.covered ?? []), pending.topic];
        if (who) {
          const doers = typeof who === "object" ? who.doers : null;
          // What they only suppose stays in the conversation, and is not put on the record.
          flow.say(doers ? "DETAIL_WHO" : who === "unknown" ? "PAUSE" : "DETAIL_KEPT", doers ? { D: doers.join(", ") } : {});
          const next = continueWithDetail(flow, statement, about, rest, around);
          const answers = doers ? about.candidates.filter((c) => c.doer === "unsaid").map((c) => ({ quote: c.quote, doers })) : [];
          return finish({ intent: "진술", inspection: empty(about), ...next, ...(answers.length ? { action: { type: "detail", turnId: pending.turnId, answers } } : {}) });
        }
      }
      if (DECLINE.test(message) || (short && !aside(message) && (act === "unsure" || act === "deny" || putOff))) {
        flow.say("PAUSE");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic], around);
        return finish({ intent: "진술", inspection: empty(about), ...next, model: "상담 진행 안내" });
      }
      const detail = answersOnly ? readDetail(pending.topic, message, input.referenceDate, tellsOfSomeone(said)) : null;
      if (detail) {
        const { label, ...patch } = detail;
        flow.say(pending.topic === "시점" ? "DETAIL_WHEN" : pending.topic === "장소" ? "DETAIL_WHERE" : "DETAIL_SOURCE", { D: label });
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic], around);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "detail", turnId: pending.turnId, ...patch } });
      }
      // An answer that cannot be put on the record is not thrown away or guessed at, nor filed as a statement when
      // whoever is in it only stands in a clause about something else ("언니가 찍은 영상은 없어요", "준서가 때린 날이요").
      if (answersOnly && !namedIn(said).some((relation) => !inDescribingClause(relation))) {
        flow.say("DETAIL_KEPT");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic], around);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
    }
  }

  // --- A new turn --------------------------------------------------------------
  const analysis = inspect(message), asked = detectIntent(message, input.vectors?.get(message.trim()));
  // 협박 당했어: told, though it is as short as a question.
  const intent = asked === "질문" && tellsOfHarm(analysis) && !/[?？]/.test(message) && !ASKS_ABOUT_IT.test(message) ? "진술" : asked;
  if (DECLINE.test(message)) {
    flow.say("PAUSE");
    return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: ["다른 장면을 이야기할게요", CHIPS.question[0]] });
  }

  // A question or a greeting in the middle of a record leaves what was being asked open.
  const open = pending
    ? { ask: pending, suggestions: pending.type === "detail" ? (DETAIL_CHIPS[pending.topic] ?? []) : CHIPS[pending.type] }
    : null;
  // Someone who may be in danger is told where to turn before anything else.
  const selfSpoken = wishesToDie(message) || namedIn(analysis).every((r) => FIRST_PERSON.has(r.actor));
  if (CRISIS.test(message) && selfSpoken && !/[?？]/.test(message)) {
    flow.add(CRISIS_REPLY);
    return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: [], ...open });
  }
  if (!namedIn(analysis).length && message.length <= 40) {
    if (THANKS.test(message)) {
      const said = await converse(input, message);
      if (said) return converseWith(said, { intent: "진술", inspection: empty(analysis), ...open }, open?.suggestions ?? CHIPS.question);
      flow.say("WELCOME");
      return finish({ intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: CHIPS.question, ...open });
    }
    if (GREETING.test(message) || HELP.test(message)) {
      const said = await converse(input, message);
      if (said) return converseWith(said, { intent: "질문", inspection: empty(analysis), ...open }, open?.suggestions ?? [CHIPS.start[1]]);
      flow.say("GREET");
      return finish({ intent: "질문", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]], ...open });
    }
    if (UPLOAD_INTENT.test(message)) {
      flow.say("ASK_UPLOAD");
      return finish({ intent: "자료 설명", inspection: empty(analysis), model: "상담 진행 안내", action: { type: "attach" }, suggestions: [] });
    }
    if (ANNOUNCE.test(message)) {
      flow.say("INVITE");
      return finish({ intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]] });
    }
  }

  const documents = contextDocuments(input);
  if (intent === "질문" || /[?？]/.test(message)) {
    if (isLegalQuestion(message)) {
      const checked = await legalAnswer(message, [message, ...documents.map((d) => d.text)].join("\n").slice(0, 20000));
      flow.add(checked.answer);
      return finish({ intent: "질문", inspection: empty(analysis), model: checked.model, suggestions: CHIPS.question, ...open });
    }
    const reply = answerQuestion(message, documents, { referenceDate: input.referenceDate, records: input.records });
    // How things work, where to get help, what a term means: the language model answers from its knowledge
    // passages. What the user has recorded is answered from the record, and a question that asks about the
    // record ("제가 말한 금액이 얼마였나요?") is never answered from general knowledge.
    const found = reply.method !== "no-evidence";
    const said = await converse(input, message);
    // "다온 얼굴만 봐도 손이 떨려요" taken for a question: a feeling that asks nothing is felt with, not answered.
    if (guided && FEELING.test(message) && !/[?？]/.test(message) && !found && said?.mode !== "grounded" && !namedIn(analysis).length) {
      if (said && FELT.test(said.hint ?? "")) return converseWith(said, { intent: "진술", inspection: empty(analysis), ...open }, open?.suggestions ?? [CHIPS.start[1]]);
      flow.say("EMPATHY");
      return finish({ intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]], ...open });
    }
    // "공황이 오면 어떻게 해요?": what to do with a feeling is neither a task to refuse nor a legal question the model
    // reads it as.
    if (FEELING.test(message) && ASKS_WHAT_TO_DO.test(message) && !found && said?.mode !== "grounded" && !FELT.test(said?.hint ?? "")) {
      flow.add(COPING_REPLY);
      return finish({ intent: "질문", inspection: empty(analysis), model: "상담 진행 안내", suggestions: open?.suggestions ?? [CHIPS.start[1]], ...open });
    }
    if (said && (said.mode === "grounded" || said.fixed === "tool") && !(found && RECORD_CUE.test(message)))
      return converseWith(said, { intent: "질문", inspection: empty(analysis), ...open }, open?.suggestions ?? CHIPS.question);
    if (!found && said) return converseWith(said, { intent: "질문", inspection: empty(analysis), ...open }, open?.suggestions ?? CHIPS.question);
    flow.add(reply.answer);
    // A question carries no new facts to file.
    return finish({ intent: "질문", inspection: empty(analysis), evidenceQuotes: reply.evidenceQuotes, model: reply.model, suggestions: CHIPS.question, ...open });
  }

  const opening = () => {
    if (intent === "정정") flow.say("THANKS_CORRECTION");
    else if (intent === "자료 설명") flow.say("THANKS_MATERIAL");
    else if (!input.history?.length) flow.say("ACK");
  };

  if (guided && worthRecording(analysis, message, intent, pending?.type === "detail")) {
    opening();
    const target = recordable(analysis)[0];
    flow.say(reflectAct(analysis, target.id), { Q: coreOf(target.quote) });
    flow.say("ASK_RECORD");
    return finish({ intent, inspection: analysis, suggestions: CHIPS.record, ask: { type: "record", turnId: input.turnId!, text: message } });
  }

  // Nothing to file from this turn.
  if (guided) {
    // A description of material with nothing to file: ask for the file itself.
    if (intent === "자료 설명") {
      flow.say("THANKS_MATERIAL");
      const about = pending && pending.type !== "record" ? pending.turnId : undefined;
      flow.say(about ? "ASK_ATTACH" : "ASK_UPLOAD");
      return finish({ intent, inspection: empty(analysis), action: { type: "attach", turnId: about }, suggestions: [], ...open });
    }
    // A feeling is acknowledged before anything is asked for. The language model answers it only when it read the
    // message as a feeling too: "숨이 턱 막혀요" read as a statement would be thanked for, not felt with.
    if (FEELING.test(message)) {
      const said = await converse(input, message);
      if (said && FELT.test(said.hint ?? "")) return converseWith(said, { intent, inspection: empty(analysis), ...open }, open?.suggestions ?? [CHIPS.start[1]]);
      flow.say("EMPATHY");
      return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: [CHIPS.start[1]], ...open });
    }
    // An answer the assistant could not read leaves its question open and says so.
    if (open && pending!.type !== "detail" && message.length <= 40) {
      flow.say("CLARIFY");
      return finish({ intent, inspection: empty(analysis), ...open });
    }
    // Otherwise it is conversation: the language model replies, and failing that the chat asks for a sentence it can file.
    const said = await converse(input, message);
    if (said) return converseWith(said, { intent, inspection: empty(analysis) }, [CHIPS.start[1]]);
    flow.say("NO_CANDIDATE");
    return finish({ intent, inspection: empty(analysis), suggestions: [CHIPS.start[1]] });
  }
  // Without a record to build, reflect what was said and ask about what is missing.
  opening();
  const main = analysis.candidates.find((c) => analysis.relations?.some((r) => r.candidateId === c.id));
  if (main) flow.say(reflectAct(analysis, main.id), { Q: coreOf(main.quote) });
  const topic = followUpOptions(analysis, input.covered ?? [], message).find((t) => t in TOPIC_ACTS);
  if (topic) flow.say(TOPIC_ACTS[topic]);
  else if (!analysis.candidates.length) flow.say("NO_CANDIDATE");
  else flow.say("NO_MORE");
  return finish({
    intent, inspection: analysis, topic: topic ?? "",
    suggestions: topic ? [...(DETAIL_CHIPS[topic] ?? []), CHIPS.question[0]].slice(0, 3) : CHIPS.question,
  });
}

/**
 * The assistant's turn after a file was attached in the chat. With a target
 * statement the file is linked to its record and the conversation moves on to
 * the next open detail; without one the file is only stored.
 */
export function attachmentTurn(input: {
  fileName: string;
  referenceDate: string;
  /** The statement the file was attached to, if any. */
  statement?: { turnId: string; text: string } | null;
  /** How the file's text compared with the statement; null when nothing matched. */
  outcome?: { status: SupportStatus; quote: string; notes: string[] } | null;
  /** The file has no text yet (a recording not transcribed, an unreadable scan), so nothing was compared. */
  unread?: boolean;
  covered?: Iterable<string>;
  knownNames?: Iterable<string>;
  /** Vectors of the statement's sentences from the precise understanding model, when it is loaded. */
  vectors?: SentenceVectors | null;
  whole?: WholeTexts | null;
}): Pick<InterviewReply, "answer" | "suggestions" | "ask" | "topic" | "wording" | "model"> {
  const flow = composer(input.fileName + (input.statement?.turnId ?? ""));
  if (!input.statement) {
    flow.say("STORED_ONLY", { F: input.fileName });
    return { answer: flow.text(), suggestions: [], wording: flow.wording, model: INTERVIEW_MODEL };
  }
  const { outcome } = input;
  flow.say(input.unread ? "ATTACHED_UNREAD" : !outcome ? "ATTACHED_PLAIN" : outcome.status === "conflict" ? "ATTACHED_CONFLICT" : "ATTACHED_MATCH", { F: input.fileName });
  if (outcome && !input.unread) flow.add(`\n‘${coreOf(outcome.quote)}’${outcome.notes.length ? " · " + outcome.notes.join(" · ") : ""}\n`);
  const about = inspectText(input.statement.text, { referenceDate: input.referenceDate, knownNames: input.knownNames, vectors: input.vectors, whole: input.whole });
  const next = continueWithDetail(flow, input.statement, about, input.covered ?? [], () => othersIn(about));
  return { answer: flow.text(), ...next, wording: flow.wording, model: INTERVIEW_MODEL };
}

/**
 * Rebuild structured input from the serialised context the review screen shows
 * the user before anything is sent to a server.
 */
export function parseInterviewContext(context: string) {
  const covered: string[] = [];
  const history: InterviewHistory[] = [];
  const confirmed: string[] = [];
  let source: { name: string; text: string } | null = null;
  for (const block of context.split(/\n\n+/)) {
    const header = /^(?:이미 물어본 항목|다시 묻지 않을 항목): (.*)$/.exec(block.trim());
    if (header) {
      covered.push(...header[1].split(", ").filter((t) => t && t !== "없음"));
    } else if (block.startsWith("이 장면에서 확인한 원문: ")) {
      confirmed.push(block.slice("이 장면에서 확인한 원문: ".length));
    } else if (block.startsWith("참고 자료 발췌\n")) {
      source = { name: "참고 자료", text: block.slice("참고 자료 발췌\n".length) };
    } else if (block.startsWith("사용자: ")) {
      const [user, ...rest] = block.split("\n도우미 초안: ");
      history.push({ text: user.slice("사용자: ".length), reply: rest.join("\n도우미 초안: ") || undefined });
    }
  }
  return { covered, history, confirmed, source };
}
