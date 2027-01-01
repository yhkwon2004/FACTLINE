/**
 * A conversation saved from a messenger, or typed out by hand: who sent each message of it, and to whom.
 *
 * The I of a message is whoever sent it and its you whoever it went to. So each is read twice over by the reader of ordinary texts, with
 * nothing of the message changed in what is shown of it: once as something said (박 팀장이 저한테 "너 내일 안 나오면 죽는다"라고 했어요),
 * which tells a threat or an insult, and once with both put by name (이서연이 나 밀쳤잖아), which tells who did what before.
 */
import { chatLine } from "./chat";
import { classifyMessage, classifyingTalk, type Judged } from "./classifiers";
import { headOfLine } from "./form-labels";
import type { InTalk } from "./labels";
import { FIRST_PERSON } from "./lexicon";
import { findMentions, speakerIn, type MentionContext } from "./mentions";
import { isThreatening } from "./promises";
import type { SourceRelation } from "../services/RelationshipGraph";
import { splitSentences, tokenize, type Sentence } from "./text";
import { isListedNoun } from "./spacing-lattice";
import type { Steps } from "./steps";

export type Speaker = { /** As the messenger wrote it: 박 팀장♥. */ label: string; /** The name or the word for someone in it. */ name: string; ambiguous: boolean; /** Whoever keeps the conversation. */ me: boolean };
export type Message = { /** Which sentence of the text it is, or is a part of. */ nth: number; /** Where its words begin in that sentence, past who sent it and when. */ at: number; words: string; by: Speaker; to: Speaker | null; /** How it is known whom it went to. */ how: InTalk };
export type Talk = { speakers: Speaker[]; me: Speaker | null; messages: Message[]; /** Sentences that the messenger itself wrote, by their number: whose conversation it is, the day, who came in. */ notices: number[] };

/** 박도하 님과 카카오톡 대화: the first line of a saved conversation of two, of whoever is not the one who saved it. */
const WITH_WHOM = /^\s*(.{1,40}?)\s?님과 카카오톡 대화\s*$/;
/** 회원님, 나, 본인: what a messenger or a person puts for the one who keeps the conversation. */
const KEEPER = /^(?:회원님|나|저|본인|나\s?\(.{1,10}\)|\(?나\)?)$/;
/** 사진, 이모티콘, 삭제된 메시지입니다: what was sent without words, and what a messenger says itself. */
export const NO_WORDS = /^(?:사진(?: \d+장)?|동영상|이모티콘|음성메시지|파일(?::.*)?|지도(?::.*)?|연락처(?::.*)?|샵검색(?::.*)?|삭제된 메시지입니다\.?|(?:보이스톡|페이스톡|그룹콜)(?: ?(?:해요|취소|부재중|종료|[\d:]+))*|\(?(?:사진|이모티콘|동영상)\)?|https?:\/\/\S+)$/;
/** …님이 들어왔습니다, 저장한 날짜 : …, ---- 2026년 12월 7일 ----: told by the messenger, and said by no one. */
const BY_MESSENGER = /^[-=─\s]*\d{4}년\s*\d{1,2}월\s*\d{1,2}일(?:\s*[월화수목금토일]요일)?[-=─\s]*$|^\s*저장한 날짜\s?:|카카오톡 대화\s*$|님(?:이|을|께서)?\s?(?:[^\s]{1,20}님(?:을|과)?\s?)?(?:들어왔습니다|나갔습니다|초대했습니다|내보냈습니다)\.?\s*(?:채팅방으로 초대하기)?$|^\s*(?:채팅방 관리자가 메시지를 가렸습니다|메시지를 가렸습니다)/;

