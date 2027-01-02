"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUp, BookOpen, CalendarDays, Check, Coffee, Cpu, Eye, FileText, Link2, MapPin, MessageCircle, Paperclip, PenLine, Undo2 } from "lucide-react";
import {
  caseScenes, declineTurn, detailTurn, heldDetail, linkSupport, recordTurn, turnEvents, unrecordTurn,
  type DeviceCase, type DeviceEvidence, type DeviceState, type InterviewTurn,
} from "../../domain/services/DeviceWorkspaceState";
import type { Pending } from "../../domain/ai/interview";
import { calendarDay, dayText } from "../../domain/ai/dates";
import { heldOf } from "../../domain/ai/held";
import { toldWhen } from "../../domain/ai/when";
import type { DeviceVault } from "../../infrastructure/storage/DeviceVault";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { digest } from "../../infrastructure/ai/private-analysis";
import {
  caseKnownNames, caseMaterials, caseRecordStatuses, coveredTopics, eventSupports, lastFiledTurn, recordableCandidates, statementSummary, textRecordName,
  turnedDown, unfiledSentences, waitingTurns,
  type CaseMaterial as Material, type SupportView,
} from "./case-ai";
import { Button, Field, Input, Textarea } from "./UI";
import styles from "./CaseConversation.module.css";

