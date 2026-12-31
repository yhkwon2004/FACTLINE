/**
 * Words quoted as they were said, read as the same words told: "내일 보자"라고 했어요 as 보자고, “탓이야”라며 as 탓이라며, '나가' 하고 as 나가라고.
 *
 * The rules and the model know what is said by the ending it is told with (나가라고, 고맙다고, 왜 왔냐고). A word between quotation marks keeps the
 * ending it had in speech, which tells neither its verb nor whether it bids, asks or states; so the last of the quoted words takes the ending it would
 * be told with. Only what is read changes: where the word stands in the text, and what the app shows of it, stay as they were written.
 */
import { compose, decompose, finalOf, PAST } from "./hangul";
import { formOf } from "./acts";
import { isListedNoun } from "./spacing-lattice";
import type { Eojeol } from "./text";

const MARKS = "[\"'“”‘’「」『』]";
/** 보자"라고, 간다'고, 왔어?”라며, 나가"하고: the words and what closes them, written as one. */
const CLOSED = new RegExp(`^(.*?)([^가-힣a-zA-Z0-9]*)${MARKS}+(?:(이?라)?(고|며|면서|는)|(?:하|이러|그러)(고|며|면서))(는|도|만|까지)?(?:요)?$`);
/** What comes after quoted words that end with the mark: "…" 라고 했어요, '…' 하면서, “…” 이러는 거예요, "…" 그랬어요. */
const SAID_AFTER = /^(?:이?라(?:고|며|면서|는)(?:는|도)?|하(?:고|며|면서|는|시|셨|신|십|심)[가-힣]*|했[가-힣]*|[한할함합해](?:다|대|댔|요|니|답)?[가-힣]*|이러[가-힣]*|이[랬럼럽래][가-힣]*|그러[가-힣]*|그[랬럼럽래][가-힣]*|(?:이렇게|그렇게|저렇게) ?[가-힣]*|말(?:하|했|해|함|한|합|씀)[가-힣]*|(?:소리|고함|호통)[가-힣]*|외[치쳤쳐친침][가-힣]*|묻[가-힣]*|물[었어으][가-힣]*|답[하했해함한][가-힣]*|대답[가-힣]*)$/;

/** 좋다, 춥다, 답답하다, 없다: how someone or something is, which no one is bidden to be. */
const IS_SO = /^(?:좋|싫|고맙|반갑|괜찮|춥|덥|밉|맵|짜|달|쓰|시|싱겁|아프|슬프|기쁘|바쁘|나쁘|고프|예쁘|이쁘|크|작|많|적|높|낮|길|짧|멀|가깝|비싸|싸|빠르|이르|느리|게으르|무섭|어렵|쉽|힘들|무겁|가볍|뜨겁|차갑|심하|너무하|귀엽|더럽|귀찮|배고프|졸리|못되|못생기|잘생기|서투르|어리|늙|젊|멋지|건방지|같|똑같|다르|싶|아니|그렇|이렇|저렇|어떻|어떠|웃기|가엾|부럽|외롭|괴롭|두렵|어둡|밝|깊|얕|두껍|얇|넓|좁|강하|약하|귀하|천하|독하|악하|착하|순하|편하|친하|흔하|뻔하|급하|못하)$|(?:있|없|스럽|롭|답|쩍)$|(?:미안|죄송|감사|대단|훌륭|답답|한심|멍청|지저분|깨끗|시끄럽|조용|이상|필요|중요|가능|불가능|행복|창피|뻔뻔|피곤|억울|황당|서운|섭섭|불편|편안|위험|안전|건강|유명|비슷|간단|복잡|확실|분명|당연|무능|무식|무례|비겁|잔인|냉정|친절|성실|부지런|불쌍|초라|유치|치사|야비|쩨쩨|쪼잔|궁금|심심|따뜻|시원|촌스럽|만만|수상|부족|충분|넉넉|소중|솔직|정확|멀쩡|엉망)하$/;
/** 사랑해, 축하해, 알아, 몰라: verbs one says of oneself, and bids no one to. */
const SAYS_OF_ONESELF = /^(?:사랑하|축하하|응원하|좋아하|싫어하|미워하|원하|바라|알|모르|믿|생각하|기억하|이해하|부탁하|후회하|기대하|걱정하|느끼|보이|들리|되|돼|늦|남|걸리)$/;
const YOU_OR_ME = /^(?:나|난|내가|저|전|제가|우리|우린|우리가|저희|저희가|걔|걔가|그 ?사람)(?:는|은)?$/;

