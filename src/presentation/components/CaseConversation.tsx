"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, BookOpen, CalendarDays, Check, Cpu, Eye, FileText, Link2, MessageCircle, Paperclip, PenLine, Undo2 } from "lucide-react";
import {
  answerDoers, caseScenes, detailTurn, linkSupport, recordTurn, turnEvents, unrecordTurn,
  type DeviceCase, type DeviceEvidence, type DeviceState, type InterviewTurn,
} from "../../domain/services/DeviceWorkspaceState";
import { confirmedSentences } from "../../domain/services/Sentences";
import { pickedDateText } from "../../domain/ai/dates";
import type { Pending } from "../../domain/ai/interview";
import type { DeviceVault } from "../../infrastructure/storage/DeviceVault";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { readingFor } from "../../infrastructure/ai/device-reading";
import { vectorsFor } from "../../infrastructure/ai/understanding-model";
import { wholeTextsFor } from "../../infrastructure/ai/whole-text-model";
import { digest } from "../../infrastructure/ai/private-analysis";
import {
  caseKnownNames, caseMaterials, caseRecordStatuses, coveredTopics, eventSupports, recordableCandidates, statementSummary, textRecordName,
  type CaseMaterial as Material, type SupportView,
} from "./case-ai";
import { SixWList } from "./SixWList";
import { UnderstandingSwitch, useDeviceModels } from "./UnderstandingSwitch";
import { Button, Field, Input, Textarea } from "./UI";
import styles from "./CaseConversation.module.css";

const intents = ["진술", "정정", "질문", "자료 설명"];
const START_CHIPS = ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"];
/** A sentence to edit, for someone who does not know how to begin. */
const EXAMPLE = "어제 ○○가 저에게 30만 원을 빌려 갔어요.";
const STEPS = [
  ["말하기", "있었던 일을 한 문장씩"],
  ["글 기록", "타임라인에 먼저 남기고"],
  ["자료 연결", "녹음·캡처를 근거로"],
];
/** Quick replies that open the file picker instead of sending words. */
const ATTACH_CHIPS = new Set(["자료 첨부할게요", "자료부터 올릴게요"]);
const RECORD_YES = "네, 기록해 주세요";
const MEDIA = /\.(m4a|mp3|wav|webm|aac|ogg|opus|flac|mp4|3gp|mov|avi|mkv)$/i;
const ACCEPT = ".txt,.csv,.json,.md,.log,.docx,.pdf,image/*,audio/*,video/*";
type Reply = NonNullable<InterviewTurn["reply"]>;
/** A file turn has no words of the user's to analyse. */
const NO_ANALYSIS: Reply["inspection"] = {
  text: "", tokens: [], keywords: [], languages: {}, classification: [], uncertain: false,
  candidates: [], relations: [], associations: [], references: [], model: "", notice: "",
};

/** The stored question, checked back into the shape the dialogue manager expects. */
function toPending(ask: Reply["ask"]): Pending | null {
  if (!ask) return null;
  const base = { turnId: ask.turnId, text: ask.text };
  if (ask.type === "record" || ask.type === "evidence") return { type: ask.type, ...base };
  if (ask.type === "detail" && ask.topic) return { type: "detail", topic: ask.topic, ...base };
  if (ask.type === "link" && ask.evidenceId && ask.evidenceName && ask.quote && (ask.status === "supports" || ask.status === "partial" || ask.status === "conflict"))
    return { type: "link", ...base, evidenceId: ask.evidenceId, evidenceName: ask.evidenceName, quote: ask.quote, status: ask.status, notes: ask.notes ?? [] };
  return null;
}
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" });
const shortName = (name: string) => (name.length > 60 ? name.slice(0, 57) + "…" : name);

