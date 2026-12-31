/**
 * The lines of a form: 가해자: 현장 소장 박지훈, 관련된 사람: 최유나 부장, 같은 팀 정하윤 대리. Whoever such a line names is told of in the lines after
 * it without being named again, so that 뺨을 때렸습니다 is by whoever the form says did the harm, and to whoever it says bore it.
 */
import { participantsOf, type Participant } from "./acts";
import { headOfLine, listedIn, NO_ONE_GIVEN } from "./form-labels";
import { finalOf } from "./hangul";
import { findMentions, type Mention, type MentionContext } from "./mentions";
import { toldOf, type FormLine, type Told } from "./parties";
import { tokenize, type Eojeol } from "./text";

/** 직장 상사의 폭언, 남편의 반복되는 폭행, 옆집 아저씨한테 당한 욕설: whose doing the matter is. */
const WHOSE_DOING = /^(.{1,16}?)(?:의|한테|에게|으로부터|로부터)\s+(?:[가-힣]{1,6}\s+){0,2}?(?:폭언|폭행|막말|욕설|괴롭힘|갑질|협박|스토킹|따돌림|폭력|학대|위협|행패|난동|횡포|주먹질|손찌검)/;
/** 초등학교 6학년, 3학년 2반, 만 7세, 102동: how old or of which class someone is, and not who. */
const isSomeone = (p: Participant) => p.speaker || (p.part !== "genitive" && !p.onlyOf && !/(?:학년|\d반|\d세|\d살|\d동|\d호)$/.test(p.text));
/** Whoever a few words name by themselves: 박지훈 of 현장 소장 박지훈, 딸 of 제 딸, and both of 저와 동료 최유나. */
function whoIsIn(words: string, context: MentionContext): Participant[] {
  const text = words + (finalOf(words.at(-1)!) ? "이" : "가"), tokens = tokenize(text), people = participantsOf(tokens, findMentions(text, tokens, context) as Mention[]).filter(isSomeone);
  // The last one is who the words are, with whoever stands beside them: 저와 동료 최유나.
  const last = people.filter((p) => p.end >= words.length - 1).at(-1) ?? people.at(-1);
  return last ? people.filter((p) => p === last || p.part === "comitative" || p.beside === last || last.beside === p) : [];
}
/** What a line of a form says of who is who, or null for any other sentence. */
export function formLine(sentence: string, told: Told, context: MentionContext = {}): FormLine | null {
  const head = headOfLine(sentence);
  if (!head) return null;
  const { role, label } = head, value = sentence.slice(head.at);
  if (role === "matter") {
    const whose = WHOSE_DOING.exec(value), people = whose ? whoIsIn(whose[1].trim(), context) : [];
    return people.length ? { role, label, people } : null;
  }
  // 가해자: 모름, 목격자: 없음: of no one.
  if (NO_ONE_GIVEN.test(value.trim().replace(/[.\s]+$/, ""))) return { role, label, people: [] };
  // 가해자: 저희 팀 부장이 저를 때렸습니다, 상대방: 이름은 나중에 적겠습니다: a sentence like any other.
  // Not 언니 하윤, 형부, of which no word ends as a verb does.
  if (told.frames.some((frame) => !frame.predicate.form.copula) && /(?:다|요|음|함|됨|임|까|지|네|죠|심|침|림|림|킴|짐|움)[^가-힣]*$/.test(value)) return null;
  const people = listedIn(value).flatMap((words) => whoIsIn(words, context)).filter((p, k, all) => all.findIndex((o) => o.text === p.text) === k);
  return people.length ? { role, label, people } : null;
}
/** A sentence as it is told (toldOf), and what it says of who is who where it is a line of a form. */
export function toldWithForm(sentence: string, tokens: Eojeol[], mentions: Mention[], context: MentionContext = {}, lately: "me" | "other" | null = null): Told {
  const told = toldOf(tokens, mentions, lately), form = formLine(sentence, told, context);
  if (!form) return told;
  return form.role === "matter" ? { ...told, form } : { tokens: told.tokens, frames: [], people: form.people, form };
}
