/**
 * Whom the user calls by a word in one record and by name in another: 남편 where one sentence says 남편 김민수, 박 부장 and 부장님 where
 * one says 박성호 부장. A wrong guess would put two people on one card, so a sentence counts only where it plainly says that the
 * word is the writer's own for whoever it names: 친구 남편 김민수 is a friend's husband, 거래처 박성호 부장 has a post somewhere
 * else, and 김민수가 제 남편이라고 거짓말했어요 says that he is not.
 */
import { predicatesOf, type Predicate } from "../ai/acts";
import { finalOf } from "../ai/hangul";
import { ROLE_NOUNS } from "../ai/lexicon";
import { personKind } from "../ai/people";
import { tokenize, type Eojeol } from "../ai/text";
import { oneOfTheirs, postOf, spelled } from "./PersonWords";

/** What a record of the user's own tells of its people: the sentence, those it names, and the words it has for others. */
export type Introducing = { quote: string; names: string[]; words: string[] };

const OWN = /^(?:제|내|우리|저희|울)$/, SPEAKER = /^(?:나|저|제|내|우리|저희)$/;
/** 전 남편, 새 아빠, 큰 언니: which of them. */
const WHICH = /^(?:전|새|큰|작은|친|첫째|둘째|셋째|넷째|막내)$/;
/** 남편이에요, 남편입니다, 남편이고, 남편인데: says so outright. Not 남편이라고, 남편이라며, 남편인 척, 남편이면 or 남편이었어요, of who once was. */
const IS =
  /^(?:이?에요|예요|이?에여|예여|입니다|이?고(?:요)?|이?구요|인데(?:요|도)?|이?며|이야|야|이?다|임|이?라서|이?니까|이?거든요?|이?죠|이?지만|이?시고|이?세요|이?십니다|이?신데(?:요)?|이?잖아요?|이?네요?)$/;
/** Whom another may follow in time, and be called by the same word. */
const FOLLOWED = /^(?:집주인|임대인|임차인|세입자|건물주|담임|남편|아내|남자친구|여자친구|애인)$/;
/** 거래처, 옆 가게, 전 직장, 상대방 회사: somewhere else than where the writer is. */
const ELSEWHERE =
  /^(?:거래처|협력사|협력업체|협력회사|하청|하청업체|원청|원청사|도급|도급사|납품처|고객사|상대|상대방|상대측|상대편|맞은편|건너편|옆|옆집|윗집|아랫집|앞집|뒷집|이웃|다른|딴|타사|전|옛|이전|예전|본사|지사|지점|부동산|중개소|은행|보험|보험사|카드사|통신사|병원|의원|약국|가게|식당|카페|공장|매장|마트|편의점|미용실|헬스장|관리사무소|구청|시청|군청|동사무소|주민센터|경찰서|파출소|소방서|법원|언론사|신문사|방송국|남편|아내|친구|언니|오빠|형|누나|동생|엄마|아빠)$/;
const FIRM = /(?:상사|물산|건설|산업|전자|테크|그룹|은행|병원|의원|학원|유통|기업|개발|부동산|상회|마트|식당|카페|센터|공사|조합|협회|재단|법인|회사|업체|시스템|엔지니어링|물류|운수|택배|증권|보험|캐피탈|주식회사|㈜|\(주\))$/;
/** 회사 부장, 영업부 부장, 총무팀 부장: where the writer works, for all one knows. */
const HERE = /^(?:회사|직장|부서|팀|학교|학원|사무실|현장|지금|현재|담당|직속)$|^(?:영업|총무|인사|개발|기획|홍보|마케팅|생산|관리|재무|회계|경리|구매|품질|물류|디자인|전산|법무|경영|지원|교무|학생|상담|안전|시설|운영|연구|설계|시공|공사|자재|고객|서비스)[가-힣]{0,3}(?:부|팀|과|실|국|처|본부)$/;
const LEAVES_OUT = /^(?:한테|에게|께|한테서|에게서|을|를|와|과|랑|이랑|하고|의)$/;

type Read = { tokens: Eojeol[]; predicates: Predicate[]; someone: (at: number) => boolean };
const next = (tokens: Eojeol[], at: number) => at >= 0 && !!tokens[at + 1] && tokens[at + 1].start - tokens[at].end <= 1;

