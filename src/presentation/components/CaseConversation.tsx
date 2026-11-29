"use client";

import { useRef, useState } from "react";
import { ArrowUp, Check, MessageCircle } from "lucide-react";
import { caseScenes, confirmCandidate, type DeviceCase, type DeviceState, type InterviewTurn } from "../../domain/services/DeviceWorkspaceState";
import { redactInterview, restoreInspection, suspectedNames } from "../../domain/services/PrivateData";
import type { DeviceVault } from "../../infrastructure/storage/DeviceVault";
import { digest, privateAnalysis } from "../../infrastructure/ai/private-analysis";
import { Button, Field, Input, Textarea } from "./UI";
import styles from "./CaseConversation.module.css";

const intents = ["진술", "정정", "질문", "자료 설명"];
const relationLabels = {reported:"진술", denied:"부인", uncertain:"전언·미확인", planned:"예정·요청"};
type Review = { turn: InterviewTurn; context: string; terms: string };

export function CaseConversation({item, vault, commit}: {
  item: DeviceCase; vault: DeviceVault; commit: (change: (state: DeviceState) => void) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [paused, setPaused] = useState(false);
  const [sourceId, setSource] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const turns = item.conversation ?? [];
  const scenes = caseScenes(item);
  const [scene, setScene] = useState(turns.at(-1)?.sceneId ?? turns.at(-1)?.id ?? "");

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
    const preceding = (at < 0 ? turns : turns.slice(0, at)).filter(t => (t.sceneId ?? t.id) === (turn.sceneId ?? turn.id));
    const history = preceding.slice(-4);
    const source = item.evidence.find(e => e.id === turn.sourceId);
    const covered = new Set(preceding.flatMap(t=>t.reply?.topic ? [t.reply.topic] : []));
    const confirmed = item.events.filter(e=>(e.sceneId ?? e.id)===(turn.sceneId ?? turn.id));
    if (confirmed.some(e=>e.datetime)) covered.add("시점");
    if (confirmed.some(e=>e.location)) covered.add("장소");
    if (confirmed.some(e=>e.basis)) covered.add("알게 된 경위");
    for (const t of preceding) {
      if (!t.reply || (t.reviewedIntent ?? t.reply.intent) === "질문") continue;
      if (t.reply.inspection.candidates.some(c=>c.datetime)) covered.add("시점");
      if (t.reply.inspection.candidates.some(c=>c.location)) covered.add("장소");
      if (t.reply.inspection.relations?.some(r=>r.kind==="family")) covered.add("인물 관계");
    }
    const context = ["다시 묻지 않을 항목: " + ([...covered].join(", ") || "없음"),
      ...confirmed.slice(-3).map(e=>"이 장면에서 확인한 원문: "+e.quote.slice(0,300)),
      source && "참고 자료 발췌\n" + source.text.slice(0, 1200),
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
      setScene(turn.sceneId ?? turn.id);
      const data = await privateAnalysis("interview", preview.context, preview.message.text, turn.date);
      if (typeof data.answer !== "string" || !intents.includes(data.intent) || !data.inspection?.classification?.length)
        throw Error("분석 결과를 읽지 못했어요. 다시 시도해 주세요.");
      const aliases = new Map(preview.message.mappings.map(m => [m.token, m.original]));
      const reply = {answer: data.answer.replace(/인물Q*[A-Z]\d*/g, (s:string) => aliases.get(s) ?? s),
        model: data.model, intent: data.intent, topic: data.topic, inspection: restoreInspection(data.inspection, turn.text, preview.message)};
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
    {!turns.length && <p className={styles.welcome}>상담에서 어떤 이야기를 먼저 꺼내고 싶으세요? 기억나는 만큼만, 편한 말로 적어 주세요. 언제든 쉬어도 괜찮아요.</p>}
    <ol className={styles.thread}>{turns.map(t => <li key={t.id}>
      <div className={styles.user}><small>나</small><p>{t.text}</p></div>
      {t.reply ? <div className={styles.assistant}><small>이음로그 AI · 초안</small><p>{t.reply.answer}</p>
        <details><summary>{t.reviewedIntent ?? t.reply.intent} · 기록 검토</summary>
          <Field label="대화 분류"><select value={t.reviewedIntent ?? t.reply.intent} disabled={!!busy || item.locked}
            onChange={ev => {const label=ev.target.value; void change(c => {c.conversation!.find(v=>v.id===t.id)!.reviewedIntent=label;}).catch(e=>setError(String(e)));}}>
            {intents.map(k=><option key={k}>{k}</option>)}</select></Field>
          <small>{(t.reviewedIntent ?? t.reply.intent) !== "질문" && ("내용 분류 후보 · " +
            (t.reply.inspection.uncertain ? "추가 검토 필요" : t.reply.inspection.classification[0]?.label) + " · ")}{t.reply.model}</small>
          {(t.reviewedIntent ?? t.reply.intent) !== "질문" && t.reply.inspection.candidates.map(v => {
            const saved=item.events.some(e=>e.evidenceId===t.id && e.candidateId===v.id);
            return <div className={styles.candidate} key={v.id}><blockquote>{v.quote}</blockquote>
              <small>{v.approximateTimeText || (v.datetime ? new Date(v.datetime).toLocaleString("ko-KR") : "시점 미확인")}</small>
              <small>{v.location ?? "장소 미확인"} · {t.reply!.inspection.relations?.filter(r=>r.candidateId===v.id).map(r=>[relationLabels[r.polarity],r.actor,r.action,r.target].filter(Boolean).join(" · ")).join(" / ") || v.actor || "인물 미확인"}</small>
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
    </section> : paused ? <div className={styles.composer}><p role="status">편할 때 이야기를 이어 가세요.</p>
      <Button variant="outline" onClick={()=>setPaused(false)}>이어서 이야기하기</Button></div> : <form className={styles.composer} onSubmit={e=>{
      e.preventDefault(); if(!draft.trim() || item.locked) return;
      const id = crypto.randomUUID();
      prepare({id,sceneId:scene || id,text:draft.trim(),date,createdAt:new Date().toISOString(),sourceId:sourceId || undefined});
    }}>
      {scenes.size>0 && <Field label="이야기할 장면"><select value={scene} onChange={e=>setScene(e.target.value)}>
        <option value="">다른 장면 시작</option>{[...scenes].map(([id,label],i)=><option key={id} value={id}>{i+1}. {label.slice(0,45)}</option>)}</select></Field>}
      <Field label="내 메시지"><Textarea value={draft} maxLength={1000} required rows={3} disabled={!!busy || item.locked}
        placeholder="있었던 일을 적거나, 앞선 기록에 대해 물어보세요." onChange={e=>setDraft(e.target.value)}/></Field>
      <details><summary>참고 자료와 기준일</summary><Field label="함께 읽을 자료"><select value={sourceId} onChange={e=>setSource(e.target.value)}>
        <option value="">최근 대화만</option>{item.evidence.filter(e=>e.text).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="오늘·어제 해석 기준일"><Input type="date" value={date} required onChange={e=>setDate(e.target.value)}/></Field></details>
      <div className={styles.actions}><Button type="button" variant="ghost" onClick={()=>setPaused(true)}>잠시 쉬기</Button>
        <Button type="submit" disabled={!!busy || item.locked || !draft.trim()}>전송 내용 확인 <ArrowUp size={16}/></Button></div>
    </form>}
    <p role="status">{busy}</p>{error && <p role="alert">{error}</p>}
  </section>;
}
