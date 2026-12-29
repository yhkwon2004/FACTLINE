/**
 * What the ending of a clause alone tells its act to be: done, meant, promised, supposed, feared or said by others.
 * 신청하겠습니다, 갚을 생각이에요, 하기로 했어요, 때리면, 들킬까 봐, 돌려준대요. How an act is told is settled by the model of
 * parties.ts, for which this is one of the facts, except for 때리면, which is never told as done.
 */
import { finalOf } from "./hangul";
import type { Predicate } from "./acts";
import type { Eojeol } from "./text";

export type TellsBy =
  | "if" | "then" | "promised" | "agreed" | "meant" | "will" | "must" | "may" | "seems" | "fears" | "feels"
  | "asks" | "bids" | "said" | "speaks" | "past" | "none";

/** 갚을 생각이에요, 소송을 낼 계획입니다: after a verb in ㄹ. */
const PLANNED = /^(?:생각|계획|예정|작정|참|셈|각오|마음)(?:이|입|임|인|$)/;
/** 갈 거예요, 나갈 거임, 보낼 건데. */
const TO_COME = /^(?:거|것|꺼)(?:예|에|야|다|임|이|라|입|요|고|$)|^건(?:데|가|지)/;
/** 반려했어요, 데려다줬어요, 내려다봤어요: 려 of a noun or of another verb. */
const NOT_MEANT = /(?:반|독|격|배|염|고|우|장|심)려 ?(?:하|했|합|함|한|할|해)|데려다|려다(?:보|봤|봐|주|줬|준|줘|달|놓|놨|본|볼)/;
/** 때렸대요, 맞고 산다더라고요, 군인이라던데: what others say; 고치래요, 돌려 달래요: what someone bids, 하재요 with 자. */
const SAID = /(?:대|래|재|답니다|랍니다|답디다|단다|란다|다네|라네|다더라|라더라|다더군|다던데|라던데|다는데|라는데|다면서|라면서|대서|래서|댄다|답니까)(?:고)?$/;
const BIDDING = /(?:래|랍니다|라네|라더라|라던데|라는데|라면서|래서)(?:고)?$/;
const plain = (text: string) => text.replace(/[^가-힣a-zA-Z0-9 ]+$/, "").replace(/[ㅋㅎㅠㅜ]+/g, "");
/** 죽이겠다고; 나가라고, 끝내자고, 돌려 달라고: what is said of what is to come, by oneself and by others. */
export const WILL = /(?:겠다|[을를ㄹ] ?거라|거라)고(?:는|도|만|까지)?(?:요)?$/, BIDS = /(?:라|자|달라)고(?:는|도|만|까지)?(?:요)?$/;
/** 죽인다고, 자른다고, 온다고: of what someone does or will do, not 바쁘다고 or 없다고, of how things are. */
export const actsOn = (quoted: string) => { const at = quoted.lastIndexOf("다고"); return at > 0 && (quoted[at - 1] === "는" || finalOf(quoted[at - 1]) === "ㄴ"); };

