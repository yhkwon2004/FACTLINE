/**
 * What is lent and given back: 제가 이모한테 빌려준 돈을 안 갚아요, 언니가 카메라를 빌려갔는데 안 돌려줘요. Whoever has it is who gives it back and
 * whoever lent it is who gets it back or asks for it, so that a clause of the one says who the other is of, whatever its words leave out.
 */
import type { Frame, Participant } from "./acts";
import { saidAs } from "./telling";

/** Who has what was lent (by) and whose it is (to), by their keys, and what it is. */
export type Loan = { by: string | null; to: string | null; of: string[] };

const LENT = /^(?:(?:빌려|꿔|꾸어|대여해|맡겨)(?:주|준|줄|줌|줬|줘|드리|드린|드릴|드렸)|대여하|대여[한할했]|맡기|맡긴|맡길|맡겼|맡겨)/;
const BORROWED = /^(?:(?:빌려|꿔|꾸어)(?:가|간|갈|감|갔|쓰|쓴|썼)|빌리|빌린|빌릴|빌렸|빌려[요서]?$|차용하|차용[한할했]|꾸|꾼|꿨)/;
/** 제가 보낸 계약금을, 사장님이 준 카드를: given too, where it is then given back. 이모가 가져간 돈을: and taken. */
const GIVEN = /^(?:주|준|줄|줬|내주|내준|보내|보낸|보냈|부친|부쳤|입금[한했하]|송금[한했하]|이체[한했하]|넘기|넘긴|넘겼|넘겨준|건네|건넨|건넸|건네준|납부[한했하]|선물[한했하])/;
const TAKEN = /^(?:(?:가져|받아|들고|챙겨|뜯어|훔쳐|뺏어|빼앗아|집어)(?:가|간|갈|갔)|가지고(?:가|간|갔)|받은|받았|챙긴|챙겼|뺏은|뺏었|빼앗은|빼앗았|훔친|훔쳤|뜯은|뜯어낸)/;
const BACK = /^(?:갚|되갚|돌려(?:주|준|줄|줌|줬|줘|달|드리|드린|드릴|드렸|보내|보낸|보냈|놓|놔|놨|놓은)|되돌려(?:주|준|줄|줬|줘)|반납하|반납[한할했]|변제하|변제[한할했]|상환하|상환[한할했]|반환하|반환[한할했])/;
/** 떼먹었어요, 잃어버렸어요, 부쉈어요, 도박에 썼어요: what only whoever has it does with it. */
const KEPT = /^(?:떼먹|떼어먹|꿀꺽|잃어버|망가뜨|망가트|망쳐|망쳤|고장냈|팔아|팔았|탕진|버려|버렸|부수|부숴|부쉈|부러뜨|깨뜨|깨먹|깼|찢|태워|태웠|더럽|숨기|숨겨|숨겼|써버|썼|날려|날렸|줘버)/;
const GOT = /^(?:돌려받|되돌려받|돌려 ?못 ?받|받아내|받아냈|되찾|회수하|회수[한할했])/;
/** 맡긴 우산을 못 찾았어요: got back, where it is what was lent. */
const FOUND = /^찾/;
const MONEY = /(?:^|[가-힣\d])(?:돈|원|금액|원금|이자|빚|만원|대금|잔금|금|비|비용|값|세|절반|나머지|전액|일부)$/;

const verbOf = ({ predicate, words }: Frame) => words.slice(predicate.verb - predicate.first).join("");
const nounAndVerb = (frame: Frame) => (frame.noun && /^(?:변제|상환|반환|반납|대여|차용|회수|입금|송금|이체|납부|선물)$/.test(frame.noun) && /^(?:하|한|할|했|해)/.test(verbOf(frame)) ? frame.noun + verbOf(frame) : verbOf(frame));
const isDenied = ({ words, predicate }: Frame) => !!predicate.form.denied || /(?:^| )(?:안|못) |지 ?(?:않|못)|(?:^| )(?:안|못)(?=빌|꿔|맡)/.test(words.join(" "));