const withoutFinal = (syllable: string) => { const jamo = decompose(syllable); return jamo ? compose(jamo.initial, jamo.vowel) : syllable; };
const withFinal = (stem: string, final: string) => { const jamo = decompose(stem.at(-1) ?? ""); return jamo && !jamo.final ? stem.slice(0, -1) + compose(jamo.initial, jamo.vowel, final) : null; };
/** 간다, 먹는다, 한다; 좋다, 없다: how what goes on, or is so, is told. */
const states = (stem: string) => (IS_SO.test(stem) ? `${stem}다` : finalOf(stem) === "ㄹ" ? `${stem.slice(0, -1)}${compose(decompose(stem.at(-1)!)!.initial, decompose(stem.at(-1)!)!.vowel, "ㄴ")}다` : withFinal(stem, "ㄴ") ? `${withFinal(stem, "ㄴ")}다` : `${stem}는다`);
/** 가라, 먹으라; 달라 for 주다: how what someone is bidden is told. */
const bids = (stem: string) => (/(?:^|[아어여해와워려겨줘])주$/.test(stem) || stem === "주" ? `${stem.slice(0, -1)}달라` : finalOf(stem) && finalOf(stem) !== "ㄹ" ? `${stem}으라` : `${stem}라`);
const isIt = (noun: string, asks: boolean) => `${noun}${finalOf(noun) ? "이" : ""}${asks ? "냐" : "라"}`;

/**
 * The last word of what was said, with the ending it is told with, up to 고: 보자 for 보자, 고맙다 for 고마워요, 갔냐 for 갔어?, 하라 for 하세요, 탓이라 for
 * 탓이야. Null where the word tells no such ending (퇴근은 무슨).
 */
export function asTold(said: string, asks: boolean, before: string[] = []): string | null {
  const word = said.replace(/[ㄱ-ㅎㅏ-ㅣ]+$/, "");
  if (!/^[가-힣]+$/.test(word)) return null;
  if (/^(?:뭐|뭔|누구|어디|언제|얼마)(?:야|예요|에요|냐|니|지|죠)?$/.test(word)) return `${/^(?:뭐|누구|어디|언제|얼마)/.exec(word)?.[0] ?? "뭐"}냐`;
  if (/^(?:네|예|응|어|아니요|아니오|아뇨|그래|글쎄|됐어|됐어요|됐다)$/.test(word)) return word.startsWith("됐") ? "됐다" : "그렇다";
  if (/^아[니닌닙냐]/.test(word)) return asks || /^아니(?:냐|니|지\??)$/.test(word) ? "아니냐" : "아니라";
  if (/^(?:좋아|좋아요)$/.test(word)) return asks ? "좋냐" : "좋다";
  if (/^어(?:때|때요|떠세요|떨까|떨까요)$/.test(word)) return "어떠냐";
  // 울지 마, 하지 마세요, 오지 말아요.
  if (/^(?:마|마요|마라|마세요|마십시오|말아|말아요|말아라|말고|말거라)$/.test(word) && /지$/.test(before.at(-1) ?? "")) return "말라";
  // 갚을 거야, 갈 거예요, 죽일 겁니다.
  if (/^.+지마(?:요|라|세요|십시오)?$/.test(word)) return word.replace(/마(?:요|라|세요|십시오)?$/, "말라");
  if (/^(?:놔|놔요|놔라|놓아|놓아요|놓으세요)$/.test(word)) return "놓으라";
  if (/^못(?:해|해요|합니다)$/.test(word)) return "못한다";
  if (/^안(?:돼|돼요|됩니다)$/.test(word)) return "안된다";
  // 갑시다, 먹읍시다.
  if (/[가-힣]시다$/.test(word)) { const both = formOf(word.replace(/읍?시다$/, (end) => (end === "시다" ? "니다" : "습니다")))?.stem; if (both) return `${both}자`; }
  if (/^(?:거|것|꺼)(?:야|예요|에요|다|임|지|니까|거든|라고)?$|^겁니다$/.test(word)) return asks ? "거냐" : "거라";
  const then = new RegExp(`^(.*[${PAST}])(?:어|어요|습니다|습니까|다|네|네요|지|지요|죠|거든|거든요|는데|는데요|더라|더라고요|군|군요|구나|니|냐|나|나요|을까|을까요|잖아|잖아요|음)$`).exec(word);
  if (then) return `${then[1]}${asks || /(?:습니까|니|냐|나|나요|까|까요)$/.test(word) ? "냐" : "다"}`;
  if (/겠(?:어|어요|습니다|다|네|네요|지|지요|죠|는데|거든|음)$/.test(word)) return `${word.slice(0, word.lastIndexOf("겠"))}${asks ? "겠냐" : "겠다"}`;
  if (/겠(?:니|냐|나|나요|습니까)$/.test(word)) return `${word.slice(0, word.lastIndexOf("겠"))}겠냐`;
  // 갈게, 먹을게요, 죽을래, 갈까요: what one will do, would, and what both may.
  const will = /^(.*)([가-힣])(게|께|래|까)(?:요)?$/.exec(word);
  if (will && finalOf(will[2]) === "ㄹ") {
    const stem = will[2] === "을" && will[1] ? will[1] : will[1] + withoutFinal(will[2]);
    return will[3] === "까" ? `${stem}자` : will[3] === "래" && asks ? `${stem}겠냐` : `${stem}겠다`;
  }
  const noun = /^(.+?)(?:이야|이에요|이예요|입니다|이다|이지|이죠|이네|이네요|이잖아|이거든|이구나|인데|인데요|임|이냐|이니|입니까|야|예요|에요|냐)$/.exec(word), form = formOf(word);
  if (form?.copula && form.noun) return isIt(form.noun, asks || /(?:냐|니|입니까)$/.test(word));
  if (noun && !form && isListedNoun(noun[1])) return isIt(noun[1], asks || /(?:냐|니|입니까)$/.test(word));
  // 간다, 죽는다, 답답하다: told so already.
  if (/[가-힣]다$/.test(word) && !/니다$/.test(word)) return asks && form ? `${form.stem}냐` : word;
  // 바보, 도둑, 인간: called so.
  if (!form) return isListedNoun(word) && !/^(?:무슨|그런|이런|저런|어떤|왜|또|정말|진짜|빨리|제발|얼른|당장|그만|아직|벌써|이미|지금|이제|나중에|내일|오늘|어제|저기|여기|거기|잠깐|잠시만)$/.test(word) ? isIt(word, asks) : null;
  const { stem } = form;
  if (!stem || decompose(word[0])?.initial !== decompose(stem[0])?.initial) return null;
  if (/(?:세요|셔요|십시오|시오|세용|세여|소서)$/.test(word)) return asks ? `${stem}냐` : IS_SO.test(stem) ? `${stem}다` : bids(stem);
  if (/자$/.test(word)) return `${stem}자`;
  if (/(?:니까|습니까|는가|은가|냐|니|나요|나|까요|까)$/.test(word) && !/다니까$/.test(word)) return `${stem}냐`;
  if (/(?:라|거라|너라)$/.test(word)) return bids(stem);
  if (/(?:니다|네|네요|지|지요|죠|거든|거든요|는데|는데요|은데|은데요|구나|군|군요|더라|더라고|더라고요|잖아|잖아요|ㅁ|음|함|다니까)$/.test(word)) return asks ? `${stem}냐` : states(stem);
  // 나가, 조용히 해, 보고서 보내; 배고파, 고마워; 알아, 사랑해, 난 집에 가.
  return asks ? `${stem}냐` : IS_SO.test(stem) || SAYS_OF_ONESELF.test(stem) || before.some((one) => YOU_OR_ME.test(one)) ? states(stem) : bids(stem);
}

