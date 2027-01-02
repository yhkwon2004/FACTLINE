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
import { answerQuestion, coreOf, particle, type AnswerDocument, type EvidenceQuote, type RecordStatus } from "./answer";
import type { ChatReply } from "./llm/chat";
import { classifyIntent, classifyReply, type ReplyAct } from "./classifiers";
import { corroborate, type Material, type SupportStatus } from "./corroborate";
import { calendarDay, clockTime, DAY_WORD, halfOpen, hourText, keepingHour, parseDate, timeLabel, withHour } from "./dates";
import { answerProper, HAS_ONE, leavesOpen, notFirsthand, readDetail, sceneOf, seenByOther, setsRight, SKIP, sourceOf, turnedDownFor, type Scene } from "./details";
import { finalOf } from "./hangul";
import { heldOf, holding, takesPlace, type Held } from "./held";
import { ENGINE_NAME, inspectText } from "./inspect";
import { isLegalQuestion, legalAnswer } from "./legal";
import { FIRST_PERSON } from "./lexicon";
import { realize, seedFrom, type SlotValues } from "./nn/generator";
import { deniesAct, secondHand } from "./relations";
import { asksWhatCounts, cannotAttach, describesMaterial, hasPaper, keptAsText, materialReply, mayHave, notYet, offerReply, takesAway } from "./replies";
import { withoutQuotedQuestions } from "./text";
import { CARRIES_ON, happened, ofScene, ownBlow, pleadsFor, recordable, remark, speaksOf, tells, tellsAct, tellsWho, toldInPast, wentThrough } from "./told";
import type { Act } from "./nn/utterances";
import { HOUR_ALONE, leftToAsk, roughly, togetherWhen, toldWhen, TURNED_DOWN, WITHIN_DAY } from "./when";

export { readDetail, recordable };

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
  /^(?:(?:지금은?|오늘은|이제|그럼|저|좀|잠깐|잠시|조금)\s*)*(?:쉬(?:고\s*싶(?:어요?|습니다|네요|다)|겠습니다|었다(?:가)?\s*(?:할게요?|할래요?|하고\s*싶어요?|올게요?)|어도\s*(?:돼요|될까요|되나요|됩니까)|어야겠어요?|자)|쉴게요?|쉴래요?|쉬기|그만(?:요)?|그만\s*(?:할래요?|할게요?|하고\s*싶(?:어요?|습니다|다)|하겠습니다|하자|해요|할까요)|이만\s*(?:할게요?|할래요?|하겠습니다|쉴게요?|갈게요?|가\s*볼게요?|줄일게요?|줄이겠습니다)|여기까지(?:만)?\s*(?:할게요?|할래요?|하겠습니다|해요|하자)?)[.!~?？\s]*$/;
const REST_REPLY = "네, 잠시 쉬어요. 지금까지 적은 내용은 이 기기에 그대로 저장되어 있어요. 준비되면 ‘이어서 이야기하기’를 눌러 주세요.";
/**
 * "Show me what I have so far", as a request to the assistant. "서류를 정리해 달라고 했어요" is a
 * statement about someone else and must not match.
 */
const SO_FAR = "(?:지금까지|여태(?:까지)?|그동안|이제까지)";
const RESULT_NOUN =
  `(?:결과|타임라인|요약|보고서|정리본|정리|기록|이거|이것|그거|${SO_FAR}(?:의)?\\s*(?:일|내용|기록|것|거|이야기|얘기)` +
  `|(?:${SO_FAR}\\s*)?(?:(?:제가|내가)\\s*)?(?:적은|쓴|기록한|정리한|말한|한|남긴)\\s*(?:거|것|내용|기록|일|이야기|얘기))`;
const SHOW_VERB =
  "(?:보여\\s*(?:줘요?|주세요|줄래요?|주실래요|주시겠어요|주십시오)" +
  "|(?:정리|요약)\\s*(?:좀\\s*)?(?:해\\s*)?(?:줘요?|주세요|줄래요?|주실래요|주십시오|봐요?|부탁(?:해요?|드려요|드립니다|합니다)?))";
/** "확인할게요" and "한번 볼게요" ask for the result only when they name it: on their own they put an answer off. */
const LOOK_VERB = "(?:볼래요?|볼게요?|보고\\s*싶(?:어요?|습니다)|보기|확인(?:할래요?|할게요?|하고\\s*싶(?:어요?|습니다)|해\\s*(?:줘요?|주세요))?)";
const WHERE_VERB =
  "(?:어디(?:서|에서|에)?|어떻게)\\s*(?:봐요?|보나요|보죠|봄|볼\\s*수\\s*있(?:어요|나요|죠|습니까)|확인(?:해요?|하나요|하죠|함|할\\s*수\\s*있(?:어요|나요|죠|습니까)))";
/**
 * "결과 보여줘", "지금까지의 일을 정리해 주세요", "타임라인은 어디서 봐요?". The request is the
 * whole message: a statement that merely holds such words ("검사 결과를 보여주지 않았어요") is not one.
 */
const SHOW_RESULT = new RegExp(
  `^(?:(?:그럼|그러면|이제|지금|여기서)\\s*)*(?:${SO_FAR}\\s*)?(?:(?:${RESULT_NOUN}(?:은|는|을|를|이|가|만|도)?\\s*)?(?:(?:좀|한번|한\\s*번|다시)\\s*)*(?:${SHOW_VERB}|${WHERE_VERB})` +
    `|${RESULT_NOUN}(?:은|는|을|를|이|가|만|도)?\\s*(?:(?:좀|한번|한\\s*번|다시)\\s*)*${LOOK_VERB})[.!~?？\\s]*$`,
);
/** The start of a statement that goes on from the last one rather than answering a question about it. */
const CONTINUES = new RegExp(
  `^(?:${CARRIES_ON}|다음\\s*날|이튿날|이번에는?|오늘은|어제는|그저께는|그제는|며칠\\s*(?:뒤|후))|(?:^|\\s)(?:또|다시|또다시)\\s|(?:(?:[일날때년달주월해번전봄밤]|여름|가을|겨울|주말|방학|아침|점심|저녁|새벽)에|에서|어제|오늘|그저께|그제|작년)도\\s`,
);
/** "어제 알게 됐어요": when one found out, which is not when it happened unless finding out is what was told. */
const FOUND_OUT = /알(?:게\s*(?:됐|되었)|았)|(?:발견|확인)\s*(?:했|하였)/;
/**
 * A place or a time with nothing told after it ("제가 일하는 편의점에서요", "어제 퇴근할 때요"), or
 * a word for the act already asked about ("그때 그랬어요"): an answer, whatever its modifiers tell.
 * "박지훈이 때렸단 말이에요" and "그건 김민수가 한 일이에요" end the same way and are not.
 */
const ANSWER_FORM =
  /(?:(?:에서|(?<![거건게이])에|때|쯤|경|무렵|즈음|부터|사이|동안|근처|앞|뒤|옆|안|밖|쪽|날|요일|\d\s*(?:일|주일?|달|개월|월|년|시|분)|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)\s*(?:시|달|주)|(?:지난|저번|이번|다음)\s*(?:주|달)|지난해|재작년|작년|올해|아침|점심|저녁|밤|새벽|낮|오전|오후)(?:이?요|이?에요|예요|였어요|이었어요|입니다|였습니다|이었습니다)?|그랬(?:어요?|습니다|죠|네요|거든요))[.!~\s]*$/;
const CLOCK_WORD =
  "(?:\\s*(?:아침|점심|저녁|밤|새벽|낮|오전|오후))?(?:\\s*(?:\\d{1,2}|열\\s*한|열\\s*두|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*시(?:\\s*\\d{1,2}\\s*분|\\s*반)?)?";
const NO_WORD = "(?:아니요?|아뇨|아니에요)[,.!\\s]+";
/** "아니요, 학교였어요": what follows is set against what the record says. */
const SAYS_NO = new RegExp("^" + NO_WORD);
/** Words a correction is begun with ("아, 사실은 …", "죄송해요, …", "다시 생각해 보니 …"). */
const FIX_LEAD =
  "(?:아|앗|참|음|어|네|예|근데|그런데|사실은?|실은|정확히는|맞다|아\\s*맞다|죄송해요|죄송합니다|죄송한데|미안해요|미안한데|잠깐만요?|(?:다시\\s*)?생각해\\s*보니까?)[,.!\\s]+";
/** How a corrected day is closed: "…였어요", "…이에요", "…였던 것 같아요", "…에 그랬어요", "…이 맞아요", "…였던 걸로 기억해요", "…로 고쳐 주세요". */
const FIX_END =
  "(?:이?었(?:어요?|습니다|다|네요)|였(?:어요?|습니다|다|네요)|이에요|예요|입니다|이?요|이야|야|이?네요" +
  "|(?:이?었던|였던|인|일)\\s*(?:것|거)\\s*같(?:아요|습니다|네요)|에\\s*(?:그랬|있었던\\s*일이|일어났)(?:어요|습니다|네요|에요)|(?:이|가)\\s*맞(?:아요|습니다|네요)" +
  "|(?:(?:이?었던|였던|인)\\s*(?:걸로|것으로|거로)|(?:으)?로)\\s*(?:기억(?:해요|합니다|나요|하고\\s*있어요)|알고\\s*있(?:어요|습니다)|(?:고쳐|바꿔|수정해|정정해|변경해|다시\\s*적어)\\s*(?:주세요|줘요?|주실래요|주십시오)))?";
/** "12일이 아니라", "어제가 아니고", "그날 말고", "12일이 아니에요.": the day a correction takes back. */
const NOT_THAT =
  `(?:(${DAY_WORD})(?:이|가|은|는)?\\s*(?:아니라|아니고|말고|아니(?:에요|예요|야|었어요)|아닙니다)|(?:그게|그건|그거|그날|그\\s*날|그때|그\\s*때)(?:이|가|은|는)?\\s*(?:아니라|아니고|말고))[,.!\\s]*`;
/** "날짜가 틀렸어요", "잘못 적었어요": that the day is wrong, without saying which day it is. */
const DAY_WRONG =
  "(?:(?:(?:기록(?:한|된)?\\s*)?(?:날짜|시점|날)(?:이|가|는|은|를|을)?\\s*)?(?:(?:좀|제가)\\s*)*(?:틀렸|틀리|잘못\\s*(?:됐|되었|적었|적혔|썼|말했|말씀드렸)|헷갈렸|착각했)[가-힣]*[,.!\\s]+(?:(?:맞는\\s*)?날짜(?:는|가)\\s*)?|(?:맞는\\s*)?날짜(?:는|를|가)\\s*)";
/** "날짜가 틀렸어요", "장소 좀 고쳐 주세요": what is wrong, without saying yet what is right. */
const TO_FIX = new RegExp(
  `^(?:${NO_WORD}|${FIX_LEAD})*(?:기록(?:한|된)?\\s*)?(날짜|시점|시간|시각|장소|위치)(?:이|가|는|은|를|을)?\\s*(?:좀\\s*)?(?:틀렸|틀려|잘못\\s*(?:됐|되었|적었|적혔|썼)|(?:고치|바꾸|수정하)고\\s*싶|(?:고쳐|바꿔|수정해|정정해|변경해)\\s*(?:주|줘)|(?:고칠|바꿀|수정할)(?:게|래))[가-힣]*[.!~\\s]*$`,
);
const TIME_FIX = new RegExp(
  `^(?:${NO_WORD}|${FIX_LEAD})*(?:${NOT_THAT}|${DAY_WRONG}|(?<=${NO_WORD}))(${DAY_WORD}${CLOCK_WORD})\\s*(?:쯤|경|즈음)?\\s*${FIX_END}[.!~\\s]*$`,
);
/**
 * A message that sets a day right in some other wording ("12일이 아니라 다음 날이었어요"): it is asked again, never
 * taken for a new statement. The day comes right after the one taken back and closes the sentence; "그건 아니고
 * 어제 다시 전화가 왔어요" goes on to tell what happened that day.
 */
const FIX_SHAPE = new RegExp(
  `(?:^|[\\s,.])${NOT_THAT}[^.!?]{0,8}(?:${DAY_WORD}|(?:그\\s*)?(?:다음|전)\\s*날)${CLOCK_WORD}\\s*(?:쯤|경|즈음|사이|무렵)?\\s*(?:(?:이?었|였)[가-힣]*|이에요|예요|입니다|이?요|(?:인|일)\\s*(?:것|거|듯|지도)[가-힣\\s]{0,10})[.!~\\s]*$`,
);
/** A yes taken back in the same breath ("네 기록하지 말아 주세요", "네, 근데 그건 빼 주세요") is not consent. */
const TAKES_BACK = /말아|말고|하지\s*마|안\s*(?:해|할|남|적|올)|않|빼\s*(?:주|줘)|지워|삭제|취소|싫|그만/;
/** Words of a put-off. They only keep the classifier from making consent of the message; {@link putsOff} reads one. */
const NOT_NOW = /나중|다음에|이따|기다려|잠깐|잠시|아직|천천히|생각해\s*보/;
/** What may stand before the answer proper: "네", "아니요", "글쎄요", "일단", "지금은". */
const ANSWER_LEAD =
  "(?:(?:네네?|넵|넹|예|응|웅|아니요?|아뇨|글쎄요?|음+|그럼|그러면|그냥|일단은?|우선은?|지금은?|오늘은|이건|그건|이거|죄송해요|죄송한데요?|미안해요|미안한데|괜찮아요|그래요?|좋아요|알겠어요|알겠습니다|근데|그런데)[,.!~\\s]*)*";
const LATER_WORD =
  "(?:나중에?|다음(?:에|번에?)|이따(?:가)?|있다가|잠깐만?|잠시만?|잠시\\s*(?:후|뒤)에?|(?:좀|조금)(?:만|\\s*(?:있다가?|이따가?|뒤에|후에|더))|아직(?:은|도)?|천천히)";
/** When the speaker means to get to it. "저녁에요" alone may say when something happened, so these need the close of a put-off. */
const AHEAD_WORD =
  "(?:(?:오늘\\s*)?(?:밤|저녁)에|(?:내일|모레|주말|다음\\s*주)(?:에|까지)?|퇴근(?:하고|해서|하면|\\s*후에)|집에\\s*(?:가서|가면|도착하면)|(?:준비|정리)(?:가)?\\s*되면|시간\\s*(?:될|날|나는|있을)\\s*때)";