export function CaseConversation({ item, vault, commit }: {
  item: DeviceCase; vault: DeviceVault; commit: (change: (state: DeviceState) => void) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [paused, setPaused] = useState(false);
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE"));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [nudge, setNudge] = useState(false);
  /** The calendar: open on request, and whenever the assistant has asked when something happened. */
  const models = useDeviceModels();
  const [whenOpen, setWhenOpen] = useState(false);
  const [whenDate, setWhenDate] = useState("");
  const [whenTime, setWhenTime] = useState("");
  /** The record whose removal is waiting for a second tap. */
  const [undoing, setUndoing] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const running = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  /** The statement the next picked file belongs to. */
  const target = useRef<string | null>(null);
  const turns = useMemo(() => item.conversation ?? [], [item.conversation]);
  const last = turns.at(-1);
  const scenes = caseScenes(item);
  const [scene, setScene] = useState(last?.sceneId ?? last?.id ?? "");
  const knownNames = useMemo(() => caseKnownNames(item), [item]);
  const materials = useMemo(() => caseMaterials(item), [item]);
  const records = useMemo(() => caseRecordStatuses(item), [item]);
  /** What the assistant is waiting for. It only stays live while its statement is still in the conversation. */
  const pending = useMemo(() => {
    const ask = toPending(last?.reply?.ask);
    if (!ask || !turns.some((t) => t.id === ask.turnId && t.text === ask.text && t.reply)) return null;
    // Questions about linking and details presuppose a filed record; they lapse when it is taken back.
    if (ask.type !== "record" && !item.events.some((e) => e.evidenceId === ask.turnId)) return null;
    return ask;
  }, [last, turns, item.events]);
  /** The statement most recently filed, so "방금 기록 취소해 주세요" has something to refer to. */
  const lastRecorded = useMemo(() => {
    const turn = [...turns].reverse().find((t) => !t.attachment && item.events.some((e) => e.evidenceId === t.id));
    return turn ? { turnId: turn.id, text: turn.text } : null;
  }, [turns, item.events]);
  const askedWhen = pending?.type === "detail" && pending.topic === "시점";
  /** A file attached now is linked to the record under discussion, if there is one. */
  const attachTo = pending && turnEvents(item, pending.turnId).length ? pending.turnId : null;

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [turns.length, busy]);

  /** Answers "when was it?" with the picked date, or puts the date into the message being written. */
  function usePickedDate() {
    const text = pickedDateText(whenDate, whenTime, askedWhen);
    if (!text) return;
    setWhenOpen(false);
    setWhenDate("");
    setWhenTime("");
    if (askedWhen) return void submit(text);
    setDraft((draft) => (draft.trim() ? draft.replace(/\s*$/, " ") : "") + text + " ");
    input.current?.focus();
  }

  function change(edit: (c: DeviceCase) => void) {
    return commit((state) => {
      const c = state.cases.find((c) => c.id === item.id);
      if (!c || c.locked) throw Error("사건이 잠겼거나 삭제되었어요.");
      edit(c);
    });
  }
  async function run(label: string, work: () => Promise<void>, fallback: string) {
    if (item.locked || running.current) return;
    running.current = true; setError(""); setNotice(""); setNudge(false); setUndoing(""); setBusy(label);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : fallback); }
    finally { running.current = false; setBusy(""); }
  }
  /** The user's own words, kept as a file so the record has an original like any other. */
  async function textFile(turn: InterviewTurn) {
    const file = new Blob([turn.text], { type: "text/plain" });
    await vault.putFile(turn.id, file);
    return { hash: await digest(turn.text), size: file.size, type: file.type, name: textRecordName(turn) };
  }

  /** One turn of the conversation: the assistant answers, and what it decided is carried out with it. */
  function submit(text: string) {
    // Pasted text may spell Hangul as separate letters; the turn is kept composed, as the engine reads it.
    const value = text.normalize("NFC").trim().slice(0, 1000);
    if (!value) return;
    void run("기기에서 정리하고 있어요…", async () => {
      const id = crypto.randomUUID();
      const about = pending ? turns.find((t) => t.id === pending.turnId) : undefined;
      const sceneId = about ? (about.sceneId ?? about.id) : (scene || id);
      const preceding = turns.filter((t) => (t.sceneId ?? t.id) === sceneId).slice(-6);
      const engine = await deviceEngine();
      // With the models the user turned on, the turn is read by them as well; otherwise this is null and nothing changes.
      const reading = await readingFor([value, pending?.text, about?.text]);
      const result = await engine.interviewTurn({
        message: value, referenceDate: date, turnId: id, pending, statementDate: about?.date, knownNames, ...reading,
        covered: pending ? coveredTopics(item, pending.turnId) : [],
        history: preceding.map((t) => ({ text: t.text, reply: t.reply?.answer })),
        confirmed: item.events.filter((e) => (e.sceneId ?? e.id) === sceneId).slice(-5).map((e) => e.quote),
        documents: item.evidence.filter((e) => e.text && !preceding.some((t) => t.id === e.id)).slice(0, 40)
          .map((e) => ({ id: e.id, name: e.name, text: e.text, date: e.date, analysis: e.analysis })),
        materials, records, lastRecorded,
      });
      const action = result.action;
      const file = action?.type === "record" && about ? await textFile(about) : null;
      // Who did it, which the statement does not say, is read into what is known of it, and its words stay as they are.
      const told = action?.type === "detail" && action.answers ? item.evidence.find((e) => e.id === action.turnId) : undefined;
      const answered = told && action?.type === "detail" && action.answers ? { answers: action.answers, analysis: engine.inspectText(told.text, { referenceDate: told.date, knownNames, ...reading, answers: [...(told.answers ?? []), ...action.answers] }) } : null;
      const turn: InterviewTurn = {
        id, sceneId, text: value, date, createdAt: new Date().toISOString(),
        reply: {
          answer: result.answer, model: result.model, intent: result.intent, topic: result.topic, inspection: result.inspection,
          engine: "builtin", suggestions: result.suggestions, ask: result.ask, wording: result.wording,
          evidenceQuotes: result.evidenceQuotes?.slice(0, 6).map((q) => ({ name: q.name, text: q.text })),
          sources: result.sources?.slice(0, 4),
        },
      };
      // The reply and what it says was done are saved together, or not at all.
      await change((c) => {
        (c.conversation ??= []).push(turn);
        if (action?.type === "record") {
          const statement = c.conversation.find((t) => t.id === action.turnId);
          if (!statement?.reply || !file) throw Error("원문을 다시 확인해 주세요.");
          recordTurn(c, action.turnId, file, recordableCandidates(statement.reply.inspection).map((v) => v.id));
        } else if (action?.type === "link") {
          linkSupport(c, action.turnId, { evidenceId: action.evidenceId, quote: action.quote, status: action.status, notes: action.notes });
        } else if (action?.type === "detail") {
          detailTurn(c, action.turnId, action);
          if (answered) answerDoers(c, action.turnId, answered.answers, answered.analysis);
        }
        else if (action?.type === "unrecord") unrecordTurn(c, action.turnId);
      });
      if (action?.type === "unrecord") await vault.removeFile(action.turnId).catch(() => { /* The record is already off the timeline. */ });
      if (draft.normalize("NFC").trim().slice(0, 1000) === value) setDraft("");
      setScene(sceneId);
      if (action?.type === "attach") { setNudge(true); attachButton.current?.focus(); }
    }, "답변을 만들지 못했어요.");
  }

  /** How a material compares with a recorded statement, and the assistant's turn about it. */
  async function compare(material: Material, statement: InterviewTurn | null) {
    const engine = await deviceEngine();
    const recorded = !!statement?.reply && turnEvents(item, statement.id).length > 0;
    let outcome: { status: "supports" | "partial" | "conflict"; quote: string; notes: string[] } | null = null;
    if (statement?.reply && recorded && material.text.trim()) {
      const about = statement.reply.inspection;
      const vectors = await vectorsFor([material.text.slice(0, 12000), statement.text]);
      const whole = await wholeTextsFor([material.text]);
      const analyse = (text: string) => engine.inspectText(text, { referenceDate: date, knownNames, vectors, whole, own: false });
      const best = recordableCandidates(about)
        .flatMap((candidate) => engine.corroborate({ candidate, relations: about.relations?.filter((r) => r.candidateId === candidate.id) }, [material], analyse))
        .sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score)[0];
      if (best) outcome = { status: best.status, quote: best.quote, notes: [...best.agrees, ...best.differs] };
    }
    const reply = engine.attachmentTurn({
      fileName: shortName(material.name), referenceDate: statement?.date ?? date, knownNames,
      statement: statement && recorded ? { turnId: statement.id, text: statement.text } : null,
      outcome, unread: !material.text.trim(), covered: statement ? coveredTopics(item, statement.id) : [],
      ...(statement && recorded ? await readingFor([statement.text]) : {}),
    });
    return { reply, outcome, recorded };
  }
  function fileTurn(label: string, material: Material, statement: InterviewTurn | null, recorded: boolean, reply: Awaited<ReturnType<typeof compare>>["reply"]): InterviewTurn {
    const id = crypto.randomUUID();
    // A file that is only stored leaves the assistant's open question open.
    const carried = !recorded && pending ? { ask: pending, suggestions: last?.reply?.suggestions } : null;
    return {
      id, sceneId: statement ? (statement.sceneId ?? statement.id) : (scene || last?.sceneId || last?.id || id),
      text: (label + " · " + material.name).slice(0, 1000), date, createdAt: new Date().toISOString(),
      attachment: { evidenceId: material.id, name: material.name.slice(0, 300), ...(recorded && statement ? { forTurnId: statement.id } : {}) },
      reply: {
        answer: reply.answer, intent: "자료 설명", model: reply.model, topic: reply.topic, inspection: NO_ANALYSIS, engine: "builtin",
        suggestions: carried?.suggestions ?? reply.suggestions, ask: carried?.ask ?? reply.ask, wording: reply.wording,
      },
    };
  }

  /** Store a file handed over in the chat, read what can be read, and link it to the record it is for. */
  function addFile(file: File) {
    const turnId = target.current;
    target.current = null;
    void run("원본을 기기에 암호화해 보관하는 중…", async () => {
      if (file.size > 20 * 1024 * 1024) throw Error("파일은 20MB 이하여야 합니다.");
      const id = crypto.randomUUID();
      await vault.putFile(id, file);
      const hash = await digest(await file.arrayBuffer());
      let text = "", unread = "";
      if (file.type.startsWith("audio/") || file.type.startsWith("video/") || MEDIA.test(file.name))
        unread = "녹음·영상은 자료 화면에서 글로 옮기면 기록과 내용을 대조할 수 있어요.";
      else try {
        const { readDeviceFile } = await import("../../infrastructure/ai/browser-media");
        text = (await readDeviceFile(file, setBusy)).text;
        if (!text.trim()) unread = "자료에서 글을 읽지 못했어요. 원본은 보관했어요.";
      } catch (e) { unread = "원본은 보관했어요. " + (e instanceof Error ? e.message : "글은 읽지 못했어요."); }
      setBusy("기록과 대조하고 있어요…");
      const engine = await deviceEngine();
      const analysis = text.trim() ? engine.inspectText(text, { referenceDate: date, knownNames, ...(await readingFor([text])), own: false }) : undefined;
      const entry: DeviceEvidence = {
        id, name: file.name.slice(0, 300), type: file.type, hash, size: file.size, text, date,
        createdAt: new Date().toISOString(), ...(analysis ? { analysis } : {}),
      };
      const statement = (turnId && turns.find((t) => t.id === turnId)) || null;
      const { reply, outcome, recorded } = await compare(entry, statement);
      const turn = fileTurn("자료 첨부", entry, statement, recorded, reply);
      await change((c) => {
        c.evidence.push(entry);
        (c.conversation ??= []).push(turn);
        if (recorded && statement) linkSupport(c, statement.id, { evidenceId: id, quote: outcome?.quote, status: outcome?.status ?? "attached", notes: outcome?.notes });
      });
      setScene(turn.sceneId ?? turn.id);
      if (unread) setNotice(unread);
    }, "자료를 보관하지 못했어요.");
  }
  /** Link material that is already stored to a recorded statement. */
  function linkStored(statement: InterviewTurn, evidenceId: string) {
    const material = materials.find((m) => m.id === evidenceId);
    if (!material) return;
    void run("기록과 대조하고 있어요…", async () => {
      const { reply, outcome, recorded } = await compare(material, statement);
      if (!recorded) throw Error("먼저 이 내용을 기록해 주세요.");
      const turn = fileTurn("보관한 자료 연결", material, statement, true, reply);
      await change((c) => {
        (c.conversation ??= []).push(turn);
        linkSupport(c, statement.id, { evidenceId, quote: outcome?.quote, status: outcome?.status ?? "attached", notes: outcome?.notes });
      });
    }, "자료를 연결하지 못했어요.");
  }
  /** File a statement from its card. While the assistant is asking about it, the answer goes through the chat. */
  function recordNow(turn: InterviewTurn, candidateIds?: string[]) {
    if (!turn.reply) return;
    if (!candidateIds && pending?.type === "record" && pending.turnId === turn.id) return submit(RECORD_YES);
    void run("타임라인에 기록하고 있어요…", async () => {
      const file = await textFile(turn);
      await change((c) => {
        const saved = c.conversation?.find((t) => t.id === turn.id);
        if (!saved?.reply) throw Error("원문을 다시 확인해 주세요.");
        recordTurn(c, turn.id, file, candidateIds ?? recordableCandidates(saved.reply.inspection).map((v) => v.id));
      });
      setNotice("타임라인에 글 기록으로 남겼어요. 이 카드에서 자료를 연결할 수 있어요.");
    }, "기록하지 못했어요.");
  }
  /** Take a text record back off the timeline. The words stay in the conversation. */
  function unrecord(turn: InterviewTurn) {
    void run("기록을 취소하고 있어요…", async () => {
      await change((c) => { unrecordTurn(c, turn.id); });
      await vault.removeFile(turn.id).catch(() => { /* The record is already off the timeline. */ });
      setNotice("타임라인에서 이 기록을 뺐어요. 말씀하신 내용은 대화에 그대로 남아 있어요.");
    }, "기록을 취소하지 못했어요.");
  }
  function useExample() {
    setDraft(EXAMPLE);
    input.current?.focus();
  }
  function pick(turnId: string | null) {
    if (item.locked || running.current) return;
    target.current = turnId;
    picker.current?.click();
  }

  // Quick replies to a question that has lapsed would answer nothing.
  const lapsed = !!last?.reply?.ask && !pending;
  const chips = busy || lapsed ? [] : last?.reply?.suggestions?.length ? last.reply.suggestions : !turns.length ? START_CHIPS : [];
  const backed = records.filter((r) => r.supports.length).length;
  const textOnly = records.filter((r) => r.textOnly && !r.supports.length).length;

  return <section className={styles.chat} aria-label="대화로 기록">
    <header><MessageCircle size={21} aria-hidden /><h2>대화로 기록</h2><small><Cpu size={13} aria-hidden />{["자체 AI", ...models].join(" + ")} · 이 기기에서만 실행</small></header>
    {records.length > 0 && <Link className={styles.summary} href={`/vault/cases/${item.id}/timeline`}>
      <span>타임라인 기록 <b>{records.length}</b>개</span><span>근거 자료 연결 <b>{backed}</b>개</span>
      <span data-warn={textOnly > 0 || undefined}>글 기록만 <b>{textOnly}</b>개</span><em>타임라인 보기</em></Link>}
    {!turns.length && <div className={styles.welcome}>
      <p>있었던 일을 편한 말로 적어 주세요. 글 기록으로 먼저 남기고, 녹음이나 캡처 같은 자료는 그 기록에 연결해요. 자료가 아직 없어도 괜찮아요.</p>
      <ol className={styles.steps} aria-label="기록하는 순서">{STEPS.map(([title, hint], i) => <li key={title}><b>{i + 1}</b><span>{title}<small>{hint}</small></span></li>)}</ol>
      <UnderstandingSwitch />
    </div>}
    <ol className={styles.thread} aria-live="polite">{turns.map((t, at) => {
      const reply = t.reply;
      const kind = t.reviewedIntent ?? reply?.intent;
      const candidates = reply && !t.attachment && kind !== "질문" ? recordableCandidates(reply.inspection) : [];
      const filed = turnEvents(item, t.id), recorded = confirmedSentences(filed, reply?.inspection.candidates ?? []);
      const supports = filed.flatMap((e) => eventSupports(item, e)).reduce<SupportView[]>((all, s) => (all.some((v) => v.evidenceId === s.evidenceId) ? all : [...all, s]), []);
      const unlinked = materials.filter((m) => !supports.some((s) => s.evidenceId === m.id));
      return <li key={t.id}>
        {t.date !== turns[at - 1]?.date && <p className={styles.day}><span>{dayLabel(t.date)}</span></p>}
        <div className={styles.user}><small>나</small>
          {t.attachment ? <p className={styles.file}><Paperclip size={15} aria-hidden />{t.attachment.name}</p> : <p>{t.text}</p>}</div>
        {reply && <div className={styles.assistant}>
          <small className={styles.byline} title={reply.model}><Cpu size={13} aria-hidden />이음 AI · 기기에서 작성</small>
          <p>{reply.answer}</p>
          {!!reply.sources?.length && <p className={styles.sources}><BookOpen size={13} aria-hidden />
            <span>안내 자료 · {reply.sources.map((source) => source.title).join(" / ")}</span><small>일반적인 안내이며 내 사건에 대한 판단이 아니에요.</small></p>}
          {reply.note && <small>{reply.note}</small>}
          {!!reply.evidenceQuotes?.length && <details><summary>근거 문장 {reply.evidenceQuotes.length}개</summary>
            {reply.evidenceQuotes.map((q, i) => <blockquote key={i}>{q.text}<small>{q.name}</small></blockquote>)}</details>}
          {candidates.length > 0 && <section className={styles.record} data-state={filed.length ? "filed" : "draft"} aria-label="기록 카드">
            <h3><FileText size={15} aria-hidden />{filed.length ? "글 기록" : "기록 후보"}
              <span>{!filed.length ? "아직 기록 전" : supports.length ? `근거 자료 ${supports.length}개` : "근거 자료 미연결"}</span></h3>
            <ul>{candidates.map((v) => {
              const summary = statementSummary(reply.inspection, v);
              const event = recorded.get(v.id);
              const filedDay = event?.datetime ?? (event ? null : v.datetime);
              return <li key={v.id}><b>{summary.quote}</b>{summary.tag && <em>{summary.tag}</em>}
                <SixWList six={summary.six} confirmed={{ when: filedDay ? dayLabel(filedDay) : "", where: (event ? event.location : v.location) ?? "" }} />
                {!!filed.length && <span className={styles.facts}>
                  <span data-empty={!event?.basis || undefined}><Eye size={13} aria-hidden />{event?.basis ?? "알게 된 경위 미확인"}</span>
                </span>}</li>;
            })}</ul>
            {supports.map((s) => <p className={styles.support} data-status={s.status} key={s.evidenceId}>
              <Link2 size={14} aria-hidden /><span>{s.name} · {s.label}{s.notes.length > 0 && <small>{s.notes.join(" · ")}</small>}</span></p>)}
            <div className={styles.cardActions}>
              {!filed.length ? <Button disabled={!!busy || item.locked} onClick={() => recordNow(t)}><Check size={15} />타임라인에 기록</Button> : <>
                <Button variant="outline" disabled={!!busy || item.locked} onClick={() => pick(t.id)}><Paperclip size={15} />자료 첨부</Button>
                {unlinked.length > 0 && <select aria-label="보관한 자료 연결" value="" disabled={!!busy || item.locked}
                  onChange={(e) => { if (e.target.value) linkStored(t, e.target.value); }}>
                  <option value="">보관한 자료 연결…</option>{unlinked.map((m) => <option key={m.id} value={m.id}>{shortName(m.name)}</option>)}</select>}
                {undoing === t.id
                  ? <span className={styles.confirm} role="group" aria-label="기록 취소 확인">타임라인에서 뺄까요?
                    <button type="button" disabled={!!busy || item.locked} onClick={() => unrecord(t)}>네, 취소해요</button>
                    <button type="button" onClick={() => setUndoing("")}>그대로 둘게요</button></span>
                  : <button type="button" className={styles.undo} disabled={!!busy || item.locked} onClick={() => setUndoing(t.id)}><Undo2 size={14} aria-hidden />기록 취소</button>}
              </>}
            </div>
            <details><summary>원문과 분류 확인</summary>
              <Field label="대화 분류"><select value={kind} disabled={!!busy || item.locked}
                onChange={(ev) => { const label = ev.target.value; void change((c) => { c.conversation!.find((v) => v.id === t.id)!.reviewedIntent = label; }).catch((e) => setError(String(e))); }}>
                {intents.map((k) => <option key={k}>{k}</option>)}</select></Field>
              <small>{"내용 분류 후보 · " + (reply.inspection.uncertain ? "추가 검토 필요" : (reply.inspection.classification[0]?.label ?? "미분류")) + " · " + reply.model}</small>
              {reply.inspection.candidates.map((v) => {
                const saved = recorded.has(v.id);
                return <div className={styles.candidate} key={v.id}><blockquote>{v.quote}</blockquote>
                  <Button variant="outline" disabled={saved || !!busy || item.locked} onClick={() => recordNow(t, [v.id])}>
                    <Check size={15} />{saved ? "타임라인에 기록됨" : "이 문장 기록"}</Button></div>;
              })}
            </details>
          </section>}
        </div>}
      </li>;
    })}
      {busy && <li className={styles.typing} aria-hidden><span /><span /><span /></li>}
    </ol>
    <input ref={picker} type="file" hidden accept={ACCEPT} aria-label="대화에 첨부할 자료"
      onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) addFile(file); }} />
    {paused ? <div className={styles.composer}><p role="status">편할 때 이야기를 이어 가세요.</p>
      <Button variant="outline" onClick={() => setPaused(false)}>이어서 이야기하기</Button></div> : <form className={styles.composer} onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
      {(askedWhen || whenOpen) && <div className={styles.when} role="group" aria-label="달력에서 날짜 고르기">
        <label>날짜<input type="date" value={whenDate} disabled={!!busy || item.locked} onChange={(e) => setWhenDate(e.target.value)} /></label>
        <label>시각 <small>모르면 비워 두세요</small><input type="time" value={whenTime} disabled={!!busy || item.locked} onChange={(e) => setWhenTime(e.target.value)} /></label>
        <button type="button" disabled={!whenDate || !!busy || item.locked} onClick={usePickedDate}><CalendarDays size={15} aria-hidden />{askedWhen ? "이 날짜로 답하기" : "입력란에 넣기"}</button>
      </div>}
      {chips.length > 0 && <div className={styles.chips} aria-label="바로 보낼 수 있는 답">{chips.map((text) =>
        <button type="button" key={text} disabled={!!busy || item.locked} onClick={() => (ATTACH_CHIPS.has(text) ? pick(attachTo) : submit(text))}>
          {ATTACH_CHIPS.has(text) && <Paperclip size={14} aria-hidden />}{text}</button>)}
        {!turns.length && <button type="button" disabled={!!busy || item.locked} onClick={useExample}><PenLine size={14} aria-hidden />예시 문장으로 시작하기</button>}</div>}
      <Field label="내 메시지"><Textarea ref={input} value={draft} maxLength={1000} required rows={3} disabled={!!busy || item.locked}
        placeholder="있었던 일을 적거나, 궁금한 것을 물어보세요. Enter로 보내고 Shift+Enter로 줄을 바꿔요."
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(draft); } }} /></Field>
      <div className={styles.actions}>
        <span className={styles.tools}>
        <button type="button" ref={attachButton} className={styles.attach} data-nudge={nudge || undefined} disabled={!!busy || item.locked}
          title={attachTo ? "첨부하면 방금 이야기한 기록에 연결돼요" : "첨부하면 보관함에 저장돼요"} onClick={() => pick(attachTo)}>
          <Paperclip size={16} aria-hidden />자료 첨부</button>
        {!askedWhen && <button type="button" className={styles.attach} aria-expanded={whenOpen} disabled={!!busy || item.locked}
          title="달력에서 날짜를 골라 문장에 넣어요" onClick={() => setWhenOpen((open) => !open)}><CalendarDays size={16} aria-hidden />날짜 넣기</button>}
        </span>
        <Button type="submit" disabled={!!busy || item.locked || !draft.trim()}>보내기 <ArrowUp size={16} /></Button>
      </div>
      <small>입력한 내용과 자료는 이 기기 안에서만 분석해요. 어디에도 전송하지 않습니다.</small>
      <details><summary>장면·기준일·정밀 모델</summary>
        <UnderstandingSwitch />
        {scenes.size > 0 && <Field label="이야기할 장면"><select value={scene} onChange={(e) => setScene(e.target.value)}>
          <option value="">다른 장면 시작</option>{[...scenes].map(([id, label], i) => <option key={id} value={id}>{i + 1}. {label.slice(0, 45)}</option>)}</select></Field>}
        <Field label="오늘·어제 해석 기준일"><Input type="date" value={date} required onChange={(e) => setDate(e.target.value)} /></Field>
        <Button type="button" variant="ghost" onClick={() => setPaused(true)}>잠시 쉬기</Button></details>
    </form>}
    <p role="status">{busy || notice}</p>{error && <p role="alert">{error}</p>}
    <div ref={end} />
  </section>;
}
