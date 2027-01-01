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
import { corroborate, type Material, type SupportStatus } from "./corroborate";
import { parseDate } from "./dates";
import { ENGINE_NAME, inspectText } from "./inspect";
import { isLegalQuestion, legalAnswer } from "./legal";
import { FIRST_PERSON, LOCATION_SUFFIX } from "./lexicon";
import { realize, seedFrom, type SlotValues } from "./nn/generator";
import { deniesAct, secondHand } from "./relations";
import type { Act } from "./nn/utterances";

export const INTENTS = ["진술", "정정", "질문", "자료 설명"] as const;
export type Intent = (typeof INTENTS)[number];

/** Questions the assistant may ask about a statement, by topic. */
export const TOPIC_ACTS: Record<string, Act> = {
  시점: "ASK_WHEN",
  장소: "ASK_WHERE",
  "알게 된 경위": "ASK_SOURCE",
  "인물 관계": "ASK_RELATION",
  "이후 변화": "ASK_AFTER",
  "상담 목표": "ASK_GOAL",
};

const DECLINE =
  /^(?:(?:지금은?|오늘은)\s*)?(?:그만(?:할래요?|할게요)?|건너뛰(?:기|고\s*싶어요|어\s*주세요)|쉬고\s*싶어요|말하(?:기\s*싫어요|고\s*싶지\s*않아요)|잘\s*모르겠어요|모르겠어요|(?:정확한\s*날짜는\s*)?기억(?:이)?\s*(?:안\s*나요|나지\s*않아요))[.!\s]*$/;
/**
 * "I want to rest", in so many words. The conversation pauses at once, by rule, and whatever the
 * assistant was asking stays open for when the user comes back.
 */
const REST =
  /^(?:(?:지금은?|오늘은|이제|그럼|저|좀|잠깐|잠시|조금)\s*)*(?:쉬(?:고\s*싶(?:어요?|습니다|네요|다)|겠습니다|었다(?:가)?\s*(?:할게요?|할래요?|하고\s*싶어요?|올게요?)|어도\s*(?:돼요|될까요|되나요|됩니까)|어야겠어요?|자)|쉴게요?|쉴래요?|쉬기|그만(?:요)?|그만\s*(?:할래요?|할게요?|하고\s*싶(?:어요?|습니다|다)|하겠습니다|하자|해요|할까요)|여기까지(?:만)?\s*(?:할게요?|할래요?|하겠습니다|해요|하자)?)[.!~?？\s]*$/;
const REST_REPLY = "네, 잠시 쉬어요. 지금까지 적은 내용은 이 기기에 그대로 저장되어 있어요. 준비되면 ‘이어서 이야기하기’를 눌러 주세요.";
/** "Skip this one": an answer to a question about a detail, not a wish to stop. */
const SKIP = /^(?:몰라요?|모름|몰?겠어요?|패스|스킵|넘어가(?:요|줘요?|주세요|자)?|넘어갈게요?|다음(?:으로)?(?:\s*(?:요|질문))?|기억\s*(?:이\s*)?안\s*(?:나|남)요?|생각\s*(?:이\s*)?안\s*(?:나|남)요?)[.!~\s]*$/;
/**
 * "Show me what I have so far", as a request to the assistant. "서류를 정리해 달라고 했어요" is a
 * statement about someone else and must not match.
 */
const SHOW_RESULT =
  /(?:정리|요약)\s*(?:좀\s*)?(?:해\s*)?(?:줘요?|주세요|줄래요?|주실래요|해\s*봐요?|부탁)|(?:결과|타임라인|요약|보고서|정리본|기록한\s*(?:거|것|내용)|정리한\s*(?:거|것|내용)|지금까지\s*(?:한|적은|쓴|기록한)\s*(?:거|것|내용))(?:은|는|을|를|이|가)?\s*(?:좀\s*)?(?:보여|볼래|볼게|보고\s*싶|보기|확인|어디|어떻게\s*(?:봐|보))|어디(?:서|에서)?\s*(?:봐요?|보나요|봄|볼\s*수|확인)/;
