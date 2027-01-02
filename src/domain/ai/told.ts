/**
 * Which sentences of a message tell that something happened, and so are worth a record.
 *
 * Read from the sentences alone, without a model: the dialogue manager, the chat's cards and the count
 * of statements still waiting to be filed all go by the same rule.
 */
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { finalOf } from "./hangul";
import { FIRST_PERSON } from "./lexicon";
import { tokenize } from "./text";

type Told = Pick<Inspection, "candidates" | "relations">;
type Sentence = Inspection["candidates"][number];

/** Marks and "ㅠㅠ", "ㅋㅋ" after the last word. */
const bare = (sentence: string) => sentence.replace(/[.!?~…ㅠㅜㅋㅎ\s]+$/, "");
/** What closes a predicate after its tense: "넘어졌|어요", "받았|는데요", "당했|음". */
const CLOSE = "(?:어요?|습니다|다|음|네요?|는데요?|거든요?|죠|지요?|고요?|더라고요?|던데요?|단\\s*말이에요)?$";
const CLOSED = new RegExp("^" + CLOSE);
/** Past forms that tell no act of their own: "학교였어요", "회사에 있었어요", "그랬어요", "꿈 같았어요". "속였어요" and "보였어요" do. */
const NO_ACT = /(?:있었|같았|[그이저]랬|이었|(?<![하속죽먹붙놓쌓벌줄들높보모섞치])였)$/;

/** The sentence up to the past tense its predicate closes with ("어제 넘어졌|어요"), or null when it closes otherwise. */
function pastStem(sentence: string) {
  const text = bare(sentence);
  for (let i = text.length - 1; i >= 0 && i >= text.length - 7; i--)
    if (finalOf(text[i]) === "ㅆ" && !"있겠".includes(text[i])) return CLOSED.test(text.slice(i + 1)) ? text.slice(0, i + 1) : null;
  return null;
}
/** Does a sentence close in the past, whatever it says ("길에서 그랬어요", "회사에 있었어요")? */
export const closesInPast = (sentence: string) => pastStem(sentence) !== null;

/** Does a sentence close with something done or undergone in the past ("넘어졌어요", "월급을 못 받았는데요")? */
export function toldInPast(sentence: string) {
  const stem = pastStem(sentence);
  return stem !== null && !NO_ACT.test(stem);
}

/**
 * What people say in a few words that they went through ("맞았어요", "사기당했어요", "알바비 못 받았어요",
 * "왕따 당하고 있어요") or did about it ("경찰에 신고했어요", "회사 그만뒀어요"), whether or not the
 * sentence names who did it, when or where.
 */
const UNDERGONE = new RegExp(
  "(?:맞았|당했|뺏겼|빼앗겼|뜯겼|털렸|떼였|잃었|잃어\\s*버렸|다쳤|넘어졌|쓰러졌|부러졌|치였|물렸|쫓겨\\s*났|[잘짤]렸|해고\\s*(?:됐|되었)|속았|갇혔|혼났|못\\s*(?:돌려\\s*)?받았" +
    "|안\\s*(?:들어\\s*)?왔|안\\s*(?:(?:돌려|보내|해)\\s*)?(?:줬|주었)|안\\s*(?:갚았|지켰)|(?:유출|도용|결제|정지|차단|해지|파손|압류|징계|거절|거부)\\s*(?:됐|되었)|시비(?:가)?\\s*붙었" +
    "|(?:욕|욕설|막말|폭언|협박|놀림|괴롭힘|따돌림|차별)(?:을|를|도)?\\s*(?:먹었|들었|받았)|사고(?:가|를)?\\s*났" +
    "|(?:신고|고소|고발|퇴사|사직|이혼|파혼|입원|수술|자퇴|전학)(?:을|를)?\\s*했|그만\\s*(?:뒀|두었)|헤어졌|싸웠|도망\\s*(?:쳤|갔|나왔))" + CLOSE +
    "|(?:당하|맞|못\\s*받|시달리|쫓기)고\\s*있(?:어요?|습니다|다|음|는데요?|네요?)$|당(?:해요?|합니다|함|하는\\s*중(?:이에요|입니다)?)$|(?:뺏김|[잘짤]림|못\\s*받음)$",
);
/** The same letters in another word: "황당했어요", "담당했어요", "제 말이 맞았어요". */
const OTHER_WORD =
  /[황담감적온타합충]당(?:했|하|해|합|함)|(?:^|\s)[부해당정상배할]당(?:했|하|해(?!고)|합|함)|(?:말|답|예상|생각|느낌|추측|그게|그거)(?:이|가|은|는)?\s*맞았|잠(?:이|도)?\s*안\s*왔/;
