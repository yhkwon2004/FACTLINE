/**
 * What the clause around an act told inside it makes of that act. 저를 때린 건 김민수예요 tells it, 김민수래요 and 김민수일
 * 거예요 only as heard or supposed, and 김민수가 아니에요 denies it of whoever is named. 김민수였으면, 때린 사람은 없어요,
 * 때리는 꿈을 꿨어요 and 돈을 갚은 뒤에 나갈 거예요 tell of no act that was done, so none is read there.
 */
import { finalOf } from "./hangul";
import { actsOn, BIDS, tellsBy, WILL } from "./telling";
import type { Participant, Predicate } from "./acts";
import { afterName, type Eojeol } from "./text";

export type Held = {
  /** Known from others, or only supposed. */
  held?: "heard" | "maybe";
  /** That whoever is named did it, or that it was done at all, is denied. */
  not?: true;
};

const plain = (text: string) => text.replace(/[^가-힣a-zA-Z0-9?]+$/, "");
const wordsOf = (tokens: Eojeol[], from: number, to: number) => tokens.slice(from, to + 1).map((t) => plain(t.text)).join(" ");

/** 김민수고, 형이지만, 저였거든요: the clause that names someone ends with the word itself, whatever comes after it. */
const ENDS_THERE =
  /^(?:뿐(?=[이입임인일였]))?(?:이?(?:고|구|며|지만|니까|니깐|라서|거든요?|잖아요?|네요?|죠|지요?|에요|예요|에여|예여|야|다|더라|더라[고구]요?|던데요?)|여서|이어서|인데(?:요|도|도요)?|이?(?:었|였)(?:고|구|으며|지만|으니까|는데요?|거든요?|잖아요?|습니다|습니다만|어요?|다|음|죠|지요?|네요?|더라[고구]요?|던데요?|어서)|입니다만?|임)$/;
/** 김민수였으면, 형이라면, 김민수였어도, 언니든: of what is not so, or may not be. */
const SUPPOSED = /면(?:요|은|야)?(?: (?:좋|하|했|해|싶|바라|됐|되|돼)[가-힣]*)?$|(?:[았었였]어|라|더라|이어|여)도$|인들$|든(?:지|가)?$/;
/** 김민수인 줄 알았어요: one took them for the one, and was wrong. */
const MISTAKEN = /(?:^| )줄(?:로|은|만|도)? ?(?:알|착각|오해|생각)/;
/** 김민수라고 생각해요, 형이라는 의심이 들어요. */
const THINKS = /(?:고|는|으로|로) ?(?:지목|생각|믿|봐|봅|보고|보는|봤|추측|짐작|의심|추정|여기|여겨|느끼|느껴|느꼈|느낌|의혹|확신)/;
const LIES = /고 ?(?:거짓|속|둘러|뒤집어|몰[아았]|모함|오해|착각|누명)/;
/** 확실하지 않아요, 분명치 않아요. */
const UNSURE = /(?:확실|분명|정확|명확)(?:하지|하진|치|친|치는|하지는) ?(?:않|못)/;
/** 맞나요, 김민수인가요, 맞냐, 김민수니, 형이에요?: asked of whoever is told. Not 김민수니까, 있으니 or 보더니. */
function asks(text: string) {
  const bare = text.replace(/요$/, "");
  return /(?:[나냐]|[^아으더]니)$/.test(bare) || (/가$/.test(bare) && finalOf(bare.slice(0, -1)) === "ㄴ");
}

