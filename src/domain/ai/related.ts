/**
 * Sentences that only say who someone is to another: 저와 김민수는 부부예요, 김민수는 제 전 남편이에요, 저는 한빛전자 직원이에요.
 *
 * Nothing is done in them, so the reader of acts has no one to choose, and they were shown as something each of the two did by
 * themselves. The particles and the noun before the copula say all of it: two people named side by side and what they are to
 * each other, or someone, whose they are, and what they are to them. Each is one line between the two, with no direction.
 */
import { areTogether, inTurn, type Frame, type Participant } from "./acts";
import { ROLE_NOUNS } from "./lexicon";
import { personKind } from "./people";
import type { Eojeol } from "./text";

export type Related = { from: Participant; to: Participant; kind: "family" | "work" | "other"; /** Where the words for it start. */ at: number };

/** 부부, 친구, 남매, 아는 사이: what two are to each other. */
const EACH_OTHER = /^(?:부부|연인|애인|커플|친구|절친|단짝|짝꿍|동창|동창생|동기|동기생|동료|남매|형제|자매|쌍둥이|이웃|이웃사촌|사촌|친척|가족|식구|룸메이트|룸메|동갑|동갑내기|동업자|동업관계|파트너|선후배|사제|모녀|모자|부녀|부자|고부|동서|사돈|사이|관계|한팀|한편|같은편|남남|지인|아는사이|직장동료|회사동료)$/;
const FAMILY = /(?:부부|연인|애인|커플|남매|형제|자매|쌍둥이|사촌|친척|가족|식구|모녀|모자|부녀|부자|고부|동서|사돈|남편|아내|와이프|배우자|신랑|신부|남자친구|여자친구|남친|여친|약혼자|약혼녀|엄마|아빠|어머니|아버지|어머님|아버님|부모|부모님|아들|딸|자녀|자식|언니|오빠|형|누나|동생|남동생|여동생|할머니|할아버지|손자|손녀|손주|이모|고모|삼촌|외삼촌|숙모|이모부|고모부|조카|며느리|사위|시어머니|시아버지|시누이|시동생|장모|장모님|장인|처남|처제|처형|매형|매제|형부|제부|올케|형수|계모|계부|새엄마|새아빠|양부|양모)$/;
const WORK = /(?:동료|동업자|동업관계|상사|부하|부하직원|직원|사원|사장|사장님|대표|대표님|팀장|팀장님|부장|부장님|과장|과장님|차장|차장님|대리|대리님|주임|주임님|실장|실장님|이사|이사님|점장|점장님|원장|원장님|매니저|매니저님|사수|부사수|후임|선임|알바생|알바|아르바이트생|고용주|근로자|거래처|파트너|인턴|계약직|정규직|비정규직|담당자|책임자|관리자)$/;
/** 저희 팀, 같은 반: words that say which, before the noun and after whoever it is said of. */
const WHICH = /^(?:전|현|구|옛|예전|첫|두번째|같은|다른|제일|가장|친한|오래된|아주|진짜|그냥|원래|이미|지금|현재|아직|아직도|서로|둘이|둘|다|모두|법적으로|서류상|한|반|학교|회사|직장|동네|학원|대학|대학교|고등학교|중학교|초등학교|군대|교회|동호회|팀|과|부서|입사|고향|중고등학교|친|외|작은|큰|아는|모르는|사귀는|사귀던|헤어진|이혼한|별거|별거중인|동거하는|동거하던|결혼한|결혼할|약혼한|만나는|만나던|친하게|지내는)$/;

/**
 * What a clause says that two people, or someone and where they belong, are to each other, or null. `tokens` are those of the whole
 * sentence. Not 가해자는 김민수예요, which says who someone is, nor 김민수는 나쁜 사람이에요, what they are like.
 */
