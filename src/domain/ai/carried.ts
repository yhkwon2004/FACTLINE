/**
 * Words handed on under a noun: 죽이겠다는 말을 들었어요, 그만두라는 문자를 받았어요, 갚겠다는 연락이 왔어요, 헤어지자는 말을 해요.
 *
 * The verb of such a clause tells only that the words came or went (듣다, 받다, 오다, 하다), and what was said stands in a clause
 * of its own before the noun. Who said it is marked by 한테, as whoever it was said to is, and which of the two that is turns on
 * the verb: 김민수한테 죽이겠다는 말을 들었어요 is his threat, 김민수한테 죽이겠다는 말을 했어요 mine.
 */
import { saidAs } from "./telling";
import type { Participant, Predicate } from "./acts";
import type { Eojeol } from "./text";

/** 말, 문자, 전화, 협박: a noun that holds what someone said. */
export const HOLDS_WORDS =
  /^(?:말|말씀|소리|얘기|이야기|문자|카톡|톡|메시지|메세지|디엠|DM|전화|연락|편지|메일|이메일|쪽지|댓글|글|메모|공문|내용증명|협박|욕|욕설|폭언|막말|통보|통지|공지|안내|경고|독촉|재촉|요구|요청|지시|명령|부탁|제안|설명|해명|변명|핑계|답|답장|답변|대답|소문|소식|제보|고백|약속|핀잔|구박|꾸중|잔소리|조롱|비난|험담|으름장|엄포)$/;
/** 듣다, 받다: what whoever the words come to does. 오다: what the words do. 하다, 보내다: what whoever says them does. */
export const GETS = /^(?:듣|들|받|전달받|전해듣|얻어듣|얻어먹|통보받)$/, COMES = /^(?:오|날아오|도착하|들려오|들어오|날아들|걸려오)$/;
const SAYS = /^(?:하|보내|남기|퍼붓|건네|꺼내|주|드리|올리|쓰|적|내뱉|늘어놓|보내주|해주|던지|전하|달|날리|놓)$/;

export type Carried = {
  /** Whether whoever the clause is of gets the words, says them, or is only where they came from (오다). */
  way: "gets" | "says" | "comes";
  /** How it is said: will, bids, lets, asks, did, does, is or so (telling.ts). */
  how: string;
  /** 죽이겠다는, 나가라는, 만나자는, 왜 왔냐는: said to whoever hears it, and not of what someone else did. */
  directed: boolean;
  /** 최유나가 때렸다는, 이모가 돈을 뺀다는: news of what someone did or does. Not 무능하다는, 장난이라는. */
  news: boolean;
};

