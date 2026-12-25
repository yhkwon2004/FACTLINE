"use client";
import { useState } from "react";
import { Cpu, Send } from "lucide-react";
import { relationLabel, relationPeople, TOLD_AS } from "../../domain/ai/labels";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { vectorsFor } from "../../infrastructure/ai/understanding-model";
import { UnderstandingSwitch } from "./UnderstandingSwitch";
import type { Inspection } from "../../infrastructure/ai/local-worker";
import { Button, Textarea } from "./UI";

const SAMPLE =
  "지난주 화요일 회의실에서 김 팀장이 저에게 소리를 지르며 서류를 던졌습니다. 박서준 대리가 옆에서 그 장면을 봤습니다. 팀장님은 그런 적 없다고 말했습니다.";

/**
 * Lets a visitor run the in-house engine on their own sentences. The text is
 * analysed in this browser tab and is never sent or stored.
 */
export function LiveAnalysis() {
  const [text, setText] = useState(SAMPLE);
  const [question, setQuestion] = useState("상담 전에 더 확인할 부분이 있을까요?");
  const [analysis, setAnalysis] = useState<Inspection | null>(null);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const today = new Date().toLocaleDateString("sv-SE");

  async function run() {
    setBusy(true);
    setError("");
    try {
      const engine = await deviceEngine();
      // Pasted text may spell Hangul as separate letters; it is read, and shown, composed.
      const source = text.normalize("NFC");
      if (source !== text) setText(source);
      const started = performance.now();
      const result = engine.inspectText(source, { referenceDate: today, vectors: await vectorsFor([source]) });
      setElapsed(Math.max(1, Math.round(performance.now() - started)));
      setAnalysis(result);
      const reply = engine.isLegalQuestion(question)
        ? (await engine.legalAnswer(question, source)).answer
        : engine.answerQuestion(question, [{ id: "live", name: "입력한 글", text: source, date: today, analysis: result }], { referenceDate: today }).answer;
      setAnswer(reply);
    } catch (e) {
      setError(e instanceof Error ? e.message : "분석하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="demo-audio" id="live">
      <summary>
        <Cpu size={17} aria-hidden="true" />내 문장으로 직접 분석해 보기
      </summary>
      <p className="muted mt-3 text-sm leading-7">
        아래 글은 이 브라우저 안에서만 분석해요. 서버로 보내거나 저장하지 않습니다. 실제 이름 대신 가상의 이름을
        써 보세요.
      </p>
      <div className="mt-4"><UnderstandingSwitch /></div>
      <form
        className="mt-4 grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <Textarea aria-label="분석할 글" value={text} maxLength={4000} rows={4} onChange={(e) => setText(e.target.value)} />
        <input
          aria-label="글에 대해 물어볼 질문"
          className="h-11 w-full rounded-lg border border-stone-300 bg-white px-3 text-sm"
          value={question}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button disabled={busy || !text.trim()} className="justify-self-start">
          <Send size={16} />
          {busy ? "분석 중…" : "기기에서 분석"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {analysis && (
        <div className="mt-5 grid gap-4 text-sm" aria-live="polite">
          <p className="muted">
            문장 {analysis.candidates.length}개 · 관계 {analysis.relations?.length ?? 0}개 · {elapsed}ms · {analysis.model}
          </p>
          <p className="rounded-2xl bg-stone-50 p-4 leading-7">
            <span className="text-xs text-slate-600">내용 분류 후보 · 상대 점수</span>
            <br />
            {analysis.classification.slice(0, 3).map((c) => `${c.label} ${Math.round(c.score * 100)}%`).join(" · ")}
            {analysis.uncertain ? " · 추가 검토 필요" : ""}
          </p>
          <ol className="grid gap-3">
            {analysis.candidates.map((c) => {
              const relations = analysis.relations?.filter((r) => r.candidateId === c.id) ?? [];
              return (
                <li key={c.id} className="rounded-2xl bg-stone-50 p-4 leading-7">
                  <p>{c.quote}</p>
                  <p className="mt-1 text-xs text-slate-600">
                    {c.datetime
                      ? new Date(c.datetime).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: /T00:00/.test(c.datetime) ? undefined : "short" }) +
                        (c.isApproximateTime && !/T00:00/.test(c.datetime) ? " · 대략" : "")
                      : "시점 미확인"}
                    {c.location ? " · " + c.location : ""}
                    {relations.length ? "" : " · 인물 관계 미확인"}
                  </p>
                  {relations.map((r) => (
                    <p key={r.id} className="mt-1 text-xs text-slate-600">
                      {`${TOLD_AS[r.polarity]} · ${relationPeople(r)} · ${relationLabel(r)}${r.amount ? " · " + r.amount : ""} · ${r.typeLabel}`}
                    </p>
                  ))}
                </li>
              );
            })}
          </ol>
          {answer && <p className="whitespace-pre-wrap rounded-2xl bg-blue-50 p-4 leading-7">{answer}</p>}
          <p className="muted text-xs">
            자동 분석은 틀릴 수 있어요. 원문과 대조해 확인한 문장만 타임라인에 넣는 것이 이음로그의 방식입니다.
          </p>
        </div>
      )}
    </details>
  );
}