const NOT_TO = /^(?:안|못)$|^[안못](?:하|했|해|한|할|함|합|되|돼|된|될)|않|없|말(?:게|도록)/;
/** 말을 못 하게 했어요, 못 나가게 막아요: that someone is kept from it is done, and nothing denied. Not 못 하게 안 했어요. */
export function keepsFrom(words: string[]) {
  const at = words.findIndex((word) => /(?:게|게끔|도록)(?:는|도|만|까지)?$/.test(word));
  return at >= 0 && at < words.length - 1 && words.slice(0, at + 1).some((word) => NOT_TO.test(word)) && !words.slice(at + 1).some((word) => NOT_TO.test(word));
}
/** 퍼뜨리겠다고, 자른다고, 나가라고, 왜 왔냐고, 바보라고: what is said, by how it ends: meant, done, bidden, asked, or how someone is. */
export function saidAs(quoted: string, copula: boolean): string {
  const said = quoted.replace(/고?(?:는|도|만|까지)?(?:요)?$/, "");
  if (/겠(?:다|단|대|답니다)$/.test(said)) return "will";
  // 죽일 거라고, 올 거래요: what is to come. 넘어진 거라고, 장난친 거래요: what someone claims.
  if (/(?:[거것]이?라|[거것]이?래|[거것]이?다|겁니다)$/.test(said)) return finalOf(said.replace(/ ?(?:[거것]이?[라래다]|겁니다)$/, "").at(-1) ?? "") === "ㄹ" ? "coming" : "is";
  if (/달[라래]$/.test(said)) return "wants";
  if (copula) return "is";
  if (/(?:라|래)(?:며|면서)?$/.test(said)) return "bids";
  if (/(?:자|재)$/.test(said)) return "lets";
  if (/냐(?:며|면서)?$/.test(said)) return "asks";
  // 때렸다고, 불렀다고, 하셨대요. Not 있다고.
  if (/[가-힣](?:다(?:며|면서)?|대)$/.test(said) && !/있(?:다(?:며|면서)?|대)$/.test(said) && finalOf(said.replace(/(?:다(?:며|면서)?|대)$/, "").at(-1) ?? "") === "ㅆ") return "did";
  return actsOn(said.replace(/대$/, "다") + "고") ? "does" : "so";
}
export function tellsBy(tokens: Eojeol[], { first, last, link, quote, form }: Predicate): TellsBy {
  const words = (from: number, to: number) => plain(tokens.slice(from, to + 1).map((t) => t.text).join(" "));
  // What is said in a quotation is not how the saying is told.
  const said = words(quote === undefined ? first : quote + 1, last);
  if (link === "if") return /(?:고 나|다 보)면$/.test(said) ? "then" : "if";
  if (quote !== undefined) {
    // 일한다고 합니다, 치웠다고 하더라고요: what others say. 보내겠다고 합니다, 나가라고 해요: what someone will do, or bids.
    if (!/^(?:해|합|하|함|한|들|전해)/.test(said) || /^(?:하였|하셨|하시고|하고|하면|하니)/.test(said)) return "none";
    const quoted = words(first, quote);
    return /(?:겠다|[라자냐]|달라)고(?:는|도|만|까지)?$/.test(quoted) && !/(?:이|아니)라고(?:는|도|만|까지)?$/.test(quoted) ? "speaks" : "said";
  }
  // 오기로 했어요, 낼 계획입니다, 쫓겨날지도 몰라요: with the word before.
  const all = first > 0 ? `${plain(tokens[first - 1].text)} ${said}` : said, parts = all.split(" ");
  // Not 사기로 해고했어요, 위기로 한참 힘들었어요.
  if (/기로 ?(?:했|하(?![가-힣]*(?:락|소연))|한(?![가-힣])|한다|함(?![가-힣])|해(?:서|요|야|도|놓|줬|주)?(?![가-힣])|돼|되|됐)/.test(all) && !/(?:^| )(?:사|위|계|무|용|경|전|감|분위|이야|얘|자|후|휴대|동|초|말|중|호|시|인|열|장|단)기로/.test(all)) return "promised";
  if (/기로 ?(?:정하|정했|합의|약속|약정)/.test(all)) return "agreed";
  if (/고 ?싶|고자 ?(?:하|합|함|해)|려[고구] ?(?:하|해|했|합|함|한|할|들|드|그)|려[고구]요?$/.test(all) || (/려(?: ?(?:하|했|합|함|한|할)|다|니|던|는)/.test(all) && !NOT_MEANT.test(all))) return "meant";
  for (let k = 0; k + 1 < parts.length; k++) {
    const [word, next] = [parts[k], parts[k + 1]], rieul = finalOf(word) === "ㄹ", wonders = /까$/.test(word) && !/니까$/.test(word);
    if (rieul && PLANNED.test(next)) return "meant";
    if (rieul && TO_COME.test(next)) return "will";
    if (wonders && /^(?:하|해|합|함|했|싶|생각|고민|망설)/.test(next)) return "meant";
    if (wonders && /^(?:봐|봤|보)/.test(next)) return "fears";
    // 김민수인가 봐요, 아픈가 봅니다, 간 건가 봐요: as it seems. Not 언니가 봐요.
    if (/가$/.test(word) && finalOf(word.slice(0, -1)) === "ㄴ" && /^(?:봐|봅|보다|보네|보지|봄)/.test(next)) return "seems";
    if (/지도?$/.test(word) && /^(?:모르|모릅|몰라|몰랐)/.test(next)) return "may";
  }
  if (/[가-힣]까봐/.test(said)) return "fears";
  const bare = said.replace(/요$/, "");
  if (/.게$/.test(bare) && finalOf(bare.slice(0, -1)) === "ㄹ") return "will";
  if (/겠(?:대|단|답|다네|다더|다던|다는|다며|다면서|다니|다 )/.test(said)) return "speaks";
  if (/(?:모르|힘들|죽|미치|알|좋|살|되|돌아버리|환장하|감사하)겠|(?:^| )못 ?[가-힣 ]*겠/.test(said)) return "feels";
  if (/겠/.test(said)) return /겠지/.test(said) ? "seems" : "will";
  if (/[가-힣]야 ?(?:하|해|했|할|함|합|되|돼|될|됨|됐|된|만|지)/.test(all)) return "must";
  if (/ 수도? 있/.test(all)) return "may";
  if (/[것거] ?같|같[아은음습네애]|듯|나 ?(?:봐|봅|보다)|[은는]가 ?(?:봐|봅|보다)|모양/.test(said)) return "seems";
  if (/까요?$/.test(said) && !/니까요?$/.test(said)) return "asks";
  if (tokens[last].asks) return "asks";
  // Not 놀리길래, 뭐라길래: why, told by the one who writes.
  if (said.length > 1 && SAID.test(bare) && !/길래$/.test(bare)) return /(?:재|달래)$/.test(bare) || (BIDDING.test(bare) && !form.copula && !/(?:이|아니)$/.test(form.stem)) ? "speaks" : "said";
  if (/세요$|십시오$|바랍니다$|주시기|(?:^|[^가-힣])자$|[아어여해줘]라$/.test(said)) return "bids";
  if (/[가-힣]던/.test(said) || Array.from(said).some((c) => finalOf(c) === "ㅆ")) return "past";
  return "none";
}