const intents = ["진술", "정정", "질문", "자료 설명"];
const START_CHIPS = ["어떻게 쓰는지 알려 주세요", "자료부터 올릴게요"];
/** A sentence to edit, for someone who does not know how to begin. */
const EXAMPLE = "어제 ○○가 저에게 30만 원을 빌려 갔어요.";
const STEPS = [
  ["말하기", "있었던 일을 한 문장씩"],
  ["기록", "‘네’ 하면 타임라인에"],
  ["자료 연결", "녹음·캡처는 나중에도"],
];
/** The dialogue manager's quick reply that is shown as a date picker instead of being sent as words. */
const DATE_CHIP = "날짜 고르기";
/** The earliest day the date picker takes. */
const FIRST_DAY = "1900-01-01";
const pickedDay = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return `${year}년 ${month}월 ${day}일이었어요`;
};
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
  if (ask.type === "record")
    return { type: "record", ...base, ...heldOf(ask) };
  if (ask.type === "evidence") return { type: "evidence", ...base };
  if (ask.type === "detail" && ask.topic) return { type: "detail", topic: ask.topic, ...base };
  if (ask.type === "link" && ask.evidenceId && ask.evidenceName && ask.quote && (ask.status === "supports" || ask.status === "partial" || ask.status === "conflict"))
    return { type: "link", ...base, evidenceId: ask.evidenceId, evidenceName: ask.evidenceName, quote: ask.quote, status: ask.status, notes: ask.notes ?? [] };
  return null;
}
/** The day of a turn ("2027-01-01") or of a record's time, as it was written: not moved by the device's time zone. */
const dayLabel = dayText;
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
  /** The record whose removal is waiting for a second tap. */
  const [undoing, setUndoing] = useState("");
  /** The day chosen in the date picker before it is sent, and the question it was chosen for. */
  const [chosen, setChosen] = useState({ for: "", day: "" });
  const input = useRef<HTMLTextAreaElement>(null);
  const running = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLDivElement>(null);
  const wasPaused = useRef(false);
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
  /** The statement filed last, whichever way it was filed, so "방금 기록 취소해 주세요" and a corrected time have something to refer to. */
  const lastRecorded = useMemo(() => {
    const turn = lastFiledTurn(item);
    return turn ? { turnId: turn.id, text: turn.text, date: turn.date } : null;
  }, [item]);
  /** Statements the assistant offered to file that are still off the timeline and were not turned down. */
  const waiting = useMemo(() => waitingTurns(item), [item]);
  /** Of those, the ones the assistant is not asking about right now: they are easy to forget. */
  const reminders = waiting.filter((t) => !(pending?.type === "record" && pending.turnId === t.id));
  /** How many sentences a list of turns would put on the timeline. */
  const sentences = (list: InterviewTurn[]) => list.reduce((n, t) => n + unfiledSentences(item, t).length, 0);
  // A day picked for one question is not carried over to the next one, which may be about another record.
  const asked = pending ? [pending.turnId, pending.type, pending.type === "detail" ? pending.topic : ""].join("|") : "";
  const picked = chosen.for === asked ? chosen.day : "";
  const setPicked = (day: string) => setChosen({ for: asked, day });
  /**
   * When the quick replies were last drawn, and where one was last pressed. A second press on the same spot
   * just after the next replies appear was aimed at the ones before: it must not answer the next question.
   */
  const drawn = useRef(0);
  const pressed = useRef({ x: -100, y: -100 });
  const replies = (last?.reply?.suggestions ?? []).join("|");
  useEffect(() => { drawn.current = performance.now(); }, [last?.id, replies, busy]);
  function meant(at: { clientX: number; clientY: number }) {
    const same = Math.abs(at.clientX - pressed.current.x) < 40 && Math.abs(at.clientY - pressed.current.y) < 40;
    if (same && performance.now() - drawn.current < 700) return false;
    pressed.current = { x: at.clientX, y: at.clientY };
    return true;
  }
  /** A file attached now is linked to the record under discussion, if there is one. */
  const attachTo = pending && turnEvents(item, pending.turnId).length ? pending.turnId : null;

  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [turns.length, busy]);
  // The message box starts as one line and grows with what is typed.
  useEffect(() => {
    const box = input.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight + 2, 176) + "px";
  }, [draft, paused]);

  // A rest takes the message box off the page and its end takes the resume button off: keyboard focus
  // follows, so that Enter or Tab goes on from where the user is. A touch keyboard is not opened for it.
  useEffect(() => {
    if (paused === wasPaused.current) return;
    wasPaused.current = paused;
    if (paused) resume.current?.querySelector("button")?.focus();
    else if (!window.matchMedia("(pointer: coarse)").matches) input.current?.focus();
  }, [paused]);

  function change(edit: (c: DeviceCase) => void) {
    return commit((state) => {
      const c = state.cases.find((c) => c.id === item.id);
      if (!c || c.locked) throw Error("사건이 잠겼거나 삭제되었어요.");
      edit(c);
    });
  }
  async function run(label: string, work: () => Promise<void>, fallback: string, failed?: () => void) {
    if (item.locked || running.current) return;
    running.current = true; setError(""); setNotice(""); setNudge(false); setUndoing(""); setBusy(label);
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : fallback); failed?.(); }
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
    const value = text.trim();
    if (!value || item.locked || running.current) return;
    if (value.length > 1000) return setError("한 번에 1,000자까지 보낼 수 있어요. 나눠서 보내 주세요.");
    // The box empties as the message goes out, and whatever is typed meanwhile stays. A message that fails comes back.
    const typed = draft.trim() === value;
    if (typed) setDraft("");
    void run("기기에서 정리하고 있어요…", async () => {
      const id = crypto.randomUUID();
      const about = pending ? turns.find((t) => t.id === pending.turnId) : undefined;
      const sceneId = about ? (about.sceneId ?? about.id) : (scene || id);
      const preceding = turns.filter((t) => (t.sceneId ?? t.id) === sceneId).slice(-6);
      const engine = await deviceEngine();
      const result = await engine.interviewTurn({
        message: value, referenceDate: date, turnId: id, pending, statementDate: about?.date, knownNames,
        covered: pending ? coveredTopics(item, pending.turnId) : [],
        history: preceding.map((t) => ({ text: t.text, reply: t.reply?.answer, date: t.date })),
        confirmed: item.events.filter((e) => (e.sceneId ?? e.id) === sceneId).slice(-5).map((e) => e.quote),
        documents: item.evidence.filter((e) => e.text && !preceding.some((t) => t.id === e.id)).slice(0, 40)
          .map((e) => ({ id: e.id, name: e.name, text: e.text, date: e.date, analysis: e.analysis })),
        materials, records, lastRecorded, unrecorded: sentences(waiting),
      });
      const action = result.action;
      const file = action?.type === "record" && about ? await textFile(about) : null;
      const turn: InterviewTurn = {
        id, sceneId, text: value, date, createdAt: new Date().toISOString(),
        reply: {
          answer: result.answer, model: result.model, intent: result.intent, topic: result.topic, inspection: result.inspection,
          engine: "builtin", suggestions: result.suggestions, ask: result.ask, wording: result.wording,
          evidenceQuotes: result.evidenceQuotes?.slice(0, 6).map((q) => ({ name: q.name, text: q.text })),
          sources: result.sources?.slice(0, 4), links: result.links?.slice(0, 4),
        },
      };
      // The reply and what it says was done are saved together, or not at all.
      await change((c) => {
        (c.conversation ??= []).push(turn);
        if (action?.type === "record") {
          const statement = c.conversation.find((t) => t.id === action.turnId);
          if (!statement?.reply || !file) throw Error("원문을 다시 확인해 주세요.");
          // A time the user corrected before agreeing is put on the record as it is filed.
          recordTurn(c, action.turnId, file, recordableCandidates(statement.reply.inspection).map((v) => v.id));
        } else if (action?.type === "link") {
          linkSupport(c, action.turnId, { evidenceId: action.evidenceId, quote: action.quote, status: action.status, notes: action.notes });
        } else if (action?.type === "detail") detailTurn(c, action.turnId, action);
        else if (action?.type === "unrecord") unrecordTurn(c, action.turnId);
        else if (action?.type === "skip") declineTurn(c, action.turnId);
      });
      if (action?.type === "unrecord") await vault.removeFile(action.turnId).catch(() => { /* The record is already off the timeline. */ });
      setScene(sceneId);
      // A day chosen for one question is not left in the picker for the next.
      setPicked("");
      if (action?.type === "attach") { setNudge(true); attachButton.current?.focus(); }
      if (action?.type === "pause") setPaused(true);
    }, "답변을 만들지 못했어요.", () => { if (typed) setDraft((now) => (now.trim() ? value + "\n" + now : value)); });
  }

  /** How a material compares with a recorded statement, and the assistant's turn about it. */
  async function compare(material: Material, statement: InterviewTurn | null) {
    const engine = await deviceEngine();
    const recorded = !!statement?.reply && turnEvents(item, statement.id).length > 0;
    let outcome: { status: "supports" | "partial" | "conflict"; quote: string; notes: string[] } | null = null;
    if (statement?.reply && recorded && material.text.trim()) {
      const about = statement.reply.inspection;
      const analyse = (text: string) => engine.inspectText(text, { referenceDate: date, knownNames });
      const best = recordableCandidates(about)
        .flatMap((candidate) => engine.corroborate({ candidate, relation: about.relations?.find((r) => r.candidateId === candidate.id) }, [material], analyse))
        .sort((a, b) => Number(b.status === "supports") - Number(a.status === "supports") || b.score - a.score)[0];
      if (best) outcome = { status: best.status, quote: best.quote, notes: [...best.agrees, ...best.differs] };
    }
    const reply = engine.attachmentTurn({
      fileName: shortName(material.name), referenceDate: statement?.date ?? date, knownNames,
      statement: statement && recorded ? { turnId: statement.id, text: statement.text } : null,
      outcome, unread: !material.text.trim(), covered: statement ? coveredTopics(item, statement.id) : [],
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
      const analysis = text.trim() ? engine.inspectText(text, { referenceDate: date, knownNames }) : undefined;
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
  /** File every statement that is still waiting, on the user's one tap. */
  function recordAll(list: InterviewTurn[]) {
    void run("타임라인에 기록하고 있어요…", async () => {
      const files = await Promise.all(list.map(async (turn) => [turn.id, await textFile(turn)] as const));
      await change((c) => {
        for (const [id, file] of files) {
          const saved = c.conversation?.find((t) => t.id === id);
          if (!saved?.reply) throw Error("원문을 다시 확인해 주세요.");
          recordTurn(c, id, file, recordableCandidates(saved.reply.inspection).map((v) => v.id));
        }
      });
      setNotice(`${sentences(list)}개를 타임라인에 글 기록으로 남겼어요. 카드에서 자료를 연결하거나 기록을 취소할 수 있어요.`);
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

  /** A day that can have been: written out in full, and not after the day the conversation counts as today. */
  const pickable = /^\d{4}-\d{2}-\d{2}$/.test(picked) && picked >= FIRST_DAY && picked <= date;
  // Quick replies to a question that has lapsed would answer nothing.
  const lapsed = !!last?.reply?.ask && !pending;
  const chips = busy || lapsed ? [] : last?.reply?.suggestions?.length ? last.reply.suggestions : !turns.length ? START_CHIPS : [];
  const textOnly = records.filter((r) => r.textOnly && !r.supports.length).length;
  // What has been recorded, and the way to the results, stay next to the message box.
  const results = (records.length > 0 || reminders.length > 0) && <div className={styles.results} aria-label="지금까지의 기록">
    {records.length > 0 && <>
      <Link href={`/vault/cases/${item.id}/timeline`}><CalendarDays size={16} aria-hidden />타임라인 <b>{records.length}</b>개</Link>
      <Link href={`/vault/cases/${item.id}/report`}><FileText size={16} aria-hidden />정리·내보내기</Link>
      {textOnly > 0 && <span data-warn>자료 없는 기록 <b>{textOnly}</b>개</span>}
    </>}
    {reminders.length > 0 && <span className={styles.unfiled}>아직 기록 전 <b>{sentences(reminders)}</b>개
      <button type="button" disabled={!!busy || item.locked} onClick={() => recordAll(reminders)}>모두 기록</button>
      <button type="button" onClick={() => document.getElementById("turn-" + reminders[0].id)?.scrollIntoView({ block: "center", behavior: "smooth" })}>보기</button></span>}
  </div>;

  return <section className={styles.chat} aria-label="대화로 기록">
    <header><MessageCircle size={21} aria-hidden /><h2>대화로 기록</h2><small><Cpu size={13} aria-hidden />자체 AI · 이 기기에서만 실행</small></header>
    {!turns.length && <div className={styles.welcome}>
      <p>있었던 일을 편한 말로 적어 주세요. 자료가 아직 없어도 괜찮아요.</p>
      <ol className={styles.steps} aria-label="기록하는 순서">{STEPS.map(([title, hint], i) => <li key={title}><b>{i + 1}</b><span>{title}<small>{hint}</small></span></li>)}</ol>
    </div>}
    <ol className={styles.thread} aria-live="polite">{turns.map((t, at) => {
      const reply = t.reply;
      const kind = t.reviewedIntent ?? reply?.intent;
      const candidates = reply && !t.attachment && kind !== "질문" ? recordableCandidates(reply.inspection) : [];
      const filed = turnEvents(item, t.id);
      const on = (id: string) => filed.find((e) => e.candidateId === id);
      // The card lists what the assistant offered to file, and any other sentence of the message that was filed.
      const lines = candidates.length ? reply!.inspection.candidates.filter((v) => candidates.some((c) => c.id === v.id) || on(v.id)) : [];
      const left = candidates.filter((v) => !on(v.id));
      const state = !filed.length ? "draft" : left.length ? "partial" : "filed";
      const refused = left.length > 0 && turnedDown(item, t);
      // What was added to the statement before it is filed stands on the card, as it will on the record.
      const told = left.length ? heldDetail(item, t.id) : {};
      const supports = filed.flatMap((e) => eventSupports(item, e)).reduce<SupportView[]>((all, s) => (all.some((v) => v.evidenceId === s.evidenceId) ? all : [...all, s]), []);
      const unlinked = materials.filter((m) => !supports.some((s) => s.evidenceId === m.id));
      const extra = candidates.length ? reply!.inspection.candidates.filter((v) => !candidates.some((c) => c.id === v.id) && !on(v.id)) : [];
      return <li key={t.id} id={"turn-" + t.id}>
        {t.date !== turns[at - 1]?.date && <p className={styles.day}><span>{dayLabel(t.date)}</span></p>}
        <div className={styles.user}><small>나</small>
          {t.attachment ? <p className={styles.file}><Paperclip size={15} aria-hidden />{t.attachment.name}</p> : <p>{t.text}</p>}</div>
        {reply && <div className={styles.assistant}>
          <small className={styles.byline} title={reply.model}><Cpu size={13} aria-hidden />이음 AI · 기기에서 작성</small>
          <p>{reply.answer}</p>
          {!!reply.sources?.length && <p className={styles.sources}><BookOpen size={13} aria-hidden />
            <span>안내 자료 · {reply.sources.map((source) => source.title).join(" / ")}</span><small>일반적인 안내이며 내 사건에 대한 판단이 아니에요.</small></p>}
          {!!reply.links?.length && <p className={styles.links}>{reply.links.map((link) =>
            <Link key={link.view} href={`/vault/cases/${item.id}/${link.view}`}>{link.label}<ArrowRight size={15} aria-hidden /></Link>)}</p>}
          {reply.note && <small>{reply.note}</small>}
          {!!reply.evidenceQuotes?.length && <details><summary>근거 문장 {reply.evidenceQuotes.length}개</summary>
            {reply.evidenceQuotes.map((q, i) => <blockquote key={i}>{q.text}<small>{q.name}</small></blockquote>)}</details>}
          {candidates.length > 0 && <section className={styles.record} data-state={state} aria-label="기록 카드">
            <h3><FileText size={15} aria-hidden />{state === "filed" ? "타임라인에 기록됨" : state === "partial" ? "일부만 기록됨" : "기록할 내용"}
              <span>{state === "draft" ? (refused ? "기록하지 않음" : "아직 기록 전")
                : state === "partial" ? (refused ? `남은 문장 ${left.length}개는 기록하지 않음` : `기록 전 문장 ${left.length}개`) : supports.length ? `자료 ${supports.length}개 연결` : "자료 아직 없음"}</span></h3>
            <ul>{lines.map((v) => {
              const summary = statementSummary(reply.inspection, v);
              const event = on(v.id);
              const held = event ? {} : told;
              const moved = held.datetime && (held.replaces ? calendarDay(v.datetime) === held.replaces : !v.datetime) ? held.datetime : null;
              const when = event ? (event.datetime ? dayLabel(event.datetime) : event.timeText ?? "")
                : moved ? dayLabel(moved) : v.datetime ? v.approximateTimeText || dayLabel(v.datetime) : held.timeText ?? toldWhen(v.quote, t.date) ?? "";
              const where = (event ? event.location : held.location && (candidates.length === 1 || !v.location) ? held.location : v.location) ?? "";
              return <li key={v.id}><b>{summary.title}</b>{summary.tag && <em>{summary.tag}</em>}{state === "partial" && !event && <em data-unfiled>{refused ? "기록하지 않음" : "아직 기록 전"}</em>}
                <span className={styles.facts}>
                  <span data-empty={!when || undefined}><CalendarDays size={13} aria-hidden />{when || "시점 미확인"}</span>
                  <span data-empty={!where || undefined}><MapPin size={13} aria-hidden />{where || "장소 미확인"}</span>
                  {(event || held.basis) && <span data-empty={!(event ?? held).basis || undefined}><Eye size={13} aria-hidden />{(event ?? held).basis ?? "알게 된 경위 미확인"}</span>}
                </span></li>;
            })}</ul>
            {supports.map((s) => <p className={styles.support} data-status={s.status} key={s.evidenceId}>
              <Link2 size={14} aria-hidden /><span>{s.name} · {s.label}{s.notes.length > 0 && <small>{s.notes.join(" · ")}</small>}</span></p>)}
            <div className={styles.cardActions}>
              {left.length > 0 && <Button disabled={!!busy || item.locked} onClick={() => recordNow(t)}><Check size={15} />{state === "partial" ? "나머지 문장 기록" : "타임라인에 기록"}</Button>}
              {filed.length > 0 && <>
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
            {extra.length > 0 && <div className={styles.extra}>
              <p>이 메시지의 다른 문장 {extra.length}개는 위에 넣지 않았어요. 필요하면 골라서 기록하세요.</p>
              {extra.map((v) => <div key={v.id}><blockquote>{v.quote}</blockquote>
                <button type="button" disabled={!!busy || item.locked} onClick={() => recordNow(t, [v.id])}><Check size={15} aria-hidden />이 문장도 기록</button></div>)}
            </div>}
            <details><summary>자세히 보기 · 문장별로 기록</summary>
              <Field label="대화 분류"><select value={kind} disabled={!!busy || item.locked}
                onChange={(ev) => { const label = ev.target.value; void change((c) => { c.conversation!.find((v) => v.id === t.id)!.reviewedIntent = label; }).catch((e) => setError(String(e))); }}>
                {intents.map((k) => <option key={k}>{k}</option>)}</select></Field>
              <small>{"내용 분류 후보 · " + (reply.inspection.uncertain ? "추가 검토 필요" : (reply.inspection.classification[0]?.label ?? "미분류")) + " · " + reply.model}</small>
              {reply.inspection.candidates.map((v) => {
                const saved = filed.some((e) => e.candidateId === v.id);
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
    {results}
    {paused ? <div className={styles.composer} ref={resume}><p role="status">쉬는 중이에요. 지금까지 적은 내용은 이 기기에 저장되어 있어요. 편할 때 이어 가세요.</p>
      <Button variant="outline" onClick={() => setPaused(false)}>이어서 이야기하기</Button></div> : <form className={styles.composer} onSubmit={(e) => { e.preventDefault(); submit(draft); }}>
      {chips.length > 0 && <div className={styles.chips} aria-label="바로 보낼 수 있는 답">{chips.map((text) => text === DATE_CHIP
        ? <span className={styles.dateChip} key={text}>
          <label><CalendarDays size={16} aria-hidden /><span>날짜 고르기</span>
            <input type="date" value={picked} min={FIRST_DAY} max={date} disabled={!!busy || item.locked} aria-invalid={(!!picked && !pickable) || undefined}
              onChange={(e) => setPicked(e.target.value)}
              // Enter in the date field sends the day, not whatever is in the message box.
              onKeyDown={(e) => { if (e.key !== "Enter") return; e.preventDefault(); if (pickable && !busy && !item.locked) submit(pickedDay(picked)); }} /></label>
          <button type="button" disabled={!pickable || !!busy || item.locked} onClick={(e) => { if (meant(e)) submit(pickedDay(picked)); }}>이 날짜였어요</button>
          {!!picked && !pickable && <small role="status">{picked > date ? "기준 날짜보다 뒤의 날짜는 고를 수 없어요." : "1900년 이후의 날짜를 골라 주세요."}</small>}</span>
        : <button type="button" key={text} disabled={!!busy || item.locked} onClick={(e) => { if (meant(e)) (ATTACH_CHIPS.has(text) ? pick(attachTo) : submit(text)); }}>
          {ATTACH_CHIPS.has(text) && <Paperclip size={14} aria-hidden />}{text}</button>)}
        {!turns.length && <button type="button" disabled={!!busy || item.locked} onClick={useExample}><PenLine size={14} aria-hidden />예시 문장으로 시작하기</button>}</div>}
      <Field label="내 메시지"><Textarea ref={input} value={draft} maxLength={1000} required rows={1} disabled={item.locked}
        placeholder="있었던 일을 편하게 적어 주세요. 궁금한 것을 물어봐도 돼요."
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          // On a phone keyboard Enter starts a new line; the send button sends.
          if (window.matchMedia("(pointer: coarse)").matches) return;
          e.preventDefault(); submit(draft);
        }} /></Field>
      <div className={styles.actions}>
        <button type="button" ref={attachButton} className={styles.attach} data-nudge={nudge || undefined} disabled={!!busy || item.locked}
          title={attachTo ? "첨부하면 방금 이야기한 기록에 연결돼요" : "첨부하면 보관함에 저장돼요"} onClick={() => pick(attachTo)}>
          <Paperclip size={16} aria-hidden />자료 첨부</button>
        <button type="button" className={styles.rest} onClick={() => setPaused(true)}><Coffee size={16} aria-hidden />잠시 쉬기</button>
        <Button type="submit" disabled={!!busy || item.locked || !draft.trim()}>보내기 <ArrowUp size={16} /></Button>
      </div>
      <small className={styles.keys}>Enter로 보내고 Shift+Enter로 줄을 바꿔요.</small>
      <small>입력한 내용과 자료는 이 기기 안에서만 분석해요. 어디에도 전송하지 않습니다.</small>
      <details><summary>장면과 기준 날짜 바꾸기</summary>
        {scenes.size > 0 && <Field label="이야기할 장면"><select value={scene} onChange={(e) => setScene(e.target.value)}>
          <option value="">다른 장면 시작</option>{[...scenes].map(([id, label], i) => <option key={id} value={id}>{i + 1}. {label.slice(0, 45)}</option>)}</select></Field>}
        <Field label="‘오늘’·‘어제’를 계산할 기준 날짜"><Input type="date" value={date} required onChange={(e) => setDate(e.target.value)} /></Field></details>
    </form>}
    <p role="status">{busy || notice}</p>{error && <p role="alert">{error}</p>}
    <div ref={end} />
  </section>;
}