const trim = (label: string) => label.normalize("NFC").trim();
type Sent = { label: string; name: string; ambiguous: boolean; at: number; words: string; typed: boolean };
/** Whoever sent a line, by what stands before its words, where it is a line of a conversation at all. */
function sentBy(line: string, context: MentionContext): Sent | null {
  const found = chatLine(line), who = found && speakerIn(found, context);
  const keeper = found && KEEPER.test(trim(found.speaker.text));
  if (!found || !(who || (keeper && (!found.typed || FIRST_PERSON.has(trim(found.speaker.text)))))) return null;
  return { label: trim(found.speaker.text), name: who?.surface ?? trim(found.speaker.text), ambiguous: !!who && (who.ambiguous || !who.named), at: found.message.start, words: found.message.text, typed: found.typed };
}
/** 박 팀장: …, 라쿤공방장🦝 : …, 집주인 (21:07): …: what stands before the colon of a line typed by hand, which is someone where the rest of the text is a conversation. */
const HEADED = /^(\s*)([^\s:："'“”‘’()[\]][^\n:："'“”‘’()[\]]{0,19}?)\s?(?:[(\[](?:(?:오전|오후)\s*)?\d{1,2}:\d{2}[)\]])?\s?[:：]\s*(?=\S)/;
/** 장소: …, 11월 3일 오후 2: 30: of a form or a time. */
const NO_SPEAKER = /^(?:내용|사유|제목|언제|장소|어디|시간|일시|날짜|기간|시기|증거|자료|경위|경과|상황|상태|증상|피해|피해 ?내용|요청|요구|바람|유형|종류|구분|관계|성함|이름|성명|나이|연락처|전화|주소|직업|참고|메모|비고|결론|정리|요약|질문|답변|문의|금액|합계|총액|계좌|목적|대상|원인|결과|추신|ps|PS)$|\d\s*$|^\d(?!\d*호)/;
function headedBy(line: string): Sent | null {
  const [whole, , label] = HEADED.exec(line) ?? [];
  if (!label || NO_SPEAKER.test(label.trim()) || label.trim().split(/\s+/).length > 3 || !/[가-힣A-Za-z]/.test(label)) return null;
  const words = line.slice(whole.length).replace(/\s+$/, "");
  return { label: trim(label), name: label.replace(/[^가-힣A-Za-z0-9_ ]+/g, " ").replace(/\s+/g, " ").trim(), ambiguous: true, at: whole.length, words, typed: true };
}

/** 민수, 김민수 and 민수 오빠; 실장님 and 실장 경남; 303호님 and 303호: whether a word for someone is for the one a label names. */
function isCalled(one: Speaker, word: string): boolean {
  // 라희아버님 of 라희아빠: the same one, more politely.
  const plain = (name: string) => name.replace(/(?:님|씨)$/, "").replace(/(?:아버지?|아빠)$/, "아빠").replace(/(?:어머니?|엄마)$/, "엄마"), called = plain(word), name = plain(one.name);
  if (called.length < 2) return false;
  if (called === name || called === plain(one.label) || (/^[가-힣]{3}$/.test(name) && called === name.slice(1)) || (/^[가-힣]{3}$/.test(called) && called.slice(1) === name)) return true;
  const parts = one.label.split(/[^가-힣A-Za-z0-9]+/).filter((part) => part.length >= 2).flatMap((part) => [part, plain(part)]);
  return parts.includes(called) || (/^[가-힣]{2}$/.test(called) && parts.some((part) => /^[가-힣]{3}$/.test(part) && part.slice(1) === called)) || (/^[가-힣]{2}$/.test(called) && !/님$/.test(one.label) && parts.some((part) => part.length >= 4 && part.endsWith(called)));
}
/** What calls someone by name before a message goes on, and how long it is: 민수야, 실장님, @민수, 이든씨. */
const VOCATIVE = /^\s*@?([가-힣A-Za-z0-9]{2,8}?)(?:님|씨)?(?:아|야|이|형|오빠|언니|누나|선배)?(?:[,!~.]+\s*|\s+|$)/;
function callAtHead(words: string, one: Speaker): number {
  // 그리고 302호, 그 입 …: past the word that goes on from what was said.
  const lead = /^\s*(?:(?:그리고|근데|그런데|그럼|그러니까|아니|야|저기|자|또)[\s,]+)?/.exec(words)![0].length, rest = words.slice(lead), end = callsAt(rest, one);
  if (!end) return 0;
  // 주원 선배 리허설 때 …: what they are called after their name.
  const title = /^(?:선배님?|형|형님|오빠|언니|누나|씨|님|쌤|샘|팀장님|대리님|과장님|사장님|선생님|아저씨|아주머니)(?:[,!~.]+\s*|\s+)/.exec(rest.slice(end));
  return lead + end + (title?.[0].length ?? 0);
}
function callsAt(words: string, one: Speaker): number {
  const whole = /^\s*@?([가-힣A-Za-z0-9]{2,8})(?:[,!~.]+\s*|\s+|$)/.exec(words);
  for (const hit of [whole, VOCATIVE.exec(words)]) if (hit && (isCalled(one, hit[1]) || isCalled(one, hit[1].replace(/[아야이]$/, "")) || isCalled(one, hit[1].replace(/(?:이형|형|오빠|언니|누나|선배)$/, "")))) return hit[0].length;
  return 0;
}
/** 민수야, @민수, 민수 너: whoever of those in the conversation a message is said to by name. */
const calledIn = (words: string, speakers: Speaker[], by: Speaker): Speaker | undefined =>
  speakers.find((one) => one !== by && callAtHead(words, one) > 0) ?? speakers.find((one) => one !== by && [...words.matchAll(/@([가-힣A-Za-z0-9]{2,8})/g)].some((hit) => isCalled(one, hit[1])));
/** 너, 네가, 당신: said to someone there. */
const TO_YOU = /(?:^|[\s,.!?])(?:너|네가|니가|넌|널|너는|너한테|너도|너만|네|니|당신|당신이|야|님아|그쪽)(?=$|[\s,.!?~ㅋㅎㅠㅜ])/;

/**
 * The conversation a text is, or the part of it that is one; null where no line of it was sent by anyone. `self` is whoever the user says they are in
 * it, and null where they say they are not; without it, whoever the conversation itself marks as its keeper.
 */
export function talkIn(text: string, sentences: Sentence[], context: MentionContext, self?: string | null): Talk | null {
  const speakers = new Map<string, Speaker>(), sent: Array<{ nth: number; at: number; words: string; by: string }> = [];
  // 라쿤공방장🦝: a label no one would take for a name by itself, where the same text has others sending lines.
  // 가해자: 박지훈, 피해자: 정하윤: lines of a form, each of which stands once. Of a talk written down, 가해자: … and 피해자: … go back and forth.
  const heads = sentences.map((sentence) => headOfLine(sentence.text)?.label), ofForm = (k: number) => !!heads[k] && heads.filter((label) => label === heads[k]).length < 2;
  const sure = sentences.map((sentence, k) => (ofForm(k) ? null : sentBy(sentence.text, context))), loose = sentences.map((sentence, k) => (sure[k] || ofForm(k) || BY_MESSENGER.test(sentence.text) ? null : headedBy(sentence.text))), times = new Map<string, number>();
  for (const one of loose) if (one) times.set(one.label, (times.get(one.label) ?? 0) + 1);
  const some = sure.filter(Boolean).length, isSender = (one: Sent) => (some >= 1 && some + loose.filter(Boolean).length >= (sure.some((other) => other && KEEPER.test(other.label)) ? 2 : 3)) || (times.get(one.label)! >= 2 && times.size >= 2);
  const notices: number[] = [];
  let last: { by: string; typed: boolean; line: number } | null = null, other: string | undefined, line = 0, upTo = 0;
  sentences.forEach((sentence, nth) => {
    const breaks = (text.slice(upTo, sentence.start).match(/\n/g) ?? []).length; line += breaks; upTo = sentence.start;
    other ??= WITH_WHOM.exec(sentence.text)?.[1];
    const headed = loose[nth], one = sure[nth] ?? (headed && isSender(headed) ? headed : null);
    if (one) {
      if (!speakers.has(one.label)) speakers.set(one.label, { label: one.label, name: one.name, ambiguous: one.ambiguous, me: self ? one.label === trim(self) : self !== null && KEEPER.test(one.label) });
      sent.push({ nth, at: one.at, words: one.words, by: one.label });
      last = { by: one.label, typed: one.typed, line };
      return;
    }
    if (BY_MESSENGER.test(sentence.text)) { notices.push(nth); last = null; return; }
    // The rest of a message of several sentences on one line, or of several lines in a file a messenger saved.
    if (last && (last.line === line || !last.typed)) { sent.push({ nth, at: 0, words: sentence.text, by: last.by }); last.line = line; return; }
    last = null;
  });
  if (!sent.length) return null;
  const all = [...speakers.values()];
  // 박도하 님과 카카오톡 대화: of the two in it, the other one saved it.
  const title = other && trim(other);
  if (self === undefined && title && all.length === 2 && !all.some((one) => one.me)) { const mine = all.find((one) => one.label !== title); if (mine && all.some((one) => one.label === title)) mine.me = true; }
  const known = all.find((one) => one.me) ?? null;
  // Only the other one's messages were kept: the one who keeps them is who they went to.
  const keeper: Speaker | null = known ?? (self !== null && all.length === 1 ? { label: "나", name: "나", ambiguous: true, me: true } : null);
  const went: Array<Speaker | null> = [];
  const messages = sent.map((one, k): Message => {
    const by = speakers.get(one.by)!;
    let to: Speaker | null = null, how: InTalk = "got";
    if (all.length <= 2) to = all.find((other) => other !== by) ?? (keeper !== by ? keeper : null);
    else {
      to = calledIn(one.words, all, by) ?? null; how = to ? "called" : "guess";
      // 또 당신이야? 한 번만 더 올라오면 …: in a room of several, said to whom the same one's last message went, or to whoever wrote right before.
      // 형 근데 낮에 왜 때렸어?: and where it is asked of someone without a name, to whoever answers.
      const answers = sent[k + 1] && sent[k + 1].by !== one.by ? speakers.get(sent[k + 1].by)! : undefined;
      if (!to && answers && (/(?:^|\s)왜\s|잖아/.test(one.words) || (/\?/.test(one.words) && WAS_DONE(one.words))) && (TO_YOU.test(one.words) || /^\s*(?:형|오빠|언니|누나|선배님?|쌤|샘|[가-힣]{1,4}님)\s/.test(one.words)) && !(k > 0 && sent[k - 1].by === one.by)) to = answers;
      if (!to) to = k > 0 && sent[k - 1].by === one.by ? went[k - 1] : k > 0 ? speakers.get(sent[k - 1].by)! : null;
    }
    went.push(to);
    return { ...one, by, to, how };
  });
  return { speakers: all, me: keeper, messages, notices };
}

// ---- reading -------------------------------------------------------------------------------------------------------

/** Names that stand for the two of a message while it is read: none that the text has in it. */
export const STAND_INS = ["강태준", "윤서진", "한도윤", "백은준", "임서준", "조민준", "송지훈", "남도현"];
/** 너, 네가, 너한테, 당신: whoever a message goes to, by name, with the particle the name takes. */
const YOU: Array<[RegExp, (next: string) => string]> = [
  [/^(?:네가|니가|너가|당신이|그쪽이|댁이|자네가)$/, () => "이"], [/^(?:너는|넌|당신은|그쪽은|댁은|자네는)$/, () => "은"], [/^(?:너를|널|당신을|그쪽을|댁을|자네를)$/, () => "을"],
  [/^(?:너한테|너에게|당신한테|당신에게|너한데|그쪽한테|댁한테|자네한테)$/, () => "한테"], [/^(?:너도|당신도|그쪽도)$/, () => "도"], [/^(?:너만|당신만)$/, () => "만"], [/^(?:너랑|당신이랑|당신하고|너하고|너와)$/, () => "이랑"],
  [/^(?:너한테는|너한텐|당신한테는)$/, () => "한테는"], [/^(?:너보고|너더러|당신보고)$/, () => "한테"], [/^(?:너의|당신의|네|니|너네|너희|당신네|댁|댁의|자네)$/, () => "의"],
];
/** 네, 알겠습니다; 네 시에, 네 명이: a yes, and the number four. */
const NOT_YOURS = /^(?:시|명|개|번|살|시간|달|군데|가지|마리|장|대|잔|병|분|곳|배|째|번째|사람)/;
/** 미안, 죄송합니다, 사과할게: said of what one did oneself. 물어내, 사과해, 책임져: and of what the other one did. */
const SORRY = /미안|죄송|사과(?:할|드리|드릴|하고|합니다|드립|하려)|잘못했|실수(?:였|로|야|에|예)|반성/, MAKE_GOOD = /물어 ?[내줘주]|변상|배상|책임 ?[져지질]|사과(?:해|하세요|하십|하시|부터|안 |도 안|는 ?안|를 ?안)|갚아|돌려 ?[줘주내]|고쳐 ?[줘주내]|어쩔 ?(?:거|래)|어떡할 ?(?:거|래)|해명/;
/** 왜 밀쳤어?, 던졌잖아, 그랬지?, 욕했다며: said to whoever did it, of what was done. Not 부숴 버릴 거니까, 밀어 버린다, 치셔야죠. */
const TO_WHOEVER_DID = /\?|잖아|(?:^| )왜 |(?:지|죠|냐|니|다며|다면서|다면서요)[.!~ㅋㅎㅠㅜ]*$/;
/** 던진 건 맞는데, 민 건 인정: what one owns up to, where it is not asked. */
const OWNS_UP = /(?:거|건|것)(?:은|는)? ?(?:맞|인정|사실|잘못|(?:내가|제가) ?(?:심|너무|잘못|과))/;
/** 네 욕한 건 제가 잘못했어요, 홧김에 던진 건 맞는데: what is owned up to, without the yes before it and what is said of it after. */
const OWNED_UP = /^\s*(?:(?:네|넵|예|응|어|아|그래|그래요|알았어|맞아)[\s,.]+)?((?:\S+\s+){0,7}?\S*[가-힣])\s?(?:건|거|것|게)(?:은|는|요|이)?(?=$|[\s,.!?~])/;
const endsInN = (word: string) => { const code = word.charCodeAt(word.length - 1) - 0xac00; return code >= 0 && code % 28 === 4; };
/** 밀쳤잖아요, 깨셨죠?, 때렸다며: 밀쳤어요, 깨셨어요, 때렸어요, as it is told where no one is pressed. */
const plainly = (words: string) => words.replace(/([가-힣])(?:수다|심더|심다|구먼|구만|당께|당게|잖아요?|지요?|죠|냐고?|니|나요?|다며요?|다면서요?|거든요?|네요?)(?=[\s.?!~ㅋㅎㅠㅜ]*$)/, (all, last: string) => ((last.charCodeAt(0) - 0xac00) % 28 === 20 ? `${last}어요` : all));
/** "네놈을 살려 두지 않겠다!": the whole of a message in quotation marks is a line of a play, or someone else's words. */
const QUOTED_WHOLE = /^\s*["“‘'].+["”’'][.!?~\s]*$/;
const WAS_DONE = (words: string) => Array.from(words).some((letter, k) => { const code = letter.charCodeAt(0) - 0xac00; return code >= 0 && code < 11172 && (code % 28 === 20 || (code % 28 === 4 && /^ ?(?:거|건|것|게|일)/.test(words.slice(k + 1)))); });

/** What is read of a message, with both of its two put by name: 네가 나 밀쳤잖아 as 윤서진이 나 밀쳤잖아. */
function byName(words: string, other: string | null): string {
  const tokens = tokenize(words), owns = SORRY.test(words) || OWNS_UP.test(words);
  let out = "", from = 0, written = false;
  tokens.forEach((token, k) => {
    const next = tokens[k + 1], bare = token.text;
    let as: string | null = null;
    // 그쪽 개가 달려들었잖아요: theirs, before a thing that something is told of.
    if (/^(?:너|당신|그쪽|댁)$/.test(bare)) as = !next ? "" : /^(?:때문|덕분|땜|말고|빼고|같은|대신|보고|보다)/.test(next.text) ? "" : (/^(?:이|가|은|는)$/.test(next.josa) || ((bare === "댁" || owns) && /^(?:을|를|)$/.test(next.josa))) && !FIRST_PERSON.has(next.stem) ? "의" : "이";
    else if (bare === "네" && (k === 0 || /[,.!?]\s*$/.test(words.slice(0, token.start))) && (!next || /^[\s]*[,.!?~]/.test(words.slice(token.end)))) as = null;
    // 네 욕한 건 제가 잘못했어요: a yes, where the rest is said politely.
    else if (bare === "네" && k === 0 && /(?:요|니다|니까|죠)[.!?~ㅋㅎㅠㅜ\s]*$/.test(words)) as = null;
    else if (/^(?:네|니)$/.test(bare) && next && (NOT_YOURS.test(next.text) || /^(?:알|감사|맞|그렇|고맙|죄송|안녕)/.test(next.text))) as = null;
    else as = YOU.find(([which]) => which.test(bare))?.[1](next?.text ?? "") ?? null;
    if (as === null || !other) return;
    if (as === "이" && written) as = "은";
    written ||= /^[이은]$/.test(as);
    out += words.slice(from, token.start) + other + as; from = token.end;
  });
  return out + words.slice(from);
}
/** Whether a message writes who it is that did something: 내가, 네가, 민수가, 선배가. Not 사람들 다 보는데, who only see it. */
const writesWho = (words: string, context: MentionContext) => findMentions(words, tokenize(words), context).some((one) => one.role === "subject" && one.kind === "person" && !/^(?:사람들?|다들|애들|손님들|직원들|남들)$/.test(one.text));
/** 죽여버린다며, 가만 안 둔다면서요?: said to have been said, as 죽여버린다고 했어요 tells. */
const asSaid = (words: string) => words.replace(/([다라자냐])(?:며|면서)요?(?=[\s.?!~ㅋㅎㅠㅜ]*$)/, "$1고 했어요");
/** 제, 내, 나를, 저한테: done to whoever says it, or to what is theirs. */
const OF_ME = /(?:^|\s)(?:제|내|나|저|나를|날|저를|절|나한테|저한테|나보고|저보고|우리)(?=\s)/;
/** 던졌음, 밟았다, 버렸수다: told as done at the end of a message, or right before the last word of it (던졌다 니 헤드셋). `ㅆ` stands for a syllable that ends in it. */
const DID_SO = /ㅆ[가-힣]{1,3}[.!~ㅋㅎㅠㅜ]*(?:\s+[가-힣]+){0,2}[\s.!~ㅋㅎㅠㅜ]*$/;
const finalsOf = (words: string) => Array.from(words, (letter) => { const code = letter.charCodeAt(0) - 0xac00; return code >= 0 && code < 11172 && code % 28 === 20 ? "ㅆ" : letter; }).join("");
/** 던지신거, 한건: 던지신 거, 한 건, as it is written apart. */
const apart = (words: string) => words.replace(/([가-힣]*)([가-힣])(거|건|것|걸)(?=$|[\s,.!?~]|요|는|은|도|만|야|예|잖|죠|지)/g, (all, before: string, last: string, thing: string) => ((last.charCodeAt(0) - 0xac00) % 28 === 4 && !isListedNoun(before + last + thing) && !/(?:자전거|안건|선거|인건)$/.test(before + last + thing) ? `${before}${last} ${thing}` : all));
/** 팔 친 거 괜찮아요?: asked after, as one does of an accident. 진짜 찢으신 거예요?: asked in surprise. 때린 거나 마찬가지: as good as. */
const ASKED_AFTER = /(?:괜찮|안 ?다[쳤치친]|안 ?아[프파팠]|많이 ?아[프파])[가-힣]*[\s.!~ㅋㅎㅠㅜ]*\?|[은는던신한친]\s?거(?:예요|야|에요|임|니|냐|죠)\s*\?|거나 ?(?:마찬가지|다름)/;
/** 사람들 다 보는데, 애들 앞에서: before whom it was. */
const BEFORE_OTHERS = /^\s*(?:사람들?|다들|애들|손님들?|직원들|남들)(?:이|은|도)?\s[^,.?!]{0,10}?(?:데|앞에서|앞에)\s+/;
/** 제 얼굴에 맞았는데요, 저 밀렸어요: what one got. */
const WAS_HIT = /(?:^|\s)(?:맞았|맞은|맞고|당했|당한|차였|밀렸|뺏겼|찍혔|긁혔)/;
/** "찌질한 놈"이라고 한 거, 저보고 거지새끼라고 하셨잖아요: words that threaten or insult, told of again. */
const SAID_SO = /(.{2,40}?)(?:이?라고|다고|냐고|자고)\s?(?:한|했|하셨|하신|그랬|그런|부른|불렀|부르셨)/;
/** 쳤나 봐, 친 것 같아: only guessed at. 지금 욕하신 거예요?, 협박하시는 거예요 지금?: asked of what was just said. */
const ONLY_GUESSED = /(?:나 ?[봐보]|것 ?같|거 ?같|듯)[가-힣]*[\s.?!~ㅋㅎㅠㅜ]*$|(?:^|\s)지금 .*(?:거예요|거야|겁니까|건가요)\s*\?|(?:거예요|거야|겁니까|건가요)\s*\??\s*지금[\s?!.~]*$/;
/** 맞네 내가 잊어버렸다, 제 실수 맞습니다: what is so. What one got is told as done (맞았어요), and hardly ever so in a message. */
const IS_RIGHT = /(^|\s)맞(?:네요?|아요?|습니다|죠|지요?|다)(?=[\s,.!?~ㅋㅎㅠㅜ]|$)/g;
/** At most so much of a message stands by a line of the map: the last of its clauses, in its own words. */
const SHOWN = 32;
function pieceOf(words: string): { text: string; at: number } {
  const end = words.replace(/[\s.!?~…ㅋㅎㅠㅜ;]+$/, "").length || words.length, whole = words.slice(0, end);
  if (whole.length <= SHOWN) return { text: whole, at: 0 };
  const cuts = [...whole.matchAll(/[,.!?…]\s+|(?:고|며|면|서|는데|니까|지만|든지|거든|더니)\s+/g)].map((cut) => cut.index + cut[0].length), at = cuts.find((cut) => whole.length - cut <= SHOWN && whole.length - cut >= 4);
  if (at !== undefined) return { text: whole.slice(at), at };
  const short = whole.slice(-SHOWN), space = short.indexOf(" ");
  return { text: short.slice(space + 1), at: whole.length - SHOWN + space + 1 };
}

/** 얘, 걔, 그 사람: someone pointed at. */
const POINTS = /^(?:얘|걔|쟤|그 ?(?:사람|애|분|놈|새끼)|이 ?(?:사람|애|분|놈|새끼)|저 ?(?:사람|애|분|놈|새끼))$/;
/** 선배, 사장님, 쌤: what whoever is spoken to is called as well, to their face. Not 엄마, unless they are. */
const CALLED = /^(?:선배|선배님|형|형님|오빠|언니|누나|쌤|선생님|아저씨|아주머니|[가-힣]{1,4}님)$/;
/** …하셨잖아요, …셨죠?, …하셨어요?: said to one's face of whoever one looks up to. */
const HAS_TITLE = /(?:주임|대리|과장|차장|부장|팀장|실장|사장|점장|매니저|회장|총무|반장|원장|관장|코치|감독|선생|쌤|교수|조교|기사|조합장|통장|이장|이모|고모|삼촌|엄마|아빠|형|오빠|언니|누나|선배|후배|동생)(?:님)?(?=$|[^가-힣])/;
const TO_THEIR_FACE = /(?:시|셨|세)[가-힣]*(?:잖아요?|죠|지요|어요|나요|습니까|는데요|으면서요|다면서요)[.!?~ㅋㅎㅠㅜ\s]*$/;
/** How sure the classifier of messages has to be of a menace or an insult: by itself, and where the words are plainly of one as well. */
const HARSH = 0.4, WITH_WORDS = 0.2;
/** A threat or an insult the reader of ordinary texts makes nothing of. */
const BARE = { kind: "threat", typeLabel: "위협·폭언", amount: null } as unknown as SourceRelation;
type Read = (words: string, own: boolean) => SourceRelation[];
/** 죽, 가만 안, 새끼: what makes a threat or an insult of it whatever else it says. */
const PLAINLY = /죽[여이는일을인었]|뒤[지질져]|디[지질져]|가만 ?안|가만두|각오|두고 ?보|패 ?버|때려|줘패|맞[는을고]|찾아가|찾아간|부숴|엎어|밤길|후회하게|끝장|병신|새끼|미친|또라이|지랄|꺼져|닥쳐|쓰레기|찐따|개[새같]|년아|놈아|[가-힣]놈|거지|멍청|한심|재수 ?없/;
/** ㅋㅋ, ㅎㅎ: laughed at. */
const LAUGHS = /[ㅋㅎ]{2,}|ㅋ$/;

/** Someone in a message, and how it is known which of those in the conversation they are; who is not one of them is written in it. */
type Party = { name: string; speaker: Speaker | null; how?: InTalk };
/** What a relation says of how its two are known, and whether its sentence leaves them out. */
function known(actor: Party, target: Party | null, quote: string): Pick<SourceRelation, "actorImplied" | "actorInTalk" | "targetImplied" | "targetInTalk"> {
  const unwritten = (one: Party | null) => (one?.how && !quote.includes(one.name) ? true : undefined);
  return { actorImplied: unwritten(actor), actorInTalk: actor.how, targetImplied: unwritten(target), targetInTalk: target?.how };
}

/** What each message with words in it seems to do, by itself and among those around it. */
export function* judgingTalk(talk: Talk): Steps<Map<Message, Judged>> {
  const worded = talk.messages.filter((message) => !NO_WORDS.test(message.words.trim())), judged = yield* classifyingTalk(worded.map(({ by, words }) => ({ from: by.label, text: words })));
  return new Map(worded.map((message, k) => [message, judged[k]]));
}

/** 밀쳤, 던진, 부쉈, 미친놈: what a word of harm often has in it. Only to tell which of thousands of messages to read first. */
const MAY_HURT = /때[리려렸린릴]|밀[치쳤친쳐]|던[지졌진져]|부[수숴쉈순]|밟|차[서고였]|찼|찢|꼬집|욕|맞[았은고아]|패|물어뜯|할[퀴퀸]|긁|뺏|빼앗|훔[치쳤친]|깨[뜨졌트진]|깼|깬|내리[치쳤친]|뿌[리렸린려]|쏟|잡[아았은]|조[르른]|졸[랐라]|찌[르른]|찔[렀러]|박살|망가|협박|죽|엎|넘어[뜨트]|밀었|[민친찬] (?:거|건|것)|쳤|쳐|소리 ?지|소릴/;
/** How much a message of a long conversation is worth reading for what it tells: a menace or an insult first, then what someone is pressed for, owns up to or tells of as done. */
function worthOf({ words }: Message, { harsh, seems }: Judged): number {
  const told = WAS_DONE(words) || asSaid(words) !== words ? seems.press + seems.sorry + seems.tells / 2 : 0;
  return Math.max(harsh, told > 0.15 ? told * 0.4 + (MAY_HURT.test(words) ? 0.5 : 0) : 0);
}
/** The messages of a long conversation that are read one by one for what they tell, the first of them by what each is worth. */
export function worthReading(judged: Map<Message, Judged>, most: number): Message[] {
  const worth = [...judged].map(([message, judge]) => ({ message, worth: worthOf(message, judge) })).filter((one) => one.worth >= 0.1);
  return worth.sort((a, b) => b.worth - a.worth).slice(0, most).map((one) => one.message);
}
/** How many messages before and after one are shown along with it, and how many are shown of a conversation with little in it that is read. */
const BESIDE = 2, AT_LEAST = 40;
/**
 * Which sentences of a long conversation are shown, by their number: those something was read of, the surest first, what was said right before and after,
 * and then those most worth reading. And how many of the former there was no room for.
 */
export function shownOfTalk(talk: Talk, relations: readonly SourceRelation[], worth: readonly Message[], most: number): { shown: number[]; more: number } {
  const told = new Map<number, number>(), place = new Map(talk.messages.map((message, k) => [message.nth, k])), shown = new Set<number>();
  for (const { candidateId, score } of relations) told.set(+candidateId, Math.max(told.get(+candidateId) ?? 0, score));
  const surest = [...told].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([nth]) => nth), first = surest.slice(0, Math.ceil(most * 0.7));
  for (const nth of first) shown.add(nth);
  for (let far = 1; far <= BESIDE; far++) for (const nth of first) for (const k of [place.get(nth)! - far, place.get(nth)! + far]) if (talk.messages[k] && shown.size < most) shown.add(talk.messages[k].nth);
  for (const { nth } of worth) { if (shown.size >= AT_LEAST) break; shown.add(nth); }
  return { shown: [...shown].sort((a, b) => a - b), more: surest.length - first.length };
}

/** Who threatened, insulted or hurt whom, by the messages of a conversation. `read` is the reader of ordinary texts, and `only` what is read of a long one. */
export function* readingTalk(talk: Talk, sentences: Sentence[], context: MentionContext, read: Read, judged: Map<Message, Judged>, only?: ReadonlySet<Message>): Steps<SourceRelation[]> {
  const all = sentences.map((sentence) => sentence.text).join("\n"), free = STAND_INS.filter((name) => !all.includes(name) && !all.includes(name.slice(1))), [S, R] = free.length > 1 ? free : STAND_INS;
  const out: SourceRelation[] = [], named = (one: Speaker) => (one.me ? "나" : one.name);
  for (const [k, message] of talk.messages.entries()) {
    const { nth, by, to, how } = message, judge = judged.get(message);
    if (!judge || (only && !only.has(message))) continue;
    /** Which sentence of the message the menace or the insult is in, by what each seems to be. */
    const pieces = splitSentences(message.words), harshest = pieces.length < 2 ? 0 : pieces.map(({ text }) => classifyMessage(text).reduce((sum, { label, score }) => sum + (label === "menace" || label === "insult" ? score : 0), 0)).reduce((best, score, n, all) => (score > all[best] ? n : best), 0);
    const sentence = sentences[nth], found: SourceRelation[] = [];
    let after = k + 1;
    while (talk.messages[after]?.by === by) after++;
    const next = talk.messages[after], before = k > 0 && talk.messages[k - 1].by !== by ? talk.messages[k - 1] : undefined;
    for (const [n, part] of pieces.entries()) {
      const words = apart(part.text.replace(/["“”]/g, "'")), at = message.at + part.start;
      if (NO_WORDS.test(words.trim())) continue;
      const shared = { candidateId: String(nth), quote: sentence.text, sourceSpan: { start: sentence.start, end: sentence.end } };
      // What it tells of, told by whoever sent it.
      // 실장님 어제 저한테 화분 던지신 거: whoever is called first is the one it is said to, and the rest is told of them.
      const you = to ? R : null, said = part.text, call = to ? callAtHead(words, to) : 0, spoken = (call && call < words.length ? words.slice(call) : words).replace(BEFORE_OTHERS, "").replace(/^\s*(?:맞아요?|맞습니다|맞네요?|그쵸|그러게요?)[\s,.]+(?=\S)/, "").replace(IS_RIGHT, "$1그래요"), [named_, ...rest_] = [byName(spoken, you)];
      // 선배가 저 밀치셨잖아요, 사장님이 저한테 욕하셨잖아요: the one it is said to, by what they are called.
      const faced = to && !rest_.length && named_ === spoken ? tokenize(spoken).find((token) => /^(?:이|가|께서|은|는)$/.test(token.josa) && CALLED.test(token.stem) && (to.label.includes(token.stem.replace(/님$/, "")) || (TO_THEIR_FACE.test(words) && !HAS_TITLE.test(to.label) && !talk.speakers.some((one) => one !== by && one !== to && one.label.includes(token.stem.replace(/님$/, "")))))) : undefined;
      // 형 왜 내 뒤통수 때렸어?: called so and no more.
      const calledSo = to && !call && !faced ? /^\s*(?:형|형님|오빠|언니|누나|선배|선배님|쌤|샘)[\s,]+/.exec(named_)?.[0].length ?? 0 : 0;
      // 먼저 욕한 건 회원님이죠: so is whoever it was.
      const isThem = to && !faced ? /([가-힣]{1,4}님|선배|형|언니|오빠|누나)(?=(?:이죠|이지요|이잖아요?|이시죠|이시잖아요|이에요|예요|입니다)[.?!~\s]*$)/.exec(named_) : null;
      const plain = isThem && (to!.label.includes(isThem[1].replace(/님$/, "")) || !HAS_TITLE.test(to!.label)) ? named_.slice(0, isThem.index) + R + named_.slice(isThem.index + isThem[1].length) : calledSo ? named_.slice(calledSo) : faced ? spoken.slice(0, faced.start) + R + (/^(?:은|는)$/.test(faced.josa) ? "은" : "이") + spoken.slice(faced.end) : named_;
      let told = plain, alone = false;
      const owned = (SORRY.test(words) || OWNS_UP.test(words)) && !/\?/.test(words) ? OWNED_UP.exec(plain)?.[1] : undefined, mine = owned && endsInN(owned) ? owned.replace(/^(?:내가|제가|나|저)\s+/, "") : undefined;
      if (!writesWho(plain, { ...context, knownNames: new Set([...(context.knownNames ?? []), R]) })) {
        if (SORRY.test(words) || (OWNS_UP.test(words) && !/\?/.test(words))) told = `내가 ${plain}`;
        // 아까 너한테 빗 던진 걸로는 모자라냐: by whoever says it, where it was done to the one they say it to.
        else if (you && WAS_DONE(words) && new RegExp(`${R}(?:한테|을|에게)`).test(plain)) told = `내가 ${plain}`;
        else if (you && (WAS_DONE(words) || asSaid(words) !== words) && (MAKE_GOOD.test(words) || asSaid(words) !== words || TO_WHOEVER_DID.test(words.trim()))) told = `${R}이 ${plain}`;
        // 제 정강이를 걷어차신 거 아직도 아픕니다: by the other one, where it was done to oneself, or is said as of someone one looks up to.
        else if (you && WAS_HIT.test(words)) told = `내가 ${R}한테 ${plain}`;
        else if (you && WAS_DONE(words) && (OF_ME.test(plain) || /[가-힣](?:셨|신 ?(?:거|건|것))/.test(plain))) told = `${R}이 ${plain}`;
        // 그래서 다 밟아서 버렸어, 니 냄비 창밖으로 던졌음: told of oneself, where it is not asked and no one is written.
        else if (DID_SO.test(finalsOf(plain)) && !/\?/.test(words)) { told = `내가 ${plain}`; alone = true; }
      }
      const knownBy: InTalk = call || faced || isThem ? "called" : how;
      const party = (name: string | null): Party | null => {
        if (name === null) return null;
        if (FIRST_PERSON.has(name)) return { name: named(by), speaker: by, how: "sent" };
        if (name === R) return to && { name: named(to), speaker: to, how: knownBy };
        const one = (to && isCalled(to, name) ? to : undefined) ?? talk.speakers.find((speaker) => isCalled(speaker, name));
        return one ? { name: named(one), speaker: one, how: "called" } : { name, speaker: null };
      };
      // 야 이 돼지야ㅋㅋㅋ, 늦으면 죽는다ㅋㅋ: a jest, by how it is said or how it is taken.
      const does = pieces.length < 2 ? judge.seems : (Object.fromEntries(classifyMessage(said).map(({ label, score }) => [label, score])) as typeof judge.seems), harsh = n === harshest ? judge.harsh : 0, laughed = LAUGHS.test(words) && !!next && LAUGHS.test(next.words);
      if (laughed || does.jokes >= 0.5 || QUOTED_WHOLE.test(said)) continue;
      const harms = (account: string, least: number) => read(account, true).filter((one) => /^(?:violence|threat)$/.test(one.kind) && one.polarity !== "planned" && one.polarity !== "denied" && one.score >= least && !/뒷담|험담|흉|비웃/.test(one.action));
      // 홧김에 던진 건 맞는데: to whoever it is said to, by however the words for it take them.
      const confessed = mine ? [...(you && !mine.includes(R) ? [`내가 ${R}한테 ${mine} 건 사실이에요.`, `내가 ${R}을 ${mine} 건 사실이에요.`] : []), `내가 ${mine} 건 사실이에요.`].map((account) => harms(account, 0.35)).find((found) => found.length) : undefined;
      // 저보고 거지새끼라고 하셨잖아요, 너보고 찌질하다고 한 건 미안: by which of the two it says was called so, or owns up to it.
      const retold = SAID_SO.exec(words), beside = [talk.messages[k - 1], talk.messages[k + 1]].some((one) => one?.by === by && SORRY.test(one.words)), calls = retold && isThreatening(retold[1]) && to ? { ...BARE, score: 0.9, actor: mine || (beside && !OF_ME.test(` ${words}`)) || (!OF_ME.test(` ${words}`) && new RegExp(`${R}(?:한테|을)`).test(plain)) ? "나" : R, polarity: "reported" as const } : undefined;
      // 밟은 건 미안, 찬 건 맞는데: of what the other one has just told them they did, whatever else the word may mean.
      const owes = mine && !confessed && to && MAY_HURT.test(mine) ? out.slice(-4).find((one) => one.kind === "violence" && one.actor === named(by) && one.target === named(to) && nth - Number(one.candidateId) <= 8) : undefined;
      const accounts = calls ? [{ ...calls, target: calls.actor === R ? "나" : R } as SourceRelation] : ONLY_GUESSED.test(words) || ASKED_AFTER.test(words) ? [] : owes ? [{ ...BARE, kind: "violence", typeLabel: owes.typeLabel, score: 0.8, actor: "나", target: R, polarity: "reported", action: "" } as unknown as SourceRelation] : confessed ?? (WAS_DONE(words) || asSaid(words) !== words ? harms(plainly(asSaid(told)), 0.75) : []);
      for (const one of accounts) {
        const actor = party(one.actorIs ?? one.actor);
        // 그건 내가 바닥에 내리쳤어: owned up to whoever it is said to.
        const target = party(one.targetIs ?? one.target) ?? ((one.kind === "violence" || confessed) && actor?.speaker === by && !/(?:^|\s)(?:저분|그분|이분|쟤|걔|얘|저 사람|그 사람|이 사람)(?:\s|[을를한의])/.test(words) && (confessed || /(?:^| )(?:내가|제가|나|저) /.test(`${told} `)) && to ? { name: named(to), speaker: to, how: knownBy } : null);
        // 얘가 뺏어서 버렸어: whoever that points at is not told.
        if (POINTS.test(one.actorIs ?? one.actor)) continue;
        // 자리 잡아 놨어요, 약 쳐 놨어: of what one did, harm only where it is done to someone by its own words, or the other one has just pressed them.
        if (alone && !one.target && !(before && (judged.get(before)?.seems.press ?? 0) >= 0.4)) continue;
        // 때리지 말고 껐다 켜 봐: what is not to be done.
        if (one.action && /^[가-힣]*지 ?(?:마|말)/.test(said.slice(said.indexOf(one.action)))) continue;
        // 너무 세게 쳤나 봐: no one is told to have been hurt.
        if (!actor || !target || actor.name === target.name) continue;
        const words_ = (one.action ?? "").trim(), where = words_ ? said.indexOf(words_) : -1, piece = where >= 0 ? { text: words_, at: where } : pieceOf(said);
        found.push({
          ...one, ...shared, actor: actor.name, target: target?.name ?? null, actorKind: "person", targetKind: target ? "person" : null, actorAmbiguous: actor.speaker ? actor.speaker.ambiguous : one.actorAmbiguous, targetAmbiguous: target?.speaker ? target.speaker.ambiguous : one.targetAmbiguous,
          action: piece.text, actionAt: at + piece.at, clause: undefined, actorIs: undefined, targetIs: undefined, ...known(actor, target, sentence.text),
          // Owned up to by whoever did it, or told by the one who keeps the conversation: as it is told. By anyone else, as they say.
          directed: true, polarity: actor.speaker === by ? "reported" : by.me && !/\?/.test(said) ? one.polarity : "uncertain",
        } as SourceRelation);
      }
      // What it is to send it.
      const menaces = read(`${S}이 ${you ? `${R}한테 ` : ""}"${words}"라고 했어요.`, false).find((one) => one.kind === "threat" && one.actor === S && one.polarity !== "denied");
      if (harsh >= HARSH || (harsh >= WITH_WORDS && menaces && PLAINLY.test(words))) {
        const piece = pieceOf(said);
        found.push({
          ...(menaces ?? BARE), ...shared, score: harsh, actor: named(by), target: to ? named(to) : null, actorKind: "person", targetKind: to ? "person" : null, actorAmbiguous: by.ambiguous, targetAmbiguous: to?.ambiguous ?? false,
          action: piece.text, actionAt: at + piece.at, clause: undefined, ...known({ name: named(by), speaker: by, how: "sent" }, to && { name: named(to), speaker: to, how: knownBy }, sentence.text), polarity: "reported", directed: !!to, mentions: undefined,
        } as SourceRelation);
      }
    }
    // Of one line, one of each.
    const kept = found.filter((one, n) => found.findIndex((other) => other.actor === one.actor && other.target === one.target && other.kind === one.kind) === n);
    for (const one of kept) {
      let count = 0;
      while (out[out.length - 1 - count]?.candidateId === one.candidateId) count++;
      const people = [named(by), ...(to ? [named(to)] : []), one.actor, ...(one.target ? [one.target] : [])];
      out.push({ ...one, id: `r${nth}${count ? `.${count}` : ""}`, mentions: [...new Set(people)].map((text) => ({ text, kind: "person", ambiguous: talk.speakers.find((speaker) => named(speaker) === text)?.ambiguous ?? false })) });
    }
    yield;
  }
  return out;
}