/** The start of a statement that goes on from the last one rather than answering a question about it. */
const CONTINUES =
  /^(?:그리고|그러고|그러다|그런데|근데|그\s*(?:뒤|후|다음)|다음\s*날|이튿날|이번에는?|오늘은|어제는|그저께는|그제는|며칠\s*(?:뒤|후))|(?:^|\s)(?:또|다시|또다시)\s/;
/** "어제가 아니라 그저께였어요": what follows replaces what the record says. */
const TIME_FIX = /(?:아니라|아니고|말고)[,\s]*(.+)$/;
const YES = /^(?:네네?|넵|넹|예|응|웅|어|ㅇㅇ|ㅇㅋ|오케이|ok(?:ay)?|그래요?|그럼요?|좋아요?|좋습니다|맞아요?|물론이죠|당연하죠|부탁해요?|부탁드려요|부탁드립니다|그렇게\s*해\s*(?:요|주세요|줘요?)?|(?:네|예|응)[,\s]*.{0,14}(?:주세요|할게요|해요|줘요?)|(?:기록|연결|남겨|저장)해?\s*(?:주세요|줘요?))[.!~\s]*$/i;
const NO = /^(?:아니요?|아뇨|아니에요|ㄴㄴ|됐어요|괜찮아요|싫어요|안\s*할래요|넘어갈게요|하지\s*마세요|(?:아니요?|아뇨)[,\s]*.{0,16})[.!~\s]*$/;
const HAS_MATERIAL = /있어요|있습니다|있어$|첨부할게|올릴게|보낼게|찾았어/;
const NO_MATERIAL = /없어요|없습니다|없어$|없네요|없는데요?|못\s*찾|지웠|지워\s*버렸|지워졌|삭제했|날아갔|안\s*남/;
const LATER = /나중|다음에|찾아\s*볼게|찾아\s*보고|천천히/;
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
/** Words for how the user feels, as opposed to what happened. */
const FEELING = /힘들|무서|무섭|두렵|두려|불안|우울|괴로|괴롭|슬프|슬퍼|억울|속상|막막|외로|지쳤|지쳐|지친|눈물|화가\s*나|화나|겁나|겁이\s*나|답답|서러|서럽|미치겠/;
/** Signs that the user may be thinking of harming themselves. Answered with fixed wording, never generated. */
const CRISIS = /죽고\s*싶|죽어\s*버리고\s*싶|죽어버리고\s*싶|자살|극단적인?\s*(?:선택|생각)|살고\s*싶지\s*않|살기\s*싫|사라지고\s*싶|목숨을\s*끊|스스로\s*(?:목숨|생을)/;
const CRISIS_REPLY =
  "지금 많이 힘드시군요. 혼자 견디지 않으셔도 돼요. 자살예방 상담전화 109에서 24시간 이야기를 들어 드려요. 지금 위험한 상황이라면 112나 119에 바로 연락해 주세요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
/** A remark made alongside the conversation rather than an answer to what was asked. */
const aside = (message: string) => THANKS.test(message) || GREETING.test(message) || HELP.test(message) || FEELING.test(message) || CRISIS.test(message);
const UPLOAD_INTENT = /(?:자료|파일|캡처|녹음|녹취|사진|문서|영상|문자|카톡)[^.?!]{0,12}(?:올릴게|올릴께|첨부할게|보낼게|올리고\s*싶|올려도|부터\s*올)/;

/** A button under a reply that opens one of the case's result screens. */
export type ReplyLink = { label: string; view: "timeline" | "report" | "evidence" | "review" };

export type Pending =
  | { type: "record"; turnId: string; text: string; datetime?: string; approximate?: boolean }
  | { type: "link"; turnId: string; text: string; evidenceId: string; evidenceName: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "evidence"; turnId: string; text: string }
  | { type: "detail"; topic: string; turnId: string; text: string };

