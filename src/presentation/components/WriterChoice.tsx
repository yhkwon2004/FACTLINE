"use client";
import { useEffect, useState } from "react";
import type { Writer } from "../../domain/services/RelationshipGraph";
import { Input } from "./UI";

/**
 * Whose words a record is. Its "저" is the user, or whoever the user names; until that is said the record's writer has a
 * card of their own on the map.
 */
export function WriterChoice({ writer, spoken = false, disabled = false, live = false, onChange }: {
  writer?: Writer; /** A recording: its words were said, not written. */ spoken?: boolean; disabled?: boolean;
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
