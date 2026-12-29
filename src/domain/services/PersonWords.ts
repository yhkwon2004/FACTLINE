/**
 * Whom a word for a person means across the records of one writer. 남편 is the same husband every time, and 제 남편, 우리 남편
 * and 신랑 are he; 친구 or 그 사람 may be somebody else in the next record. Only the words are looked at here, no sentence.
 */
import { hidesName, someoneOrOther } from "../ai/hidden-names";

const POSTS = "사장|대표|팀장|부장|과장|차장|실장|원장|점장|본부장|이사장|이사|소장|국장|반장|교장|교감|지점장|센터장|관리소장|점주|상사|사수|동업자";
const LOWER_POSTS = "대리|주임|계장|매니저|교수|강사|코치|선생|기사|변호사";
const KIN = "남편|아내|와이프|집사람|신랑|마누라|배우자|남자친구|여자친구|남친|여친|애인|남편분|전처|전부인|애아빠|애엄마|아이아빠|아이엄마|엄마|아빠|어머니|아버지|어머님|아버님|부모님|부모|할머니|할아버지|외할머니|외할아버지|시어머니|시아버지|시어머님|시아버님|시부모님?|시댁|친정|친정엄마|친정아빠|친정어머니|친정아버지|장모님?|장인|장인어른|시누이?|시동생|처남|처제|처형|매형|형부|올케|제수씨|형수님?|며느리|사위|아들|딸|언니|오빠|누나|형|형님|동생|남동생|여동생|이모|이모부|고모|고모부|삼촌|외삼촌|숙모|큰아버지|작은아버지|큰엄마|작은엄마|첫째|둘째|셋째|막내";
const ONE_OF_EACH = `${KIN}|담임|담임\\s?(?:쌤|선생|교사)|집주인|임대인|세입자|임차인|건물주|${POSTS}`;
/** 전 남편, 새아빠, 큰언니, 친정엄마: which of them. */
const WHICH = "전|새|구|현|친|외|시|큰|작은|첫째|둘째|셋째|넷째|막내";
/** 제 남편, 우리 엄마, 저희 딸, 울엄마: the writer's own. */
const OWN = /^(?:제|내|우리|저희|울)\s*/;
/** A word that is one and the same person every time one writer uses it. */
const ONE = new RegExp(`^(?:(?:${WHICH}|우리|저희|울|제|내)\\s?)*(?:${ONE_OF_EACH})님?$`);
/** 우리 애, 제 아이: the writer's child. 애 alone may be anybody's. */
const OWN_CHILD = /^(?:우리|저희|울|제|내)\s*(?:아이|애|애기|아기)$/;
/**
 * A씨, 김씨, 이 부장, ㄱ, 친구1, 갑: a name the writer holds back, shortens or numbers. 가해자, 상대방, 판매자: whoever has that part
 * in the case. 경찰: the police, and no one of them.
 */
const HELD_BACK = new RegExp(
  `^(?:(?:[가-힣]{2,6}\\s?)?[A-Zㄱ-ㅎ]\\s?(?:씨|양|군|님|학생)?|(?!(?:제|내|그|저|두|세|네)\\s)[가-힣]\\s?(?:씨|양|군|(?:${POSTS}|${LOWER_POSTS})님?)|[가-힣]{2,6}\\s?\\d{1,2}|(?:갑|을|병|정)(?:측)?|` +
  `(?:가해|피해|판매|구매|채무|채권|신고|제보|고용|동거|스토)자|상대방?|상대편|피?고소인|피?고발인|피고|원고|의뢰인|사기[꾼범]|범인|스토커|사업주|고용주|상간[녀남자]|내연[녀남]|맞?선임|후임|관리인|경찰|검찰)님?$`,
);
/** 윗집 아저씨, 학원 원장님, 체육쌤, 같은 반 애들: told which one, and not only pointed at, counted or told apart from another. */
const TOLD_WHICH = /^(?!(?:그|이|저|한|두|세|네|몇|첫|어떤|다른|또|또다른|모르는|아는|처음|웬|낯선|새로운)\s)\S+\s\S|^[가-힣]{2,}(?:아저씨|아주머니|아줌마|아가씨|할머니|할아버지|선생님?|쌤|샘|관장님?|코치님?|원장님?)$/;
/** 택시 기사님, 택배 아저씨: whoever drives or delivers that day, another one the next time. */
const WHOEVER_COMES = /(?:^|\s)(?:택시|버스|시내버스|마을버스|고속버스|택배|퀵|배달|대리|대리운전|화물|트럭|견인|렉카|이삿짐|설치|수리)\s?(?:기사|운전기사|아저씨|아줌마|아주머니|직원)(?:님|분)?$/;
const titleless = (word: string) => word.replace(/(.{2,})님$/, "$1");

/** 제 남편, 우리 남편: 남편, whom the writer has one of. 우리 애 keeps its word, for 애 alone may be any child. */
export function ownless(word: string): string {
  const rest = word.replace(OWN, "");
  return rest !== word && ONE.test(rest) ? rest : word;
}
/**
 * 김○○, 김OO 부장, 김 ○○ 씨 and 김ㅇㅇ, or 최 모 씨, 최모씨 and 최모 군: one name held back, one way of writing it. Null for any other word,
 * 이모, 고모, 부모님 and 장모님 among them.
 */
