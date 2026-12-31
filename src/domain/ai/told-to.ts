/**
 * Who is only told that something was done: 경찰에 돈을 뺏겼다고 신고했어요, 언니한테 남편이 저를 때렸다고 말했어요, 맞았다고 담임한테 일렀어요.
 *
 * Such a sentence tells two acts, that it was done and that it was told, and 한테 and 에 mark whoever is told as well as whoever
 * did it (남편한테 맞았다고). Read as one act, the police rob the one who reports it. The particles, where they stand and the
 * verb of the telling say which of the two someone is; where they do not (언니한테 맞았다고 말했어요), the act is only shown as
 * uncertain.
 */
import { saidAs } from "./telling";
import type { Participant, Predicate } from "./acts";
import type { Eojeol } from "./text";

export type ToldTo = {
  /** 언니 of 언니한테: whoever is told. */
  hearers: Participant[];
  /** 남편 and 저 of 남편이 저를 때렸다고: whoever what is told is of. */
  inner: Participant[];
  /** 남편 of 남편이 언니한테 저를 때렸다고 말했어요: who says so, and so of themselves where they name no one else. */
  teller?: Participant;
  /** 언니한테 맞았다고 말했어요: as well hit by her as telling her so. */
  unclear?: true;
  /** 담임한테 제가 때렸다고 일렀어요: what is said of the one who writes is said by someone else. */
  notMe?: true;
};

/** 신고하다, 고소하다: made to an office, whether or not it is written; whoever has 한테 before it did what is reported. */
const REPORTS = /^(?:신고|고소|고발|진정|제보|민원|고소장|신고서|진정서)$/;
/** 말하다, 얘기하다, 하다: said to someone or not. */
const SAYS = /^(?:말|말씀|얘기|이야기|설명|주장|진술|증언|얘길|말을)$/;
/** 이르다, 털어놓다, 둘러대다: always to someone. */
const CONFIDES = /^(?:이르|일러바치|털어놓|둘러대|알리|알려주|일러주|귀띔하|전하|떠들|떠벌리|퍼뜨리|퍼트리|따지|실토하|소문내)$/;
const CONFIDED = /^(?:고자질|하소연|호소|토로|고백|자백|보고|상담|상의|문의|항의|거짓말|연락|전화|문자|카톡|톡|메일|편지|통보|소문|글|댓글|쪽지|귀띔)$/;
/** 하다, 넣다, 보내다: what goes with the nouns of telling. */
const WITH_NOUN = /^(?:하|드리|넣|내|걸|보내|남기|올리|쓰|접수하|제출하|돌리|퍼뜨리|퍼트리)$/;
/** 둘러대다, 고백하다, 털어놓다: what one says of oneself. */
const OF_ONESELF = /^(?:둘러대|털어놓|고백|자백|실토|거짓말|인정|시인|사과)/;

/** 주다, 맡기다, 알리다, 빌리다, 묻다: what is quoted is itself done to, or got from, whoever has 한테 before it. */
const GOES_TO = /(?:주|드리|보내|부치|건네|맡기|넘기|전하|전달하|알리|말하|말씀드리|얘기하|이야기하|이르|일러바치|갚|입금하|송금하|이체하|전화하|연락하|문자하|부탁하|사과하|고백하|묻|물어보|팔|선물하|바치|보이|붙이|소개하|제출하|털어놓|신고하|답장하|대답하|약속하|빌리|얻|받|있|없|남기)$/;

/** The verb after a quotation as a verb of telling, by the noun that tells or its own stem; "" for any other (협박하다, 속이다, 믿다). */
function tellingOf({ stem, noun }: { stem: string; noun?: string }): string {
  // 집주인한테 올린다고 통보받았어요: told to whoever got it.
  if (/(?:받|듣|들|당하|먹)$/.test(stem)) return "";
  if (noun && (REPORTS.test(noun) || SAYS.test(noun) || CONFIDED.test(noun)) && (WITH_NOUN.test(stem) || stem.startsWith(noun))) return noun;
  const joined = /^(.+?)(?:하|드리|시키)$/.exec(stem)?.[1];
  if (joined && (REPORTS.test(joined) || SAYS.test(joined) || CONFIDED.test(joined))) return joined;
  return CONFIDES.test(stem) || /^(?:하|그러)$/.test(stem) ? stem : "";
}
const lastOf = (one: Participant): Participant => (one.beside ? lastOf(one.beside) : one);

/**
 * Who hears what `predicate` quotes and who it is of, or null where it tells no one, or nothing that was done. `said` is the verb
 * after the quotation, `does` what the dictionary has of what is quoted, `own` whoever stands in the clause.
 */