/** "나중에요", "잠깐만요", "아직요", "지금은 안 돼요": the put-off is the whole message. */
const LATER_ALONE = new RegExp(
  `^${ANSWER_LEAD}(?:(?:${LATER_WORD}\\s*)+(?:(?:다시\\s*)?(?:해요|하죠|하자|합시다|할래요?)|요|이요|만요|은요|는요|이에요|예요)?|지금은?\\s*(?:좀\\s*)?(?:말고요?|아니(?:에요|요|고요)|안\\s*(?:돼요|할래요|할게요|해요)|어려워요|바빠요|못\\s*해요)|보류(?:요|할게요|해\\s*(?:주세요|줘요?|둘게요))?)$`,
);
/** "아직 안 찾아봤어요", "아직 준비가 안 됐어요": not done yet, said of what was asked for and not of what someone owes. */
const NOT_DONE = new RegExp(
  `^${ANSWER_LEAD}아직(?:은|도)?\\s*(?:(?:자료|파일|사진|캡처|문자|녹음|증거|준비|정리|확인|결정|생각|마음)(?:을|를|이|가|은|는|도)?\\s*)?` +
    "(?:(?:안|못|덜)\\s*(?:찾아?\\s*(?:봤|보았)|했|됐|되었|정했|골랐|끝났|올렸|보냈|뽑았|해요|돼요)|(?:정하|결정하|준비하|찾아보)지\\s*(?:못|않)|모르겠|아니(?:에요|예요|야)|멀었|준비\\s*중|찾는\\s*중)[가-힣]*$",
);
/** "지금 찾고 있어요", "생각 중이에요". */
const AT_IT = new RegExp(`^${ANSWER_LEAD}(?:아직\\s*)?(?:(?:자료|파일|사진|캡처|문자|녹음|증거)(?:을|를|은|는|도)?\\s*)?(?:(?:찾|알아보|생각하|고민하|확인하|준비하|정리하)고\\s*있(?:어요?|습니다)|(?:찾는|알아보는|생각|고민|확인|준비|정리)\\s*중(?:이에요|입니다|이요|이야)?)$`);
/** What the speaker is still going to do, or asks for: "올릴게요", "해 볼게요", "하겠습니다", "찾아보려고요", "기다려 주세요". */
function willDo(text: string) {
  const will = /([가-힣])\s*[게께]요?$/.exec(text);
  return (!!will && finalOf(will[1]) === "ㄹ") || /(?:겠습니다|겠어요|려고요?|려구요?)$/.test(text);
}
/** "넘어갈게요", "안 할게요" pass on what was asked. Said of now ("오늘은 안 할게요", "일단 넘어갈게요") it is put off, not turned down. */
const PASSES = new RegExp(`^${ANSWER_LEAD}(?:(?:이번|당분간|다음)(?:은|엔|에는|으로)?\\s*)?(?:그냥\\s*)?(?:넘어갈|건너뛸|안\\s*(?:할|남길|적을|쓸|올릴|말할))\\s*(?:게요?|래요?)$`);
/** Is the whole message "not now" ("나중에 할게요", "퇴근하고 올릴게요", "아직 못 찾아봤어요")? A statement that holds such a word is not. */
function putsOff(message: string) {
  const text = message.replace(/[.!~…ㅠㅜㅋㅎ\s]+$/, "");
  if (LATER_ALONE.test(text) || NOT_DONE.test(text) || AT_IT.test(text)) return true;
  if (PASSES.test(text)) return /지금|오늘|일단|우선|이번|당분간|다음/.test(text);
  const will = willDo(text);
  if (will && /(?:찾아|알아|생각|고민|확인|살펴|검토|정리|준비|물어|한번|더|놔|미)[가-힣\s]{0,10}$/.test(text.slice(-18))) return true;
  const asks = will || /(?:주세요|줘요?|주실래요|주십시오|싶어요?|(?:해|올려|적어|보내|말해)도\s*(?:돼요|되죠)|(?:할|올릴|보낼|적을|말할)\s*(?:거(?:예요|에요)|래요?))$/.test(text);
  return asks && new RegExp(`(?:^|\\s)(?:${LATER_WORD}|${AHEAD_WORD})(?=[\\s,]|$)`).test(text);
}
const NO = /^(?:아니요?|아뇨|아니에요|ㄴㄴ|됐어요|괜찮아요|싫어요|안\s*할래요|넘어갈게요|하지\s*마세요|(?:아니요?|아뇨)[,\s]*.{0,16})[.!~\s]*$/;
/** "잘못 적었어요", "그게 아니에요", "다시 쓸게요": the statement on offer is not what the speaker means to say. */
const MISTOLD = new RegExp(
  "^(?:(?:아|앗|어|음+|아니요?|아뇨|죄송해요|죄송합니다|미안해요|잠깐만요?|잠시만요?)[,.!~\\s]+)*" +
    "(?:(?:제가\\s*)?(?:(?:내용|문장|이름|사람|글|말|기록)(?:이|을|를|은|는)?\\s*)?(?:(?:좀|조금|완전히?|다)\\s*)?(?:잘못\\s*(?:적었|적혔|썼|말했|말씀드렸|쳤|됐|되었)|틀렸|틀려|달라요|다릅니다|다르네요|다른데요?|헷갈렸|착각했)[가-힣]*" +
    "|(?:그게|이게|그건|이건|그거|이거|그런\\s*(?:게|뜻이|말이))\\s*(?:아니(?:에요|예요|야|라고요?|고요?|었어요)?|아닌데요?|아닙니다|아녜요|아님)|아닌데요?" +
    "|(?!.*(?:사건|화면|글자|비밀번호|질문|이야기))[^.!?]{1,30}(?:으로|로)\\s*(?:고쳐|수정해|정정해|변경해|바꿔)\\s*(?:주세요|주실래요|주십시오|줘요?)" +
    "|(?:다시|새로|고쳐서?)\\s*(?:(?:쓸|적을|말할|말씀드릴|보낼)게요?|(?:적|쓰|말하)고\\s*싶(?:어요?|습니다))|(?:고칠|수정할|바꿀)(?:게요?|래요?)|(?:고쳐|수정해|바꿔)\\s*(?:주세요|줘요?)|(?:고치|수정하|바꾸)고\\s*싶(?:어요?|습니다))" +
    "(?:[,.!~\\s]*(?:(?:다시|새로)\\s*(?:쓸|적을|말할)게요?|(?:지워|빼|취소해)\\s*(?:주세요|줘요?)))?[.!~…\\s]*$",
);
/** "김민수가 아니라 박지훈이에요", "때린 게 아니라 민 거예요": one part of the sentence set right, without the sentence. */
const NOT_BUT =
  /^(?:(?:아니요?|아뇨|아)[,.!\s]+)*(\S{1,12}?(?:\s\S{1,12}?)?)(?:이|가|은|는|을|를)?\s*(?:아니라|아니고|말고)[,\s]+\S{1,14}?(?:\s\S{1,10}?)?(?:이에요|예요|이었어요|였어요|입니다|이요|요|임)[.!~…\s]*$/;
/** "응 근데 이름은 빼 줘": agrees to the statement without a part of it. */
const LEAVE_OUT =
  /(?:이름|실명|성함|날짜|시간|장소|번호|금액|액수|주소|학교|회사|가게|욕|말|부분|앞|뒤)(?:은|는|을|를|만|이름은|이름을)?\s*(?:좀\s*)?(?:빼|지우|지워|가려|가리|숨겨|없이|안\s*나오게|익명)/;
/** "네?", "왜요?", "무슨 말이에요?": what is being asked, or why, is not clear. */
const WHY =
  /^(?:(?:네|예|응|어)[?？]+|(?:(?:근데|그런데|그게|그걸|이걸|그건)\s*)?(?:왜(?:요|죠)?|왜\s*(?:물어(?:요|봐요?|보세요|보시는\s*거예요)|필요(?:해요?|한데요?|하죠)|(?:기록|저장)(?:해요?|하는데요?|해야\s*(?:해요?|돼요?|하나요))|남겨요?|그래요?)|뭐(?:요|라고요?|라구요?|가요?)|무슨\s*(?:말|뜻|소리|얘기|이야기)(?:이에요|예요|인가요|이죠|인지|이야|씀이세요)?(?:\s*모르겠어요?)?|(?:질문|말)(?:이|을)?\s*(?:무슨\s*뜻(?:이에요|인가요)|이해가\s*안\s*(?:돼요?|가요?)|어려워요))[?？.!~…\s]*)$/;
/** "다른 거예요", "그 자료 아니에요", "관련 없어요": the material on offer is not about the matter. */
const NOT_THIS =
  /^(?:(?:아니요?|아뇨)[,.!\s]*)?(?:(?:그|이)?\s*(?:자료|파일|거|건|게|사진|녹음|내용)?(?:은|는|이|가)?\s*)?(?:아니(?:에요|예요|야)|아닌데요?|아닙니다|다른\s*(?:거|건|내용|자료|일|사람|얘기|이야기)(?:예요|에요|이에요|인데요?|입니다)?|(?:관련|관계|상관)(?:이|은)?\s*없(?:어요?|습니다|는데요?|음))[.!~…\s]*$/;
const HAS_MATERIAL = /있어요|있습니다|있어$|첨부할게|올릴게|보낼게|찾았어/;
/** "집 앞에 와 있어요", "계속 기다리고 있어요": someone is somewhere or at something. "갖고 있어요" and "남아 있어요" keep something. */
const IS_THERE =
  /(?<!(?:갖|가지|지니|보관하|저장하|소지하|모으|챙기|들))고\s*있|(?:^|\s)(?:와|가|서|앉아|누워|숨어|나와|들어와|따라와|모여|살아)\s*있|(?:혼자|같이|함께)\s*있/;
const NO_MATERIAL = /없어요|없습니다|없어$|없네요|없는데요?|못\s*찾|지웠|지워\s*버렸|지워졌|삭제했|날아갔|안\s*남/;
/** What can be missing when asked for material. "연락이 없어요" and "돈이 없어요" tell something else. */
const MATERIAL_WORD =
  /자료|증거|파일|캡처|캡쳐|녹음|녹취|녹화|사진|문서|계약서|영수증|내역|스크린샷|영상|문자|카톡|톡|메시지|메세지|메일|진단서|기록|편지|메모|일기|서류|화면|통화|대화|증인|목격자|사람|씨씨티비|CCTV|블랙박스|물증|근거|남은|남긴|가진|이거|그거|이것|그것|지금|아직|현재|그런|제게|저한테/i;
const LACKS_ELSE = /([가-힣A-Za-z]+)(?:이|가|은|는|도)\s*(?:(?:아직|아직도|전혀|거의|아예|별로|하나도|계속)\s*)?없/;
/** "김민수가 제 사진을 지웠어요": what someone did to something. "엄마가 다 지웠어요" and "김민수가 보낸 카톡을 지웠어요" answer where the material is. */
const ERASED_THING = /(?<!(?:보낸|준|찍은|쓴|적은|받은|나눈|올린)\s(?:[가-힣]+\s)?)[가-힣]+[을를]\s*(?:(?:다|모두|전부|싹|몰래)\s*)*(?:지웠|지워\s*버렸|삭제했|없앴)/;
/** Says where material is or what became of it: an answer to the question about it, whoever keeps it. */
const KEPT =
  /(?:갖|가지|지니|보관하|저장하|모으|들)고\s*있|(?:남아|저장돼|저장되어|보관돼|찍혀|녹음돼|녹화돼|적혀|담겨|모아|챙겨|받아)\s*(?:있|뒀|놨|두었|놓았)|지웠|지워\s*버렸|지워졌|삭제했|삭제됐|날아갔|없앴/;
const GREETING = /^(?:안녕(?:하세요|하십니까)?|반가워요|반갑습니다|처음\s*(?:왔어요|써\s*봐요)|도와\s*주세요|시작(?:할게요|해요|하고\s*싶어요))[.!~?？\s]*$/;
const HELP = /(?:뭘|무엇을|무얼|뭐를?|어떤\s*(?:걸|것을|일을))\s*(?:할\s*수|해\s*줄|해\s*주|도와)|어떻게\s*(?:쓰|써|사용|시작|하면\s*(?:돼|되))|사용법|사용\s*방법|도움말|쓰는지\s*알려/;
/** "I'll tell you what happened": an announcement, not yet a statement. */
const ANNOUNCE = /(?:적어|말해|이야기해|얘기해|써|남겨|기록해|정리해)\s*(?:볼게요|볼께요|드릴게요|볼래요|보려고)|(?:이야기|얘기|말씀)\s*(?:할게요|드릴게요|하려고)|(?:기록|정리)(?:을|를)?\s*(?:하고|남기고)\s*싶어요/;
const THANKS = /^(?:정말\s*|너무\s*)?(?:고마워요?|고맙습니다|감사합니다|감사해요|감사드려요|땡큐|ㄱㅅ)[.!~\s]*$/;
/** "잘못 눌렀어요", "실수예요": why the record is taken back. */
const SLIP = "(?:(?:제가|저는?)\\s*)?(?:(?:잘못|실수로|모르고)\\s*(?:눌렀|눌러졌|기록했|적었|썼|남겼|저장했)[가-힣]*|실수(?:예요|에요|했어요|입니다|였어요))";
/**
 * "Take that record back": a request to the assistant, and the whole message.
 * "그 사람이 통화 기록을 삭제했어요" is a statement about someone else, and "근무 기록을 지워 주세요
 * 라고 부탁했는데 거절당했어요" tells of a request made elsewhere; neither must match.
 */
const CANCEL_RECORD = new RegExp(
  `^(?:(?:아|앗|어|저기요?|죄송한데요?|죄송하지만|죄송해요|미안한데요?|미안해요|그럼|그러면|근데|그런데|잠깐만요?|잠시만요?|${SLIP})[,.!~\\s]*)*` +
    "(?:(?:방금|아까|조금\\s*전에?|마지막(?:에|으로)?|위에?|앞에?|타임라인(?:에서|에|의)?|제가|내가)\\s*)*(?:(?:그|이|저)\\s*)?" +
    "(?:(?:남긴|적은|쓴|한|기록한|기록된|저장한|저장된|추가한|추가된|올린|말한)\\s*)?(?:(?:그거|이거|그것|이것)\\s*)?" +
    "(?:기록|거|것|건|그거|이거|내용|문장)(?:은|는|을|를|이|가|만|도)?\\s*(?:타임라인에서\\s*)?(?:(?:좀|다시|그냥|얼른|빨리|바로)\\s*)*" +
    "(?:취소(?:해\\s*(?:주세요|줘요?|주실래요|주시겠어요)|할게요|할래요|하고\\s*싶(?:어요|은데요|습니다)|해요|요)?" +
    "|(?:지워|삭제해|빼)\\s*(?:주세요|줘요?|주실래요|주시겠어요)|삭제(?:할게요|할래요|요)?" +
    "|없던\\s*(?:걸로|것으로|일로|거로)\\s*해\\s*(?:주세요|줘요?|주실래요|요)?)" +
    `(?:[,.!~\\s]*(?:부탁(?:해요?|드려요|드립니다|합니다)|죄송해요|죄송합니다|미안해요|고마워요|고맙습니다|감사합니다|${SLIP}))*[.!~\\s]*$`,
);
/** "방금 적은 문장", "방금 말한 거": what was just written. While a statement is on offer that is the statement, not the record filed before it. */
const JUST_SAID = /방금\s*(?:(?:제가|내가)\s*)?(?:(?:그|이)\s*)?(?:(?:적은|쓴|말한|한)\s*(?:거|것|건|내용|문장)|(?:거|것|그거|이거|내용|문장)(?!\s*기록))/;
/** Words for how the user feels, as opposed to what happened. */
const FEELING = /힘들|무서|무섭|두렵|두려|불안|우울|괴로|괴롭|슬프|슬퍼|억울|속상|막막|외로|지쳤|지쳐|지친|눈물|화가\s*나|화나|겁나|겁이\s*나|답답|서러|서럽|미치겠/;
/** Signs that the user may be thinking of harming themselves. Answered with fixed wording, never generated. */
const CRISIS = /죽고\s*싶|죽어\s*버리고\s*싶|죽어버리고\s*싶|자살|극단적인?\s*(?:선택|생각)|살고\s*싶지\s*않|살기\s*싫|사라지고\s*싶|목숨을\s*끊|스스로\s*(?:목숨|생을)/;
const CRISIS_REPLY =
  "지금 많이 힘드시군요. 혼자 견디지 않으셔도 돼요. 자살예방 상담전화 109에서 24시간 이야기를 들어 드려요. 지금 위험한 상황이라면 112나 119에 바로 연락해 주세요. 기록은 준비되실 때 언제든 이어서 할 수 있어요.";
/**
 * Crisis words that are a wish or a thought ("죽고 싶어요", "자살하고 싶어요", "극단적인 생각이 들어요"): the
 * speaker's own unless they are reported of someone else. An act can be told of anyone ("자살하라고 했어요").
 */
const OWN_WISH =
  /죽고\s*싶|죽어\s*버리고\s*싶|죽어버리고\s*싶|살고\s*싶지\s*않|살기\s*싫|사라지고\s*싶|(?:자살(?:을|도)?\s*하|목숨을\s*끊|생을\s*(?:마감하|끊)|극단적인?\s*선택을\s*하)고\s*싶|자살(?:을|도)?\s*(?:생각|충동|고민)|극단적인?\s*(?:생각|선택(?:을|도|까지)?\s*(?:생각|고민))/g;
/** An attempt or a plan ("자살하려고 했어요", "목숨을 끊을까 했어요"), and the clause before it that gives the speaker's reason ("김민수가 괴롭혀서 …"). */
const OWN_ATTEMPT =
  /(?:자살(?:을|도)?\s*하|목숨을\s*끊으|생을\s*(?:마감하|끊으)|극단적인?\s*선택을\s*하)려(?:고|다|던)|(?:자살(?:을|도)?\s*할|목숨을\s*끊을|극단적인?\s*선택을\s*할)까|(?:자살|극단적인?\s*선택)(?:을|도|까지)?\s*시도/g;
const REASON = /(?:[가-힣](?:서|니까)|때문에|바람에|탓에)(?:\s|,)/;
/** What follows such words when they are someone else's: said, asked, written or wanted by them ("죽고 싶냐고 했어요", "죽고 싶다는 문자", "죽고 싶대요", "죽고 싶어 해요", "죽고 싶으면 …하라고"). */
const SAID_BY_OTHER =
  /^(?:[가-힣]{0,2}\s?)?(?:없|있|하|나|드)?(?:[다냐라자]고(?!\s*(?:생각|느끼|느꼈|마음))|[다냐라]며|[다냐라]는\s*(?:말|얘기|이야기|소리|문자|메시지|메세지|카톡|톡|댓글|글|협박|욕|전화|연락|편지|메일|쪽지)|[대래냬]요|[댔랬]어|다[더던]|[다라]길래|어\s*[하해]|(?:지\s*않)?으면)/;