/** What `clause` says as the words that the noun after it holds and the verb of `around` hands on, or null where it does not. */
export function carriedBy(tokens: Eojeol[], clause: Predicate, around: Predicate): Carried | null {
  const said = tokens[clause.last].text;
  if (clause.link !== "noun" || clause.quote !== undefined || !/(?:[다라자냐]는|[다라]던|[다라]란|[가-힣]란)$/.test(said) || around.form.copula) return null;
  // 휴가 중이라는 자동 답장만 왔어요: with a word between, and no other clause. Not 환불이 안 된다는 말에 욕을 했어요, over what was said.
  const at = [clause.last + 1, clause.last + 2].find((k) => k < around.first + (around.form.noun ? 1 : 0) && HOLDS_WORDS.test(tokens[k]?.stem ?? "") && /^(?:을|를|이|가|도|만|까지|은|는|밖에|조차)?$/.test(tokens[k].josa)) ?? (around.form.noun && HOLDS_WORDS.test(around.form.noun) && around.first - clause.last <= 2 ? around.first : undefined);
  if (at === undefined || around.first - at > 6) return null;
  const { stem } = around.form, way = GETS.test(stem) || /(?:받|듣)$/.test(stem) ? "gets" : COMES.test(stem) ? "comes" : SAYS.test(stem) || (around.form.noun && HOLDS_WORDS.test(around.form.noun) && stem === `${around.form.noun}하`) ? "says" : null;
  if (!way) return null;
  const how = saidAs(tokens.slice(clause.first, clause.last + 1).map((t) => t.text).join(" ").replace(/(?:는|던|란)$/, "고"), !!clause.form.copula);
  // 네 사진 다 뿌린다는 말을 들었어요: said to whoever it calls 너, and no news of anyone.
  const toYou = how === "does" && tokens.slice(Math.max(0, clause.first - 8), clause.last + 1).some((t) => /^["'“‘]?(?:너|네|니|너희|니네|당신)(?:가|는|를|한테|도|랑)?$/.test(t.text));
  return { way, how: toYou ? "coming" : how, directed: toYou || /^(?:will|coming|bids|lets|asks|wants)$/.test(how), news: !toYou && /^(?:did|does)$/.test(how) };
}

/** 친구한테 말하면 죽인다는, 엄마한테 전화하라는: whoever has 한테 right before a verb of turning to someone is of that verb. */
const TURNS_TO = /^(?:말하|이르|알리|전화하|연락하|얘기하|이야기하|물어보|묻|부탁하|신고하|일러바치|보내|주|갚|전하|사과하|돌리|뿌리|퍼뜨리|퍼트리|공개하|폭로하|소문내|넘기|팔)$/;
/** 김민수한테 신고하면 죽이겠다는 문자를 받았어요: no one reports anything to him, as they do to the police. */
const REPORTS = /^(?:신고|고소|고발)하$/, REPORTED_TO = /경찰|검찰|형사|노동청|구청|학교|선생|담임|교장|센터|회사|인사팀|본사|112|부모|엄마|아빠/;
/**
 * Who said the words, or to whom they were said: whoever has 한테, 한테서 or 에서 before what was said, unless they are of what was said
 * itself (선임한테 맞았다는 연락을 받았어요, 친구들한테 돌린다는 말을 했어요, 친구한테 말하면 죽인다는 말을 들었어요). `undergone` tells whether
 * what is said is of something done to someone, `inside` the predicates that stand before it.
 */
export function partnerIn(before: Participant[], { way, directed, news }: Carried, clause: Predicate, undergone: boolean, inside: Predicate[]): Participant | undefined {
  const at = (p: Participant) => p.part === "source" || p.part === "dative" || (p.office && p.part === "place" && /^에서/.test(p.particle) && way !== "says");
  // 도서관에서 선우빈에게 … 는 말을 들었어요: someone, before a place.
  const one = before.find((p) => at(p) && !p.office) ?? before.find(at), others = before.filter((p) => p !== one && at(p) && p.beside !== one && one?.beside !== p);
  if (!one) return undefined;
  if (one.part === "source") return way === "says" ? undefined : one;
  // 언니한테 이서연이 저를 욕했다는 말을 들었어요: someone else stands between them and what was said.
  if (before.some((p) => p.part === "subject" && p.at > one.at)) return one;
  const next = inside.find((q) => q.first > one.at), near = next ?? clause;
  if (near !== clause && near.first === one.at + 1 && TURNS_TO.test(near.form.stem) && !(REPORTS.test(near.form.stem) && !REPORTED_TO.test(one.text))) return undefined;
  if (undergone && !directed && (!others.length || one.part === "place")) return undefined;
  // 저한테 죽이겠다는 말을 했어요, 김민수한테 만나자는 연락을 받았어요. Not 친구들한테 돌린다는 말을 했어요, of what is done to them.
  if (directed) return near === clause && near.first === one.at + 1 && TURNS_TO.test(clause.form.stem) && !one.speaker && way === "says" ? undefined : one;
  // 옆자리 동료가 팀장님한테 무능하다는 소리를 들어요: said to them, of what they are like.
  return one.speaker || one.office || way === "comes" || !news ? one : before.some((p) => p.part === "subject" && p.at < one.at) ? undefined : TURNS_TO.test(clause.form.stem) ? undefined : one;
}