/** 때렸죠?, 때렸잖아요?, 차단하셨네요?: says so, whatever the mark after it. */
export const TAGGED = /(?:죠|지|잖아요?|네요?|거든요?|는데요?|인데요?|더라고요?|다고요?|다니까요?)$/;
/** How the words from `first` to the end of a predicate tell what they tell, or null where that is asked, wished or supposed away. */
export function heldAs(tokens: Eojeol[], first: number, around: Predicate): Held | null {
  const all = { ...around, first: Math.min(first, around.first) }, text = wordsOf(tokens, all.first, all.last), by = tellsBy(tokens, all);
  // 김민수가 아닐까요, 형이 아닐까 싶어요: that it was, as one supposes.
  if (/(?:^| )아닐까/.test(text)) return { held: "maybe" };
  const not = /(?:^| )(?:아니(?!면)|아닌|아님|아닙|아녔|아닐)|맞지(?:는|도)? ?(?:않|못)|안 맞/.test(text) ? { not: true as const } : {};
  if (by === "if" || by === "then" || SUPPOSED.test(text) || MISTAKEN.test(text)) return null;
  if (around.quote !== undefined && around.quote < around.last && around.quote >= first) {
    const said = wordsOf(tokens, around.quote, around.last);
    return LIES.test(said) ? null : { held: THINKS.test(said) ? "maybe" : "heard", ...not };
  }
  if (/까요?\??$/.test(text) && !/니까요?$/.test(text)) return { held: "maybe", ...not };
  // 언니죠?, 언니잖아요?: one says so and only wants it confirmed.
  if (by === "asks" && TAGGED.test(text)) return { held: "maybe", ...not };
  if (by === "asks" || (around.link !== "so" && asks(text))) return null;
  if (/(?:may|seems|fears|will)/.test(by) || UNSURE.test(text) || THINKS.test(text) || /(?:것|걸)(?:으)?로 ?(?:보[이여임]|추정|추측|짐작|생각|의심|판단|여겨|사료)/.test(text)) return { held: "maybe", ...not };
  // 김민수였는지 기억이 안 나요, 김민수인지 모르겠어요.
  if (/[가-힣]지(?:는|도|를|가)? [가-힣]/.test(text) && /[인맞는은을일닌]지(?:는|도|를|가)? /.test(text)) return { held: "maybe", ...not };
  if (by === "said" || by === "speaks" || /(?:라며|라면서)$/.test(text) || /라는 (?:소문|말|얘기|이야기|소리|주장|제보)/.test(text)) return { held: "heard", ...not };
  if (/^(?:meant|must|bids|promised|agreed|feels)$/.test(by)) return null;
  return not;
}
/** The same of whoever the copula at `at` names, the name ending at `end`: 김민수고 ends there, 김민수인 것 같아요 goes on. */
export function heldOfName(tokens: Eojeol[], at: number, end: number, around: Predicate): Held | null {
  return ENDS_THERE.test(plain(afterName(tokens[at], end))) && !tokens[at].asks ? {} : heldAs(tokens, at, around);
}

/** 한 명도, 아무도, 전혀, 아직까지: what may stand between those there are none of and 없다. */
const NOT_ONE = /^(?:한|단|두|세|몇|명도|사람도|분도|놈도|개도|번도|명이라도|한명도|한사람도|단한명도|하나도|하나|아무도|아무|누구도|전혀|거의|별로|아직|아직도|아직까지(?:는|도)?|지금까지(?:는|도)?|여태|여태까지|이제까지|그동안|딱히|따로|더|또|혹시|정말|진짜|실제로|원래|절대|결코|도대체)$/;
/**
 * 저를 때린 사람은 없어요, 도와준 직원이 있나요?, 때린 사람이 있으면: that there is no one, or whether there is, who did what the
 * clause before tells. `next` is the predicate after the noun at `noun`. Undefined where it tells something else of them:
 * 때린 선배는 학교에 없어요.
 */
export function heldOfAnyone(tokens: Eojeol[], noun: number, next: Predicate | undefined): Held | null | undefined {
  // 맡긴 카메라가 없어졌어요: it was there. 때린 이유가 없대요, 치우지 않은 책임은 없다고 해요: and what was done was done.
  if (next && (/^없어[지졌져진질짐]/.test(tokens[next.verb].text) || /^(?:이유|까닭|명분|근거|책임|의미)/.test(tokens[noun].text))) return undefined;
  if (!next || !/^(?:있|없|계시)$/.test(next.form.stem) || (next.inner && next.link === "noun") || !/^(?:이|가|은|는|도|조차|이라곤|라곤|이란|란)?$/.test(tokens[noun].josa)) return undefined;
  for (let k = noun + 1; k < next.first; k++) if (!NOT_ONE.test(tokens[k].text)) return undefined;
  if (next.form.stem === "없" || next.link === "nominal") return null;
  const held = heldAs(tokens, next.first, next);
  return held?.held === "maybe" ? null : held;
}

/** 거짓말이에요, 오해예요, 누명입니다: what is said to have been done was not. */
const FALSE_IT_IS = /^(?:거짓말?|오해|착각|모함|누명|헛소문|허위|허위사실|억지|음해|날조|사실무근|헛소리)$/;
/** Whether the clause around says that what `clause` tells is not true: 제가 때렸다는 건 사실이 아니에요, 거짓말이에요, 말도 안 돼요. */
export function deniedAsTold(tokens: Eojeol[], clause: Predicate, around: Predicate): Held | null | undefined {
  const text = wordsOf(tokens, clause.last + 2, around.last);
  // 저를 때린 게 꿈이었어요.
  if (around.form.copula && /^(?:꿈|악몽|환상|환각|환청|상상|망상)$/.test(around.form.noun ?? "")) return null;
  const denied = (around.form.copula && FALSE_IT_IS.test(around.form.noun ?? "")) || /사실이? 아(?:니|닙|님|녔)|사실(?:과|이랑|하고) (?:다르|달라|다릅|다른)|(?:말이|말도) 안 ?(?:되|돼|됩|된)|근거(?:가|도)? 없|터무니없|얼토당토/.test(text);
  if (!denied) return undefined;
  const held = heldAs(tokens, around.first, around);
  return held && { ...(held.held ? { held: held.held } : {}), not: true };
}