/** The same with the words in quotation marks: `"죽고 싶어?"라고 했어요`. */
const QUOTED_BY_OTHER = /^[가-힣\s]{0,8}[?!.…~]*["'”’」』]\s*(?:이?라(?:고(?!\s*(?:생각|느끼|느꼈|마음))|며|면서|는)|하(?:고|며|면서)\s|그랬|그러|했|(?:이|그)렇게\s)/;
const OWN_SUBJECT = /(?:^|\s)(?:저는|제가|저도|전|나는|내가|나도|난)\s/;
/** Told to the speaker, so said by someone else ("저한테 죽고 싶다고 했어요"). */
const TOLD_TO_ME = /(?:^|\s)(?:저|나|우리|저희)(?:한테|에게|보고|더러)\s|(?:^|\s)(?:제게|내게)\s/;
/**
 * Whether crisis words in a sentence are someone else's, so the sentence is a statement about them
 * ("김민수가 저를 밀치면서 죽고 싶냐고 했어요") and not the speaker's own ("김민수가 저를 때려서 죽고 싶어요").
 * A wish counts as someone else's only when it is reported as theirs; in doubt it is the speaker's.
 */
function othersWords(quote: string, actors: string[]) {
  if (!actors.length) return false;
  for (const wish of quote.matchAll(OWN_WISH)) {
    const before = quote.slice(Math.max(0, ...actors.map((actor) => quote.lastIndexOf(actor, wish.index))), wish.index);
    const rest = quote.slice(wish.index + wish[0].length);
    if (OWN_SUBJECT.test(before)) return false;
    if (!SAID_BY_OTHER.test(rest) && !QUOTED_BY_OTHER.test(rest)) return false;
    // "김민수가 괴롭혀서 친구한테 죽고 싶다고 했어요" passes on the speaker's own wish.
    if (REASON.test(before) && !TOLD_TO_ME.test(before) && /^[가-힣]{0,2}다/.test(rest)) return false;
  }
  // "김민수가 괴롭혀서 자살하려고 했어요" gives the reason for the speaker's attempt; "김민수가 자살하려고 했어요" tells of his.
  for (const attempt of quote.matchAll(OWN_ATTEMPT)) {
    const before = quote.slice(Math.max(0, ...actors.map((actor) => quote.lastIndexOf(actor, attempt.index))), attempt.index);
    if (OWN_SUBJECT.test(before) || REASON.test(before)) return false;
  }
  return true;
}
/**
 * The words a person opens with, each the whole message. They are answered in the app's own words: a
 * generated reply has turned a plea for help down ("그 일은 제가 할 수 없어요"), taken "시작할게요" for a
 * goodbye and answered "이거 어떻게 써요?" with a note on legal judgement. Short and plain wordings count
 * too ("이거 뭐임", "이거 어케 씀").
 */
const THIS_APP = "(?:(?:이거|이건|이게|이것은?|이것이|이\\s*앱은?|이\\s*앱이|이음로그는?|이음로그가|여기는?|여기서는?|여기가|여긴)\\s*)";
/** The close of "…는 거예요", "…는 거야", "…는 건데", "…는 거임". */
const IS_IT = "(?:거|건)\\s*(?:예요|에요|가요|죠|야|지|임|데요?|냐)?";
/** The close of "…어야 해요" and of "…면 돼요". */
const HAS_TO = "\\s*(?:해요?|하나요|하죠|돼요?|되나요|되죠|할까요|함|됨)";
const WILL_DO = "\\s*(?:돼요?|되나요|될까요|되죠|됨|되냐)";
const HOW = "(?:어떻게|어케|어떠케)\\s*";
/** "이거 어떻게 해요?", "어떻게 하면 돼요?": how to do what has just been asked for. */
const HOW_TO_DO = new RegExp(`^(?:(?:이거|이건|이걸|그거|그건|그걸|그럼|그러면|근데|그런데)\\s*)*${HOW}(?:해요?|하나요|하죠|함|하냐|하는\\s*${IS_IT}|해야${HAS_TO}|하면${WILL_DO})[?？.!~\\s]*$`);
const WHAT_WORDS = "(?:뭘|뭐를?|무엇을|뭐라고|어떤\\s*(?:걸|내용을|말을)|무슨\\s*(?:말|얘기|이야기)(?:을|를)?)\\s*";
/** What one has written here, asked after before the app is trusted with it ("이거", "여기 쓴 거", "제 기록은"). */
const MY_WORDS =
  "(?:(?:이거|이건|이게|이걸|이것은?|이것이|이것을|(?:여기|여기에|여기다|여기다가)\\s*(?:쓴|적은|올린|말한)\\s*(?:거|건|게|걸|것은?|것이|것을|내용은?|내용이|내용을|글은?|글이|글을)" +
  "|제가\\s*(?:쓴|적은|올린|말한)\\s*(?:거|건|게|걸|것은?|것이|것을|내용은?|내용이|내용을)|(?:제|내|이)\\s*(?:기록|얘기|이야기|대화|내용|글|자료|정보)(?:은|는|이|가|도|을|를)?|이\\s*앱은?|이음로그는?)\\s*)";
/** Anyone but the writer. Someone named ("엄마가 볼 수 있어요?") may be part of the matter itself. */
const OTHERS = "(?:누가|누구나|아무나|(?:다른|딴)\\s*사람(?:들)?(?:이|도|은)?|남(?:이|들이|도|들도))\\s*";
const SEES =
  "(?:봐요?|보나요|보죠|봄|보냐|보는\\s*(?:거|건)\\s*(?:예요|에요|가요|죠|야|지|임)?|볼\\s*수\\s*(?:도\\s*)?(?:있어요?|있나요|있죠|있음|있냐|있는\\s*(?:거|건)\\s*(?:예요|에요|가요|죠|야|임)?)" +
  "|읽어요?|읽나요|읽을\\s*수\\s*(?:있어요?|있나요|있죠|있음))";
const SHOWN = "(?:(?:다른|딴)\\s*사람(?:들)?|남(?:들)?|누구)(?:한테|에게)(?:도)?\\s*(?:보여요?|보이나요|보임|가요?|가나요|전달돼요?|전달되나요|알려져요?|알려지나요)";
const GOES =
  "(?:어디로\\s*(?:가요?|가나요|감|전송돼요?|전송되나요|보내져요?|보내지나요)|어디에?\\s*(?:저장돼요?|저장되나요|저장됨|남아요?|남나요)" +
  "|(?:서버|밖|외부|인터넷|클라우드)(?:에|으로|로)\\s*(?:도\\s*)?(?:가요?|가나요|나가요?|나가나요|전송돼요?|전송되나요|보내져요?|보내지나요|올라가요?|올라가나요|저장돼요?|저장되나요|넘어가요?|넘어가나요)" +
  // "제 자료는 회사에 저장돼요" says where the material is.
  "|회사(?:에|로)\\s*(?:도\\s*)?(?:(?:가|전송되|보내지|저장되|넘어가)나요|(?:가요?|전송돼요?|보내져요?|저장돼요?|넘어가요?)\\s*[?？]))";
const SECRET = "(?:비밀(?:이에요|인가요|이죠|임|이야|인\\s*거죠)|비밀\\s*(?:보장|유지)\\s*(?:돼요?|되나요|됨)?|비밀(?:이|은)?\\s*(?:지켜져요?|지켜지나요|지켜짐|지켜\\s*주나요|지켜\\s*줘요?))";
/** "여기는 안전해요" may say where the speaker is; only what was written is asked after with this word. */
const SAFE = "안전(?:해요?|한가요|하죠|함)";
/** With nothing named, "비밀이에요" may decline to answer; asked outright ("비밀이에요?", "비밀 지켜져요?") it is about the app. */
const SECRET_ASKED = "(?:비밀(?:인가요|이죠|인\\s*거죠)|비밀(?:이에요|임|이야)\\s*[?？]|비밀\\s*(?:보장|유지)\\s*(?:돼요?|되나요|됨)?|비밀(?:이|은)?\\s*(?:지켜져요?|지켜지나요|지켜짐|지켜\\s*주나요|지켜\\s*줘요?))";
/** What only presses a plea, after it: "도와주세요 제발", "살려주세요 빨리요ㅠㅠ". */
const PRESSED = "(?:[,.!~ㅠㅜ\\s]+(?:제발|좀|빨리|얼른|지금|당장|바로|부탁(?:드려요|드립니다|드릴게요|해요|합니다)?|급해요|급합니다|진짜|정말)(?:로?요)?)*[.!~?？ㅠㅜ\\s]*$";
const OPENING: [kind: "rescue" | "plea" | "first" | "how" | "do" | "what" | "ready" | "private", pattern: RegExp][] = [
  ["rescue", new RegExp(`^(?:(?:저|저를|절|제발|누가|좀)\\s*)*(?:살려|구해)\\s*(?:주세요|줘요?)${PRESSED}`)],
  ["plea", new RegExp("^(?:(?:저|저를|절|제발|누가|여기|이거|이것)\\s*)*(?:좀\\s*)?(?:도와\\s*(?:주세요|줘요?|주실래요|줄래요?|주실\\s*수\\s*있(?:나요|어요|을까요)|줄\\s*수\\s*있(?:나요|어요?|을까요?|니|냐))|도움이?\\s*필요(?:해요?|합니다)|도움\\s*좀\\s*(?:주세요|줘요?))" + PRESSED)],
  ["first", /^(?:(?:저는?|전|제가|오늘|지금|이거|여기|이\s*앱|이음로그)\s*)*처음\s*(?:왔어요?|와\s*봐요|와\s*봤어요|써\s*봐요?|써\s*보는데요?|써\s*봅니다|써\s*봄|이에요|이야|인데요?|입니다|임|이라서요?)[.!~\s]*$/],
  // How to use it, said of the app ("이거", "여기").
  ["how", new RegExp(`^${THIS_APP}+${HOW}(?:써요?|쓰나요|쓰죠|씀|쓰냐|쓰는\\s*${IS_IT}|(?:써야|사용해야)${HAS_TO}|(?:쓰면|사용하면)${WILL_DO}|사용해요?|사용하나요|사용함|사용하는\\s*${IS_IT})[?？.!~\\s]*$`)],
  // "이거 어떻게 해요?" asks how to use it before anything is told, and may ask about the matter itself after.
  ["do", new RegExp(`^${THIS_APP}+${HOW}(?:해요?|하나요|하죠|함|하냐|하는\\s*${IS_IT}|해야${HAS_TO}|하면${WILL_DO})[?？.!~\\s]*$`)],
  // What to write or say here; "뭘 해야 하나요?" asks about the matter itself and is left to the question path.
  ["how", new RegExp(`^(?:(?:여기|여기에|여기서|이제|그럼|그러면|저는|전|제가)\\s*)*(?:${WHAT_WORDS}(?:(?:적으면|쓰면|말하면|얘기하면)${WILL_DO}|(?:적어야|써야|말해야|얘기해야)${HAS_TO}|적어요|적나요|써요|쓰나요)|(?:어떤\\s*말을|무슨\\s*(?:말|얘기|이야기)(?:을|를)?)\\s*(?:하면${WILL_DO}|해야${HAS_TO}))[?？.!~\\s]*$`)],
  ["what", new RegExp(`^${THIS_APP}+(?:뭐(?:예요|에요|야|죠|지요?|임|냐|니)|뭔가요|뭔데요?|뭡니까|무엇인가요|뭐\\s*하는\\s*(?:앱|곳|데|거)(?:이에요|예요|에요|이야|야|이죠|죠|인가요|임|냐|지)|무슨\\s*(?:앱|곳)(?:이에요|인가요|이죠|이야|임))[?？.!~\\s]*$|^(?:뭐|뭘|무엇을)\\s*하는\\s*(?:앱|곳|데)(?:이에요|예요|에요|이야|야|이죠|죠|인가요|임|냐)[?？.!~\\s]*$`)],
  ["ready", /^(?:(?:이제|그럼|그러면|지금|바로|네,?|자,?)\s*)*시작(?:할게요?|해요|하고\s*싶어요|합니다|하겠습니다|해\s*볼게요?|할래요?|하자|함)[.!~\s]*$/],
  // Who can see what is written here and where it goes, said of what was written or of the app.
  ["private", new RegExp(`^(?:(?:${MY_WORDS}|(?:여기는?|여긴|여기서는?)\\s*)+(?:${OTHERS}${SEES}|${SHOWN}|${GOES}|${SECRET})|${OTHERS}${MY_WORDS}${SEES}|${MY_WORDS}+${SAFE})[?？.!~\\s]*$`)],
  // The same with nothing named ("누가 봐요?", "다른 사람도 볼 수 있어요?"): whoever writes here is asking about what they write.
  // "다른 사람이 봄" without a question mark says who saw what happened.
  ["private", new RegExp(`^(?!(?:(?:다른|딴)\\s*사람|남)[^?？]*(?:봐요?|봄|읽어요?)[.!~\\s]*$)(?:${OTHERS}${SEES}|${SHOWN}|${SECRET_ASKED})[?？.!~\\s]*$`)],
];
/** A greeting or a call before the opening words ("안녕하세요, 이거 어떻게 써요?", "저기요 도와주세요"). */
const OPENING_LEAD = /^(?:(?:안녕하세요|안녕하십니까|안녕|ㅎㅇ|하이|저기요?|혹시|근데|그런데|죄송한데요?|죄송하지만|실례지만|실례합니다만)[,.!~\s]+)+/;
/** `fresh`: nothing has been told yet, so "이거 어떻게 해요?" can only be about the app. */
function openingWords(message: string, fresh = false) {
  const said = message.trim().replace(OPENING_LEAD, "");
  const kind = OPENING.find(([, pattern]) => pattern.test(said))?.[0] ?? null;
  return kind === "do" ? (fresh ? "how" : null) : kind;
}
/** Where to turn when in danger now: the closing sentences of the crisis reply, word for word. */
const DANGER_NOW = CRISIS_REPLY.slice(CRISIS_REPLY.indexOf("지금 위험한 상황이라면"));
/** A call for rescue beside what is told ("살려주세요 김민수가 저를 때리고 있어요"), not one that is quoted ("살려주세요 라고 했어요"). */
const RESCUE_BESIDE =
  /^(?:(?:저|저를|절|제발|누가|좀)\s*)*(?:살려|구해)\s*(?:주세요|줘요?)(?=[,.!~?\s]+\S)(?!\s*(?:이?라고|하고|하면서|라며))|(?:^|[,.!~?\s])살려\s*(?:주세요|줘요?)[,.!~?ㅠㅜ\s]*$/;

/** A passage of the guide, as it is written for the conversation model to quote. */
async function guideText(id: string, sentences?: number[]) {
  try {
    const { knowledge } = await import("./llm/knowledge");
    const body = knowledge().find((entry) => entry.id === id)?.body;
    return (sentences ? body?.filter((_, index) => sentences.includes(index)) : body)?.join(" ") ?? null;
  } catch {
    return null;
  }
}

/** A remark made alongside the conversation rather than an answer to what was asked. */
const aside = (message: string) =>
  THANKS.test(message) || GREETING.test(message) || HELP.test(message) || FEELING.test(message) || CRISIS.test(message) || !!openingWords(message);
const UPLOAD_INTENT = /(?:자료|파일|캡처|녹음|녹취|사진|문서|영상|문자|카톡)[^.?!]{0,12}(?:올릴게|올릴께|첨부할게|보낼게|올리고\s*싶|올려도|부터\s*올)/;

/** A button under a reply that opens one of the case's result screens. */
export type ReplyLink = { label: string; view: "timeline" | "report" | "evidence" | "review" };

export type Pending =
  | ({ type: "record"; turnId: string; text: string } & Held)
  | { type: "link"; turnId: string; text: string; evidenceId: string; evidenceName: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "evidence"; turnId: string; text: string }
  | { type: "detail"; topic: string; turnId: string; text: string };

/** What the caller should do to the stored case because of this turn. */
export type TurnAction =
  | ({ type: "record"; turnId: string } & Held)
  | { type: "link"; turnId: string; evidenceId: string; quote: string; status: SupportStatus; notes: string[] }
  | { type: "attach"; turnId?: string }
  | { type: "unrecord"; turnId: string }
  /** The user turned down filing the statement: the chat stops counting it as waiting to be filed. */
  | { type: "skip"; turnId: string }
  | { type: "text-only"; turnId: string }
  | { type: "pause" }
  | {
      type: "detail"; turnId: string; datetime?: string; approximate?: boolean;
      /** When it was, in the user's own words, for a time without a known day ("작년 여름"). */
      timeText?: string; location?: string; basis?: "직접 경험" | "전해 들음" | "자료에서 확인";
      /** The day (YYYY-MM-DD) a correction takes back: only records of the turn on that day change. */
      replaces?: string;
    };

export type InterviewHistory = {
  text: string; reply?: string;
  /** The day it was written: "어제" in it counts from then. */
  date?: string;
};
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
  lastRecorded?: { turnId: string; text: string; date?: string } | null;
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
/** Who wrote a reply that stands as it is: a step of the consultation, the app's own guide, the list of filed records. */
const GUIDANCE = "상담 진행 안내", APP_GUIDE = "앱 안내", RECORD_LIST = "기록 정리(타임라인 기준)";
/** Written by rule: no other model may reword these. */
export const isFixedReply = (model: string) => [GUIDANCE, APP_GUIDE, RECORD_LIST].includes(model);

export const CHIPS = {
  start: ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"],
  record: ["네, 기록해 주세요", "아니요, 넘어갈게요"],
  link: ["네, 연결해 주세요", "아니요, 연결하지 않을게요"],
  evidence: ["자료 첨부할게요", "지금은 없어요", "나중에 할게요"],
  question: ["지금까지의 일을 정리해 주세요", "근거 자료가 부족한 기록이 있나요?"],
  takeBack: "이 기록 취소해 주세요",
};
/** Asks once more for a detail that a reply left open ("네, 기억나요", "집은 아니에요"). */
const ASK_AGAIN: Record<string, string> = {
  시점: "언제쯤이었는지 기억나는 만큼 적어 주세요.",
  장소: "어디에서 있었는지 기억나는 만큼 적어 주세요.",
  "알게 된 경위": "직접 겪거나 보셨는지, 다른 분께 들으셨는지, 자료에서 확인하셨는지 적어 주세요.",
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
/** "시점과 장소를": what is being written down, as the object of the sentence. */
const asObject = (topics: string[]) => {
  const names = topics.length === 2 ? `${topics[0]}${particle(topics[0], "과/와")} ${topics[1]}` : topics.join(", ");
  return names + particle(names, "을/를");
};
/** When and where were told ahead of the statement: it is asked for, and takes them with it. */
const GO_ON = "무슨 일이 있었는지 한 문장으로 이어서 적어 주세요.";

/** What is filed is changed by the user's own words only: how to take it off, and how to set its words right. */
const takeBackLine = (name: string) => `‘${name}’ 기록을 타임라인에서 빼려면 ‘${CHIPS.takeBack}’라고 답해 주세요.`;
const rewriteLine = (of: string) => `${of} 문장은 대화에서 바꿔 쓸 수 없어요. ‘${CHIPS.takeBack}’라고 답해 기록을 뺀 다음, 맞는 내용으로 한 문장을 다시 적어 주세요.`;

/** Short questions that carry a situation answer on to its other sides. */
const ASPECT_CHIPS: Record<string, string> = { do: "그럼 뭐부터 해야 해요?", evidence: "그럼 증거는 뭘 모아요?", help: "어디에 도움을 요청해요?" };

/**
 * Free conversation: the language model's reply to a message that is not part
 * of filing a record. Null when the model has nothing better than a stock line,
 * so the caller can fall back on the dialogue manager's own wording.
 */
/** The school passage speaks to a parent in some of its sentences ("아이가 말한 내용을 다그치지 말고 …"). */
const TO_PARENT = /^아이(?:가|의|에게|를)\s/;
const CHILD = /아이|(?:우리|제|저희|저의)\s*애(?!들)|자녀|딸|아들|조카|손주|손자|손녀|학생|제자|초등|유치원|어린이집|막내|첫째|둘째/;
/**
 * Subjects the model also finds by where something happened or who was there. Their passage stands beside a
 * statement only when the statement says what they are about: "회사에서 넘어졌어요" is no harassment at work,
 * "집 앞에서 맞았어요" no stalking, "남편이랑 싸웠어요" no violence at home.
 */
const SUBJECT: Record<string, RegExp> = {
  harass: /괴롭|따돌|왕따|욕|폭언|막말|협박|무시|맞[았고는]|때[리려렸]|폭행|차별|갑질|성희롱|놀[리림렸]|모욕|부당|소리\s*[지질]/,
  stalking: /스토킹|따라|쫓|찾아|연락|전화|문자|기다[리려렸]|집착|지켜보|미행|감시/,
  domestic: /맞[았고는]|때[리려렸]|폭력|폭행|폭언|욕|협박|쫓겨|갇|가[두뒀]|던[지졌져]|무서|위험|밀[치쳤]/,
};
/** Passages that answer a question of their own (which number to call, how to report, what a complaint is) are beside the point of "경찰에 신고했어요". */
const ASKED_ONLY = /^(?:emergency-numbers|report-police|complaint)$/;

async function converse(input: InterviewInput, message: string): Promise<ChatReply | null> {
  try {
    const { chat } = await import("./llm/chat");
    const history = (input.history ?? []).flatMap((turn) => (turn.reply ? [{ user: turn.text, reply: turn.reply }] : []));
    const reply = await chat({ message, history, referenceDate: input.referenceDate });
    if (reply.fixed === "fallback" || reply.fixed === "unavailable") return null;
    // A student who writes "학교에서 맞았어요" is not told how to ask their child.
    if (!reply.sources.some((s) => s.id.startsWith("school")) || [message, ...(input.history ?? []).map((turn) => turn.text)].some((text) => CHILD.test(text))) return reply;
    const kept = reply.text.split(/(?<=[.?!])\s+/).filter((sentence) => !TO_PARENT.test(sentence));
    return kept.length ? { ...reply, text: kept.join(" ") } : reply;
  } catch {
    return null;
  }
}

/**
 * Asks how or where something is done, or what a word means ("경찰에 어떻게 신고해요?", "고소랑 고발이 뭐가
 * 달라요?"), and not what someone is liable for. The guide has passages for these, though they hold the
 * words of a legal question; anything about guilt, blame or the outcome keeps the checklist.
 */
const PROCEDURE = /어떻게|어케|어디|방법|절차|양식|차이|뭐가\s*(?:다르|달라)|(?:이|가|은|는)\s*(?:뭐|무엇|뭔)/;
const LIABILITY = /처벌|무죄|유죄|죄|책임|승소|패소|이길|벌금|형량|배상|위법|불법|합법|해당|성립|가능|수\s*있|어떻게\s*(?:돼|되|될)|(?<!하면\s)(?:되나|될까|되는|됩니까)/;
/** The whole question is where or how to report, without saying what: "어디에 신고해요?", "신고는 어떻게 해요?". */
const BARE_REPORT = new RegExp(
  "^(?:(?:그럼|그러면|그래서|이제|이거|이건|이걸|이걸로|이런\\s*(?:거|건|일은?)|(?:(?:이|제|내)\\s*)?(?:기록|보고서|자료|증거)(?:으로|로)|혹시|저는?|제가)\\s*)*" +
    "(?:신고(?:는|를|은)?\\s*(?:어디(?:에|로|다가?|서)?|어떻게|어케)\\s*|(?:어디(?:에|로|다가?|서)?|어떻게|어케)\\s*신고\\s*(?:를\\s*)?|신고(?:를)?\\s*하려면\\s*(?:어디(?:에|로)?|어떻게|어케)\\s*)" +
    "(?:해요?|하나요|하죠|하지요?|함|합니까|하면\\s*(?:돼요?|되나요|되죠|됨|좋을까요)|해야\\s*(?:돼요?|되나요|되죠|됨|해요?|하나요|하죠|할까요)|할\\s*수\\s*있(?:어요?|나요|죠|습니까|음)|하는\\s*(?:거예요|거에요|건가요|거죠|거야)|가요?|가야\\s*(?:돼요?|해요?|하나요))[?？.!~\\s]*$" +
    "|^신고(?:하는|할|할\\s*수\\s*있는|\\s*가능한)?\\s*(?:방법|곳|데)(?:이|은|을|좀)?\\s*(?:(?:뭐|무엇|어디)(?:예요|에요|인가요|죠|야)|(?:좀\\s*)?알려\\s*(?:주세요|줘요?|주실래요))?[?？.!~\\s]*$",
);
const asksProcedure = (question: string) => BARE_REPORT.test(question) || (PROCEDURE.test(question) && !LIABILITY.test(question));
/** The guide's own sentences for such a question: the numbers by subject for "where", the way to the police for "how". */
const reportGuide = (question: string) => (BARE_REPORT.test(question) ? guideText(/어디|곳|데/.test(question) ? "emergency-numbers" : "report-police") : null);
/** A passage about the app itself answers no question about a complaint; the one on what it cannot judge does. */
const ABOUT_APP = /^app-(?!legal)/;

const CORRECTION_CUE = /아니요?[,\s]|아뇨|아니라|아니고|아니었|사실은|실제로는|정정|수정|잘못\s*(?:말|적)|착각|틀렸|바로잡|고칠게|고쳐|다시\s*말하|말실수|헷갈렸|알고\s*보니|정확히는/;
const MATERIAL_CUE = /자료|파일|캡처|녹음|녹취|사진|문서|계약서|영수증|내역|스크린샷|영상|문자|카톡|메시지|메일|진단서|기록물/;

/**
 * What a short answer to the assistant's question means. Fixed phrases are read
 * by rule; anything else goes to the trained classifier, which only answers
 * when it is sure, because "yes" files a record.
 */
export function replyAct(message: string, asked: Pending["type"] = "record"): ReplyAct {
  const text = message.trim();
  if (DECLINE.test(text) || SKIP.test(text)) return "unsure";
  if (text.length > 40 || /[?？]/.test(text)) return "other";
  // Asked for material, "그대로 적어 주세요" and "글로만 남길게요" say that there is none to add.
  if (asked === "evidence" && keptAsText(text)) return "lack";
  if (asked === "evidence" && (mayHave(text) || notYet(text))) return "defer";
  // "김민수가 보낸 문자예요" names who did something, and still only says what the material is.
  if (asked === "evidence" && describesMaterial(text)) return "have";
  const said = offerReply(text);
  if (said === "affirm") return "affirm";
  if (putsOff(text)) return "defer";
  if (said === "deny") return "deny";
  const takesBack = TAKES_BACK.test(text);
  // "아니요, 12일이 아니라 13일이었어요" corrects something, and "아니 어제도 때렸어요" tells something new: neither
  // declines. Asked for material, "진단서를 끊었어요" tells what was done and answers with it.
  if (TIME_FIX.test(text) || (tellsAnew(text) && !(asked === "evidence" && hasPaper(text)))) return "other";
  const material = asked === "evidence" ? materialReply(text) : null;
  if (material) return material;
  if (NO_MATERIAL.test(text)) {
    const missing = LACKS_ELSE.exec(text)?.[1];
    return missing && !MATERIAL_WORD.test(missing) ? "other" : "lack";
  }
  if (NO.test(text)) return "deny";
  if (HAS_MATERIAL.test(text)) return IS_THERE.test(text) ? "other" : "have";
  if (takesBack && /^(?:네네?|넵|예|응)[,.!\s]/.test(text)) return "deny";
  const learned = classifyReply(text);
  // The classifier never makes consent of a refusal or of a put-off.
  return learned.sure && !(learned.act === "affirm" && (takesBack || NOT_NOW.test(text))) ? learned.act : "other";
}

/**
 * Does a message tell something new instead of answering what was asked ("김민수가 아직 돈을 안 갚았어요", "아니
 * 어제도 때렸어요", "김민수가 지금 집 앞에 와 있어요")? It is then offered as a statement of its own, whatever
 * words of an answer it holds. What is said of the material ("엄마가 다 지웠어요") and of the statement itself
 * ("네, 김민수가 밀쳤어요", "김민수가 한 게 아니에요") answers.
 */
function tellsAnew(text: string) {
  const analysis = inspectText(text);
  if (CONTINUES.test(text) && analysis.candidates.some((c) => tellsAct(c.quote))) return true;
  // "아니에요, 박지훈이 때렸어요" says no and then something new; "김민수가 한 게 아니에요" turns back what was told.
  const after = text.replace(/^(?:아니(?:에요|예요|야)|아닙니다)[,.!~\s]+/, "");
  if (/^(?:네네?|넵|예|응|웅|ㅇㅇ)(?=[,.!~\s])/.test(text) || /아니(?:라|고|에요|예요|야|었)|아닙니다|말고/.test(after)) return false;
  const others = (analysis.relations ?? []).some((r) => !FIRST_PERSON.has(r.actor) || (!!r.target && !FIRST_PERSON.has(r.target)));
  if (KEPT.test(text)) return others && ERASED_THING.test(text);
  if (MATERIAL_WORD.test(text) && (HAS_MATERIAL.test(text) || NO_MATERIAL.test(text))) return false;
  return others || analysis.candidates.some(happened);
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
  const scene = ofScene(recordable(analysis));
  // "작년 봄에", "두 달 전에" say as much as the question about when asks for.
  if (scene.some((c) => c.datetime || !leftToAsk(toldWhen(c.quote)))) asked.add("시점");
  if (scene.some((c) => c.location)) asked.add("장소");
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
    // A sentence that ends in a filled slot ("…적어 두었어요: 사무실", "…: 작년 (… 기준)") still needs its full stop.
    text: () => parts.map((part) => (/(?:[.?!…’”\n]|[.?!]\))$/.test(part) ? part : part + ".")).join(" ").replace(/ ?\n ?/g, "\n"),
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

/** A short statement in note form: a subject and a predicate ending in ㅁ ("알바사장이 월급안줌", "걔가 폰 뺏어감"). */
function noteForm(message: string) {
  const text = message.replace(/[.!~ㅠㅜㅋㅎ\s]+$/, "");
  const last = text.charCodeAt(text.length - 1);
  return text.length >= 8 && /[가-힣](?:이|가|은|는|께서)\s*[가-힣]/.test(text) && last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 === 16;
}

/** `answering`: the message may be an answer to an open question, which is offered only when it tells of something that happened. */
function worthRecording(analysis: Inspection, message: string, intent: Intent, answering: boolean) {
  const telling = (c: Inspection["candidates"][number]) => tellsWho(analysis, c) || happened(c);
  // "안녕하세요", "저는 중학생이에요" and "도와주세요" are said to the assistant; "도와주세요 김민수가 저를 때려요" tells as well.
  if (intent === "질문" || analysis.candidates.every((c) => remark(c.quote) && !(pleadsFor(c.quote) && telling(c)))) return false;
  if (analysis.candidates.some(telling)) return true;
  return !answering && (message.length >= 15 || analysis.candidates.some((c) => c.datetime) || noteForm(message));
}

/** Is something asked with a question mark? `김민수가 "너 죽을래?"라고 했어요` tells what he said. */
const asksOutright = (text: string) => /[?？]/.test(withoutQuotedQuestions(text));
/** A sentence that asks although it carries no question mark ("박지훈이 저를 때려도 되나요"). */
const ASKS_BY_FORM = /(?:까요?|[하되있없었였했겠]나요|[인건은는]가요|습니까|입니까)[.!~\s]*$/;
/** Words that ask or want to be told something, wherever they stand. */
const ASKS_BY_WORD = /어떻게|어떡|뭐|뭘|뭔|무엇|무슨|왜|어디|언제|얼마(?!\s*전)|몇|어느|방법|알려|궁금|모르겠|가능|(?:는|은|인|될|할)지|추천|설명해/;
/**
 * What a message is. The classifier's reading of a few words as a question ("욕 먹었어요", "얼마 전에
 * 이혼했어요") does not outweigh sentences that all tell of something and ask nothing.
 */
function intentOf(message: string, analysis: Inspection): Intent {
  const read = detectIntent(message);
  if (read !== "질문" || asksOutright(message) || !analysis.candidates.length) return read;
  // "왜 신고했냐고 소리쳤어요" closes with what was done; "맞았는데 어떻게 해야 할지 모르겠어요" asks.
  const states = (quote: string) => !ASKS_BY_FORM.test(quote) && (toldInPast(quote) || !ASKS_BY_WORD.test(quote));
  return analysis.candidates.every((c) => states(c.quote) && (tellsWho(analysis, c) || happened(c))) ? "진술" : read;
}

/**
 * What a message tells beside what it asks: the sentences that say who did what or that something happened,
 * when another sentence of it is a question ("김민수가 저를 밀쳤어요. 이거 어떻게 하면 좋을까요?", "어제
 * 회사에서 넘어졌어요. 산재 신청할 수 있나요?"). A question that holds the event itself ("김민수가 저를
 * 밀쳤는데 신고할 수 있나요?") tells nothing apart from what it asks.
 */
function toldBesideQuestion(analysis: Inspection, message: string, intent: Intent) {
  // Beside a question about the app itself, whatever would be offered as a record on its own is told
  // ("타임라인이 뭐예요? 어제 회사에서 넘어졌어요."), whether or not it says who did it.
  const appAsked = helpBeside(analysis, message);
  if (appAsked?.told && !appAsked.more) return { marked: true, asked: appAsked.asked, text: appAsked.text, analysis: appAsked.told };
  const marked = asksOutright(message);
  if (!marked && intent !== "질문") return null;
  const asks = (quote: string) => asksOutright(quote) || ASKS_BY_FORM.test(quote);
  const told = analysis.candidates.filter((c) => !asks(c.quote) && (tellsWho(analysis, c) || happened(c)));
  // With a question mark in the message, the marked sentences ask. Without one, whatever does not tell does.
  const asked = analysis.candidates.filter((c) => (marked ? asksOutright(c.quote) : !told.includes(c)));
  if (!told.length || !asked.length) return null;
  const kept = analysis.candidates.filter((c) => !asked.includes(c) && !asks(c.quote));
  const ids = new Set(kept.map((c) => c.id));
  return {
    marked,
    asked: asked.map((c) => c.quote).join(" "),
    text: kept.map((c) => c.quote).join(" "),
    analysis: { ...analysis, candidates: kept, relations: analysis.relations?.filter((r) => ids.has(r.candidateId)) } as Inspection,
  };
}

/**
 * A statement as it was offered: its analysis without the sentences that only ask, and what it tells as text.
 * The message is kept whole wherever it is stored; this is how it is read whenever it is read again, so that
 * a question written beside the statement is never counted, dated or named as part of it.
 */
function statementOf(text: string, options: Parameters<typeof inspectText>[1]) {
  const whole = inspectText(text, options);
  const beside = toldBesideQuestion(whole, text, intentOf(text, whole));
  return { analysis: beside?.analysis ?? whole, text: beside?.text ?? text };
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

type Flow = ReturnType<typeof composer>;

/** Details that end up on the record itself; the guided flow asks only for these. */
const RECORD_DETAILS = new Set(["시점", "장소", "알게 된 경위"]);

/** After the evidence stage: ask the next open detail of the statement, or wind down. */
function continueWithDetail(flow: Flow, statement: { turnId: string; text: string }, analysis: Inspection, covered: Iterable<string>, when?: string | null) {
  const topic = followUpOptions(analysis, covered, statement.text).find((t) => RECORD_DETAILS.has(t));
  if (!topic) {
    flow.say("NO_MORE");
    return { suggestions: CHIPS.question };
  }
  // What was told of the time already is not asked for again, only what is left of it.
  const scene = ofScene(recordable(analysis)), told = when ?? (scene.length === 1 ? toldWhen(scene[0].quote) : null);
  const left = topic === "시점" ? leftToAsk(told) : "all";
  if (left === "part") flow.add(`${roughly(told)} 언제쯤이었는지 기억나시나요? 대략이어도 괜찮아요.`);
  else if (left === "weekday") flow.add(`${roughly(told)} 무슨 요일이었는지 기억나시나요? 모르시면 비워 두셔도 괜찮아요.`);
  else flow.say(TOPIC_ACTS[topic]);
  return {
    topic,
    ask: { type: "detail", topic, turnId: statement.turnId, text: statement.text } as Pending,
    suggestions: DETAIL_CHIPS[topic] ?? [],
  };
}


/**
 * The time a correction gives ("어제가 아니라 그저께", "12일이 아니라 13일") and the day it takes
 * back, read against the days the statement's records hold.
 */
function fixedTime(message: string, days: string[], referenceDate: string) {
  const match = TIME_FIX.exec(message);
  if (!match) return null;
  const [, wrong, right] = match;
  // The day taken back. A day alone ("12일이 아니라") is the record that falls on that day of a month.
  const wrongDay = wrong && /^\d{1,2}일$/.test(wrong) ? +wrong.slice(0, -1) : null;
  const onDay = wrongDay ? days.filter((d) => +d.slice(8, 10) === wrongDay) : [];
  const replaces = wrongDay ? (onDay.length === 1 ? onDay[0] : null) : wrong ? calendarDay(parseDate(wrong, referenceDate).datetime) : null;
  // What the user named, when no one record answers to it.
  const named = replaces || onDay.length > 1 ? null : (wrong ?? null);
  const direct = parseDate(right, referenceDate);
  if (direct.datetime) return { ...direct, replaces, named };
  // A day alone keeps the month and year of the day it replaces, or of the statement when its records share a month.
  const alone = /^(\d{1,2})일(.*)$/.exec(right);
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  const month = replaces?.slice(0, 7) ?? (months.length === 1 ? months[0] : null);
  if (!alone || !month) return null;
  const composed = parseDate(`${+month.slice(0, 4)}년 ${+month.slice(5, 7)}월 ${+alone[1]}일${alone[2]}`, referenceDate);
  return composed.datetime ? { ...composed, replaces, named } : null;
}

/**
 * After a reply that told how to set a day, an hour or a place right ("‘날짜는 11월 13일이에요’처럼 적어 주세요"), one that
 * comes alone ("어제요", "회사예요") is the right one: it is read under the name it was asked for by.
 */
function underItsName(message: string, replied = "") {
  for (const [, name] of TIME_FIX.test(message) ? [] : replied.matchAll(/‘(날짜는|시간은|장소는)\s[^’]+’처럼/g)) {
    const said = sceneOf(message, name === "장소는" ? "장소" : "시점");
    const fits = name === "장소는" ? said?.where : said?.when && HOUR_ALONE.test(said.when) === (name === "시간은");
    if (fits && !said!.labelled) return `${name} ${answerProper(message)}`;
  }
  return message;
}

/**
 * Which records of one message a corrected date belongs to. One message can hold several records
 * with dates of their own: the correction changes the ones on the day it takes back, and nothing
 * when that cannot be told. No `replaces` stands for "every record of the message".
 */
function correctionScope(days: Array<string | null>, fix: { replaces: string | null; named: string | null }): { replaces?: string } | null {
  const dated = [...new Set(days.filter((d): d is string => !!d))];
  if (!dated.length) return {};
  if (fix.replaces) return dated.includes(fix.replaces) ? { replaces: fix.replaces } : null;
  if (fix.named) return null;
  return dated.length === 1 ? { replaces: dated[0] } : null;
}

/** "학교예요", "저녁 8시쯤이에요". */
const isIt = (word: string) => word + (particle(word, "이/가") === "이" ? "이에요" : "예요");
const koreanDay = (datetime: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(calendarDay(datetime) ?? "");
  return m ? `${+m[1]}년 ${+m[2]}월 ${+m[3]}일` : "";
};

/** What is on the timeline, in order of time and in the user's own words. Nothing unfiled is included. */
export function recordedSummary(records: RecordStatus[], unrecorded = 0) {
  const lines: string[] = [];
  if (!records.length) {
    lines.push("아직 타임라인에 기록한 내용이 없어요. 있었던 일을 한 문장 적고 ‘네, 기록해 주세요’를 누르면 여기에 정리돼요.");
  } else {
    const dated = records.filter((r) => r.datetime).sort((a, b) => Date.parse(a.datetime!) - Date.parse(b.datetime!));
    const undated = records.filter((r) => !r.datetime);
    lines.push(`타임라인에 기록한 ${records.length}개를 정리했어요.`);
    dated.slice(0, 8).forEach((r, i) => lines.push(`${i + 1}. ${koreanDay(r.datetime!)} · ‘${coreOf(r.quote)}’`));
    if (dated.length > 8) lines.push(`…외 ${dated.length - 8}개가 더 있어요.`);
    if (undated.length) {
      lines.push(undated.some((r) => r.timeText) ? "날짜를 아직 모르는 기록이에요." : "시점을 아직 적지 않은 기록이에요.");
      undated.slice(0, 5).forEach((r) => lines.push(`· ${r.timeText ? r.timeText + " · " : ""}‘${coreOf(r.quote)}’`));
      if (undated.length > 5) lines.push(`…외 ${undated.length - 5}개가 더 있어요.`);
    }
  }
  if (unrecorded > 0) lines.push(`아직 기록 전인 문장 ${unrecorded}개는 넣지 않았어요.`);
  return lines.join("\n");
}

/** What may stand before the question in its sentence: a greeting, a call, a courtesy, a filler word ("저기요,", "죄송한데", "혹시"). */
const HELP_LEAD =
  "^(?:(?:안녕하세요|안녕하십니까|안녕|ㅎㅇ|하이|그런데|근데|혹시|만약에?|그럼|그러면|여기서?|저기요?|저|아|참|음|죄송한데요?|죄송하지만|죄송합니다만|실례지만|실례합니다만|궁금한\\s*게\\s*있는데요?|질문이?\\s*있는데요?)[,.!\\s]+)*";
/** The vault's own password, lost: not someone's account elsewhere ("제 인스타 비밀번호를 재설정해서"). */
const PASSWORD_LOST = new RegExp(
  `${HELP_LEAD}(?:(?:제|내|저의|나의|이|보관함|앱|여기|이음로그|잠금)\\s*)*(?:의\\s*)?(?:암호|비밀번호|비번|패스워드)(?:을|를|가|이|는|은|도)?\\s*` +
    "(?:잊|까먹|분실|잃어|기억\\s*(?:이\\s*)?안|생각\\s*(?:이\\s*)?안|모르(?:면|겠)|(?:다시\\s*)?찾|재설정|초기화)",
);
/** "타임라인이 뭐예요?": the word opens the question. "어떤 관계도 아니라고" only holds the same letters. */
const whatIs = (term: string) =>
  new RegExp(`${HELP_LEAD}${term}(?:이|가|은|는|이란|란|(?:이)?라는\\s*(?:게|것이|건|거))?\\s*(?:뭐|무엇|뭔|무슨|어떤)`);
const TIMELINE_WHAT = whatIs("타임라인");
const DIAGRAM_WHAT = whatIs("관계도");
/**
 * "자료가 뭐예요?", "어떤 자료요?": the word the assistant's own question uses ("함께 볼 자료가 있나요?"). The
 * whole sentence asks it; "자료는 어떤 사람이 보낸 문자예요" describes the material instead.
 */
const MATERIAL_WHAT = new RegExp(
  `${HELP_LEAD}(?:자료(?:이|가|은|는|이란|란|(?:이)?라는\\s*(?:게|것이|건|거))?\\s*(?:` +
    "뭐(?:예요|에요|야|죠|지요?|임|냐|니)?|뭔가요|뭔데요?|뭡니까|뭔지(?:\\s*(?:잘\\s*)?(?:모르겠어요?|몰라요?|모르겠는데요?))?|무엇(?:인가요|이에요|이죠|입니까)?" +
    "|무슨\\s*(?:뜻|말|의미)(?:이에요|인가요|이죠|예요|에요|이야|임|인지\\s*(?:잘\\s*)?(?:모르겠어요?|몰라요?))?" +
    "|어떤\\s*(?:걸|것을|거를?)\\s*(?:말해요|말하나요|말하는\\s*(?:거|건)\\s*(?:예요|에요|죠|가요)?|말씀하시는\\s*(?:거|건)\\s*(?:예요|에요|죠|가요)?)" +
    ")|(?:어떤|무슨)\\s*자료(?:요|인가요|예요|에요|죠|인데요|를\\s*(?:말하는|말씀하시는)\\s*(?:거|건)\\s*(?:예요|에요|죠|가요)?)?)[?？.!~\\s]*$" +
    `|${HELP_LEAD}자료(?:요|라뇨|라니요)?\\s*[?？]+\\s*$`,
);

const MATERIAL_IS = "자료는 그 일을 보여 주는 캡처나 사진, 문서, 녹음 같은 것이에요. 자료가 없어도 글 기록은 남길 수 있고, 나중에 연결해도 돼요.";

/** Would this be offered as a record if it were the whole message? A greeting, a thanks or a short remark would not. */
function offeredAlone(analysis: Inspection, text: string) {
  if (DECLINE.test(text) || sourceOf(text)) return false;
  const aside = THANKS.test(text) || GREETING.test(text) || HELP.test(text) || UPLOAD_INTENT.test(text) || ANNOUNCE.test(text) || !!openingWords(text);
  if (!tells(analysis) && text.length <= 40 && aside) return false;
  return worthRecording(analysis, text, intentOf(text, analysis), false);
}

/** "어떡해요?" after the question proper: the same question, not a second one. */
const ASKS_ON = /^(?:그럼|그러면|이제|그래서)?\s*(?:저는?|전|제가)?\s*(?:어떡해요?|어떡하죠|어떡하나요|어쩌죠|어쩌나요|어떻게\s*(?:해요|하죠|하나요|할까요|해야\s*(?:해요|하죠|하나요|돼요|되나요|되죠|할까요)|되나요|돼요|되죠|될까요|되는\s*거(?:예요|에요|죠)))[?？.!~\s]*$/;

/**
 * Questions about the app's own words inside a message: the sentences that ask, their fixed answers, and
 * what the other sentences tell. Such a question opens its sentence and has little after the words that
 * open it ("타임라인이 뭔지 모르겠지만 어제 회사에서 넘어졌어요" goes on to tell something), and it is not
 * about what someone did ("관계도가 뭔지 김민수가 저한테 물어봤어요"). A greeting or a remark may stand
 * beside it ("안녕하세요. 타임라인이 뭐예요?", "암호를 잊어버리면 어떻게 돼요? 걱정돼요.").
 *
 * The other sentences have nothing to do with such a question, so what they tell stands on its own: a
 * sentence that says who did something, or that something happened ("어제 회사에서 넘어졌어요."), is kept apart
 * to be offered as a record instead of being lost behind the answer. A remark that explains why one asks ("제가
 * 이런 걸 잘 몰라서 그래요.") is not. Another question among them is reported, not answered here.
 */
function helpBeside(analysis: Inspection, message: string) {
  const asks = /뭐|무엇|뭔|무슨|뜻|의미|어떤|어떻게|어떡|어디|되나|됩니까|돼요|되죠|수\s*있|[?？]/.test(message);
  if (!asks || message.length > 60) return null;
  const answers = analysis.candidates.map((c) =>
    analysis.relations?.some((r) => r.candidateId === c.id)
      ? null
      : helpFor((pattern) => {
          const found = pattern.exec(c.quote);
          return !!found && c.quote.length - found.index - found[0].length <= 18;
        }),
  );
  const given = answers.filter((answer): answer is NonNullable<typeof answer> => !!answer);
  if (!given.length) return null;
  const question = (quote: string) => asksOutright(quote) || ASKS_BY_FORM.test(quote);
  const others = analysis.candidates.filter((_, i) => !answers[i]);
  const kept = others.filter((c) => !question(c.quote));
  const ids = new Set(kept.map((c) => c.id));
  const text = kept.map((c) => c.quote).join(" ");
  const told = { ...analysis, candidates: kept, relations: analysis.relations?.filter((r) => ids.has(r.candidateId)) } as Inspection;
  // What the speaker did counts when it was done to someone; "제가 이런 걸 잘 몰라서 그래요" only explains.
  const acts = told.relations?.some((r) => !FIRST_PERSON.has(r.actor) || (!!r.target && !FIRST_PERSON.has(r.target)));
  const event = kept.length > 0 && (!!acts || kept.some((c) => c.datetime || c.location || happened(c))) && offeredAlone(told, text);
  const links = given.flatMap((answer) => answer.links ?? []).filter((link, i, all) => all.findIndex((l) => l.view === link.view) === i);
  return {
    answer: { text: [...new Set(given.map((answer) => answer.text))].join("\n\n"), ...(links.length ? { links } : {}) } as { text: string; links?: ReplyLink[] },
    asked: analysis.candidates.filter((_, i) => answers[i]).map((c) => c.quote).join(" "),
    text,
    told: event ? told : null,
    /** A question that is not about the app stands beside it ("타임라인이 뭐예요? 신고는 어떻게 하나요?"). */
    more: others.some((c) => question(c.quote) && !ASKS_ON.test(c.quote)),
  };
}

/**
 * What the app's own words mean and what happens to the password: fixed answers, never generated. Null when
 * the message also tells something to record or asks something else, which a fixed answer would pass over.
 */
export function appHelp(message: string, options: Parameters<typeof inspectText>[1] = {}): { text: string; links?: ReplyLink[] } | null {
  if (!message.trim()) return null;
  const found = helpBeside(inspectText(message, options), message);
  return found && !found.told && !found.more ? found.answer : null;
}

function helpFor(asked: (pattern: RegExp) => boolean): { text: string; links?: ReplyLink[] } | null {
  if (asked(PASSWORD_LOST))
    return {
      text: "보관함 암호는 어디에도 보내거나 저장하지 않아요. 그래서 암호를 잊으면 되찾을 방법이 없고, 보관함을 다시 열 수 없어요. 암호를 안전한 곳에 적어 두세요. ‘보관 및 보안’에서 암호화 백업을 받아 둘 수 있지만, 백업 파일도 같은 암호로 잠겨 있어요.",
    };
  if (asked(TIMELINE_WHAT))
    return {
      text: "타임라인은 기록한 일을 날짜순으로 모아 보는 화면이에요. 대화에서 ‘네, 기록해 주세요’라고 답한 내용만 들어가요.",
      links: [{ label: "타임라인 보기", view: "timeline" }],
    };
  if (asked(DIAGRAM_WHAT))
    return {
      text: "관계도는 기록에 나온 사람들과 그 사이에 있었던 일을 선으로 이어 보여 주는 그림이에요.",
      links: [{ label: "자료·관계도 보기", view: "evidence" }],
    };
  if (asked(MATERIAL_WHAT))
    return { text: MATERIAL_IS };
  return null;
}

export async function interviewTurn(input: InterviewInput): Promise<InterviewReply> {
  const guided = Boolean(input.turnId);
  const message = guided ? underItsName(input.message.trim(), input.history?.at(-1)?.reply) : input.message.trim();
  if (!message || message.length > 1000) throw new Error("메시지 길이를 확인해 주세요.");
  const pending = guided ? (input.pending ?? null) : null;
  const flow = composer(message);
  const empty = (analysis: Inspection): Inspection => ({ ...analysis, candidates: [], relations: [] });
  const inspect = (text: string) => inspectText(text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
  /** A statement named by what it tells ("‘어제 김민수가 저를 밀쳤어요’ 기록"), without a question or a greeting written beside it. */
  const nameOf = (text: string) => {
    const { analysis, text: told } = statementOf(text, { referenceDate: input.referenceDate, knownNames: input.knownNames });
    const kept = analysis.candidates.filter((c) => !remark(c.quote));
    return coreOf(kept.length && kept.length < analysis.candidates.length ? kept.map((c) => c.quote).join(" ") : told);
  };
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

  /** When the one record of a statement says it happened, in words. */
  const whenOf = (turnId: string) => {
    const filed = ofScene((input.records ?? []).filter((r) => r.turnId === turnId));
    return filed.length === 1 ? filed[0].timeText : null;
  };
  /** Whatever the assistant was asking stays open across a remark, a request or a rest. */
  const stillOpen = pending
    ? { ask: pending, suggestions: pending.type === "detail" ? (DETAIL_CHIPS[pending.topic] ?? []) : CHIPS[pending.type] }
    : null;
  /** It is put once more after something else was settled, so that one sees what to answer next. */
  const repeatOpen = () => {
    if (pending?.type === "detail") flow.add(ASK_AGAIN[pending.topic] ?? "");
    else if (pending?.type === "evidence") flow.say("ASK_EVIDENCE");
    else if (pending?.type === "link") flow.add(`‘${pending.evidenceName}’의 내용을 이 기록에 연결할지도 골라 주세요.`);
    else if (pending) flow.add(`방금 적으신 ‘${nameOf(pending.text)}’ 내용은 기록으로 남겨 둘까요?`);
  };

  // --- Someone who may be in danger is told where to turn before anything else is read into the message:
  // not a request ("그거 지워 주세요 그냥 죽고 싶어요"), not an answer to what was asked ("아니요, 그냥 죽고
  // 싶어요"), not a question. What someone else said or did ("김민수가 죽이겠다고 했어요") is a statement.
  const inCrisis = CRISIS.test(message);
  if (inCrisis) {
    const analysis = inspect(message);
    // Sentence by sentence: the speaker's own words beside what someone else did ("김민수가 저를 밀쳤어요.
    // 저는 죽고 싶어요.") are not made part of that statement.
    const spoken = analysis.candidates.filter((c) => CRISIS.test(c.quote));
    const others = (id: string) => (analysis.relations ?? []).filter((r) => r.candidateId === id && !FIRST_PERSON.has(r.actor)).map((r) => r.actor);
    if (!spoken.length || spoken.some((c) => !othersWords(c.quote, others(c.id)))) {
      flow.add(CRISIS_REPLY);
      return finish({
        intent: "진술", inspection: empty(analysis), model: GUIDANCE,
        suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
      });
    }
  }

  // A call for rescue with more beside it ("살려주세요 김민수가 저를 때리고 있어요"): where to turn stands above
  // the offer, and is the whole reply when nothing is told that could be filed ("구해 주세요 지금 갇혀 있어요").
  const rescue = guided && RESCUE_BESIDE.test(message);
  if (rescue) {
    const analysis = inspect(message), intent = intentOf(message, analysis);
    if (!worthRecording(analysis, message, intent, true) && !toldBesideQuestion(analysis, message, intent)) {
      flow.add(DANGER_NOW);
      return finish({ intent, inspection: empty(analysis), model: GUIDANCE, suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask });
    }
  }

  /** No one but the speaker is said to have done anything. */
  const ownOnly = (analysis: Inspection) => (analysis.relations ?? []).every((r) => FIRST_PERSON.has(r.actor));

  // --- "Take that back" comes before everything else it could be mistaken for --
  if (guided && message.length <= 60 && CANCEL_RECORD.test(message)) {
    const analysis = inspect(message);
    const last = input.lastRecorded ?? null;
    // "방금" is the record filed last, whichever way it was filed ("모두 기록" and a card file a statement
    // the talk is not about), also while another statement is being offered. Otherwise it is the record
    // under discussion, or else the one filed last. "방금 적은 문장" on offer is that statement itself.
    const justNow = /방금/.test(message) && !(pending?.type === "record" && JUST_SAID.test(message)) && last && last.turnId !== pending?.turnId ? last.turnId : undefined;
    if (pending?.type === "record" && !justNow) {
      // Nothing is filed yet: this is "don't record it".
      flow.say("SKIP_RECORD");
      return finish({ intent: "정정", inspection: empty(analysis), action: { type: "skip", turnId: pending.turnId }, suggestions: CHIPS.question });
    }
    const target = justNow ?? pending?.turnId ?? last?.turnId;
    if (target) {
      // A question about another statement stays open, and the reply says which record went.
      const open = pending && pending.turnId !== target ? pending : null;
      if (open && last) flow.add(`‘${nameOf(last.text)}’ 기록을 타임라인에서 뺐어요. 말씀하신 내용은 대화에 남아 있어요.`);
      else flow.say("UNRECORDED");
      // The statement being offered is still on offer.
      if (open?.type === "record") flow.add(`방금 적으신 ‘${nameOf(open.text)}’ 내용은 기록으로 남겨 둘까요?`);
      return finish({
        intent: "정정", inspection: empty(analysis), action: { type: "unrecord", turnId: target },
        suggestions: open ? (open.type === "detail" ? (DETAIL_CHIPS[open.topic] ?? []) : CHIPS[open.type]) : CHIPS.question,
        ask: open ?? undefined,
      });
    }
  }

  // --- A wish to rest is met at once, before anything is read into it --------
  if (guided && message.length <= 30 && REST.test(message)) {
    flow.add(REST_REPLY);
    return finish({
      intent: "진술", inspection: empty(inspect(message)), model: GUIDANCE, action: { type: "pause" },
      suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
    });
  }

  // --- "Show me what I have": the filed records, and the way to the result screens
  if (guided && message.length <= 40 && SHOW_RESULT.test(message) && !inspect(message).relations?.length) {
    const records = input.records ?? [];
    flow.add(recordedSummary(records, input.unrecorded ?? 0));
    return finish({
      intent: "질문", inspection: empty(inspect(message)), model: RECORD_LIST,
      links: records.length ? [{ label: "타임라인 보기", view: "timeline" }, { label: "정리·내보내기", view: "report" }] : undefined,
      suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
    });
  }

  // --- A corrected date goes onto the record it corrects ---------------------
  const fixes = guided && message.length <= 60 && !asksOutright(message);
  if (fixes && TIME_FIX.test(message)) {
    // A filed record is corrected in place; for a statement still being confirmed the time is kept for filing.
    const target = pending && pending.type !== "record" ? pending : !pending && input.lastRecorded ? input.lastRecorded : null;
    const unfiled = pending?.type === "record" ? pending : null;
    // Words like "어제" in a correction mean what they meant on the day the statement was written.
    const written = (pending ? input.statementDate : input.lastRecorded?.date) ?? input.referenceDate;
    const about = target ?? unfiled;
    // A correction already held for a statement not yet filed stands in for the day it took back.
    const heldDay = unfiled?.datetime ? calendarDay(unfiled.datetime) : null;
    // The times of the records this message holds, to tell which of them the correction is about.
    const held = !about ? []
      : unfiled
        ? recordable(statementOf(unfiled.text, { referenceDate: written, knownNames: input.knownNames }).analysis)
            .map((c) => (heldDay && (!unfiled.replaces || calendarDay(c.datetime) === unfiled.replaces) ? keepingHour(unfiled.datetime!, c.datetime) : c.datetime))
        : (input.records ?? []).filter((r) => r.turnId === about.turnId).map((r) => r.datetime);
    // A caller that does not say which records a turn holds is answered from the statement's own date.
    const times = about && !held.length ? [parseDate(statementOf(about.text, { referenceDate: written, knownNames: input.knownNames }).text, written).datetime] : held;
    const days = times.map(calendarDay);
    const parsed = about ? fixedTime(message, days.filter((d): d is string => !!d), written) : null;
    const corrects = !!parsed?.datetime;
    const scope = corrects ? correctionScope(days, parsed!) : null;
    // The hour told with the day that goes stays with the new one. Of several each record keeps its own.
    const goes = times.filter((t) => scope?.replaces && calendarDay(t) === scope.replaces);
    const datetime = corrects ? keepingHour(parsed!.datetime!, new Set(goes.map(clockTime)).size === 1 ? goes[0] : null) : "";
    const label = corrects ? timeLabel({ ...parsed!, datetime }) : "";
    // The statement under discussion answers for the correction when it holds the day taken back, or
    // when no day is named as wrong. Otherwise the record filed last is tried first: a day named as
    // wrong can point away from the talk ("어제가 아니라 그저께였어요" while another statement is offered).
    const owns = corrects && !!scope && (scope.replaces !== undefined || !(parsed!.replaces || parsed!.named));
    const last = !owns && pending && input.lastRecorded && input.lastRecorded.turnId !== pending.turnId ? input.lastRecorded : null;
    if (last) {
      const lastDays = (input.records ?? []).filter((r) => r.turnId === last.turnId).map((r) => calendarDay(r.datetime)).filter((d): d is string => !!d);
      const fix = fixedTime(message, lastDays, last.date ?? input.referenceDate);
      if (fix?.datetime && fix.replaces && lastDays.includes(fix.replaces)) {
        flow.add(`‘${nameOf(last.text)}’ 기록의 날짜를 고쳤어요.`);
        flow.say("DETAIL_WHEN", { D: timeLabel(fix) });
        repeatOpen();
        return finish({
          intent: "정정", inspection: empty(inspect(message)),
          action: { type: "detail", turnId: last.turnId, datetime: fix.datetime, approximate: fix.isApproximateTime, replaces: fix.replaces },
          suggestions: stillOpen?.suggestions ?? CHIPS.question, ask: stillOpen?.ask,
        });
      }
    }
    if (corrects && !scope) {
      // Nothing is changed on a guess.
      const wrong = parsed!.replaces ? koreanDay(parsed!.replaces) : parsed!.named;
      const known = [...new Set(days.filter((d): d is string => !!d))], holds = known.map(koreanDay).join(", ");
      // Of one day the right one is enough, and the one just told can be tapped.
      const right = wrong && known.length === 1 ? `날짜는 ${isIt(koreanDay(parsed!.datetime!))}` : "";
      flow.add(
        wrong
          ? `‘${nameOf(about!.text)}’의 기록 가운데 ${wrong}로 적힌 것이 없어서 고치지 않았어요. 지금 적혀 있는 날짜는 ${holds}이에요. ${right ? `바꾸려면 ‘${right}’처럼` : "틀린 날짜와 맞는 날짜를 함께"} 적어 주세요.`
          : `‘${nameOf(about!.text)}’에는 날짜가 다른 기록이 여러 개 있어서 어느 기록을 고칠지 알 수 없어요. 틀린 날짜와 맞는 날짜를 함께 적어 주세요.`,
      );
      return finish({
        intent: "정정", inspection: empty(inspect(message)), model: GUIDANCE,
        suggestions: [...(right ? [right] : []), ...(stillOpen?.suggestions ?? [])], ask: stillOpen?.ask,
      });
    }
    if (unfiled && parsed && scope) {
      const original = heldDay && scope.replaces === heldDay ? unfiled.replaces : scope.replaces;
      // One correction is held until the statement is filed; a second one for another record waits for that.
      if (unfiled.replaces && original && unfiled.replaces !== original) {
        flow.add("앞에서 고친 날짜부터 기록에 남길게요. 이 날짜는 기록한 뒤에 다시 말씀해 주세요.");
        flow.say("ASK_RECORD");
        return finish({ intent: "정정", inspection: empty(inspect(message)), suggestions: CHIPS.record, ask: unfiled });
      }
      // Not on the timeline yet: the corrected time is kept with the question and filed with the answer.
      flow.add(`시점을 고쳐 적을게요: ${label}.`);
      flow.say("ASK_RECORD");
      return finish({
        intent: "정정", inspection: empty(inspect(message)), suggestions: CHIPS.record,
        ask: holding(unfiled, { datetime, approximate: parsed.isApproximateTime, ...(original ? { replaces: original } : {}) }),
      });
    }
    if (target && parsed && scope) {
      if (days.some(Boolean)) flow.add("말씀하신 대로 고쳤어요.");
      flow.say("DETAIL_WHEN", { D: label });
      const action: TurnAction = { type: "detail", turnId: target.turnId, datetime, approximate: parsed.isApproximateTime, ...scope };
      // The open question was about the time itself: it is answered, and the next one follows.
      if (pending?.type === "detail" && pending.topic === "시점") {
        const about = statementOf(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames }).analysis;
        const next = continueWithDetail(flow, { turnId: pending.turnId, text: pending.text }, about, [...(input.covered ?? []), "시점"]);
        return finish({ intent: "정정", inspection: empty(about), ...next, action });
      }
      repeatOpen();
      return finish({ intent: "정정", inspection: empty(inspect(message)), action, suggestions: stillOpen?.suggestions ?? CHIPS.question, ask: stillOpen?.ask });
    }
  }
  /**
   * What a message that only says when, where or how the speaker knows adds to one statement. `kept` is what the
   * statement or its record already says otherwise: that is not changed on a word. The reply tells how it is, and
   * `chips` hold the words that do, to be tapped.
   */
  const adds = (said: { scene: Scene | null; basis?: Held["basis"] }, statement: { text: string; written: string }, records: RecordStatus[], held: Held | null, on = input.referenceDate) => {
    const rows = ofScene(records);
    const told = ofScene(statement.text ? recordable(statementOf(statement.text, { referenceDate: statement.written, knownNames: input.knownNames }).analysis) : []);
    const patch: Held = {}, labels: Array<[topic: string, label: string]> = [], kept: string[] = [], chips: string[] = [];
    const keep = (now: string, change: string) => {
      kept.push(`${now} 바꾸려면 ‘${change}’처럼 적어 주세요.`);
      chips.push(change);
    };
    const { when, where } = said.scene ?? {};
    // What a record says already is changed only by a message that sets it right: "장소는 학교예요", "7시가 아니라
    // 8시였어요", "아니요, 학교였어요".
    const wrong = turnedDownFor(message), setRight = !!said.scene?.labelled || SAYS_NO.test(message);
    if (when) {
      // Each sentence with its day, or with the words it tells its time in.
      const times: Array<{ datetime?: string | null; timeText?: string | null }> = held?.datetime || held?.timeText ? [held]
        : rows.length ? rows : told.map((c) => ({ datetime: c.datetime, timeText: toldWhen(c.quote, statement.written) }));
      const days = times.map((t) => calendarDay(t.datetime)), known = [...new Set(days.filter((d): d is string => !!d))];
      const undated = times.filter((t) => !t.datetime), silent = undated.filter((t) => !t.timeText);
      // "저녁 7시쯤이요" adds the hour to a day that has none, for all that happened on that day; so does "어제 저녁 7시요" of yesterday.
      const clocks = new Set(times.map((t) => clockTime(t.datetime))), day = parseDate(when, on);
      const alone = HOUR_ALONE.test(when) || WITHIN_DAY.test(when) || (known.length === 1 && calendarDay(day.datetime) === known[0] && !!hourText(day.datetime));
      const hour = alone && known.length && clocks.size === 1 ? withHour(times[0].datetime!, when, wrong, setRight) : null;
      // "아니요, 어제 회사에서요" sets the day right along with the place.
      const other = !alone && setRight && known.length === 1 && !undated.length && day.datetime && calendarDay(day.datetime) !== known[0] ? day : null;
      if (hour || other) {
        const replaces = held?.datetime ? held.replaces : known[0], time = hour ?? { ...day, datetime: keepingHour(day.datetime!, clocks.size === 1 ? times[0].datetime : null) };
        Object.assign(patch, { datetime: time.datetime, approximate: time.isApproximateTime, ...(replaces ? { replaces } : {}) });
        labels.push(["시점", timeLabel(time)]);
      } else if ((undated.length > 1 && !silent.length) || (alone && !undated.length && clocks.size > 1)) {
        // Of several sentences that each tell a time of their own none takes another.
        kept.push("문장마다 때가 따로 적혀 있어서 그대로 두었어요. 기록한 뒤 타임라인에서 하나씩 고칠 수 있어요.");
      } else if (undated.length || !times.length) {
        const words = undated.length === 1 ? undated[0].timeText : null;
        const read = readDetail("시점", when, on, words);
        if (read?.datetime) Object.assign(patch, { datetime: read.datetime, approximate: read.approximate });
        else if (read?.timeText) patch.timeText = togetherWhen(words, read.timeText, true);
        if (read) labels.push(["시점", patch.timeText ?? read.label]);
      } else if (alone && hourText(times[0].datetime)) {
        const now = `시각은 지금 ${hourText(times[0].datetime)}로 적혀 있어요.`, read = withHour(times[0].datetime!, when, null, true);
        if (read && clockTime(read.datetime) !== clockTime(times[0].datetime)) keep(now, `시간은 ${isIt(when)}`);
        // "1시" of a record at nine in the evening may be either one.
        else kept.push(!read && halfOpen(when) ? `${now} 바꾸려면 ‘시간은 저녁 8시예요’처럼 오전·오후를 함께 적어 주세요.` : now);
      } else if (calendarDay(day.datetime) !== known[0]) {
        const now = `날짜는 지금 ${known.map(koreanDay).join(", ")}로 적혀 있어요.`;
        if (known.length === 1 && day.datetime) keep(now, `날짜는 ${isIt(when)}`);
        else kept.push(`${now} ${alone ? "시각도 남기려면 ‘저녁 7시쯤’처럼 적어 주세요." : "다른 날이면 ‘날짜는 11월 13일이에요’처럼 적어 주세요."}`);
      } else kept.push(`날짜는 ${koreanDay(known[0])}로 적혀 있어요.`);
    }
    if (where) {
      const at: Array<{ location?: string | null }> = held?.location ? [held] : rows.length ? rows : told;
      const places = [...new Set(at.map((r) => r.location).filter((p): p is string => !!p))], same = places.length === 1 && at.every((r) => r.location);
      const turned = !!wrong && places.some((p) => p.includes(wrong) || wrong.includes(p));
      // "회사 주차장이요" tells more of "회사", and "회사요" says no more than "회사 주차장" does.
      const holds = (whole: string, part: string) => part.split(" ").every((word) => whole.split(" ").includes(word));
      const stated = places.find((p) => holds(p, where)), finer = same && !stated && holds(where, places[0]);
      if (turned ? same : !at.length || takesPlace(at).some((r) => !r.location) || (same && setRight) || finer) {
        patch.location = where;
        labels.push(["장소", where]);
      } else if (stated) kept.push(`장소는 ‘${stated}’${particle(stated, "으로/로")} 적혀 있어요.`);
      else if (same) keep(`장소는 지금 ‘${places[0]}’${particle(places[0], "으로/로")} 적혀 있어요.`, `장소는 ${isIt(where)}`);
      else kept.push("문장마다 장소가 따로 적혀 있어서 그대로 두었어요. 기록한 뒤 타임라인에서 하나씩 고칠 수 있어요.");
    }
    if (said.basis) {
      patch.basis = said.basis;
      labels.push(["알게 된 경위", said.basis]);
    }
    return { patch, labels, kept, chips };
  };

  // --- A message that is nothing but when, where or how the speaker knows ("어제요", "회사에서요", "제가 직접
  // 봤어요") belongs to the statement being talked about, whatever was being asked. It is no record of its own.
  // A day set right that could not be read ("12일이 아니라 13일이었어요" of a record without a month) is asked again below.
  const scene = guided && !(TIME_FIX.test(message) && (pending || input.lastRecorded)) ? sceneOf(message, pending?.type === "detail" ? pending.topic : pending?.type) : null;
  const basis = (guided && sourceOf(message)) || undefined;
  const topics = [...(scene?.when ? ["시점"] : []), ...(scene?.where ? ["장소"] : []), ...(basis ? ["알게 된 경위"] : [])];
  // An answer to what was asked, and nothing beside it, is read below.
  if (topics.length && !(pending?.type === "detail" && topics.every((t) => t === pending.topic))) {
    const written = input.statementDate ?? input.referenceDate;
    if (pending?.type === "record") {
      const { patch, labels, kept, chips } = adds({ scene, basis }, { text: pending.text, written }, [], pending);
      if (labels.length) flow.add(`${asObject(labels.map(([topic]) => topic))} 함께 적어 둘게요: ${labels.map(([, label]) => label).join(", ")}.`);
      for (const line of kept) flow.add((/^문장/.test(line) ? "" : "이 문장의 ") + line);
      flow.say("ASK_RECORD");
      return finish({ intent: "진술", inspection: empty(inspect(message)), suggestions: [...chips, ...CHIPS.record], ask: holding(pending, patch) });
    }
    const filed = pending ?? (basis || (scene && (scene.back || scene.labelled || setsRight(message))) ? input.lastRecorded : null);
    if (filed) {
      const rows = (input.records ?? []).filter((r) => r.turnId === filed.turnId);
      const { patch, labels, kept, chips } = adds({ scene, basis }, { text: filed.text, written: pending ? written : (input.lastRecorded?.date ?? written) }, rows, null);
      // With no question open the reply names the record it speaks of.
      if (!pending && labels.length) flow.add(`‘${nameOf(filed.text)}’ 기록에 ${asObject(labels.map(([topic]) => topic))} 적어 두었어요: ${labels.map(([, label]) => label).join(", ")}.`);
      else for (const [topic, label] of labels) flow.say(topic === "시점" ? "DETAIL_WHEN" : topic === "장소" ? "DETAIL_WHERE" : "DETAIL_SOURCE", { D: label });
      for (const line of kept) flow.add((/^문장/.test(line) ? "" : pending ? "기록의 " : `‘${nameOf(filed.text)}’ 기록의 `) + line);
      const action: TurnAction | undefined = labels.length ? { type: "detail", turnId: filed.turnId, ...patch } : undefined;
      const about = statementOf(filed.text, { referenceDate: written, knownNames: input.knownNames }).analysis;
      if (pending?.type === "detail" && topics.includes(pending.topic))
        return finish({ intent: "진술", inspection: empty(about), ...continueWithDetail(flow, { turnId: filed.turnId, text: filed.text }, about, [...(input.covered ?? []), ...topics], whenOf(filed.turnId)), action });
      repeatOpen();
      return finish({ intent: "진술", inspection: empty(about), action, suggestions: [...chips, ...(stillOpen?.suggestions ?? CHIPS.question)], ask: stillOpen?.ask });
    }
    // Nothing to belong to yet: it is kept for the statement that follows.
    const { labels } = adds({ scene, basis }, { text: "", written }, [], null);
    flow.add(`다음 문장과 함께 적어 둘게요: ${labels.map(([, label]) => label).join(", ")}.`);
    flow.add(GO_ON);
    return finish({ intent: "진술", inspection: empty(inspect(message)), model: GUIDANCE, suggestions: [] });
  }

  // A correction that could not be read is asked again. It is never taken for an answer or for a new
  // statement: "12일이 아니라 다음 날이었어요" would otherwise be offered as a record of its own.
  const toFix = TO_FIX.exec(message)?.[1];
  const unread = TIME_FIX.test(message) ? "month" : toFix ? "told" : FIX_SHAPE.test(message) ? "shape" : null;
  if (fixes && (pending || input.lastRecorded) && unread && ownOnly(inspect(message))) {
    flow.add(
      unread === "month"
        ? "맞는 날짜를 읽지 못해서 고치지 않았어요. ‘날짜는 11월 13일이에요’처럼 달과 날을 함께 적어 주세요."
        : toFix
          ? /장소|위치/.test(toFix) ? "맞는 장소를 알려 주세요. ‘장소는 ○○예요’처럼 적어 주시면 기록의 장소를 고쳐 적을게요."
            : /시간|시각/.test(toFix) ? "맞는 시각을 알려 주세요. ‘시간은 저녁 7시쯤이에요’처럼 적어 주시면 기록의 시각을 고쳐 적을게요."
              : "맞는 날짜를 알려 주세요. ‘날짜는 11월 13일이에요’처럼 적어 주시면 기록의 날짜를 고쳐 적을게요."
          : "날짜를 고치려는 말씀으로 보이는데 정확히 읽지 못했어요. ‘12일이 아니라 13일이었어요’처럼 틀린 날짜와 맞는 날짜만 적어 주세요.",
    );
    return finish({
      intent: "정정", inspection: empty(inspect(message)), model: GUIDANCE,
      suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask,
    });
  }

  // With no question open, a wish to cancel or to set the words right is said of the record filed last. It is
  // told how that is done: nothing is taken off the timeline on a guess.
  if (guided && !pending && input.lastRecorded && message.length <= 40) {
    const last = input.lastRecorded, other = NOT_BUT.exec(message)?.[1];
    const named = !!other && !!statementOf(last.text, { referenceDate: last.date ?? input.referenceDate, knownNames: input.knownNames }).analysis.relations?.some((r) => r.actor === other || r.target === other);
    const line = takesAway(message) && offerReply(message) === "deny" ? takeBackLine(nameOf(last.text))
      : named || (MISTOLD.test(message) && /이름|사람|문장|내용|기록|글|적|쓸|썼|말했|말할|말씀|착각|헷갈|고치|고쳐|고칠|수정|바꾸|바꿔|바꿀/.test(message)) ? rewriteLine(`‘${nameOf(last.text)}’ 기록의`) : null;
    if (line) {
      flow.add(line);
      return finish({ intent: "정정", inspection: empty(inspect(message)), model: GUIDANCE, suggestions: [CHIPS.takeBack] });
    }
  }

  // "파일이 안 올라가요", "올릴 줄 몰라요": how to attach is told whatever is being asked, which stays open.
  // Asked for material, "이거 어떻게 해요?" can mean nothing else.
  const toAttach = cannotAttach(message) || (pending?.type === "evidence" && HOW_TO_DO.test(message)) ? await guideText("app-attach") : null;
  if (toAttach) {
    flow.add(toAttach);
    return finish({ intent: "질문", inspection: empty(inspect(message)), model: GUIDANCE, suggestions: stillOpen?.suggestions ?? [], ask: stillOpen?.ask });
  }

  /** The message answers nothing: it tells something new while a detail was being asked about. */
  let anew = false;
  // --- A short answer to what the assistant just asked -----------------------
  if (pending && message.length <= 120) {
    const short = message.length <= 40;
    const statement = { turnId: pending.turnId, text: pending.text };
    const about = statementOf(pending.text, { referenceDate: input.statementDate ?? input.referenceDate, knownNames: input.knownNames }).analysis;
    /** The next detail of this statement that is still open. */
    const goOn = (...settled: string[]) => continueWithDetail(flow, statement, about, [...(input.covered ?? []), ...settled], whenOf(pending.turnId));
    const act = pending.type === "link" && NOT_THIS.test(message) ? "deny" : replyAct(message, pending.type);
    // Said of the record just filed, "취소할게요" may mean the record or only the question: both are left open.
    if ((pending.type === "evidence" || pending.type === "detail") && act === "deny" && takesAway(message)) {
      flow.add(takeBackLine(nameOf(pending.text)) + " 그대로 두려면 이어서 답해 주시면 돼요.");
      return finish({ intent: "진술", inspection: empty(about), model: GUIDANCE, suggestions: [CHIPS.takeBack, ...stillOpen!.suggestions], ask: pending });
    }
    // What is asked, or why, is told in plain words; the question stays open.
    if (WHY.test(message)) {
      flow.add(
        pending.type === "record" ? "방금 적어 주신 내용을 타임라인에 기록할지 여쭤봤어요. 기록한 내용은 타임라인과 보고서에서 다시 볼 수 있고, 기록하지 않아도 대화는 그대로 남아요."
        : pending.type === "detail" ? "방금 기록한 일을 나중에 설명하기 쉽도록 여쭤봤어요. " + (ASK_AGAIN[pending.topic] ?? "") + " 모르시면 비워 두셔도 괜찮아요."
        : pending.type === "link" ? `올려 두신 ‘${pending.evidenceName}’에 방금 기록한 일과 이어지는 내용이 있어서 연결할지 여쭤봤어요. 연결하면 타임라인에서 함께 볼 수 있고, 연결하지 않아도 자료는 그대로 남아요.`
        : "방금 기록한 일과 함께 볼 녹음, 캡처, 문자 같은 것이 있는지 여쭤봤어요. 없어도 괜찮아요.",
      );
      return finish({ intent: "질문", inspection: empty(about), model: GUIDANCE, suggestions: stillOpen!.suggestions, ask: pending });
    }
    if (pending.type === "evidence" && short && asksWhatCounts(message)) {
      flow.add(MATERIAL_IS);
      return finish({ intent: "질문", inspection: empty(about), model: GUIDANCE, suggestions: CHIPS.evidence, ask: pending });
    }
    if (pending.type === "record" && LEAVE_OUT.test(message)) {
      flow.add("기록은 적어 주신 문장 그대로 남아요. 빼고 싶은 말이 있으면 그 말을 뺀 문장으로 다시 적어 주세요.");
      return finish({ intent: "정정", inspection: empty(about), model: GUIDANCE, suggestions: CHIPS.record, ask: pending });
    }
    // "김민수가 아니라 박지훈이에요": the sentence itself has to be told again.
    const swapped = NOT_BUT.exec(message)?.[1];
    const person = !!swapped && (about.relations ?? []).some((r) => r.actor === swapped || r.target === swapped);
    if ((pending.type === "evidence" || pending.type === "detail") && (MISTOLD.test(message) || person)) {
      flow.add(rewriteLine("기록한"));
      return finish({ intent: "정정", inspection: empty(about), model: GUIDANCE, suggestions: [CHIPS.takeBack, ...stillOpen!.suggestions], ask: pending });
    }
    if (pending.type === "record" && (MISTOLD.test(message) || (swapped && !tellsAct(message)))) {
      flow.add("알겠어요. 이 문장은 기록하지 않을게요. 맞는 내용으로 한 문장을 다시 적어 주세요.");
      return finish({ intent: "정정", inspection: empty(about), model: GUIDANCE, action: { type: "skip", turnId: pending.turnId }, suggestions: [] });
    }
    if (pending.type === "record" && act !== "other") {
      if (act === "have" || act === "lack") {
        // An answer about material does not say whether to file the statement.
        flow.say("CLARIFY");
        return finish({ intent: "진술", inspection: empty(about), suggestions: CHIPS.record, ask: pending });
      }
      if (act === "defer") {
        // "나중에 할게요" is not a no: the statement stays unfiled and is still counted among those waiting.
        flow.add("알겠어요. 이 내용은 아직 기록하지 않았어요. 나중에 이 메시지 아래의 ‘타임라인에 기록’이나 대화 위쪽의 ‘모두 기록’을 누르면 남길 수 있어요.");
        return finish({ intent: "진술", inspection: empty(about), model: GUIDANCE, suggestions: CHIPS.question });
      }
      if (act !== "affirm") {
        flow.say("SKIP_RECORD");
        return finish({ intent: "진술", inspection: empty(about), action: { type: "skip", turnId: pending.turnId }, suggestions: CHIPS.question });
      }
      flow.say("RECORDED");
      const corrected = heldOf(pending);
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
        const next = goOn();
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
        const next = goOn();
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "text-only", turnId: pending.turnId } });
      }
      if (act === "defer" || act === "unsure") {
        flow.say("LATER");
        // Footage is erased within weeks, so what can be asked for now is told at once.
        if (/CCTV|씨씨티비|블랙박스/i.test(message)) flow.add((await guideText("cctv", [0, 2])) ?? "");
        const next = goOn();
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
      flow.say("ASK_ATTACH");
      return finish({
        intent: "자료 설명", inspection: empty(about), action: { type: "attach", turnId: pending.turnId },
        suggestions: ["지금은 없어요", "나중에 할게요"], ask: { type: "evidence", ...statement },
      });
    }
    if (pending.type === "detail" && (!asksOutright(message) || act === "unsure")) {
      // A new statement is not an answer; it starts its own record below. It is one when it tells
      // of something another person did or of another kind of act than the statement being asked
      // about, when it goes on from it ("그리고", "또"), when it is long, or when it holds no answer
      // at all. What the speaker did in passing ("제가 퇴근할 때") and a bare place or time tell
      // when and where, not a new event.
      const told = inspect(setsRight(message) ? answerProper(message) : message);
      const said = told.relations ?? [];
      const known = about.relations ?? [];
      const eventful = said.filter(
        (r) => r.kind !== "other" && !(pending.topic === "알게 된 경위" && (r.kind === "communication" || FIRST_PERSON.has(r.actor))),
      );
      // "오늘 처음이에요" says when; said of anything else it is a first-time user's remark.
      const remarks = aside(message) && !(pending.topic === "시점" && /^오늘(?:이)?\s*처음/.test(message));
      const people = [...(input.knownNames ?? []), ...known.flatMap((r) => [r.actor, r.target].filter((name): name is string => !!name))];
      const holdsAnswer = !remarks && !!readDetail(pending.topic, message, input.referenceDate, null, people);
      // Asked how one knows, "그 뒤에 친구한테 들었어요" says it: what follows its first words is a source and nothing else.
      const goesOn = CONTINUES.test(message) && !(pending.topic === "알게 된 경위" && sourceOf(message.replace(CONTINUES, "").trim()));
      // What the speaker did counts when it was done to someone ("제가 김민수를 때렸어요"), not when it only
      // sets the scene ("제가 일하는 편의점에서요").
      const differs = eventful.some(
        (r) =>
          !known.some((k) => k.kind === r.kind && k.actor === r.actor) &&
          (!FIRST_PERSON.has(r.actor) || (!!r.target && !FIRST_PERSON.has(r.target))),
      );
      // "어제 제가 먼저 밀었어요" says who began, or that the speaker struck as well.
      const began = ownBlow(message) && !known.some((k) => FIRST_PERSON.has(k.actor));
      // One that names no one tells something new when it speaks of something else than the statement does
      // ("오늘은 회사에서 해고당했어요"), or goes on from it: its day and place are not the statement's.
      const earlier = statementOf(pending.text, { referenceDate: input.referenceDate, knownNames: input.knownNames }).text;
      const other = (c: { quote: string }) => goesOn || !speaksOf(c.quote, earlier);
      // "직접 당했어요" says how one knows of the statement. "왕따 당했어요" tells of something else that was done to the speaker.
      const source = pending.topic === "알게 된 경위" && !goesOn && holdsAnswer && !told.candidates.some((c) => wentThrough(c.quote) && other(c));
      const elsewhere = !eventful.length && !ANSWER_FORM.test(message) && !source && told.candidates.some((c) => happened(c) && other(c));
      anew = elsewhere || began || (eventful.length > 0 && !ANSWER_FORM.test(message) && (differs || !short || !holdsAnswer || goesOn));
      const answersOnly = !anew && !remarks;
      // "아니요, 학교 앞이었어요" answers after its "no"; "아니요" alone leaves the detail open.
      const passes = (["unsure", "deny", "defer"].includes(act) && !(act === "deny" && holdsAnswer)) || (!holdsAnswer && leavesOpen(message));
      if (!anew && (DECLINE.test(message) || (short && !remarks && passes))) {
        flow.say("PAUSE");
        const next = goOn(pending.topic);
        return finish({ intent: "진술", inspection: empty(about), ...next, model: GUIDANCE });
      }
      // What one record already tells of its time goes with the answer: the year a day is of, or "작년" before "여름이요".
      const filed = ofScene((input.records ?? []).filter((r) => r.turnId === pending.turnId));
      const toldTime = pending.topic !== "시점" ? null : filed.length === 1 ? filed[0].timeText : ofScene(recordable(about)).length === 1 ? toldWhen(pending.text, input.statementDate ?? input.referenceDate) : null;
      const foundOut = pending.topic === "시점" && FOUND_OUT.test(message) && !FOUND_OUT.test(pending.text);
      const detail = answersOnly && !foundOut ? readDetail(pending.topic, message, input.referenceDate, toldTime, people) : null;
      if (detail) {
        if (detail.timeText) detail.timeText = detail.label = togetherWhen(toldTime, detail.timeText, true);
        const { label, ...patch } = detail;
        flow.say(pending.topic === "시점" ? "DETAIL_WHEN" : pending.topic === "장소" ? "DETAIL_WHERE" : "DETAIL_SOURCE", { D: label });
        const next = goOn(pending.topic);
        return finish({ intent: "진술", inspection: empty(about), ...next, action: { type: "detail", turnId: pending.turnId, ...patch } });
      }
      // What was asked is still to be said: a bare yes, a place or a day only turned down, someone who did not see it,
      // someone else who did.
      const again = !answersOnly || !short ? null
        : foundOut ? "그 일을 알게 되신 때군요. 그 일이 있었던 때는 언제쯤인지 적어 주세요. 모르시면 비워 두셔도 괜찮아요."
        : pending.topic === "알게 된 경위" && notFirsthand(message) ? "직접 보신 일은 아니군요. 다른 분께 들으셨는지, 자료에서 확인하셨는지 적어 주세요."
        : act === "affirm" || HAS_ONE.test(message) || (pending.topic === "알게 된 경위" && seenByOther(message)) ? "네, " + ASK_AGAIN[pending.topic]
        : TURNED_DOWN.test(message) ? "그렇군요. 그럼 " + ASK_AGAIN[pending.topic] : null;
      if (again && ASK_AGAIN[pending.topic]) {
        flow.add(again);
        const chips = DETAIL_CHIPS[pending.topic] ?? [];
        return finish({
          intent: "진술", inspection: empty(about), model: GUIDANCE, topic: pending.topic, ask: pending,
          suggestions: pending.topic === "알게 된 경위" && notFirsthand(message) ? chips.slice(1) : chips,
        });
      }
      // An answer that cannot be put on the record is not thrown away or guessed at, and one that is
      // an answer by its form ("박지훈이 퇴근할 때쯤이었어요") is not offered as a record of its own.
      if (answersOnly && (!said.length || ANSWER_FORM.test(message))) {
        flow.say("DETAIL_KEPT");
        const next = goOn(pending.topic);
        return finish({ intent: "진술", inspection: empty(about), ...next });
      }
    }
  }

  // --- A new turn --------------------------------------------------------------
  const analysis = inspect(message);
  const intent = intentOf(message, analysis);
  if (DECLINE.test(message)) {
    flow.say("PAUSE");
    return finish({ intent, inspection: empty(analysis), model: GUIDANCE, suggestions: ["다른 장면을 이야기할게요", CHIPS.question[0]] });
  }

  // A question or a greeting in the middle of a record leaves what was being asked open.
  const open = stillOpen;
  // What the app's own words mean, and what happens to the password, is answered by rule: one sentence
  // of the message asks it. A sentence that tells what someone did is a statement, whatever app word it holds.
  const appAsked = inCrisis ? null : helpBeside(analysis, message);
  // What the message tells beside that question is offered as a record further down, under the answer.
  if (appAsked && !(guided && appAsked.told)) {
    flow.add(appAsked.answer.text);
    // A question about something else is not passed over in silence.
    if (appAsked.more) flow.add("\n\n함께 물어보신 다른 질문은 따로 한 번 더 보내 주시면 이어서 답해 드릴게요.");
    return finish({
      intent: "질문", inspection: empty(analysis), model: APP_GUIDE, links: appAsked.answer.links,
      // The chips that ask about the records have nothing to answer from before there is a record.
      suggestions: open?.suggestions ?? (input.records?.length ? CHIPS.question : CHIPS.start), ask: open?.ask,
    });
  }
  // The opening words are whole messages of their own. What the engine reads into "제가 쓴 거 누가 봐요?" is the
  // speaker's own writing, not something that happened.
  const opener =
    ownOnly(analysis) && message.length <= 40 ? openingWords(message, !open && !input.records?.length && !input.unrecorded && !input.lastRecorded) : null;
  if (opener) {
    const guide =
      opener === "rescue" || opener === "ready" ? null : await guideText(opener === "what" ? "app-ai" : opener === "private" ? "app-privacy" : "app-start");
    // A greeting is returned before the answer.
    const hello = /안녕|ㅎㅇ|하이/.test(OPENING_LEAD.exec(message.trim())?.[0] ?? "");
    if (hello && (guide || opener === "ready")) flow.add("안녕하세요.");
    if (opener === "rescue") flow.add(DANGER_NOW);
    else if (opener === "ready") flow.say("INVITE");
    else if (!guide) flow.say("GREET");
    else flow.add((opener === "plea" ? "네, 도와드릴게요. " : "") + guide);
    return finish({
      intent: "질문", inspection: empty(analysis), model: guide ? APP_GUIDE : GUIDANCE,
      suggestions: opener === "rescue" ? [] : opener === "what" || opener === "private" ? CHIPS.start : [CHIPS.start[1]], ...open,
    });
  }
  // What a message tells beside what it asks is offered further down, whatever words of a remark it holds.
  const beside = guided ? toldBesideQuestion(analysis, message, intent) : null;
  if (!beside && !tells(analysis) && message.length <= 40) {
    if (THANKS.test(message)) {
      const said = await converse(input, message);
      if (said) return converseWith(said, { intent: "진술", inspection: empty(analysis), ...open }, open?.suggestions ?? CHIPS.question);
      flow.say("WELCOME");
      return finish({ intent: "진술", inspection: empty(analysis), model: GUIDANCE, suggestions: CHIPS.question, ...open });
    }
    if (GREETING.test(message) || HELP.test(message)) {
      const said = await converse(input, message);
      if (said) return converseWith(said, { intent: "질문", inspection: empty(analysis), ...open }, open?.suggestions ?? [CHIPS.start[1]]);
      flow.say("GREET");
      return finish({ intent: "질문", inspection: empty(analysis), model: GUIDANCE, suggestions: [CHIPS.start[1]], ...open });
    }
    if (UPLOAD_INTENT.test(message)) {
      flow.say("ASK_UPLOAD");
      return finish({ intent: "자료 설명", inspection: empty(analysis), model: GUIDANCE, action: { type: "attach" }, suggestions: [] });
    }
    if (ANNOUNCE.test(message)) {
      flow.say("INVITE");
      return finish({ intent: "진술", inspection: empty(analysis), model: GUIDANCE, suggestions: [CHIPS.start[1]] });
    }
  }

  const documents = contextDocuments(input);
  /** An answer drawn from a passage of the guide or from a tool. A free reply would only ask for what the message has already told. */
  const drawn = async (text: string, { asked = true, about = message } = {}) => {
    const said = await converse(input, text);
    const strays = said?.sources.some((s) => SUBJECT[s.id.split(".")[0]]?.test(about) === false || (!asked && ASKED_ONLY.test(s.id)));
    return said && !strays && (said.mode === "grounded" || said.fixed === "tool") ? said : null;
  };
  /** "어디에 신고해요?" does not say what it asks about: read with what was just told, it finds the passage on that matter. */
  const onMatter = (said: ChatReply | null) => (said?.sources.some((s) => /\.(?:do|evidence|help)$/.test(s.id)) ? said : null);
  const aboutMatter = async () => {
    const before = input.history?.at(-1)?.text;
    const told =
      pending?.text ?? input.lastRecorded?.text ?? (before && (tells(inspect(before)) || onMatter(await drawn(before, { about: before }))) ? before : undefined);
    return told ? onMatter(await drawn(`${told} ${message}`, { about: told })) : null;
  };
  /** Adds the words of such an answer above the offer, and counts them with the sentences of the reply. */
  const withPassage = (said: ChatReply, reply: InterviewReply): InterviewReply => {
    const spoken = said.text.split(/(?<=[.?!])\s+/).filter(Boolean).length;
    return { ...reply, wording: { model: (reply.wording?.model ?? 0) + (said.mode === "fixed" ? 0 : spoken), total: (reply.wording?.total ?? 0) + spoken } };
  };
  /**
   * When, where and how the speaker knows, told beside this statement in sentences of their own ("김민수가 저를
   * 때렸어요. 어제 일이에요."), or just before it with nothing to belong to yet ("어제요", then "학교에서요").
   */
  const around = (told: Inspection) => {
    const said: Scene = { back: false, labelled: false };
    let on: string | undefined, basis: Held["basis"];
    const filed = recordable(told);
    for (const { quote } of told.candidates.filter((c) => !filed.includes(c))) {
      const scene = sceneOf(quote);
      said.when ??= scene?.when;
      said.where ??= scene?.where;
      basis ??= sourceOf(quote) ?? undefined;
    }
    for (const turn of [...(input.history ?? [])].reverse()) {
      const kept = !!turn.reply?.includes(GO_ON), earlier = kept ? sceneOf(turn.text) : null;
      // It waits through a greeting or a question, and went with the first statement after it.
      if (!kept && tells(inspect(turn.text))) break;
      if (!said.when && earlier?.when) [said.when, on] = [earlier.when, turn.date];
      said.where ??= earlier?.where;
      if (kept) basis ??= sourceOf(turn.text) ?? undefined;
    }
    return adds({ scene: said, basis }, { text: message, written: input.referenceDate }, [], null, on);
  };
  /** Reflects the first sentence worth filing and asks whether to file what the message tells. Returns what goes onto the record with it. */
  const offerRecord = (told: Inspection): Held => {
    const all = recordable(told), target = all.find((c) => tellsWho(told, c)) ?? all[0];
    flow.say(reflectAct(told, target.id), { Q: coreOf(target.quote) });
    // One sentence about what two people did cannot say who did what to whom.
    const blurred = told.relations?.some((r) => r.candidateId === target.id && r.polarity === "uncertain" && !r.target && !secondHand(target.quote));
    if (blurred) flow.add("한 문장에 두 사람의 일이 함께 있어요. 한 가지씩 나눠 적으면 누가 무엇을 했는지 더 정확히 남길 수 있어요.");
    if (all.length > 1) flow.add(`이 메시지에서 기록할 수 있는 문장은 모두 ${all.length}개예요.`);
    const { patch, labels } = around(told);
    // The statement's own place is nearer to what happened than one told beside it.
    const own = ofScene(all).some((c) => c.location);
    if (own) delete patch.location;
    const taken = labels.filter(([topic]) => !(own && topic === "장소"));
    if (taken.length) flow.add(`말씀하신 ${asObject(taken.map(([topic]) => topic))} 함께 적어 둘게요: ${taken.map(([, label]) => label).join(", ")}.`);
    flow.say("ASK_RECORD");
    return patch;
  };
  // --- A message that tells what someone did and also asks something gets both: the question is answered
  // where an answer is found, and what was told is offered as a record. Read as a question only, the
  // statement was lost, and the reply could ask for the very sentence that had just been written.
  if (beside) {
    if (rescue) flow.add(DANGER_NOW + "\n\n");
    const extra: Pick<InterviewReply, "evidenceQuotes" | "sources" | "links"> = {};
    let answer = "", passage: ChatReply | null = null;
    const help = appHelp(beside.asked);
    const procedure = !help && isLegalQuestion(beside.asked) && asksProcedure(beside.asked);
    const how = !procedure ? null : BARE_REPORT.test(beside.asked) ? onMatter(await drawn(message)) : ((await drawn(beside.asked)) ?? (await drawn(message)));
    const steps = procedure && !how ? await reportGuide(beside.asked) : null;
    if (help) {
      answer = help.text;
      extra.links = help.links;
    } else if (how) {
      answer = how.text;
      passage = how;
      if (how.sources.length) extra.sources = how.sources;
    } else if (steps) {
      answer = steps;
    } else if (isLegalQuestion(beside.asked)) {
      answer = (await legalAnswer(beside.asked, [message, ...documents.map((d) => d.text)].join("\n").slice(0, 20000))).answer;
    } else {
      const reply = answerQuestion(beside.asked, documents, { referenceDate: input.referenceDate, records: input.records });
      const found = reply.method !== "no-evidence";
      // The question alone finds its passage more often than the whole message does.
      const said = found && RECORD_CUE.test(beside.asked) ? null : ((await drawn(beside.asked)) ?? (found ? null : await drawn(message)));
      if (said) {
        answer = said.text;
        passage = said;
        if (said.sources.length) extra.sources = said.sources;
      } else if (found) {
        answer = reply.answer;
        extra.evidenceQuotes = reply.evidenceQuotes;
      }
    }
    // The answer stands in a paragraph of its own, above the offer the quick replies belong to.
    if (answer.trim()) flow.add(answer.trim() + "\n\n");
    else if (!rescue) {
      if (!input.history?.length) flow.say("ACK");
      // A question that was asked outright and found no answer is not passed over in silence.
      if (beside.marked) flow.add("물어보신 것에는 제가 답을 찾지 못했어요.\n\n");
    }
    const held = offerRecord(beside.analysis);
    const reply = finish({
      intent: "진술", inspection: beside.analysis, suggestions: CHIPS.record, ...extra,
      ask: { type: "record", turnId: input.turnId!, text: message, ...held },
    });
    return passage ? withPassage(passage, reply) : reply;
  }
  if (intent === "질문" || asksOutright(message)) {
    if (isLegalQuestion(message)) {
      const how = !asksProcedure(message) ? null : BARE_REPORT.test(message) ? await aboutMatter() : await converse(input, message);
      if (how?.mode === "grounded" && !how.sources.some((s) => ABOUT_APP.test(s.id))) return converseWith(how, { intent: "질문", inspection: empty(analysis), ...open }, open?.suggestions ?? CHIPS.question);
      const steps = await reportGuide(message);
      if (steps) {
        flow.add(steps);
        return finish({ intent: "질문", inspection: empty(analysis), model: APP_GUIDE, suggestions: CHIPS.question, ...open });
      }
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

  if (guided && worthRecording(analysis, message, intent, pending?.type === "detail" && !anew && message.length <= 120)) {
    // A few words on what one went through ("보이스피싱 당했어요") find the passage on what to do first; it stands above the offer.
    const few = message.length < 15 && !analysis.relations?.length && !analysis.candidates.some((c) => c.datetime);
    const passage = few ? await drawn(message, { asked: false }) : null;
    if (rescue) flow.add(DANGER_NOW + "\n\n");
    if (passage) flow.add(passage.text.trim() + "\n\n");
    else if (!rescue) opening();
    const held = offerRecord(analysis);
    const reply = finish({
      intent, inspection: analysis, suggestions: CHIPS.record, ...(passage ? { sources: passage.sources } : {}),
      ask: { type: "record", turnId: input.turnId!, text: message, ...held },
    });
    return passage ? withPassage(passage, reply) : reply;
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
      return finish({ intent, inspection: empty(analysis), model: GUIDANCE, suggestions: [CHIPS.start[1]], ...open });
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
  /** The statement the file was attached to, if any, and when its record says it happened where it names no day. */
  statement?: { turnId: string; text: string; when?: string | null } | null;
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
  const about = statementOf(input.statement.text, { referenceDate: input.referenceDate, knownNames: input.knownNames }).analysis;
  const next = continueWithDetail(flow, input.statement, about, input.covered ?? [], input.statement.when);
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
