/**
 * The nouns that mean someone, or an office that acts and is told things: 수간호사, 구매팀장, 손주, 관리사무소.
 *
 * The lists were picked from a public dictionary and written by field. A head word makes a person of whatever stands
 * before it (구매 + 팀장), and a word that means someone only at times (이사, 기사, 감사) is told apart, for the clause
 * around it to decide.
 */
import lists from "./models/person-words.json";

export type PersonKind = "person" | "office" | "maybe" | "maybe-office";
const set = (words: string) => new Set(words.split(" "));
const PERSON = set(lists.person), PERSON_HEADS = set(lists.personHeads), OFFICE = set(lists.office), OFFICE_HEADS = set(lists.officeHeads);
const MAYBE = set(lists.maybePerson), MAYBE_OFFICE = set(lists.maybeOffice);

const endsWithOneOf = (word: string, heads: Set<string>) => {
  for (let from = 1; from <= word.length - 2; from++) if (heads.has(word.slice(from))) return true;
  return false;
};
function plainKind(word: string): PersonKind | null {
  if (PERSON.has(word) || PERSON_HEADS.has(word)) return "person";
  if (OFFICE.has(word) || OFFICE_HEADS.has(word)) return "office";
  if (MAYBE.has(word)) return "maybe";
  if (MAYBE_OFFICE.has(word)) return "maybe-office";
  if (!/^[가-힣]{3,}$/.test(word)) return null;
  return endsWithOneOf(word, PERSON_HEADS) ? "person" : endsWithOneOf(word, OFFICE_HEADS) ? "office" : null;
}
/** Whether a word, 들, 님 or 분 after it left aside, means someone or an office. */
export function personKind(word: string): PersonKind | null {
  const kind = plainKind(word);
  if (kind) return kind;
  // 딸들, 형들, 분들: one syllable that is counted as people.
  if (/^(?:딸|형|애|놈|분|년|쌤|샘|걔|쟤|얘)들$/.test(word)) return "person";
  const bare = /^(.{2,}?)(?:님|분)?(?:들|네)?$/.exec(word)?.[1];
  if (!bare || bare === word) return null;
  const found = plainKind(bare);
  // 이사님, 기사분, 감사님들: what is honoured or counted as people is someone.
  return found === "maybe" ? "person" : found;
}