/** Someone who is not named did it: "누가 제 사진을 올렸어요", "모르는 사람이 따라왔어요". */
const SOMEONE = /(?:^|\s)(?:누가|누군가(?:가)?|(?:어떤|모르는|처음\s*보는|낯선)\s*(?:사람|남자|여자|아저씨|아줌마|분|애|번호)(?:이|가|들이|한테서|에서)?)\s/;
/** What someone keeps doing, told in the present: "맨날 욕해요", "계속 전화가 와요", "저만 빼고 놀아요". */
const GOES_ON = new RegExp(
  "(?:^|\\s)(?:맨날|매일|날마다|밤마다|매번|항상|늘|계속|자꾸|수시로|툭하면)\\s+(?:.*\\s)?(?:(?:욕|협박|폭행|무시|감시|욕설)(?:을|를)?\\s*해|때려|괴롭혀|놀려|따라\\s*(?:와|다녀)|쫓아\\s*(?:와|다녀)|찾아\\s*와" +
    "|소리(?:를)?\\s*질러|따돌려|만져|훔쳐|던져|밀쳐|두드려|뺏어\\s*가|(?:전화|연락|문자|메시지|톡|카톡)(?:가|이|를|을)?\\s*(?:와|해|보내))요?$" +
    "|(?:^|\\s)(?:저|나)(?:만|를)?\\s*빼고\\s+.+요$",
);
/** Done to the speaker, whatever the one who did it is called: "영감이 저를 밀었어요", "손님이 저한테 반말했어요", "업체가 제 전화를 끊었어요". */
const TO_SPEAKER = /(?:^|\s)(?:(?:저|나|저희|우리)(?:를|한테|에게|더러|보고)|[제내]게|\S+(?:이|가)\s+(?:\S+\s+)*(?:제|내)\s+\S+(?:을|를))\s+\S/;
/** What someone does to another: "그 새끼가 때렸어요", "또 협박했어요". */
const STRUCK = new RegExp("(?:때렸|밀쳤|걷어찼|꼬집었|할퀴었|깨물었|괴롭혔|따돌렸|협박했|폭행했|(?<!안\\s?)욕했|소리(?:를)?\\s*질렀|따라왔|쫓아왔)" + CLOSE);
/** What did the speaker good or weighed on them, said of the talk or of a feeling: "저한테 도움이 됐어요". */
const HELPED = /(?:도움|힘|위로|위안|부담|상처)(?:이|가|도)?\s*(?:많이\s*|정말\s*|너무\s*)*(?:됐|되었|났)/;
/** Words that say when, also those no day can be read from ("지난주에", "저번에", "얼마 전에"). */
const WHEN =
  /어제|그저께|엊그제|그제|오늘|방금|아까|지난|저번|작년|올해|예전|옛날|며칠|얼마\s*전|[\d한두세네몇]\s*(?:일|주|주일|달|개월|년)\s*전|\d{1,2}\s*월|[월화수목금토일]요일|주말|아침|점심|저녁|새벽|밤|낮에/;
/** Finding out, looking up and thinking over are how one knows, not what happened. */
const KNOWING = new RegExp("(?:알(?:게\\s*(?:됐|되었)|았)|(?:찾아|물어|알아)\\s*(?:봤|보았)|검색했|고민했|생각했|이해했|생각났|기억났)" + CLOSE);
/** Said of the talk itself: "아까 말했어요", "방금 올렸어요", "이미 다 적었어요". */
const HERE = new RegExp(
  "^(?:(?:네|예|아니요?|아뇨|방금|아까|이미|벌써|앞에서?|위에|전에|어제|오늘|제가|저는|다|다시|여기에?|그건|그거|이건|이거)[,.!~\\s]+)*" +
    "(?:말했|말씀\\s*드렸|얘기했|이야기했|적었|썼|올렸|첨부했|보냈|기록했|저장했|눌렀|찾았|확인했|대답했|답했|했|해\\s*(?:뒀|놨)|보여\\s*(?:줬|드렸))" + CLOSE,
);

