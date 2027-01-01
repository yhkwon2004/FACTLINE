"use client";

import { UserRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { notifyAuthChange } from "./auth-notify";
import styles from "./AccountEntry.module.css";

export function GuestEntryButton({ next, returning, primary = false }: { next: string; returning: boolean; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/guest", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ next }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "게스트 보관함을 열 수 없습니다.");
      notifyAuthChange(data.user.id);
      window.location.assign(data.next);
    } catch (cause) {
      setError(cause instanceof Error && !(cause instanceof TypeError || cause instanceof SyntaxError)
        ? cause.message : "연결을 확인한 뒤 다시 시도해 주세요.");
      setBusy(false);
    }
  }

  return (
    <form action="/api/auth/guest" method="post" onSubmit={enter}>
      <input type="hidden" name="next" value={next} />
      <button className={primary ? styles.guest + " " + styles.guestPrimary : styles.guest} type="submit" disabled={busy} aria-busy={busy}>
        <UserRound size={17} aria-hidden />
        {busy ? "보관함을 여는 중…" : returning ? "게스트 보관함으로 돌아가기" : primary ? "게스트로 바로 시작" : "게스트로 시작"}
      </button>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </form>
  );
}