/** 남편 and 남편이었던 before the name at `at`, with 제, 전 or 큰 before it, and where all of it starts. */
function wordBefore({ tokens }: Read, at: number, fits: (word: string) => boolean): { word: string; own: boolean; from: number } | null {
  let from = at - 1;
  if (!next(tokens, from)) return null;
  const { text } = tokens[from], once = /^(.{2,}?)(이?었던|이?였던|인|이자|이란)$/.exec(text);
  let word = fits(text) ? text : once && fits(once[1]) ? (/던$/.test(once[2]) ? "전 " : "") + once[1] : "";
  if (!word) return null;
  while (next(tokens, from - 1) && WHICH.test(tokens[from - 1].text) && fits(`${tokens[from - 1].text} ${word}`)) word = `${tokens[--from].text} ${word}`;
  return next(tokens, from - 1) && OWN.test(tokens[from - 1].text) ? { word, own: true, from: from - 1 } : { word, own: false, from };
}
/** Whether nothing before `from` says that the one told of there is somebody else's: 친구 남편, 언니의 남편, 이서연이 남편을, 친구와 남편이. */
function isMine({ tokens, predicates, someone }: Read, from: number): boolean {
  for (let k = from - 1; k >= 0; k--) {
    if (!next(tokens, k)) return true;
    const { text, stem, josa } = tokens[k], speaker = SPEAKER.test(stem) || SPEAKER.test(text), right = k === from - 1;
    const ends = predicates.find((p) => p.first <= k && k <= p.last);
    // 저를 때린 남편 김민수가 goes on with the clause that says which one; 언니가 이혼한 남편 is hers.
    if (ends && !ends.inner) return true;
    if (ends || speaker) continue;
    if (right && (/^(?:그|이|저|자기|본인|어떤|다른|딴|모르는|웬)$/.test(text) || (!josa && (ELSEWHERE.test(text) || someone(k))) || /네$/.test(stem) && someone(k))) return false;
    if (right && /^(?:의|와|과|랑|이랑|하고)$/.test(josa) && (someone(k) || ELSEWHERE.test(stem))) return false;
    if (/^(?:이|가|은|는|께서|도|의)$/.test(josa) && someone(k)) return false;
  }
  return true;
}
/** Whether the post before or after a name is one where the writer is: 박성호 부장, 회사 박성호 부장. Not 거래처 박성호 부장, 전 직장 부장 박성호. */
function isHere({ tokens }: Read, from: number): boolean {
  for (let k = from - 1; k >= Math.max(0, from - 3) && next(tokens, k); k--) {
    const { text, stem, josa } = tokens[k];
    if (josa && josa !== "의") return true;
    if (OWN.test(text) || HERE.test(stem)) { if (/^(?:전|옛|이전|예전|다른|딴|옆|상대|상대방|그)$/.test(tokens[k - 1]?.text ?? "") && next(tokens, k - 1)) return false; if (OWN.test(text)) return true; continue; }
    if (ELSEWHERE.test(stem) || FIRM.test(stem) || personKind(stem) === "office") return false;
    if (josa) return true;
  }
  return true;
}
/** 돈 빌려줌, 전화 안 받음: notes leave out 이 and 가, so that 엄마 김민수한테 돈 빌려줌 is mostly of two people. Not 남편 김민수한테 맞음. */
function onlyBeside({ tokens }: Read, at: number): boolean {
  const last = tokens.at(-1)!.text;
  return LEAVES_OUT.test(tokens[at].josa) && !tokens.some((t) => SPEAKER.test(t.stem) || /^(?:제가|내가)$/.test(t.text)) && finalOf(last) === "ㅁ" && !/(?:맞|당하|당함|받|들)[가-힣]*$/.test(last);
}
/** The word before a copula that says who someone is: 남편 of 남편이에요. */
const saidOf = (text: string, fits: (word: string) => boolean): string | null => {
  for (let k = text.length - 1; k >= 2; k--) if (IS.test(text.slice(k)) && fits(text.slice(0, k))) return text.slice(0, k);
  return null;
};

/**
 * The name a word of the user's own records stands for, by the word as PersonWords spells it: only where one name goes by the
 * word and nobody else does. Two 부장 stay as they are written, and so does 우리 부장님 beside 박성호 부장, who may be another's.
 */