/** ㅠㅠ, ㅋㅋㅋ, 😢: what comes after the last word of a sentence and tells no act. */
const NO_WORD = /^[^가-힣a-zA-Z0-9]+$/;
/** The words of a sentence as they would be told: those quoted without their marks, and nothing after the last word (민수가 나 때림 ㅠㅠ). */
export function toldAsSaid(written: Eojeol[]): Eojeol[] {
  let end = written.length;
  while (end > 1 && NO_WORD.test(written[end - 1].text)) end--;
  const tokens = end < written.length ? written.slice(0, end) : written;
  if (!tokens.some((token) => token.closesQuote)) return tokens;
  return tokens.map((token, at) => {
    if (!token.closesQuote) return token;
    let opens = at;
    while (opens > 0 && !tokens[opens].opensQuote) opens--;
    const before = tokens[opens].opensQuote ? tokens.slice(opens, at).map((t) => t.text) : [], inside = CLOSED.exec(token.text);
    if (inside) {
      const [, said, after, , close, apart, more = ""] = inside, how = close ?? apart, told = said && asTold(said, /[?？]/.test(after), before);
      // 엎어 버리겠다"는 말을, 못 볼 줄 알라”고 윽박질렀다: told so already, but for the mark.
      const text = told ? told + how + more : close && !inside[3] && /[다라냐자까]$/.test(said) ? said + close + more : null;
      return text ? { ...token, text, stem: text, josa: "", role: null, told: true as const } : token;
    }
    const next = tokens[at + 1]?.text;
    if (!next || token.josa || !SAID_AFTER.test(next)) return token;
    const told = asTold(token.text, !!token.asks, before);
    return told ? { ...token, text: `${told}고`, stem: `${told}고`, josa: "", role: null, told: true as const } : token;
  });
}