export function toldTo(tokens: Eojeol[], { quote, first, last, form }: Predicate, said: { stem: string; noun?: string }, own: Participant[], does: readonly string[]): ToldTo | null {
  const tells = tellingOf(said);
  if (quote === undefined || quote >= last || !tells) return null;
  // 신고하겠다고, 그만하라고, 만나자고 말했어요: of what is to come, which whoever says it means or bids.
  const how = saidAs(tokens.slice(first, quote + 1).map((t) => t.text).join(" ").replace(/["'“”‘’「」『』]/g, ""), !!form.copula);
  // 딸한테 뭐라고 했어요: scolded.
  if (!/^(?:did|does|is|so)$/.test(how) || (form.copula && form.noun === "뭐")) return null;
  // 경찰에, 구청에다: said to an office, for no one takes 에 alone.
  const placed = (p: Participant) => /^에(?:는|도|다|다가)?$/.test(p.particle), hears = (p: Participant) => !p.speaker && (placed(p) ? /^(?:place|dative)$/.test(p.part) : p.part === "dative");
  // 최유나가 뺨을 맞았다고 저한테 털어놓았어요: after what is quoted, even the one who writes is only told of it.
  const before = own.filter((p) => p.at < first), late = own.filter((p) => p.at > quote && p.at <= last && (hears(p) || (p.speaker && p.part === "dative")));
  const early = before.filter(hears), [one] = early, others = early.filter((p) => lastOf(p) !== lastOf(one));
  const subjects = before.filter((p) => /^(?:subject|topic)$/.test(p.part)), [subject] = subjects;
  // 피고소인은 이모에게 고소인이 돈을 훔쳤다고 말하였다: who says so stands first, and is told of by itself (saidOfAnother in acts.ts).
  if ((!late.length && !one && !REPORTS.test(tells)) || subjects.length > 1) return null;
  const undergone = !!form.undergone || (does.includes("hasB") && !does.includes("onlyA")), harm = does.includes("h"), mine = before.some((p) => p.speaker && /^(?:object|dative|genitive)$/.test(p.part));
  // 일당을 주아한테 맡겼다고 해요, 세탁소에 넘겼다고 둘러댔어요, 부모님께 다 말한다고 해요: to whom it was done, and not who is told.
  if (one && !late.length && !others.length && GOES_TO.test(form.stem) && !mine && !subject?.speaker && !(placed(one) && REPORTS.test(tells))) return null;
  const hearers = late.length ? late : one ? early.filter((p) => lastOf(p) === lastOf(one)) : [];
  // 저도 선생님한테 미안하다고 했어요, 윗집에서는 제가 시끄럽게 했다고 민원을 넣었어요: nor is whoever says so in what they say.
  const rest = before.filter((p) => !hearers.includes(p) && !(p.part === "loose" && (p.speaker || (!!one && p.at < one.at))) && !(p.part === "place" && !placed(p)));
  // 선생님이 딸한테 멍청하다고 했어요, 학교에 가기 싫다고 해요: 하다 alone tells no one anything by itself, unless it is of someone else.
  const only = /^(?:하|그러)$/.test(tells) && !late.length;
  const of = (inner: Participant[], more: Partial<ToldTo> = {}): ToldTo | null => (only && !inner.length && !more.notMe ? null : { hearers, inner, ...more });
  if (undergone && !late.length && !others.length && one && !placed(one)) {
    // 간병인한테 맞았다고 해요, 할머니가 간병인한테 맞았다고 말했어요, 김민수한테 돈을 뺏겼다고 신고했어요: by whom it was done.
    if (/^(?:하|그러)$/.test(tells) || REPORTS.test(tells) || (subject && !subject.speaker)) return null;
    // 언니한테 맞았다고 말했어요: either. 담임한테 왕따당한다고 털어놨어요, whom one confides in.
    if (SAYS.test(tells)) return of([], { unclear: true });
  }
  if (!subject) return of(rest);
  if (subject.speaker) {
    // 저는 언니한테 넘어졌다고 말했어요; 언니한테 제가 때렸다고 말했대요, 담임한테 제가 훔쳤다고 일렀어요, of whoever says so of me.
    const theirs = /(?:대|더라[고구]?|봐)(?:요)?[^가-힣]*$/.test(tokens[last].text), blames = subject.part === "subject" && !OF_ONESELF.test(tells) && (theirs || (how === "did" && (harm || (!SAYS.test(tells) && tells !== "하"))));
    return blames ? of(rest, { notMe: true }) : of(rest.filter((p) => p !== subject));
  }
  // 남편은 언니한테 저를 밀쳤다고 말했어요, 남편이 언니한테 저를 밀쳤다고 말했어요: who says so stands before whom they say it to.
  if (subject.part === "topic" || (!late.length && one && subject.at < one.at) || undergone) return of(rest.filter((p) => p !== subject), { teller: subject });
  // 언니한테 남편이 저를 때렸다고 말했어요, 남편이 저를 때렸다고 언니한테 말했어요: what was done to the one who writes, or was harm, they tell
  // of themselves; so is what is reported of someone (사장님이 월급을 안 줬다고 신고했어요, 구청에 옆집이 시끄럽다고 민원을 넣었어요).
  if (mine || (how === "did" && harm) || (REPORTS.test(tells) && ((how === "did" && does.includes("hasA")) || (!late.length && !!one)))) return of(rest);
  // 선임이 휴가를 자른다고 후임들한테 말했어요: what whoever says it will do, which may be a threat. 입주민이 냄새가 난다고 관리소에 민원을 넣었어요.
  return how === "does" && harm ? null : of(rest.filter((p) => p !== subject), { teller: subject });
}