export function introductions(own: Iterable<Introducing>, identity: (label: string) => string): Map<string, string> {
  const names = new Map<string, Set<string>>(), holders = new Map<string, Set<string>>(), ours = new Map<string, Set<string>>(), elsewhere = new Map<string, Set<string>>(), words = new Set<string>(), read = new Set<string>();
  const add = (to: Map<string, Set<string>>, word: string, name: string) => void to.set(word, (to.get(word) ?? new Set()).add(name));
  /** 우리 사장님: a post told of as one where the writer is, which 최동욱 사장 in another record need not be. */
  const oursToo = new Set<string>();
  const isKin = (word: string) => oneOfTheirs(word), isPost = (word: string) => { const held = postOf(word); return !!held && !held.name && !held.surname && !held.place; };
  for (const { quote, names: given, words: others } of own) {
    for (const other of others) {
      const word = other.normalize("NFC").trim(), held = postOf(word);
      words.add(word);
      if (held && !held.name && !held.place && new RegExp(`(?:^|\\s)(?:우리|저희|울)\\s?${held.surname}\\s?${held.post}`).test(quote)) oursToo.add(held.post);
    }
    for (const one of given) {
      const word = one.normalize("NFC").trim(), key = quote + "\n" + word;
      if (!word || read.has(key)) continue;
      read.add(key);
      const name = identity(word), bare = word.split(" ")[0], tokens = tokenize(quote.normalize("NFC"));
      const people = new Set(given.concat(others).map((w) => w.normalize("NFC").trim()));
      const about: Read = {
        tokens, predicates: predicatesOf(tokens),
        someone: (at) => people.has(tokens[at].stem) || people.has(tokens[at].text) || ROLE_NOUNS.has(tokens[at].stem) || /^(?:person|maybe)$/.test(personKind(tokens[at].stem) ?? "") || [...people].some((p) => p.includes(" ") && p.split(" ").at(-1) === tokens[at].stem),
      };
      tokens.forEach((token, at) => {
        if (token.stem !== bare && token.text !== bare && token.stem !== bare + "이") return;
        // 박성호 부장이, 박성호 부장님은: a post after the name.
        const after = next(tokens, at) && !token.josa ? postOf(`${bare} ${tokens[at + 1].stem}`) : null, titled = !!after?.name || word.split(" ").length > 1, end = titled ? at + 1 : at;
        if (after?.name) add(isHere(about, at) ? holders : elsewhere, after.post, name);
        const kin = wordBefore(about, at, isKin);
        if (kin && (kin.own || (isMine(about, kin.from) && !onlyBeside(about, end)))) add(names, spelled(kin.word), name);
        // 팀장 박성호가, 우리 사장 박성호는.
        const post = kin ? null : wordBefore(about, at, isPost);
        if (post) { const { post: held } = postOf(post.word)!, here = post.own || (isHere(about, post.from) && isMine(about, post.from)); add(here ? holders : elsewhere, held, name); if (post.own) add(ours, held, name); }
        // 박성호는 제 남편이에요, 박성호가 우리 팀장입니다.
        if (!/^(?:은|는|이|가)$/.test(tokens[end]?.josa ?? "") || !next(tokens, end) || !OWN.test(tokens[end + 1].text)) return;
        let which = "", told = end + 2;
        while (tokens[told] && WHICH.test(tokens[told].text)) which += tokens[told++].text + " ";
        if (!tokens[told] || /^(?:줄|척|행세|듯|것|거|아니|아닌|말고)/.test(tokens[told + 1]?.text ?? "") || /[?]/.test(quote.slice(tokens[told].end, tokens[told].end + 1))) return;
        const theirs = saidOf(tokens[told].text, (w) => isKin(which + w)), held = theirs ? null : saidOf(tokens[told].text, isPost);
        if (theirs) add(names, spelled(which + theirs), name);
        if (held && !which) { add(holders, postOf(held)!.post, name); add(ours, postOf(held)!.post, name); }
      });
    }
  }
  const called = new Map<string, string>(), sole = (among: Iterable<string> | undefined) => { const [one, ...more] = new Set(among ?? []); return more.length ? undefined : one; };
  // 집주인, once 새 집주인 is told of: the one before or the one after.
  const spellings = new Set([...words].map(spelled));
  for (const [word, by] of names) { const name = sole(by); if (name && !(FOLLOWED.test(word) && spellings.has("새" + word))) called.set(word, name); }
  for (const word of words) {
    const held = postOf(word);
    if (!held || held.name || held.place) continue;
    const known = (one: string) => !held.surname || one.startsWith(held.surname), by = [...(holders.get(held.post) ?? [])].filter(known), name = sole(by);
    if (!name) continue;
    if (!held.surname) {
      // 부장님, where 이 부장, 옆 부서 부장님, 영업부 부장님 or 거래처 최동욱 부장 is told of as well, may be either.
      const others = [...(elsewhere.get(held.post) ?? [])].some((one) => one !== name) || [...words].some((one) => {
        const other = one === word ? null : postOf(one);
        return other?.post === held.post ? !!other.place || !!other.name || (!!other.surname && !name.startsWith(other.surname)) : new RegExp(`\\s${held.post}님?$`).test(one);
      });
      // 우리 사장님, beside 최동욱 사장 whom nobody calls 우리 사장: told apart from him, for all one knows.
      const apart = oursToo.has(held.post) && !ours.get(held.post)?.has(name);
      if (others || apart) continue;
    }
    called.set(spelled(word), name);
  }
  return called;
}