/** Does a sentence tell of an act in the past, other than finding out or speaking of the talk itself? */
export const tellsAct = (quote: string) => toldInPast(quote) && !KNOWING.test(bare(quote)) && !HERE.test(bare(quote));

/** Does a sentence tell of something that happened, though it may name no one: what one went through, or an act with its time, its place or "누가"? */
export function happened(sentence: Pick<Sentence, "quote" | "datetime" | "approximateTimeText" | "location">) {
  const text = bare(sentence.quote);
  if (KNOWING.test(text) || HERE.test(text)) return false;
  if ((UNDERGONE.test(text) && !OTHER_WORD.test(text)) || GOES_ON.test(text) || STRUCK.test(text)) return true;
  if (TO_SPEAKER.test(text) && toldInPast(text) && !HELPED.test(text) && !FELT.test(text)) return true;
  return toldInPast(text) && (SOMEONE.test(text) || !!sentence.datetime || !!sentence.approximateTimeText || !!sentence.location || WHEN.test(text));
}

const GREETED = /^(?:(?:안녕하세요|안녕하십니까|안녕|ㅎㅇ|하이|저기요?|반가워요|반갑습니다|고마워요?|고맙습니다|감사합니다|감사해요)(?:[,.!~\s]+|$))+/;
/** Said to the assistant: a plea, "I am new here", "there is something I want to tell or ask". */
const ADDRESSED = new RegExp(
  "^(?:(?:저|저를|좀|제발|누가|여기|이거|제가|저는|오늘|혹시)\\s*)*(?:(?:도와|살려|구해)\\s*(?:주|줘|줄)|도움이?\\s*(?:필요|좀)|처음\\s*(?:왔|와|써|이에|이라|인데|입니)" +
    "|(?:말씀\\s*드릴|드릴\\s*말씀|할\\s*(?:말|얘기|이야기)|하고\\s*싶은\\s*(?:말|얘기|이야기)|말하고\\s*싶은|궁금한|물어볼|여쭤볼|질문)(?:이|가)?\\s*(?:(?:게|것이|것|거|점이|일이)\\s*)?(?:좀\\s*|하나\\s*|많이\\s*)*(?:있|드려|드릴|할게|하려)" +
    "|잘\\s*부탁)",
);
/** Who the speaker is ("저는 중학생이에요", "제 이름은 이서연이에요"). */
const INTRODUCED = /^(?:저는|전|제가|나는|난|저희는|제\s*(?:이름|나이)(?:은|는))\s+.{1,24}(?<!아니)(?:이에요|예요|에요|입니다|인데요?|이고요?|이야|야|임)$/;
/** How the speaker feels, as the close of the sentence ("너무 힘들어요"), not as a word in it ("무서운 소리가 들려요"). */
const FELT =
  /(?:힘들|무서[워웠]|무섭|두렵|두려[워웠]|불안|우울|괴롭(?:습|네|다|고)|괴로[워웠]|슬[퍼펐프픕]|억울|속상|막막|외로[워웠]|외롭|답답|서러[워웠]|서럽|지쳤|지쳐|지친|미치겠|화\s*(?:가\s*)?[나났]|겁\s*(?:이\s*)?[나났]|눈물\s*(?:이\s*)?[나났])[가-힣]{0,6}$/;

/** A sentence said to the assistant or about oneself ("안녕하세요", "도와주세요", "저는 중학생이에요") rather than about what happened. */
export function remark(quote: string) {
  const text = bare(quote).replace(GREETED, "");
  return !text || ADDRESSED.test(text) || INTRODUCED.test(text);
}

/** Does a sentence say who did something? One that only says who the speaker is does not. */
export function tellsWho(analysis: Told, sentence: Pick<Sentence, "id" | "quote">) {
  return !!analysis.relations?.some((r) => r.candidateId === sentence.id && (!FIRST_PERSON.has(r.actor) || !!r.target || !remark(sentence.quote)));
}

/** Does any sentence tell who did something, or that something happened? */
export const tells = (analysis: Told) => analysis.candidates.some((c) => tellsWho(analysis, c) || happened(c));

/**
 * The sentences of a statement worth filing: those that say who did what, else those that tell of something
 * that happened, else the first that is more than a remark or a feeling. "안녕하세요. 어제 길에서
 * 맞았어요." is filed by its second sentence.
 */
