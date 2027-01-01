"use client";
import { useEffect, useState } from "react";
import type { Writer } from "../../domain/services/RelationshipGraph";
import { Input } from "./UI";

/**
 * Whose words a record is. Its "저" is the user, or whoever the user names; until that is said the record's writer has a
 * card of their own on the map.
 */
export function WriterChoice({ writer, talk, spoken = false, disabled = false, live = false, onChange }: {
  writer?: Writer; /** A saved conversation: who sent its messages, and whoever it says itself kept it. */ talk?: { speakers: string[]; me: string | null }; /** A recording: its words were said, not written. */ spoken?: boolean; disabled?: boolean;
  /** Takes a name over with every letter, for a form that is sent afterwards; otherwise when the field is left. */ live?: boolean;
  onChange: (writer: Writer) => void;
}) {
  const [name, setName] = useState(writer?.name ?? "");
  useEffect(() => { setName(writer?.name ?? ""); }, [writer?.name]);
  const other = !!writer && !writer.me, words = spoken ? "말" : "글", question = spoken ? "누가 한 말인가요?" : "누가 쓴 글인가요?";
  const keep = (typed: string) => {
    const given = typed.normalize("NFC").trim().slice(0, 80);
    if (given !== (writer?.name ?? "")) onChange({ me: false, ...(given ? { name: given } : {}) });
  };
  if (talk) return <TalkSelf talk={talk} writer={writer} disabled={disabled} onChange={onChange} />;
  return <div className="writer-choice" role="group" aria-label={question}>
    <p>{question}</p>
    <div>
      <button type="button" aria-pressed={!!writer?.me} disabled={disabled} onClick={() => { if (!writer?.me) onChange({ me: true }); }}>{spoken ? "내가 한 말" : "내가 쓴 글"}</button>
      <button type="button" aria-pressed={other} disabled={disabled} onClick={() => { if (!other) onChange({ me: false }); }}>다른 사람의 {words}·대화</button>
    </div>
    {other && <label><span>이름이나 부르는 말 (선택)</span><Input value={name} maxLength={80} placeholder="예: 김민수, 남편" disabled={disabled} autoComplete="off"
      onChange={(event) => { setName(event.target.value); if (live && !(event.nativeEvent as InputEvent).isComposing) keep(event.target.value); }}
      onCompositionEnd={(event) => { if (live) keep(event.currentTarget.value); }}
      onBlur={() => keep(name)} onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); keep(name); } }} /></label>}
    <small>{writer?.me ? `이 ${words}의 ‘저·나’를 관계도의 ‘나’ 카드로 이어요.`
      : other ? (writer.name ? `이 ${words}의 ‘저·나’를 관계도의 ‘${writer.name}’ 카드로 이어요.` : `적어 두면 이 ${words}의 ‘저·나’를 그 사람 카드로 이어요.`)
      : `이 ${words}의 ‘저·나’가 누구인지 고르면 관계도에서 그 사람 카드로 이어요.`}</small>
  </div>;
}

/** How many people of a conversation stand as buttons; of a larger room they are a list to choose from. */
const AT_ONCE = 6;
/** Who the user is in a conversation: what they sent, and what was sent to them, goes to their card. */
function TalkSelf({ talk, writer, disabled, onChange }: { talk: { speakers: string[]; me: string | null }; writer?: Writer; disabled: boolean; onChange: (writer: Writer) => void }) {
  const question = "이 대화에서 나는 누구인가요?", told = writer ? (writer.me ? writer.name ?? null : null) : talk.me, absent = !!writer && !writer.me;
  // Kept by someone whose own messages are not in it: 나, and no one who sent a line.
  const people = talk.speakers, choose = (name: string) => { if (told !== name || !writer) onChange({ me: true, name }); };
  return <div className="writer-choice" role="group" aria-label={question}>
    <p>{question}</p>
    {people.length <= AT_ONCE
      ? <div>{people.map((name) => <button key={name} type="button" aria-pressed={told === name} disabled={disabled} onClick={() => choose(name)}>{name}</button>)}
        <button type="button" aria-pressed={absent} disabled={disabled} onClick={() => { if (!absent) onChange({ me: false }); }}>대화에 없어요</button></div>
      : <label><span>보낸 사람 {people.length}명 가운데 고르기</span><select value={absent ? "-" : told ?? ""} disabled={disabled} onChange={(event) => { const { value } = event.target; if (value === "-") onChange({ me: false }); else if (value) choose(value); }}>
        <option value="" disabled>고르세요</option>{people.map((name) => <option key={name} value={name}>{name}</option>)}<option value="-">대화에 없어요</option></select></label>}
    <small>{absent ? "대화에 나온 사람들을 저마다의 카드로 이어요."
      : told && !people.includes(told) ? "상대의 메시지만 있는 대화라 나에게 온 말로 읽어 관계도의 ‘나’ 카드로 이어요. 다르면 바꿔 주세요."
      : told ? `‘${told}’의 메시지는 내가 한 말로, 상대의 메시지는 나에게 한 말로 읽어 관계도의 ‘나’ 카드로 이어요.${writer ? "" : " 대화에 적힌 대로 고른 것이니 다르면 바꿔 주세요."}`
      : "고르면 내가 한 말과 상대가 나에게 한 말을 나눠 관계도의 ‘나’ 카드로 이어요."}</small>
  </div>;
}