function masked(word: string): string | null {
  if (ONE.test(word)) return null;
  const [, name] = /^(.+?)\s?(?:씨|양|군|님|(?:사장|대표|팀장|부장|과장|차장|실장|원장|점장|대리|주임|계장|이사|선생|교수|학생)님?)?$/.exec(word)!, bare = name.replace(/\s/g, "");
  if (hidesName(bare)) return bare.replace(/[○◯〇●OX*×△▲□■◇◆0ㅇㅁ]/g, "○");
  if (someoneOrOther(bare) && (/\s/.test(name) || name !== word)) return bare + "씨";
  return null;
}
/** Words for the same one of a family: 신랑 is 남편, and 전처 전 아내. 어머님 may be a mother-in-law, and 애아빠 one who left. */
const ALSO: Array<[string, RegExp]> = [
  ["남편", /^(?:남편분|신랑)$/], ["아내", /^(?:와이프|집사람|마누라|부인|처)$/], ["남자친구", /^남친$/], ["여자친구", /^여친$/], ["시어머니", /^시어머$/], ["시아버지", /^시아버$/],
  ["친정엄마", /^친정어머니$/], ["친정아빠", /^친정아버지$/], ["장인", /^장인어른$/], ["담임", /^담임(?:쌤|선생|교사)$/],
  ["큰아버지", /^큰아(?:빠|버)$/], ["작은아버지", /^작은아(?:빠|버)$/], ["큰어머니", /^큰(?:엄마|어머)$/], ["작은어머니", /^작은(?:엄마|어머)$/], ["새아버지", /^(?:새아(?:빠|버)|계부)$/], ["새어머니", /^(?:새엄마|새어머|계모)$/],
];
/** 남편 for 제 남편, 신랑 and 현 남편, 전남편 for 전 남편 and 구남편. */
function oneOf(word: string): string {
  const bare = titleless(ownless(word).replace(/\s/g, "")), [, which = "", rest = bare] = /^(전|구|현)([가-힣]{2,}|처)$/.exec(bare) ?? [];
  return (which && which !== "현" ? "전" : "") + (ALSO.find(([, words]) => words.test(rest))?.[0] ?? rest);
}
/** One spelling for one person: 남편 for 우리 남편 and 신랑, 김부장 for 김 부장님, A for A씨, 친구1 for 친구 1. */
export function spelled(word: string): string {
  const name = masked(word);
  if (name !== null) return name;
  if (OWN_CHILD.test(word)) return "우리 아이";
  if (ONE.test(word)) return oneOf(word);
  if (HELD_BACK.test(word)) return titleless(word).replace(/\s/g, "").replace(/^([A-Zㄱ-ㅎ])[씨양군님]$/, "$1").replace(/^([A-Zㄱ-ㅎ])학생$/, "학생$1").replace(/^([갑을병정])측$/, "$1");
  // 윗집 아저씨 and 윗집아저씨, 체육쌤 and 체육 선생님.
  return titleless(word).replace(/\s/g, "").replace(/^([가-힣]{2,})(?:쌤|샘|교사)$/, "$1선생");
}
/** Whether a word, in the user's own records, is the same person in every one of them. 모 씨 is left of 최 모 씨 and 박 모 씨 alike. */
export const oneThroughout = (word: string) =>
  (ONE.test(word) || OWN_CHILD.test(word) || HELD_BACK.test(word) || (TOLD_WHICH.test(word) && !WHOEVER_COMES.test(word)) || masked(word) !== null) && !/^(?:모\s?(?:씨|양|군)|[○◯〇]+|O{2,3}|ㅇ{2,3})$/.test(word);
/** The spellings maps went by before, under which what the user set may still be kept: 제 남편, 전 남편, 신랑. */
export const oldSpellings = (word: string): string[] => [...new Set([titleless(word), titleless(word.replace(/^(?:제|내|우리)\s+/, "")), word.replace(/\s/g, "")])];

/** 박성호 부장님, 부장님, 박 부장: what is held, and by whom as far as it is written. Null for any other word. */
export function postOf(word: string): { post: string; surname: string; name: string } | null {
  const m = new RegExp(`^(?:(?:제|내|우리|저희)\\s)?(?:([가-힣]{2,4})\\s|([가-힣])\\s?)?(${POSTS}|${LOWER_POSTS})님?$`).exec(word);
  return m && !/^(?:제|내|그|저)$/.test(m[2] ?? "") ? { post: m[3], surname: m[2] ?? "", name: m[1] ?? "" } : null;
}
/** Whether a word is one of the family or the like, of whom the writer has one: 남편, 큰언니, 집주인, but no post. */
export const oneOfTheirs = (word: string) => ONE.test(word) && !postOf(word) && !/^(?:제|내|우리|저희)?\s*(?:형|언니|오빠|누나|동생|아들|딸|친정|시댁|부모님?)$/.test(word);