/** What the caller should do to the stored case because of this turn. */
export type TurnAction =
  | { type: "record"; turnId: string; datetime?: string; approximate?: boolean }
  | { type: "link"; turnId: string; evidenceId: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "attach"; turnId?: string }
  | { type: "unrecord"; turnId: string }
  | { type: "text-only"; turnId: string }
  | { type: "pause" }
  | { type: "detail"; turnId: string; datetime?: string; approximate?: boolean; location?: string; basis?: "직접 경험" | "전해 들음" | "자료에서 확인" };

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
  /** Stored material that may back up a statement (not the chat's own text records). */
  materials?: Material[];
  /** Timeline records and what backs each of them, for questions about evidence. */
  records?: RecordStatus[];
  /** How many sentences the assistant offered to file that are still not on the timeline. */
  unrecorded?: number;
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
  /** Result screens the reply points to. */
  links?: ReplyLink[];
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
/** A quick reply the chat shows as a date picker instead of sending as words. */
export const DATE_CHIP = "날짜 고르기";
const DETAIL_CHIPS: Record<string, string[]> = {
  // No example answers for when and where: a tap on one would put a guess on the record.
  // The chat turns DATE_CHIP into a date picker.
  시점: [DATE_CHIP, "정확한 날짜는 기억나지 않아요"],
  장소: ["기억나지 않아요"],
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
const MATERIAL_CUE = /자료|파일|캡처|녹음|녹취|사진|문서|계약서|영수증|내역|스크린샷|영상|문자|카톡|메시지|메일|진단서|기록물/;

/**
 * What a short answer to the assistant's question means. Fixed phrases are read
 * by rule; anything else goes to the trained classifier, which only answers
 * when it is sure, because "yes" files a record.
 */
export function replyAct(message: string): ReplyAct {
  const text = message.trim();
  if (text.length > 40 || /[?？]/.test(text)) return "other";
  if (DECLINE.test(text) || SKIP.test(text)) return "unsure";
  if (YES.test(text)) return "affirm";
  if (NO_MATERIAL.test(text)) return "lack";
  // "아니요, 12일이 아니라 13일이었어요" corrects something; it does not decline.
  if (/^(?:아니요?|아뇨)[,\s]+\S/.test(text) && /아니라|아니고|말고|\d/.test(text)) return "other";
  if (NO.test(text)) return "deny";
  if (LATER.test(text)) return "defer";
  if (HAS_MATERIAL.test(text)) return "have";
  const learned = classifyReply(text);
  return learned.sure ? learned.act : "other";
}

export function detectIntent(message: string): Intent {
  const top = classifyIntent(message)[0]?.label as Intent | undefined;
  // A trailing question mark settles what the classifier may leave open.
  if (/[?？]\s*$/.test(message.trim()) && top !== "질문") return "질문";
  // A correction or a description of material has to say so; otherwise it is a statement.
  if (top === "정정" && !CORRECTION_CUE.test(message)) return "진술";
  if (top === "자료 설명" && !MATERIAL_CUE.test(message)) return "진술";
  return top && (INTENTS as readonly string[]).includes(top) ? top : "진술";
}

/** Topics the scene has not covered yet, in the order they are worth asking. */
export function followUpOptions(analysis: Inspection, covered: Iterable<string>, message: string) {
  const asked = new Set(covered);
  const relations = analysis.relations ?? [];
  if (analysis.candidates.some((c) => c.datetime)) asked.add("시점");
  if (analysis.candidates.some((c) => c.location)) asked.add("장소");
  if (relations.some((r) => r.kind === "family" || r.kind === "work")) asked.add("인물 관계");
  if (/직접\s*(?:봤|보았|들었|겪)|제가\s*(?:봤|보았)|내가\s*(?:봤|보았)/.test(message)) asked.add("알게 된 경위");

  const hearsay = relations.some((r) => r.polarity === "uncertain");
  const people = new Set(relations.flatMap((r) => [r.actor, r.target].filter(Boolean)));
  // What is most useful to learn next depends on what the statement left open.
  const priority = [
    hearsay ? "알게 된 경위" : null,
    "시점",
    "장소",
    "알게 된 경위",
    people.size >= 2 ? "인물 관계" : null,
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
  // Two subjects in one sentence also read as "uncertain"; only second-hand wording is reflected as hearsay.
  const quote = analysis.candidates.find((c) => c.id === candidateId)?.quote ?? "";
  if (polarity === "uncertain") return secondHand(quote) ? "REFLECT_HEARSAY" : "REFLECT";
  // What was simply not done ("월급을 안 줬어요") is the event itself, not someone's denial.
  if (polarity === "denied") return deniesAct(quote, relation?.actor) ? "REFLECT_DENIED" : "REFLECT";
  return polarity === "planned" ? "REFLECT_PLANNED" : "REFLECT";
}

/** The sentences of a statement worth filing: those that say who did what, else the first. */
export function recordable<T extends Pick<Inspection, "candidates" | "relations">>(analysis: T): T["candidates"] {
  const withRelation = analysis.candidates.filter((c) => analysis.relations?.some((r) => r.candidateId === c.id));
  return withRelation.length ? withRelation : analysis.candidates.slice(0, 1);
}

/** A short statement in note form: a subject and a predicate ending in ㅁ ("알바사장이 월급안줌", "걔가 폰 뺏어감"). */
function noteForm(message: string) {
  const text = message.replace(/[.!~ㅠㅜㅋㅎ\s]+$/, "");
  const last = text.charCodeAt(text.length - 1);
  return text.length >= 8 && /[가-힣](?:이|가|은|는|께서)\s*[가-힣]/.test(text) && last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 === 16;
}

function worthRecording(analysis: Inspection, message: string, intent: Intent, afterDetailQuestion: boolean) {
  if (intent === "질문" || !analysis.candidates.length) return false;
  if (analysis.relations?.length) return true;
  if (afterDetailQuestion) return false;
  return message.length >= 15 || analysis.candidates.some((c) => c.datetime) || noteForm(message);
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

/** What a short answer to "when / where / how do you know" puts on the record. */
export function readDetail(topic: string, message: string, referenceDate: string) {
  const text = message.trim();
  if (topic === "시점") {
    const parsed = parseDate(text, referenceDate);
    if (!parsed.datetime) return null;
    return { datetime: parsed.datetime, approximate: parsed.isApproximateTime, label: timeLabel(parsed) };
  }
  if (topic === "장소") {
    const named = LOCATION_SUFFIX.exec(text)?.[1]?.trim();
    const bare = text.replace(/[.!~\s]+$/, "").replace(/(?:에서 있었던 일이에요|에서였어요|에서요?|이었어요|였어요|이에요|예요|이요|요|입니다)$/, "").trim();
    // A short answer is the place itself ("회사 사무실에서요"); a longer one is searched for a place word.
    // A request or a clause ("정리해줘", "회사에서 맞았어") is not itself a place.
    const verbal = /(?:줘요?|주세요|할래요?|할게요?|싶어요?|[했았었]어요?|[했았었]습니다|[했았었]다|해요|합니다|하자|봐요?|볼래요?|알려줘?)$/.test(bare);
    const location = !verbal && bare.length >= 2 && bare.length <= 24 && bare.split(/\s+/).length <= 3 ? bare : (named ?? null);
    return location ? { location, label: location } : null;
  }
  if (topic === "알게 된 경위") {
    const basis =
      /전해|소문|(?:한테|에게|께)\s*들|들었|라고\s*하더|다른\s*사람|(?:말해|얘기해|이야기해|알려)\s*(?:줬|주었|주셨)/.test(text) ? ("전해 들음" as const) :
      /자료|캡처|문자|카톡|녹음|사진|영상|내역|기록에서/.test(text) ? ("자료에서 확인" as const) :
      /직접|제가\s*(?:봤|겪|당)|내가\s*(?:봤|겪|당)|겪었|당했|봤어요|보았/.test(text) ? ("직접 경험" as const) : null;
    return basis ? { basis, label: basis } : null;
  }
  return null;
}

type Flow = ReturnType<typeof composer>;

/** Details that end up on the record itself; the guided flow asks only for these. */
const RECORD_DETAILS = new Set(["시점", "장소", "알게 된 경위"]);

/** After the evidence stage: ask the next open detail of the statement, or wind down. */
function continueWithDetail(flow: Flow, statement: { turnId: string; text: string }, analysis: Inspection, covered: Iterable<string>) {
  const topic = followUpOptions(analysis, covered, statement.text).find((t) => RECORD_DETAILS.has(t));
  if (!topic) {
    flow.say("NO_MORE");
    return { suggestions: CHIPS.question };
  }
  flow.say(TOPIC_ACTS[topic]);
  return {
    topic,
    ask: { type: "detail", topic, turnId: statement.turnId, text: statement.text } as Pending,
    suggestions: DETAIL_CHIPS[topic] ?? [],
  };
}

const SPEAKER = "(?:(?:제가|저는|저도|전|내가|나는|난)\\s*)?";
/** A message that only says how the speaker knows ("제가 직접 겪었어요", "친구한테 들었어요"): an answer, not an event. */
const BARE_BASIS = new RegExp(
  `^${SPEAKER}(?:(?:그건|그거|그\\s*일은|이건)\\s*)?(?:(?:직접|제\\s*눈으로|바로\\s*옆에서)\\s*)?(?:겪었|겪은|봤|보았|목격했)[가-힣]*[.!~\\s]*$` +
    `|^${SPEAKER}(?:[가-힣]{1,8}\\s?[가-힣]{0,4}(?:한테|에게|께)(?:서)?\\s*)?(?:(?:직접|전해)\\s*)?들었[가-힣]*[.!~\\s]*$` +
    `|^자료에서\\s*확인했[가-힣]*[.!~\\s]*$`,
);

/** The time a correction gives ("어제가 아니라 그저께", "12일이 아니라 13일"), read against what the statement said. */
function fixedTime(message: string, statement: string | undefined, referenceDate: string) {
  const fixed = TIME_FIX.exec(message)?.[1];
  if (!fixed) return null;
  const direct = parseDate(fixed, referenceDate);
  if (direct.datetime) return direct;
  // A day alone keeps the month and year of the statement.
  const day = /^(\d{1,2})일/.exec(fixed.trim());
  const original = statement ? parseDate(statement, referenceDate) : null;
  const month = original?.datetime ? /^(\d{4})-(\d{2})-/.exec(original.datetime) : null;
  if (!day || !month) return null;
  const composed = parseDate(`${month[1]}년 ${+month[2]}월 ${day[1]}일`, referenceDate);
  return composed.datetime ? composed : null;
}

const koreanDay = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${+m[1]}년 ${+m[2]}월 ${+m[3]}일` : "";
};

/** What is on the timeline, in order of time and in the user's own words. Nothing unfiled is included. */
export function recordedSummary(records: RecordStatus[], unrecorded = 0) {
  const lines: string[] = [];
  if (!records.length) {
    lines.push("아직 타임라인에 기록한 내용이 없어요. 있었던 일을 한 문장 적고 ‘네, 기록해 주세요’를 누르면 여기에 정리돼요.");
  } else {
    const dated = records.filter((r) => r.datetime).sort((a, b) => a.datetime!.localeCompare(b.datetime!));
    const undated = records.filter((r) => !r.datetime);
    lines.push(`타임라인에 기록한 ${records.length}개를 정리했어요.`);
    dated.slice(0, 8).forEach((r, i) => lines.push(`${i + 1}. ${koreanDay(r.datetime!)} · ‘${coreOf(r.quote)}’`));
    if (dated.length > 8) lines.push(`…외 ${dated.length - 8}개가 더 있어요.`);
    if (undated.length) {
      lines.push("시점을 아직 적지 않은 기록이에요.");
      undated.slice(0, 5).forEach((r) => lines.push(`· ‘${coreOf(r.quote)}’`));
      if (undated.length > 5) lines.push(`…외 ${undated.length - 5}개가 더 있어요.`);
    }
  }
  if (unrecorded > 0) lines.push(`아직 기록 전인 문장 ${unrecorded}개는 넣지 않았어요.`);
  return lines.join("\n");
}

/** What the app's own words mean and what happens to the password: fixed answers, never generated. */
export function appHelp(message: string): { text: string; links?: ReplyLink[] } | null {
  const asks = /뭐|무엇|뭔|무슨|뜻|의미|어떤|어떻게|어떡|어디|되나|됩니까|돼요|되죠|수\s*있|[?？]/.test(message);
  if (!asks || message.length > 60) return null;
  if (/(?:암호|비밀번호|비번|패스워드)/.test(message) && /잊|까먹|분실|잃어|기억\s*(?:이\s*)?안|생각\s*(?:이\s*)?안|모르(?:면|겠)|찾을|재설정|초기화/.test(message))
    return {
      text: "보관함 암호는 어디에도 보내거나 저장하지 않아요. 그래서 암호를 잊으면 되찾을 방법이 없고, 보관함을 다시 열 수 없어요. 암호를 안전한 곳에 적어 두세요. ‘보관 및 보안’에서 암호화 백업을 받아 둘 수 있지만, 백업 파일도 같은 암호로 잠겨 있어요.",
    };
  if (/타임라인/.test(message) && /뭐|무엇|뭔|무슨|뜻|의미|어떤/.test(message))
    return {
      text: "타임라인은 기록한 일을 날짜순으로 모아 보는 화면이에요. 대화에서 ‘네, 기록해 주세요’라고 답한 내용만 들어가요.",
      links: [{ label: "타임라인 보기", view: "timeline" }],
    };
  if (/관계도/.test(message) && /뭐|무엇|뭔|무슨|뜻|의미|어떤/.test(message))
    return {
      text: "관계도는 기록에 나온 사람들과 그 사이에 있었던 일을 선으로 이어 보여 주는 그림이에요.",
      links: [{ label: "자료·관계도 보기", view: "evidence" }],
    };
  return null;
}

export async function interviewTurn(input: InterviewInput): Promise<InterviewReply> {
  const message = input.message.trim();
  if (!message || message.length > 1000) throw new Error("메시지 길이를 확인해 주세요.");
  const guided = Boolean(input.turnId);
  const pending = guided ? (input.pending ?? null) : null;
  const flow = composer(message);
  const empty = (analysis: Inspection): Inspection => ({ ...analysis, candidates: [], relations: [] });
  const inspect = (text: string) => inspectText(text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  const finish = (reply: Omit<InterviewReply, "answer" | "classifier" | "model" | "wording"> & { model?: string }): InterviewReply => ({
    ...reply,
    answer: flow.text(),
    classifier: INTERVIEW_CLASSIFIER,
    model: reply.model ?? INTERVIEW_MODEL,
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
  if (guided && message.length <= 40 && CANCEL_RECORD.test(message) && !inspect(message).relations?.length) {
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

  /** Whatever the assistant was asking stays open across a remark, a request or a rest. */
  const stillOpen = pending
    ? { ask: pending, suggestions: pending.type === "detail" ? (DETAIL_CHIPS[pending.topic] ?? []) : CHIPS[pending.type] }
    : null;

  // --- A wish to rest is met at once, before anything is read into it --------
  if (guided && message.length <= 30 && REST.test(message)) {
    flow.add(REST_REPLY);
    return finish({
      intent: "진술", inspection: empty(inspect(message)), model: "상담 진행 안내", action: { type: "pause" },
      suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
    });
  }

  // --- "Show me what I have": the filed records, and the way to the result screens
  if (guided && message.length <= 40 && SHOW_RESULT.test(message) && !inspect(message).relations?.length) {
    const records = input.records ?? [];
    flow.add(recordedSummary(records, input.unrecorded ?? 0));
    return finish({
      intent: "질문", inspection: empty(inspect(message)), model: "기록 정리(타임라인 기준)",
      links: records.length ? [{ label: "타임라인 보기", view: "timeline" }, { label: "정리·내보내기", view: "report" }] : undefined,
      suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
    });
  }

  // --- A corrected date goes onto the record it corrects ---------------------
  if (guided && message.length <= 60 && !/[?？]/.test(message)) {
    // A filed record is corrected in place; for a statement still being confirmed the time is kept for filing.
    const target = pending && pending.type !== "record" ? pending : !pending && input.lastRecorded ? input.lastRecorded : null;
    const unfiled = pending?.type === "record" ? pending : null;
    const parsed = target || unfiled ? fixedTime(message, (target ?? unfiled)!.text, input.referenceDate) : null;
    if (unfiled && parsed?.datetime && !inspect(message).relations?.length) {
      // Not on the timeline yet: the corrected time is kept with the question and filed with the answer.
      flow.add(`시점을 고쳐 적을게요: ${timeLabel(parsed)}.`);
      flow.say("ASK_RECORD");
      return finish({
        intent: "정정", inspection: empty(inspect(message)), suggestions: CHIPS.record,
        ask: { ...unfiled, datetime: parsed.datetime, approximate: parsed.isApproximateTime },
      });
    }
    if (target && parsed?.datetime && !inspect(message).relations?.length) {
      flow.add("말씀하신 대로 고쳤어요.");
      flow.say("DETAIL_WHEN", { D: timeLabel(parsed) });
      const action: TurnAction = { type: "detail", turnId: target.turnId, datetime: parsed.datetime, approximate: parsed.isApproximateTime };
      // The open question was about the time itself: it is answered, and the next one follows.
      if (pending?.type === "detail" && pending.topic === "시점") {
        const about = inspectText(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames });
        const next = continueWithDetail(flow, { turnId: pending.turnId, text: pending.text }, about, [...(input.covered ?? []), "시점"]);
        return finish({ intent: "정정", inspection: empty(about), ...next, action });
      }
      return finish({ intent: "정정", inspection: empty(inspect(message)), action, suggestions: stillOpen?.suggestions ?? CHIPS.question, ask: stillOpen?.ask });
    }
  }

  // --- A short answer to what the assistant just asked -----------------------
  if (pending && message.length <= 120) {
    const short = message.length <= 40;
    const statement = { turnId: pending.turnId, text: pending.text };
    const about = inspectText(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames });
    const act = replyAct(message);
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
      const corrected = pending.datetime ? { datetime: pending.datetime, approximate: pending.approximate } : {};
      // Look through stored material for something that backs the statement up.
      const matches = recordable(about).flatMap((candidate) =>
        corroborate({ candidate, relation: about.relations?.find((r) => r.candidateId === candidate.id) }, input.materials ?? [], inspect),
      );
      const best = matches.sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score)[0];
      if (best) {
        flow.say(best.status === "conflict" ? "SUGGEST_CONFLICT" : "SUGGEST_LINK", { F: best.evidenceName });
        const notes = [...best.agrees, ...best.differs];
        flow.add(`\n‘${coreOf(best.quote)}’${notes.length ? " · " + notes.join(" · ") : ""}`);
        return finish({
          intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId, ...corrected }, suggestions: CHIPS.link,
          ask: { type: "link", ...statement, evidenceId: best.evidenceId, evidenceName: best.evidenceName, quote: best.quote, status: best.status, notes },
        });
      }
      flow.say("ASK_EVIDENCE");
      return finish({
        intent: "진술", inspection: empty(about), action: { type: "record", turnId: pending.turnId, ...corrected },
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
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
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
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "text-only", turnId: pending.turnId } });
      }
      if (act === "defer" || act === "unsure") {
        flow.say("LATER");
        const next = continueWithDetail(flow, statement, about, input.covered ?? []);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
      flow.say("ASK_ATTACH");
      return finish({
        intent: "자료 설명", inspection: empty(about), action: { type: "attach", turnId: pending.turnId },
        suggestions: ["지금은 없어요", "나중에 할게요"], ask: { type: "evidence", ...statement },
      });
    }
    if (pending.type === "detail" && !/[?？]/.test(message)) {
      // A new statement is not an answer; it starts its own record below. It is one when it tells
      // of something another person did or of another kind of act than the statement being asked
      // about, when it goes on from it ("그리고", "또"), or when it holds no answer at all.
      const said = inspect(message).relations ?? [];
      const known = about.relations ?? [];
      const eventful = said.filter(
        (r) => r.kind !== "other" && !(pending.topic === "알게 된 경위" && (r.kind === "communication" || FIRST_PERSON.has(r.actor))),
      );
      const holdsAnswer = !aside(message) && !!readDetail(pending.topic, message, input.referenceDate);
      const another =
        eventful.some((r) => !known.some((k) => k.kind === r.kind && k.actor === r.actor)) ||
        (eventful.length > 0 && (!holdsAnswer || CONTINUES.test(message)));
      const answersOnly = !another && !aside(message);
      if (DECLINE.test(message) || (short && !aside(message) && ["unsure", "deny", "defer"].includes(act))) {
        flow.say("PAUSE");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next, model: "상담 진행 안내" });
      }
      const detail = answersOnly ? readDetail(pending.topic, message, input.referenceDate) : null;
      if (detail) {
        const { label, ...patch } = detail;
        flow.say(pending.topic === "시점" ? "DETAIL_WHEN" : pending.topic === "장소" ? "DETAIL_WHERE" : "DETAIL_SOURCE", { D: label });
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "detail", turnId: pending.turnId, ...patch } });
      }
      // An answer that cannot be put on the record is not thrown away or guessed at.
      if (answersOnly && !said.length) {
        flow.say("DETAIL_KEPT");
        const next = continueWithDetail(flow, statement, about, [...(input.covered ?? []), pending.topic]);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
    }
  }

  // --- A new turn --------------------------------------------------------------
  const intent = detectIntent(message);
  const analysis = inspect(message);
  if (DECLINE.test(message)) {
    flow.say("PAUSE");
    return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: ["다른 장면을 이야기할게요", CHIPS.question[0]] });
  }

  // A question or a greeting in the middle of a record leaves what was being asked open.
  const open = stillOpen;
  // What the app's own words mean, and what happens to the password, is answered by rule.
  const help = appHelp(message);
  if (help) {
    flow.add(help.text);
    return finish({ intent: "질문", inspection: empty(analysis), model: "앱 안내", links: help.links, suggestions: open?.suggestions ?? CHIPS.question, ask: open?.ask });
  }
  // Someone who may be in danger is told where to turn before anything else.
  const selfSpoken = !analysis.relations?.length || analysis.relations.every((r) => FIRST_PERSON.has(r.actor));
  if (CRISIS.test(message) && selfSpoken && !/[?？]/.test(message)) {
    flow.add(CRISIS_REPLY);
    return finish({ intent, inspection: empty(analysis), model: "상담 진행 안내", suggestions: [], ...open });
  }
  // With no question open, how the speaker knows goes onto the record just filed instead of becoming a record itself.
  const how = !pending && BARE_BASIS.test(message) ? readDetail("알게 된 경위", message, input.referenceDate) : null;
  if (how?.basis) {
    if (input.lastRecorded) {
      flow.add(`‘${coreOf(input.lastRecorded.text)}’ 기록에 어떻게 알게 되셨는지 적어 두었어요: ${how.label}.`);
      return finish({
        intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [],
        action: { type: "detail", turnId: input.lastRecorded.turnId, basis: how.basis },
      });
    }
    flow.add("어떤 일이 있었는지 이어서 적어 주시면 기록으로 남길 수 있어요.");
    return finish({ intent: "진술", inspection: empty(analysis), model: "상담 진행 안내", suggestions: [] });
  }
  if (!analysis.relations?.length && message.length <= 40) {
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
    // One sentence about what two people did cannot say who did what to whom.
    const blurred = analysis.relations?.some((r) => r.candidateId === target.id && r.polarity === "uncertain" && !r.target && !secondHand(target.quote));
    if (blurred) flow.add("한 문장에 두 사람의 일이 함께 있어요. 한 가지씩 나눠 적으면 누가 무엇을 했는지 더 정확히 남길 수 있어요.");
    const more = recordable(analysis).length - 1;
    if (more > 0) flow.add(`이 메시지에서 기록할 수 있는 문장은 모두 ${more + 1}개예요.`);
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
    // A feeling is acknowledged before anything is asked for.
    if (FEELING.test(message)) {
      const said = await converse(input, message);
      if (said) return converseWith(said, { intent, inspection: empty(analysis), ...open }, open?.suggestions ?? [CHIPS.start[1]]);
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
}): Pick<InterviewReply, "answer" | "suggestions" | "ask" | "topic" | "wording" | "model"> {
  const flow = composer(input.fileName + (input.statement?.turnId ?? ""));
  if (!input.statement) {
    flow.say("STORED_ONLY", { F: input.fileName });
    return { answer: flow.text(), suggestions: [], wording: flow.wording, model: INTERVIEW_MODEL };
  }
  const { outcome } = input;
  flow.say(input.unread ? "ATTACHED_UNREAD" : !outcome ? "ATTACHED_PLAIN" : outcome.status === "conflict" ? "ATTACHED_CONFLICT" : "ATTACHED_MATCH", { F: input.fileName });
  if (outcome && !input.unread) flow.add(`\n‘${coreOf(outcome.quote)}’${outcome.notes.length ? " · " + outcome.notes.join(" · ") : ""}\n`);
  const about = inspectText(input.statement.text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  const next = continueWithDetail(flow, input.statement, about, input.covered ?? []);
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