/** 보다, 목격하다, 듣다: how one knows of an act that was going on. */
const SEES = /^(?:보|목격하|지켜보|구경하|발견하|듣|들|전해듣|경험하|겪)$/;
const WISHES = /^(?:상상하|원하|바라|기대하|꿈꾸|기다리|예상하|우려하|염려하)$/;
/**
 * 때리는 걸 본 적이 없어요, 때리는 걸 보면, 때렸다는 얘기를 못 들었어요: no one saw or heard of it, or may yet. Not 때린 걸 못 봤어요, nor 저를 때리는 걸 아무도
 * 못 봤어요, of what the one who writes went through (`mine`).
 */
export function neverKnown(tokens: Eojeol[], clause: Predicate, around: Predicate, mine = false): boolean {
  const { stem, noun } = around.form, word = tokens[clause.last].text, text = wordsOf(tokens, around.first, around.last);
  if (/는$/.test(word) && (WISHES.test(stem) || (noun && WISHES.test(noun + "하")))) return true;
  if (!SEES.test(stem)) return false;
  if (/(?:적|일)(?:이|은|도)? (?:[가-힣]+ ){0,2}없/.test(text)) return !mine;
  // 이사 간다는 것을 못 들었어요: so it is, and no one told of it.
  if (/[다라]는$/.test(word) && /^(?:것|거|걸|사실|점)/.test(tokens[clause.last + 1]?.text ?? "")) return false;
  if (!/는$/.test(word)) return false;
  const held = heldAs(tokens, around.first, around);
  return !held || held.held === "maybe" || (!mine && /^(?:안|못) |지(?:는|도|를)? ?(?:않|못)/.test(text));
}

/** 나갔다고, 돌려줬다고: of what was done; not 나가겠다고. */
const wasDone = (text: string) => Array.from(text).some((c) => finalOf(c) === "ㅆ" && c !== "겠" && c !== "있");
/**
 * 보증금을 돌려준 뒤에 나갈 거예요, 돌려준 다음에 만나자고 했어요: whether what comes after an act is still to come, so that the
 * act itself is. `after` are the predicates after it and `people` whoever stands in the sentence. A clause with no time of its
 * own (나가고, 만나서) has that of the next.
 */
export function stillToCome(tokens: Eojeol[], clause: Predicate, after: Predicate[], people: Participant[]): boolean {
  let ahead = false;
  for (const next of after) {
    const text = wordsOf(tokens, next.first, next.last), by = tellsBy(tokens, next);
    if (next.inner) {
      // 때린 직후에 찍은 사진을 낼 거예요, 돌려준 뒤에 나갈 집을 찾아요; not 돌려준 뒤에 제가 빌린 돈을 갚을 거예요.
      if (next.link === "noun" && next.first === clause.last + 2) return finalOf(plain(tokens[next.last].text)) === "ㄹ";
      continue;
    }
    if (next.quote !== undefined) {
      // 글을 올린 뒤에 저한테 돈을 보내라고 했어요, 신고한 뒤에 남편이 죽이겠다고 했어요: after it, someone said so.
      if (people.some((p) => p.at > clause.last && p.at < next.first && /^(?:subject|topic|dative)$/.test(p.part))) return false;
      // 나가겠다고 했어요, 연락하라고 했어요, 나간다고 했어요; not 나갔다고 했어요 or 다른 사람이라고 했어요.
      const quoted = plain(tokens[next.quote].text), told = quoted.lastIndexOf("다고");
      return !next.form.copula && !(told > 0 && finalOf(quoted[told - 1]) === "ㅆ" && quoted[told - 1] !== "겠") && (WILL.test(quoted) || BIDS.test(quoted) || actsOn(quoted));
    }
    if (/^(?:will|bids|speaks|asks|meant|promised|agreed|fears)$/.test(by)) return true;
    if (by === "must" || by === "may") return !wasDone(text);
    if (by === "seems") return /[가-힣] ?[것거] ?같/.test(text) && finalOf(/([가-힣]) ?[것거] ?같/.exec(text)![1]) === "ㄹ";
    // 나간대요; not 나갔대요 or 바쁘대요.
    if (by === "said") return !wasDone(text) && actsOn(text.replace(/대(?:요|서)?$/, "다고"));
    if (wasDone(text)) return false;
    if (/면 ?(?:좋|되|돼|됩)|싶/.test(text)) return true;
    // 돌려준 뒤에 취하하면 끝내기로 했어요: as the clause after it.
    ahead = by === "if" || by === "then";
    if (!/^(?:if|and|so|while|to|but|though)$/.test(next.link)) return false;
  }
  return ahead;
}