/** 빌려주다 is "lends", 빌리다 and 빌려가다 "borrows". 빌려 달라고 했어요: who asks is who would have it. */
export function lendingOf(frame: Frame, given = false): "lends" | "borrows" | null {
  const verb = nounAndVerb(frame);
  if (/^(?:빌려|꿔|꾸어)(?:달|다오)/.test(verb)) return "borrows";
  if (LENT.test(verb) || (given && GIVEN.test(verb))) return "lends";
  return BORROWED.test(verb) || (given && TAKEN.test(verb)) ? "borrows" : null;
}
/** The two sides of a clause that tells of lending, as far as it names them. */
export function sidesOf(inner: Frame): { by?: Participant; to?: Participant } {
  const way = lendingOf(inner, true), here = inner.people.filter((p) => !inner.nested.has(p) && !inner.out.has(p));
  const does = here.filter((p) => /^(?:subject|topic)$/.test(p.part)).at(-1), other = here.filter((p) => p !== does && /^(?:dative|source)$/.test(p.part)).at(-1);
  // 이모한테 빌려간 돈을 갚으라고 했어요: 빌려가다 is away from the one who writes, so whom it was said to has it.
  if (way === "borrows" && !does && other && !other.speaker && /[가간갈갔]/.test(verbOf(inner))) return { by: other };
  // 회사가 (제가) 받은 돈을 다시 내라고 해요: 회사가 may go on to the clause around it.
  if (/^받/.test(verbOf(inner)) && !other) return {};
  return way === "lends" ? { to: does, by: other } : { by: does, to: other };
}
/**
 * What a clause tells of what was lent: that it is given back or not (its subject has it), that something was done with it (its subject has it and may
 * have been given it), or that it is got back or asked for (its subject lent it).
 */
export function paysOf(frame: Frame): "gives" | "keeps" | "gets" | null {
  const verb = nounAndVerb(frame), { quote, first, verb: at } = frame.predicate;
  if (GOT.test(verb) || (frame.lent && FOUND.test(verb) && lendingOf(frame.lent) === "lends") || (/^(?:받|못받)/.test(verb) && (frame.lent ? lendingOf(frame.lent) !== null : /(?:^| )못/.test(frame.words.join(" ")) && frame.objects.every((o) => MONEY.test(o))))) return "gets";
  if (frame.lent && KEPT.test(verb) && !(quote !== undefined && at > quote)) return "keeps";
  // 빌린 돈을 갚는다는 약속을 안 지켰어요: by whoever borrowed it.
  if (frame.lent && /^(?:지키|어기|깨|미루|넘기)$/.test(frame.predicate.form.stem) && [frame.noun, ...frame.objects].some((word) => /^(?:약속|기한|날짜|기일)$/.test(word ?? ""))) return "gives";
  if (!BACK.test(verb)) return null;
  // 못 갚게 했어요: someone else's doing.
  if (/^갚게|돌려주게/.test(verb)) return null;
  // 돌려 달라니까, 갚으랬더니, 갚으라며: asked for, with no word of saying after it.
  if (/달(?:라|래|랬)|갚으(?:라|래|랬)|주(?:라|래|랬)/.test(verb)) return "gets";
  if (quote === undefined) return "gives";
  const quoted = frame.words[quote - first] ?? "", how = saidAs(quoted, false);
  // 갚으라고, 돌려 달라고, 언제 갚을 거냐고: asked by whoever lent it.
  if (/^(?:bids|wants|asks)$/.test(how)) return "gets";
  // 안 갚았다고 욕을 했어요, 안 갚는다고 찾아왔어요: what one is blamed for, by whoever lent it. 안 갚았다고 했어요 may be said by either.
  if (/^(?:did|does|so)$/.test(how) && /(?:^| )안 |지 ?않/.test(frame.words.slice(0, quote - first + 1).join(" ")))
    return /^(?:하|했|한|말|얘기|그러|그랬|우기|우겼|거짓말|잡아|들|전|대답|답|톡|문자)/.test(frame.words.slice(quote - first + 1).join("")) ? null : "gets";
  return at <= quote ? "gives" : null;
}
/** Whether what a clause gives back may be what was lent: 돈 and 오백만 원, 카메라 and 카메라, 그거, or nothing said. */
export const sameThing = (objects: string[], of: string[]) =>
  !objects.length || objects.some((o) => of.includes(o) || /^(?:그거|그것|그걸|이거|이것|저거|것|거)$/.test(o)) || (objects.some((o) => MONEY.test(o)) && of.some((o) => MONEY.test(o)));
/** Whether a clause tells that something was lent, and not that it was not. */
export const isLoan = (frame: Frame) => lendingOf(frame) !== null && !isDenied(frame);
