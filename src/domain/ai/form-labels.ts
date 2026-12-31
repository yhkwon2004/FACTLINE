/** What the lines of a form are headed by (가해자:, [피해자], 1) 관련된 사람:), and the names they give. */
import { nameShape, wordClass } from "./names";
import { ROLE_NOUNS } from "./lexicon";

/** What a line of a form is of: whoever did it, whoever bore it, everyone in it, whoever saw it, or what it is about. */
export type FormRole = "doer" | "sufferer" | "people" | "seer" | "matter";

const LABEL = /^\s*(?:[-–•*·▶►■□●○◆◇※]+|\(?\d{1,2}[.)]|[①-⑳])?\s*(?:[[<【〈]\s*([가-힣][가-힣 ]{0,16}?)\s*[\]>】〉]\s*[:：]?|([가-힣][가-힣 ]{0,16}?)\s*(?:\([^()]{0,20}\)\s*)?[:：])\s*/;
const ROLES: Array<[FormRole, RegExp]> = [
  ["doer", /^(?:가해자|가해 ?(?:학생|아동|직원|측)|상대|상대방|상대편|상대측|피신고인|피고소인|피진정인|피의자|행위자|(?:괴롭힌|괴롭히는|때린|욕한|욕하는|폭행한|협박한|협박하는|문제의|문제가 ?된|신고할|고소할) ?(?:사람|분|상대|학생|직원)|(?:신고|고소) ?대상)(?: ?(?:이름|성명|성함|정보|인적 ?사항))?$/],
  ["sufferer", /^(?:피해자|피해 ?(?:학생|아동|직원|당사자)|(?:당한|다친|맞은|피해를? ?(?:입은|당한|본)) ?(?:사람|분|아이|학생))(?: ?(?:이름|성명|성함|정보|인적 ?사항))?$/],
  ["people", /^(?:관련(?:된)? ?(?:자|인|인물|사람|사람들|학생|직원|아이|아이들)|관계(?:된)? ?(?:자|인|사람)|등장 ?인물|나오는 ?사람|당사자)$/],
  ["seer", /^(?:목격자|목격한 ?사람|본 ?사람|증인|참고인|도와준 ?사람|말린 ?사람|(?:같이|함께) ?있던 ?사람)$/],
  ["matter", /^(?:(?:상담|신청|접수|신고|민원|고민|문의|의뢰) ?)?(?:사유|내용|제목|주제|건명|용건|이유|유형|구분|고민)$/],
];
/** What a line of a form is of, by its heading, and where what it says begins; null for any other line. */
export function headOfLine(sentence: string): { role: FormRole; label: string; at: number } | null {
  const found = LABEL.exec(sentence), label = (found?.[1] ?? found?.[2] ?? "").trim().replace(/\s+/g, " "), role = found && ROLES.find(([, pattern]) => pattern.test(label))?.[0];
  return found && role ? { role, label, at: found[0].length } : null;
}
/** 가해자: 모름, 목격자: 없음. */
export const NO_ONE_GIVEN = /^(?:모름|없음|미상|불명|불상|성명 ?불상|익명|비공개|미기재|해당 ?없음|알 ?수 ?없음|잘 ?모름|모르겠음|[-?]+)$/;
/** 성함 최유나, 이름은 최유나, 최유나 씨: what a name in brackets may come with. */
const CALLED = /^(?:(?:성함|이름|본명|성명)(?:은|는|이)?\s*[:：]?\s*)?([가-힣]{2,4})(?:\s*(?:씨|님))?$/;
/** 최유나, 하윤, 바트: a word that may be a name where a form asks for one. Not 여학생, 업체 or 상사. */
const mayBeName = (word: string, after: string | undefined, unlisted?: ReadonlySet<string>) =>
  /^[가-힣]{2,4}$/.test(word) && !/(?:들|측|님|씨)$/.test(word) && (!/^(?:everyday|dictionary)$/.test(wordClass(word, unlisted)) || (!!after && ROLE_NOUNS.has(after) && !ROLE_NOUNS.has(word) && nameShape(word) >= 0.8));
/**
 * Whoever the value of a line lists, as the words for each: 수학 강사 최유나 of 수학 강사 (성함 최유나), 최유나 부장 of 최유나(부장), and 어머니 of 어머니(62세),
 * since a name or a title in brackets is of the same one and anything else in them is not who they are.
 */
export function listedIn(value: string): string[] {
  const open = value.replace(/\(([^()]*)\)/g, (_, inside: string) => {
    const name = CALLED.exec(inside.trim())?.[1];
    return name && (/^(?:성함|이름|본명|성명)/.test(inside.trim()) || ROLE_NOUNS.has(name) || mayBeName(name, undefined)) ? ` ${name} ` : " ";
  });
  return open.split(/[,，、;/·]|\s(?:및|그리고|외)\s/).map((words) => words.replace(/\s*(?:입니다|이에요|예요|이예요|임|이다|이고요|이구요)?[.!?\s]*$/, "").replace(/\s+/g, " ").trim()).filter((words) => words && !NO_ONE_GIVEN.test(words));
}
/** The names a line of a form gives: 박지훈 of 가해자: 현장 소장 박지훈, 바트 of 피해자: 저와 동료 바트. */
export function namesGiven(sentence: string, unlisted?: ReadonlySet<string>): string[] {
  const head = headOfLine(sentence);
  if (!head || head.role === "matter") return [];
  return listedIn(sentence.slice(head.at)).flatMap((words) => {
    const said = words.split(" "), name = said.at(-1)!.replace(/(?:씨|님)$/, "");
    return said.length <= 6 && !/[다요까]$/.test(name) && mayBeName(name, said.at(-2), unlisted) ? [name] : [];
  });
}
