"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, Check, Cpu, MessageCircle, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { caseScenes, confirmCandidate, type DeviceCase, type DeviceState, type InterviewTurn } from "../../domain/services/DeviceWorkspaceState";
import { redactInterview, restoreInspection } from "../../domain/services/PrivateData";
import type { DeviceVault } from "../../infrastructure/storage/DeviceVault";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { digest, engineStatus, privateStream, type EngineStatus, type Verification } from "../../infrastructure/ai/private-analysis";
import { caseKnownNames } from "./case-ai";
import { Button, Field, Input, Textarea } from "./UI";
import styles from "./CaseConversation.module.css";

const intents = ["진술", "정정", "질문", "자료 설명"];
const relationLabels = { reported: "진술", denied: "부인", uncertain: "전언·미확인", planned: "예정·요청" };
const issueLabels: Record<string, string> = { quote: "인용", amount: "금액", date: "날짜", name: "인물", "legal-conclusion": "법적 판단" };
const MODE_KEY = "eumlog-answer-engine";
type Mode = "device" | "extended";
type Review = { turn: InterviewTurn; context: string; terms: string; upgrade: boolean };
type Reply = NonNullable<InterviewTurn["reply"]>;

export function CaseConversation({ item, vault, commit }: {
  item: DeviceCase; vault: DeviceVault; commit: (change: (state: DeviceState) => void) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [paused, setPaused] = useState(false);
  const [sourceId, setSource] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("device");
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [stream, setStream] = useState<{ turnId: string; text: string } | null>(null);
  const running = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const turns = item.conversation ?? [];
  const scenes = caseScenes(item);
  const [scene, setScene] = useState(turns.at(-1)?.sceneId ?? turns.at(-1)?.id ?? "");
  const knownNames = useMemo(() => caseKnownNames(item), [item]);
  const extended = status ? status.generation !== "builtin" : false;
  const extendedName = status?.generation === "claude" ? "Claude" : status?.generation === "worker" ? "연결 PC 분석기" : "확장 AI";

  useEffect(() => {
    let stopped = false;
    engineStatus().then((value) => {
      if (stopped) return;
      setStatus(value);
      if (value.generation !== "builtin" && localStorage.getItem(MODE_KEY) === "extended") setMode("extended");
    }).catch(() => { /* The device engine needs no server. */ });
    return () => { stopped = true; };
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [turns.length, stream?.text, review, busy]);

  function chooseMode(next: Mode) {
    setMode(next);
    try { localStorage.setItem(MODE_KEY, next); } catch { /* Private browsing: the choice lasts for this page. */ }
  }
  function change(edit: (c: DeviceCase) => void) {
    return commit(state => {
      const c = state.cases.find(c => c.id === item.id);
      if (!c || c.locked) throw Error("사건이 잠겼거나 삭제되었어요.");
      edit(c);
    });
  }
  /** What this scene already established, so nothing is asked twice. */
  function sceneContext(turn: InterviewTurn) {
    const at = turns.findIndex(t => t.id === turn.id);
    const preceding = (at < 0 ? turns : turns.slice(0, at)).filter(t => (t.sceneId ?? t.id) === (turn.sceneId ?? turn.id));
    const source = item.evidence.find(e => e.id === turn.sourceId);
    const covered = new Set(preceding.flatMap(t => t.reply?.topic ? [t.reply.topic] : []));
    const confirmed = item.events.filter(e => (e.sceneId ?? e.id) === (turn.sceneId ?? turn.id));
    if (confirmed.some(e => e.datetime)) covered.add("시점");
    if (confirmed.some(e => e.location)) covered.add("장소");
    if (confirmed.some(e => e.basis)) covered.add("알게 된 경위");
    for (const t of preceding) {
      if (!t.reply || (t.reviewedIntent ?? t.reply.intent) === "질문") continue;
      if (t.reply.inspection.candidates.some(c => c.datetime)) covered.add("시점");
      if (t.reply.inspection.candidates.some(c => c.location)) covered.add("장소");
      if (t.reply.inspection.relations?.some(r => r.kind === "family")) covered.add("인물 관계");
    }
    return { preceding, source, covered, confirmed };
  }
  async function saveTurn(turn: InterviewTurn, hiddenTerms?: string[]) {
    await change(c => {
      c.conversation ??= [];
      const existing = c.conversation.find(t => t.id === turn.id);
      if (existing) { if (hiddenTerms) existing.hiddenTerms = hiddenTerms; }
      else c.conversation.push({ ...turn, ...(hiddenTerms ? { hiddenTerms } : {}) });
    });
    if (draft.trim() === turn.text) setDraft("");
    setScene(turn.sceneId ?? turn.id);
  }

  /** Answer on this device. Nothing is sent anywhere, so there is nothing to review first. */
  async function answerOnDevice(turn: InterviewTurn) {
    if (running.current) return;
    running.current = true; setError(""); setBusy("기기에서 정리하고 있어요…");
    try {
      await saveTurn(turn);
      const { preceding, source, covered, confirmed } = sceneContext(turn);
      const engine = await deviceEngine();
      const result = await engine.interviewTurn({
        message: turn.text, referenceDate: turn.date, covered, knownNames,
        history: preceding.slice(-6).map(t => ({ text: t.text, reply: t.reply?.answer })),
        confirmed: confirmed.slice(-5).map(e => e.quote),
        source: source ? { name: source.name, text: source.text } : null,
        documents: item.evidence.filter(e => e.text && e.id !== turn.id && !preceding.some(t => t.id === e.id)).slice(0, 30)
          .map(e => ({ id: e.id, name: e.name, text: e.text, date: e.date, analysis: e.analysis })),
      });
      const reply: Reply = {
        answer: result.answer, model: result.model, intent: result.intent, topic: result.topic, inspection: result.inspection,
        engine: "builtin", suggestions: result.suggestions,
        evidenceQuotes: result.evidenceQuotes?.slice(0, 6).map(q => ({ name: q.name, text: q.text })),
      };
      await change(c => {
        const target = c.conversation?.find(t => t.id === turn.id);
        if (!target) throw Error("대화 기록을 다시 열어 주세요.");
        target.reply ??= reply;
      });
    } catch (e) { setError(e instanceof Error ? e.message : "답변을 만들지 못했어요."); }
    finally { running.current = false; setBusy(""); }
  }

  async function prepare(turn: InterviewTurn, upgrade = false) {
    setError("");
    const { preceding, source, covered, confirmed } = sceneContext(turn);
    const context = ["다시 묻지 않을 항목: " + ([...covered].join(", ") || "없음"),
      ...confirmed.slice(-3).map(e => "이 장면에서 확인한 원문: " + e.quote.slice(0, 300)),
      source && "참고 자료 발췌\n" + source.text.slice(0, 1200),
      ...preceding.slice(-4).map(t => "사용자: " + t.text.slice(0, 500) + (t.reply ? "\n도우미 초안: " + t.reply.answer.slice(0, 300) : "")),
    ].filter(Boolean).join("\n\n") || "첫 대화";
    const combined = context + "\n" + turn.text;
    const known = [...turns.flatMap(t => t.hiddenTerms ?? []), ...knownNames].filter(term => combined.includes(term));
    const { suggestNames } = await deviceEngine();
    setReview({ turn, context, upgrade, terms: [...new Set([...known, ...suggestNames(combined)])].join("\n") });
  }
  const preview = review && redactInterview(review.context, review.turn.text, review.terms.split(/[,\n]/));

  async function send() {
    if (!review || !preview || running.current) return;
    running.current = true;
    setBusy(extendedName + "에 보내고 있어요…"); setError("");
    const { turn, upgrade } = review;
    const aliases = new Map(preview.message.mappings.map(m => [m.token, m.original]));
    const restore = (text: string) => text.replace(/인물Q*[A-Z]\d*/g, s => aliases.get(s) ?? s);
    try {
      const existing = turns.find(t => t.id === turn.id);
      if (existing?.reply && !upgrade) throw Error("이미 답변이 도착했어요.");
      await saveTurn(turn, review.terms.split(/[,\n]/).map(s => s.trim()).filter(Boolean));
      setReview(null);
      setStream({ turnId: turn.id, text: "" });
      let drafted = "";
      const data = await privateStream("interview", preview.context, preview.message.text, turn.date, {
        onDelta: (text) => { drafted += text; setStream({ turnId: turn.id, text: restore(drafted) }); },
      }) as {
        answer: string; intent: string; model: string; topic?: string; engine?: string; engineNote?: string;
        verification?: Verification; suggestions?: string[]; inspection: Reply["inspection"];
      };
      if (typeof data.answer !== "string" || !intents.includes(data.intent) || !data.inspection?.classification?.length)
        throw Error("분석 결과를 읽지 못했어요. 다시 시도해 주세요.");
      const reply: Reply = {
        answer: restore(data.answer), model: data.model, intent: data.intent, topic: data.topic,
        inspection: restoreInspection(data.inspection, turn.text, preview.message),
        engine: data.engine, note: data.engineNote, suggestions: data.suggestions,
        verification: data.verification && { ...data.verification, issues: data.verification.issues.slice(0, 8).map(i => ({ type: i.type, text: restore(i.text) })) },
      };
      await change(c => {
        const target = c.conversation?.find(t => t.id === turn.id);
        if (!target) throw Error("대화 기록을 다시 열어 주세요.");
        // A reworded reply keeps the analysis made on the original, unmasked words.
        target.reply = target.reply ? { ...target.reply, answer: reply.answer, model: reply.model, engine: reply.engine, note: reply.note, verification: reply.verification } : reply;
      });
    } catch (e) { setError(e instanceof Error ? e.message : "답변을 받지 못했어요."); }
    finally { running.current = false; setBusy(""); setStream(null); }
  }

  async function record(turn: InterviewTurn, candidateId: string) {
    if (!turn.reply || running.current) return;
    running.current = true; setError(""); setBusy("기록에 연결하고 있어요…");
    try {
      const file = new Blob([turn.text], { type: "text/plain" });
      const hash = await digest(turn.text);
      await vault.putFile(turn.id, file);
      await change(c => {
        const saved = c.conversation?.find(t => t.id === turn.id);
        if (!saved?.reply) throw Error("원문을 다시 확인해 주세요.");
        let evidence = c.evidence.find(e => e.id === turn.id);
        if (!evidence) {
          evidence = { id: turn.id, name: "대화 원문 · " + turn.date, text: turn.text, date: turn.date,
            createdAt: turn.createdAt, size: file.size, type: file.type, hash, analysis: saved.reply.inspection };
          c.evidence.push(evidence);
        }
        if (evidence.text !== saved.text) throw Error("자료 화면에서 원문이 수정되었어요. 수정된 자료를 검토해 주세요.");
        const candidate = evidence.analysis?.candidates.find(c => c.id === candidateId);
        if (!candidate) throw Error("원문을 다시 확인해 주세요.");
        confirmCandidate(c, evidence.id, candidate);
      });
    } catch (e) { setError(e instanceof Error ? e.message : "저장하지 못했어요."); }
    finally { running.current = false; setBusy(""); }
  }

  function submit(text: string) {
    const value = text.trim();
    if (!value || item.locked || running.current) return;
    const id = crypto.randomUUID();
    const turn: InterviewTurn = { id, sceneId: scene || id, text: value.slice(0, 1000), date, createdAt: new Date().toISOString(), sourceId: sourceId || undefined };
    if (mode === "extended" && extended) void prepare(turn);
    else void answerOnDevice(turn);
  }

  const last = turns.at(-1);
  const chips = !review && !busy && last?.reply?.suggestions?.length ? last.reply.suggestions : !turns.length ? ["어제 있었던 일을 적어 볼게요", "지금까지의 일을 정리해 주세요"] : [];

  return <section className={styles.chat} aria-label="사건 정리 대화">
    <header><MessageCircle size={21} aria-hidden /><h2>대화로 정리</h2></header>
    {!turns.length && <p className={styles.welcome}>상담에서 어떤 이야기를 먼저 꺼내고 싶으세요? 기억나는 만큼만, 편한 말로 적어 주세요. 언제든 쉬어도 괜찮아요.</p>}
    <ol className={styles.thread} aria-live="polite">{turns.map(t => {
      const kind = t.reviewedIntent ?? t.reply?.intent;
      const streaming = stream?.turnId === t.id;
      return <li key={t.id}>
        <div className={styles.user}><small>나</small><p>{t.text}</p></div>
        {streaming ? <div className={styles.assistant}><small>{extendedName} · 작성 중</small>
          <p>{stream.text || "…"}<span className={styles.caret} aria-hidden /></p></div>
        : t.reply ? <div className={styles.assistant}>
          <small className={styles.byline}>{t.reply.engine && t.reply.engine !== "builtin" ? <Sparkles size={13} aria-hidden /> : <Cpu size={13} aria-hidden />}
            {t.reply.engine && t.reply.engine !== "builtin" ? "확장 AI 초안" : "기기에서 정리"}</small>
          <p>{t.reply.answer}</p>
          {t.reply.verification && (t.reply.verification.grounded
            ? <small className={styles.verified}><ShieldCheck size={13} aria-hidden />원문 대조 완료 · 확인한 표현 {t.reply.verification.checked}개</small>
            : <details className={styles.unverified}><summary><TriangleAlert size={13} aria-hidden />원문에서 찾지 못한 표현 {t.reply.verification.issues.length}개</summary>
              <ul>{t.reply.verification.issues.map((issue, i) => <li key={i}>{issueLabels[issue.type] ?? issue.type} · {issue.text}</li>)}</ul>
              <small>확장 AI가 덧붙였을 수 있어요. 원문과 대조해 주세요.</small></details>)}
          {t.reply.note && <small>{t.reply.note}</small>}
          {!!t.reply.evidenceQuotes?.length && <details><summary>근거 문장 {t.reply.evidenceQuotes.length}개</summary>
            {t.reply.evidenceQuotes.map((q, i) => <blockquote key={i}>{q.text}<small>{q.name}</small></blockquote>)}</details>}
          <details><summary>{kind} · 기록 검토{kind !== "질문" && t.reply.inspection.candidates.length ? ` · 후보 ${t.reply.inspection.candidates.length}개` : ""}</summary>
            <Field label="대화 분류"><select value={kind} disabled={!!busy || item.locked}
              onChange={ev => { const label = ev.target.value; void change(c => { c.conversation!.find(v => v.id === t.id)!.reviewedIntent = label; }).catch(e => setError(String(e))); }}>
              {intents.map(k => <option key={k}>{k}</option>)}</select></Field>
            <small>{kind !== "질문" && ("내용 분류 후보 · " +
              (t.reply.inspection.uncertain ? "추가 검토 필요" : t.reply.inspection.classification[0]?.label) + " · ")}{t.reply.model}</small>
            {kind !== "질문" && t.reply.inspection.candidates.map(v => {
              const saved = item.events.some(e => e.evidenceId === t.id && e.candidateId === v.id);
              return <div className={styles.candidate} key={v.id}><blockquote>{v.quote}</blockquote>
                <small>{v.approximateTimeText || (v.datetime ? new Date(v.datetime).toLocaleString("ko-KR") : "시점 미확인")}</small>
                <small>{v.location ?? "장소 미확인"} · {t.reply!.inspection.relations?.filter(r => r.candidateId === v.id).map(r => [relationLabels[r.polarity], r.actor, r.action, r.target].filter(Boolean).join(" · ")).join(" / ") || v.actor || "인물 미확인"}</small>
                <Button variant="outline" disabled={saved || !!busy || item.locked} onClick={() => void record(t, v.id)}>
                  <Check size={15} />{saved ? "타임라인에 연결됨" : "원문 확인 · 타임라인에 추가"}</Button></div>;
            })}
          </details>
          {extended && (!t.reply.engine || t.reply.engine === "builtin") && !review && <button type="button" className={styles.link} disabled={!!busy || item.locked}
            onClick={() => void prepare(t, true)}><Sparkles size={13} aria-hidden />{extendedName}로 더 자연스럽게 다시 받기</button>}
        </div> : <div className={styles.pending}>
          <button type="button" disabled={!!busy || item.locked} onClick={() => void answerOnDevice(t)}>기기에서 답변 받기</button>
          {extended && <button type="button" disabled={!!busy || item.locked} onClick={() => void prepare(t)}>{extendedName}로 답변 받기</button>}
        </div>}
      </li>;
    })}</ol>
    {review && preview ? <section className={styles.review} aria-label="전송 전 확인">
      <h3>이 내용만 {extendedName}에 보낼까요?</h3>
      <Field label="가릴 이름·표현"><Textarea rows={2} value={review.terms} disabled={!!busy}
        placeholder="가릴 표현을 한 줄씩 입력" onChange={e => setReview({ ...review, terms: e.target.value })} /></Field>
      <small>함께 보낼 이전 대화와 참고 자료</small><pre>{preview.context}</pre>
      <small>이번 메시지 · 기준일 {review.turn.date}</small><pre>{preview.message.text}</pre>
      <small>{status?.generation === "claude"
        ? "위 내용은 답변을 만들기 위해 Anthropic의 Claude API로 전송됩니다. 이음로그 서버에는 저장하지 않으며, 원본 파일과 가린 표현 목록은 보내지 않아요."
        : "위 내용은 답변을 만들기 위해 연결된 PC 분석기로 전송됩니다. 원본 파일과 가린 표현 목록은 보내지 않아요."}</small>
      <div><Button disabled={!!busy || item.locked || preview.message.text.length > 1000 || preview.context.length > 8000} onClick={() => void send()}>확인하고 보내기</Button>
        <Button variant="ghost" disabled={!!busy} onClick={() => setReview(null)}>돌아가기</Button></div>
      {(preview.message.text.length > 1000 || preview.context.length > 8000) && <small>전송할 내용이 너무 길어요. 메시지를 나누거나 참고 자료를 줄여 주세요.</small>}
    </section> : paused ? <div className={styles.composer}><p role="status">편할 때 이야기를 이어 가세요.</p>
      <Button variant="outline" onClick={() => setPaused(false)}>이어서 이야기하기</Button></div> : <form className={styles.composer} onSubmit={e => { e.preventDefault(); submit(draft); }}>
      {chips.length > 0 && <div className={styles.chips} aria-label="바로 보낼 수 있는 답">{chips.map(text =>
        <button type="button" key={text} disabled={!!busy || item.locked} onClick={() => (mode === "device" || !extended ? submit(text) : setDraft(text))}>{text}</button>)}</div>}
      {scenes.size > 0 && <Field label="이야기할 장면"><select value={scene} onChange={e => setScene(e.target.value)}>
        <option value="">다른 장면 시작</option>{[...scenes].map(([id, label], i) => <option key={id} value={id}>{i + 1}. {label.slice(0, 45)}</option>)}</select></Field>}
      <Field label="내 메시지"><Textarea value={draft} maxLength={1000} required rows={3} disabled={!!busy || item.locked}
        placeholder="있었던 일을 적거나, 앞선 기록에 대해 물어보세요. Enter로 보내고 Shift+Enter로 줄을 바꿔요."
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }} /></Field>
      <div className={styles.modes} role="radiogroup" aria-label="답변 엔진">
        <button type="button" role="radio" aria-checked={mode === "device" || !extended} onClick={() => chooseMode("device")}><Cpu size={15} aria-hidden />기기에서 바로</button>
        <button type="button" role="radio" aria-checked={mode === "extended" && extended} disabled={!extended}
          title={extended ? undefined : "서버에 확장 AI가 설정되어 있지 않아요"} onClick={() => chooseMode("extended")}><Sparkles size={15} aria-hidden />확장 AI{extended ? ` · ${extendedName}` : " · 꺼짐"}</button>
      </div>
      <small>{mode === "extended" && extended
        ? `보내기 전에 가릴 표현을 확인해요. 익명 처리한 내용만 ${extendedName}로 전송합니다.`
        : "입력한 내용은 이 기기 안에서만 분석해요. 어디에도 전송하지 않습니다."}</small>
      <details><summary>참고 자료와 기준일</summary><Field label="함께 읽을 자료"><select value={sourceId} onChange={e => setSource(e.target.value)}>
        <option value="">최근 대화만</option>{item.evidence.filter(e => e.text).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="오늘·어제 해석 기준일"><Input type="date" value={date} required onChange={e => setDate(e.target.value)} /></Field></details>
      <div className={styles.actions}><Button type="button" variant="ghost" onClick={() => setPaused(true)}>잠시 쉬기</Button>
        <Button type="submit" disabled={!!busy || item.locked || !draft.trim()}>{mode === "extended" && extended ? "전송 내용 확인" : "보내기"} <ArrowUp size={16} /></Button></div>
    </form>}
    <p role="status">{busy}</p>{error && <p role="alert">{error}</p>}
    <div ref={end} />
  </section>;
}
