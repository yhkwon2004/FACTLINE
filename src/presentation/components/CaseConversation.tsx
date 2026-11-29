"use client";

import { useRef, useState } from "react";
import { ArrowUp, Check, MessageCircle } from "lucide-react";
import { confirmCandidate, type DeviceCase, type DeviceState, type InterviewTurn } from "../../domain/services/DeviceWorkspaceState";
import { redactInterview, restoreInspection, suspectedNames } from "../../domain/services/PrivateData";
import type { DeviceVault } from "../../infrastructure/storage/DeviceVault";
import { digest, privateAnalysis } from "../../infrastructure/ai/private-analysis";
import { Button, Field, Input, Textarea } from "./UI";
import styles from "./CaseConversation.module.css";

const intents = ["진술", "정정", "질문", "자료 설명"];
type Review = { turn: InterviewTurn; context: string; terms: string };

export function CaseConversation({item, vault, commit}: {
  item: DeviceCase; vault: DeviceVault; commit: (change: (state: DeviceState) => void) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [sourceId, setSource] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const turns = item.conversation ?? [];

  function change(edit: (c: DeviceCase) => void) {
    return commit(state => {
      const c = state.cases.find(c => c.id === item.id);
      if (!c || c.locked) throw Error("사건이 잠겼거나 삭제되었어요.");
      edit(c);
    });
  }
  function prepare(turn: InterviewTurn) {
    setError("");
    const at = turns.findIndex(t => t.id === turn.id);
    const history = (at < 0 ? turns : turns.slice(0, at)).slice(-4);
    const source = item.evidence.find(e => e.id === turn.sourceId);
    const context = [source && "참고 자료 발췌\n" + source.text.slice(0, 1200),
      ...history.map(t => "사용자: " + t.text.slice(0, 500) + (t.reply ? "\n도우미 초안: " + t.reply.answer.slice(0, 300) : "")),
    ].filter(Boolean).join("\n\n") || "첫 대화";
    const combined = context + "\n" + turn.text;
    const known = turns.flatMap(t => t.hiddenTerms ?? []).filter(term => combined.includes(term));
    setReview({turn, context, terms: [...new Set([...known, ...suspectedNames(combined)])].join("\n")});
  }
  const preview = review && redactInterview(review.context, review.turn.text, review.terms.split(/[,\n]/));
  async function send() {
    if (!review || !preview || running.current) return;
    running.current = true;
    setBusy("답변을 작성하고 있어요…"); setError("");
    const {turn} = review;
    try {
      await change(c => {
        c.conversation ??= [];
        const existing = c.conversation.find(t => t.id === turn.id);
        if (existing?.reply) throw Error("이미 답변이 도착했어요.");
        const hiddenTerms = review.terms.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
        if (existing) existing.hiddenTerms = hiddenTerms;
        else c.conversation.push({...turn, hiddenTerms});
      });
      if (draft.trim() === turn.text) setDraft("");
      const data = await privateAnalysis("interview", preview.context, preview.message.text, turn.date);
      if (typeof data.answer !== "string" || !intents.includes(data.intent) || !data.inspection?.classification?.length)
        throw Error("분석 결과를 읽지 못했어요. 다시 시도해 주세요.");
      const aliases = new Map(preview.message.mappings.map(m => [m.token, m.original]));
      const reply = {answer: data.answer.replace(/인물Q*[A-Z]\d*/g, (s:string) => aliases.get(s) ?? s),
        model: data.model, intent: data.intent, inspection: restoreInspection(data.inspection, turn.text, preview.message)};
      await change(c => {
        const target = c.conversation?.find(t => t.id === turn.id);
        if (!target) throw Error("대화 기록을 다시 열어 주세요.");
        target.reply ??= reply;
      });
      setReview(null);
    } catch (e) { setError(e instanceof Error ? e.message : "답변을 받지 못했어요."); }
    finally { running.current = false; setBusy(""); }
  }
  async function record(turn: InterviewTurn, candidateId: string) {
    if (!turn.reply || running.current) return;
    running.current = true; setError(""); setBusy("기록에 연결하고 있어요…");
    try {
      const file = new Blob([turn.text], {type:"text/plain"});
      const hash = await digest(turn.text);
      await vault.putFile(turn.id, file);
      await change(c => {
        const saved = c.conversation?.find(t => t.id === turn.id);
        if (!saved?.reply) throw Error("원문을 다시 확인해 주세요.");
        let evidence = c.evidence.find(e => e.id === turn.id);
        if (!evidence) {
          evidence = {id:turn.id, name:"대화 원문 · " + turn.date, text:turn.text, date:turn.date,
            createdAt:turn.createdAt, size:file.size, type:file.type, hash, analysis:saved.reply.inspection};
          c.evidence.push(evidence);
        }
        if (evidence.text !== saved.text) throw Error("자료 화면에서 원문이 수정되었어요. 수정된 자료를 검토해 주세요.");
        const candidate = evidence.analysis?.candidates.find(c => c.id === candidateId);
        if (!candidate) throw Error("원문을 다시 확인해 주세요.");
        confirmCandidate(c, evidence.id, candidate);
      });
    } catch (e) {setError(e instanceof Error ? e.message : "저장하지 못했어요.");}
    finally {running.current=false;setBusy("");}
  }
  return <section className={styles.chat} aria-label="사건 정리 대화">
    <header><MessageCircle size={21} aria-hidden/><h2>대화로 정리</h2></header>
    {!turns.length && <p className={styles.welcome}>기억나는 장면 하나부터 들려주세요. 언제였는지 정확하지 않아도 괜찮아요.</p>}
    <ol className={styles.thread}>{turns.map(t => <li key={t.id}>
      <div className={styles.user}><small>나</small><p>{t.text}</p></div>
      {t.reply ? <div className={styles.assistant}><small>이음로그 AI · 초안</small><p>{t.reply.answer}</p>
        <details><summary>{t.reviewedIntent ?? t.reply.intent} · 기록 검토</summary>
          <Field label="대화 분류"><select value={t.reviewedIntent ?? t.reply.intent} disabled={!!busy || item.locked}
            onChange={ev => {const label=ev.target.value; void change(c => {c.conversation!.find(v=>v.id===t.id)!.reviewedIntent=label;}).catch(e=>setError(String(e)));}}>
            {intents.map(k=><option key={k}>{k}</option>)}</select></Field>
          <small>{(t.reviewedIntent ?? t.reply.intent) !== "질문" && ("내용 분류 후보 · " +
            (t.reply.inspection.uncertain ? "추가 검토 필요" : t.reply.inspection.classification[0]?.label) + " · ")}{t.reply.model}</small>
          {t.reply.inspection.candidates.map(v => {
            const saved=item.events.some(e=>e.evidenceId===t.id && e.candidateId===v.id);
            return <div className={styles.candidate} key={v.id}><blockquote>{v.quote}</blockquote>
              <small>{v.datetime ? new Date(v.datetime).toLocaleString("ko-KR") : "시점 미확인"}</small>
              <Button variant="outline" disabled={saved || !!busy || item.locked} onClick={()=>void record(t,v.id)}>
                <Check size={15}/>{saved?"타임라인에 연결됨":"원문 확인 · 타임라인에 추가"}</Button></div>;
          })}
        </details></div> : <button type="button" disabled={!!busy || item.locked} onClick={()=>prepare(t)}>저장한 말로 답변 요청</button>}
    </li>)}</ol>
    {review && preview ? <section className={styles.review} aria-label="전송 전 확인">
      <h3>이 내용만 AI에 보낼까요?</h3>
      <Field label="가릴 이름·표현"><Textarea rows={2} value={review.terms} disabled={!!busy}
        placeholder="가릴 표현을 한 줄씩 입력" onChange={e=>setReview({...review,terms:e.target.value})}/></Field>
      <small>함께 보낼 이전 대화와 참고 자료</small><pre>{preview.context}</pre>
      <small>이번 메시지 · 기준일 {review.turn.date}</small><pre>{preview.message.text}</pre>
      <div><Button disabled={!!busy || item.locked || preview.message.text.length>1000 || preview.context.length>8000} onClick={()=>void send()}>확인하고 보내기</Button>
        <Button variant="ghost" disabled={!!busy} onClick={()=>setReview(null)}>돌아가기</Button></div>
      {(preview.message.text.length>1000 || preview.context.length>8000) && <small>전송할 내용이 너무 길어요. 메시지를 나누거나 참고 자료를 줄여 주세요.</small>}
    </section> : <form className={styles.composer} onSubmit={e=>{
      e.preventDefault(); if(!draft.trim() || item.locked) return;
      prepare({id:crypto.randomUUID(),text:draft.trim(),date,createdAt:new Date().toISOString(),sourceId:sourceId || undefined});
    }}>
      <Field label="내 메시지"><Textarea value={draft} maxLength={1000} required rows={3} disabled={!!busy || item.locked}
        placeholder="있었던 일을 적거나, 앞선 기록에 대해 물어보세요." onChange={e=>setDraft(e.target.value)}/></Field>
      <details><summary>참고 자료와 기준일</summary><Field label="함께 읽을 자료"><select value={sourceId} onChange={e=>setSource(e.target.value)}>
        <option value="">최근 대화만</option>{item.evidence.filter(e=>e.text).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="오늘·어제 해석 기준일"><Input type="date" value={date} required onChange={e=>setDate(e.target.value)}/></Field></details>
      <Button type="submit" disabled={!!busy || item.locked || !draft.trim()}>전송 내용 확인 <ArrowUp size={16}/></Button>
    </form>}
    <p role="status">{busy}</p>{error && <p role="alert">{error}</p>}
  </section>;
}