export function relatedIn(tokens: Eojeol[], frame: Frame): Related | null {
  const { predicate: { form, first, last, quote }, people, nested, out, aside } = frame;
  if (aside || frame.empty || people.some((p) => p.named || p.same) || (quote !== undefined && quote >= last)) return null;
  // 부부예요, 부부래요, 부부가 아니에요, 친구였어요.
  const denied = form.stem === "아니", noun = denied ? tokens[first - 1]?.stem ?? "" : form.copula ? form.noun ?? "" : "";
  if (!noun || (denied && !/^(?:이|가|은|는|도)$/.test(tokens[first - 1].josa))) return null;
  const nounAt = denied ? first - 1 : first, own = people.filter((p) => !out.has(p) && p.at < nounAt), about = own.filter((p) => /^(?:subject|topic)$/.test(p.part) && !nested.has(p));
  const kind = FAMILY.test(noun) ? "family" : WORK.test(noun) ? "work" : "other";
  /** Nothing stands between `at` and the noun but words that say which one. */
  const plainly = (at: number) => tokens.slice(at, nounAt).every((t, k) => WHICH.test(t.text) || own.some((p) => p.speaker && p.from <= at + k && at + k <= p.at) || /^(?:\d+|한|두|세|몇)(?:년|살|달)?(?:째)?$/.test(t.text) || (!t.josa && /(?:년|살|째|학년|기)$/.test(t.text)));
  if (EACH_OTHER.test(noun)) {
    // 저와 김민수는 부부예요, 김민수랑 저는 같은 반 친구예요; 저는 김민수와 부부예요, 이서연은 저랑 아는 사이예요.
    const one = about.at(-1) ?? own.filter((p) => p.part === "comitative").at(-1), other = own.filter((p) => p !== one && (areTogether(p, one) || p.part === "comitative")).at(-1);
    if (one && other && !one.office && !other.office && about.length < 3 && plainly(Math.max(one.at, other.at) + 1)) {
      const [from, to] = one.start < other.start ? [one, other] : [other, one];
      return { from, to, kind, at: Math.max(one.at, other.at) + 1 };
    }
  }
  // 김민수는 제 전 남편이에요, 최유나는 박지훈의 여자친구예요, 김민수는 저희 팀장님이에요.
  const one = about.at(-1);
  if (!one || about.length > 1 || !(FAMILY.test(noun) || WORK.test(noun) || EACH_OTHER.test(noun) || ROLE_NOUNS.has(noun) || personKind(noun) === "person")) return null;
  // 김민수는 제 직장 상사예요: mine, and 직장 only says which.
  const named = own.filter((p) => p !== one && p.at > one.at), whose = named.length > 1 && WHICH.test(named.at(-1)!.text) ? named.at(-2) : named.at(-1);
  if (!whose || !plainly(whose.at + 1)) return null;
  // Not 박지훈이 제가 도둑이라고 적어 놓았어요, whose 제 is not of 도둑.
  const isWhose = whose.part === "genitive" || (whose.speaker && !whose.particle && /^(?:제|내|우리|저희)$/.test(whose.text)) || (whose.part === "loose" && !whose.particle && !whose.speaker);
  if (!isWhose || (whose.office ? !WORK.test(noun) : false)) return null;
  // 저는 한빛전자 직원이에요: from the noun itself, for the card says where. 김민수는 제 전 남편이에요 keeps whose he is.
  return { from: one, to: whose, kind: whose.office ? "work" : kind, at: whose.speaker ? whose.from : whose.at + 1 };
}

/**
 * 박지훈이랑 저랑 같이 가게를 운영했어요: the two who did something together, to no one, which is one line between them and not one
 * for each. Not 김민수랑 박지훈이 같이 저를 때렸어요, nor what three or more did.
 */
export function didTogether(tokens: Eojeol[], frames: Frame[], frame: Frame): [Participant, Participant] | null {
  const own = frame.people.filter((p) => !frame.nested.has(p) && !frame.out.has(p) && !p.office), doers = own.filter((p) => own.some((q) => q !== p && areTogether(p, q)));
  if (frame.aside || frame.predicate.form.copula || own.length !== 2 || doers.length !== 2 || own.some((p) => /^(?:object|dative|source|genitive)$/.test(p.part)) || !inTurn(frames).includes(frame)) return null;
  return tokens.slice(frame.from, frame.predicate.first).some((t) => /^(?:같이|함께|둘이|둘이서|공동으로|서로)$/.test(t.text)) ? [doers[0], doers[1]] : null;
}