export function recordable<T extends Told>(analysis: T): T["candidates"] {
  const acts = analysis.candidates.filter((c) => tellsWho(analysis, c));
  if (acts.length) return acts;
  const events = analysis.candidates.filter(happened);
  if (events.length) return events;
  const rest = analysis.candidates.filter((c) => !remark(c.quote));
  const first = rest.find((c) => !FELT.test(bare(c.quote))) ?? rest[0] ?? analysis.candidates[0];
  return first ? [first] : [];
}

/** Words that only say when, where or how much, or stand in for what was already told. */
const SCENE =
  /^(?:어제|그저께|엊그제|그제|오늘|방금|아까|지난.*|저번.*|이번.*|작년|재작년|올해|예전.*|그때|그날|당시|며칠|얼마|전|후|뒤|쯤|정도|경|무렵|아침|점심|저녁|밤|새벽|낮|오전|오후|주말|평일|[월화수목금토일]요일|[\d한두세네몇]+.*|월|일|시|분|주|달|저|제|나|내|우리|거기|여기|그|이|그일|처음|그냥|아마|분명히?|정말|진짜|너무|직접|같이|함께|혼자|갑자기|계속|많이|좀|다|안|못|잘)$/;
/** A predicate that stands for the act already told: "어제 그랬어요", "지난주에 당했어요", "그날 일어났어요". */
const STANDS_FOR = /^(?:당했|겪었|그랬|일어났|생겼|벌어졌|시작(?:했|됐|되었)|발생했|했|됐)/;
/** Going and coming are acts of their own: "오늘은 병원에 다녀왔어요". */
const WENT = /^(?:[가-힣]{0,3}[갔왔]|들렀|이사했|퇴근했|출근했)/;
/** Words for a blow or a fall, which "맞았어요" and "다쳤어요" stand for. */
const HURT = /맞|때[리렸려]|밀[치쳤쳐]|폭행|걷어|찼|차[였고]|주먹|[치쳤]|잡아|던[지졌져]|조르|졸랐|할퀴|꼬집|물[었렸]|넘어|다[치쳤쳐]/;

/**
 * Does a sentence speak of the thing already told rather than of something new? It does when it shares a word
 * with it ("어제 저녁에 밀쳤어요" on "김민수가 저를 밀쳤어요"), when its predicate stands for it ("어제
 * 그랬어요", "길에서 맞았어요" on a blow), or when it only adds a time or a place ("회사 주차장에서
 * 만났어요"). "오늘은 회사에서 해고당했어요" and "어제 지갑을 잃어버렸어요" are new.
 */
export function speaksOf(sentence: string, earlier: string) {
  const text = bare(sentence);
  const words = tokenize(text);
  const predicate = words.at(-1)?.text ?? "";
  // Where it was ("회사 주차장에서", "집 앞에서") and what went before ("학교 끝나고", "집에 가다가") are no news;
  // what it was done to or with is.
  const things: typeof words = [];
  let setting = false;
  for (const w of words.slice(0, -1).reverse()) {
    setting =
      /^(?:에서|에서는|에서도|에|으로|로)$/.test(w.josa) || /^(?:앞|뒤|옆|밖|근처|쪽|위|아래|길|때|중)$/.test(w.stem) ||
      /(?:[하나치먹타쉬놀]고|다가|면서)$/.test(w.text) || (setting && !w.josa);
    if (!setting && !SCENE.test(w.stem) && !SCENE.test(w.text)) things.push(w);
  }
  if (things.some((w) => w.stem.length >= 2 && earlier.includes(w.stem))) return true;
  // The same predicate: its stem before the tense ("밀쳤" → "밀", "넘어졌" → "넘어"), one syllable only as a whole.
  const tense = [...predicate].findIndex((ch) => finalOf(ch) === "ㅆ");
  const root = tense > 1 ? predicate.slice(0, tense) : predicate.slice(0, tense + 1);
  if (root && tokenize(earlier).some((w) => w.text.startsWith(root))) return true;
  if (things.length) return false;
  if (STANDS_FOR.test(predicate)) return true;
  if (/^(?:맞았|다쳤)/.test(predicate)) return HURT.test(earlier);
  return !UNDERGONE.test(text) && !WENT.test(predicate);
}
