"use client";

import { useState } from "react";
import { FileText, Link2, X } from "lucide-react";
import { isChatRecord, isOwnWords, setEventSupport, type DeviceCase, type DeviceEvent, type DeviceState, type SupportLink } from "../../domain/services/DeviceWorkspaceState";
import { sentenceOf } from "../../domain/services/Sentences";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { readingFor } from "../../infrastructure/ai/device-reading";
import { caseKnownNames, caseMaterials, eventSupports, sourceTitle } from "./case-ai";
import styles from "./TimelineSupports.module.css";

/**
 * What a timeline record rests on: the text it was filed from, and the files
 * linked to it as backing. Files can be linked or unlinked here at any time,
 * so a record made from words alone can gain its evidence later.
 */
export function TimelineSupports({ item, event, commit }: {
  item: DeviceCase; event: DeviceEvent; commit: (change: (state: DeviceState) => void) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const source = item.evidence.find((e) => e.id === event.evidenceId);
  const chat = !!source && isChatRecord(item, source), own = !!source && isOwnWords(item, source);
  const supports = eventSupports(item, event);
  const available = caseMaterials(item).filter((m) => m.id !== event.evidenceId && !supports.some((s) => s.evidenceId === m.id));

  async function apply(link: Omit<SupportLink, "linkedAt"> | { evidenceId: string; remove: true }) {
    await commit((state) => {
      const c = state.cases.find((c) => c.id === item.id);
      if (!c) throw Error("사건을 찾지 못했어요.");
      setEventSupport(c, event.id, link);
    });
  }
  async function link(evidenceId: string) {
    const material = available.find((m) => m.id === evidenceId);
    if (!material || busy) return;
    setBusy(true); setError("");
    try {
      // Compare the file with the record so the link says what agrees and what differs.
      let found: Omit<SupportLink, "linkedAt"> = { evidenceId, status: "attached" };
      const candidate = sentenceOf(source?.analysis?.candidates, event);
      if (candidate && material.text.trim()) {
        const engine = await deviceEngine();
        const knownNames = caseKnownNames(item), reading = await readingFor([material.text]);
        const best = engine.corroborate(
          { candidate, relations: source?.analysis?.relations?.filter((r) => r.candidateId === candidate.id) },
          [material],
          (text) => engine.inspectText(text, { referenceDate: source?.date ?? new Date().toLocaleDateString("sv-SE"), knownNames, ...reading, own: false }),
        )[0];
        if (best) found = { evidenceId, quote: best.quote, status: best.status, notes: [...best.agrees, ...best.differs] };
      }
      await apply(found);
    } catch (e) { setError(e instanceof Error ? e.message : "자료를 연결하지 못했어요."); }
    finally { setBusy(false); }
  }
  async function unlink(evidenceId: string) {
    if (busy) return;
    setBusy(true); setError("");
    try { await apply({ evidenceId, remove: true }); }
    catch (e) { setError(e instanceof Error ? e.message : "연결을 해제하지 못했어요."); }
    finally { setBusy(false); }
  }

  return <div className={styles.supports}>
    <p className={styles.source}><FileText size={14} aria-hidden />
      {chat ? "글 기록 · 대화에서 직접 남긴 내용" : own ? sourceTitle(item, source.id) : "원문 · " + (source?.name ?? "원본 확인 필요")}
      {source && !source.text.includes(event.quote) ? " · 이전 전사/원문 기록입니다. 원본을 다시 확인하세요." : ""}</p>
    {supports.length > 0 ? <ul aria-label="연결된 근거 자료">{supports.map((s) => <li key={s.evidenceId} data-status={s.status}>
      <Link2 size={14} aria-hidden />
      <div><strong>{s.name}</strong><span>{s.label}</span>
        {s.quote && <q>{s.quote}</q>}
        {s.notes.length > 0 && <small>{s.notes.join(" · ")}</small>}</div>
      <button type="button" disabled={busy || item.locked} aria-label={s.name + " 연결 해제"} onClick={() => void unlink(s.evidenceId)}><X size={14} aria-hidden />해제</button>
    </li>)}</ul> : own && <p className={styles.gap}>근거 자료 미연결 · 녹음이나 캡처를 연결해 두면 상담 때 함께 볼 수 있어요.</p>}
    {available.length > 0 && !item.locked && <select aria-label="근거 자료 연결" value="" disabled={busy}
      onChange={(e) => { if (e.target.value) void link(e.target.value); }}>
      <option value="">근거 자료 연결…</option>
      {available.map((m) => <option key={m.id} value={m.id}>{m.name.length > 60 ? m.name.slice(0, 57) + "…" : m.name}</option>)}
    </select>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
