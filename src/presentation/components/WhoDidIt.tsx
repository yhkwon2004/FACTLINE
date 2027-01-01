"use client";

import { useState } from "react";
import styles from "./WhoDidIt.module.css";

const TYPE = "\u0000type";
/**
 * Asks who did the harm that a sentence of a record tells of without saying: one of those on the map, or someone typed in. The answer is
 * kept beside the record as what the user said, and the words of the record stay as they are.
 */
export function WhoDidIt({ quote, people, prompt = "누가 그랬나요?", disabled, onAnswer }: {
  quote: string; people: string[]; prompt?: string; disabled?: boolean; onAnswer: (doers: string[]) => void;
}) {
  const [typing, setTyping] = useState(false), [name, setName] = useState(""), called = `“${quote}” ${prompt}`;
  if (typing) return (
    <form className={styles.who} onSubmit={(event) => { event.preventDefault(); if (name.trim()) { onAnswer([name.trim()]); setTyping(false); } }}>
      <label><span>{prompt}</span><input value={name} maxLength={40} autoFocus disabled={disabled} placeholder="이름이나 호칭" aria-label={called} onChange={(event) => setName(event.target.value)} /></label>
      <button type="submit" disabled={disabled || !name.trim()}>적기</button>
      <button type="button" onClick={() => setTyping(false)}>취소</button>
    </form>
  );
  return (
    <div className={styles.who}>
      <label><span>{prompt}</span><select value="" disabled={disabled} aria-label={called} onChange={(event) => (event.target.value === TYPE ? setTyping(true) : onAnswer([event.target.value]))}>
        <option value="" disabled>고르면 관계도에 그려요</option>
        {people.map((one) => <option key={one} value={one}>{one}</option>)}
        <option value={TYPE}>직접 적기…</option>
      </select></label>
    </div>
  );
}
