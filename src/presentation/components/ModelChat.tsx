"use client";

import { useRef, useState } from "react";
import { ArrowUp, BookOpen, Calculator, Cpu, RotateCcw, Server } from "lucide-react";
import type { ChatReply } from "../../domain/ai/llm/chat";
import { Button, Card, Textarea } from "./UI";

type Where = "device" | "server";
type Said = Pick<ChatReply, "text" | "mode" | "fixed" | "sources" | "tool" | "model" | "milliseconds" | "tokens">;
type Turn = { id: number; user: string; reply?: Said; where: Where; error?: string };

const EXAMPLES = [
  "안녕하세요",
  "월급을 못 받았는데 어떻게 해야 해요?",
  "내용증명이 뭐예요?",
  "오늘부터 90일 뒤는 언제예요?",
  "너는 어떤 AI야?",
  "양자역학 설명해 줘",
];
const HOW: Record<Said["mode"], string> = { grounded: "지식 문단을 골라 인용", free: "한 토큰씩 자유 생성", fixed: "정해 둔 문장" };

/**
 * Talk to the in-house conversation model directly, outside any case.
 * By default the model runs in this browser; a signed-in user can also send the
 * message to this app's server, which runs the same weights.
 */
export function ModelChat({ allowServer = false }: { allowServer?: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<Where>("device");
  const counter = useRef(0);

  async function ask(text: string) {
    const message = text.trim().slice(0, 500);
    if (!message || busy) return;
    const id = ++counter.current;
    // The model decides which of these turns it reads: the one where a name was told, or the answer a follow-up continues.
    const history = turns.flatMap((turn) => (turn.reply ? [{ user: turn.user, reply: turn.reply.text }] : [])).slice(-12);
    const referenceDate = new Date().toLocaleDateString("sv-SE");
    setTurns((all) => [...all, { id, user: message, where }]);
    setDraft("");
    setBusy(true);
    try {
      let reply: Said;
      if (where === "server") {
        const response = await fetch("/api/ai/llm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ message, history, referenceDate }),
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error ?? "서버에서 답을 만들지 못했어요.");
        reply = body as Said;
      } else {
        const { chat } = await import("../../domain/ai/llm/chat");
        reply = await chat({ message, history, referenceDate });
      }
      setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, reply } : turn)));
    } catch (error) {
      const text = error instanceof Error ? error.message : "답을 만들지 못했어요.";
      setTurns((all) => all.map((turn) => (turn.id === id ? { ...turn, error: text } : turn)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">TRY IT</p>
          <h2 className="mt-2" id="model-chat">대화 모델과 직접 이야기해 보기</h2>
        </div>
        {allowServer && (
          <div className="flex gap-1 rounded-full bg-stone-100 p-1 text-xs font-semibold" role="group" aria-label="모델을 실행할 곳">
            {(["device", "server"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={where === option}
                onClick={() => setWhere(option)}
                className={"flex items-center gap-1 rounded-full px-3 py-2 " + (where === option ? "bg-white text-blue-900 shadow-sm" : "text-slate-600")}
              >
                {option === "device" ? <Cpu size={13} aria-hidden /> : <Server size={13} aria-hidden />}
                {option === "device" ? "이 기기에서" : "서버에서"}
              </button>
            ))}
          </div>
        )}
      </div>
      <p className="mt-4 text-sm leading-7">
        이 저장소에서 처음부터 만들고 학습시킨 언어 모델입니다. 인사와 감정, 증거를 모으는 방법, 도움받을 곳과 절차, 앱 사용법,
        날짜·금액 계산에 답합니다. 모든 주제를 아는 범용 AI는 아니어서, 모르는 것은 모른다고 답하도록 학습했습니다.
      </p>
      <p className="mt-2 text-xs leading-6 text-slate-600">
        {where === "device"
          ? "입력한 내용은 이 브라우저 안에서만 처리하고 어디에도 보내지 않습니다. 첫 답은 모델(약 4.6MB)을 읽느라 조금 걸릴 수 있어요."
          : "입력한 내용을 이 앱의 서버로 보내 같은 모델로 답을 만듭니다. 서버는 내용을 저장하거나 기록하지 않으며, 외부 AI 서비스로 전달하지 않습니다."}
      </p>

      <ol className="mt-5 space-y-4" aria-live="polite">
        {turns.map((turn) => (
          <li key={turn.id} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-blue-50 px-4 py-3 text-sm leading-7">{turn.user}</p>
            {turn.reply && (
              <div className="w-fit max-w-[92%] rounded-2xl bg-stone-50 px-4 py-3">
                <p className="whitespace-pre-wrap text-sm leading-7">{turn.reply.text}</p>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    {turn.reply.tool ? <Calculator size={12} aria-hidden /> : turn.reply.sources.length ? <BookOpen size={12} aria-hidden /> : <Cpu size={12} aria-hidden />}
                    {turn.reply.tool ? "계산한 답을 인용" : HOW[turn.reply.mode]}
                  </span>
                  {turn.reply.sources.length > 0 && <span>안내 자료 · {turn.reply.sources.map((source) => source.title).join(" / ")}</span>}
                  <span>{turn.where === "device" ? "기기" : "서버"} · {turn.reply.milliseconds.toLocaleString()}ms · 토큰 {turn.reply.tokens.prompt}+{turn.reply.tokens.reply}</span>
                </p>
              </div>
            )}
            {turn.error && <p role="alert" className="text-sm text-red-700">{turn.error}</p>}
          </li>
        ))}
        {busy && <li className="text-sm text-slate-500" role="status">답을 쓰고 있어요…</li>}
      </ol>

      <div className="mt-4 flex flex-wrap gap-2" aria-label="예시 질문">
        {EXAMPLES.map((example) => (
          <button key={example} type="button" disabled={busy} onClick={() => void ask(example)} className="rounded-full border border-stone-200 px-3 py-2 text-xs text-slate-700 hover:bg-stone-50 disabled:opacity-50">
            {example}
          </button>
        ))}
      </div>
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(draft);
        }}
      >
        <label className="text-sm font-semibold" htmlFor="model-chat-input">모델에게 보낼 말</label>
        <Textarea
          id="model-chat-input"
          value={draft}
          rows={2}
          maxLength={500}
          disabled={busy}
          placeholder="궁금한 것을 물어보세요. Enter로 보내고 Shift+Enter로 줄을 바꿔요."
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void ask(draft);
            }
          }}
        />
        <div className="flex flex-wrap justify-end gap-2">
          {turns.length > 0 && (
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setTurns([])}>
              <RotateCcw size={15} />새 대화
            </Button>
          )}
          <Button type="submit" disabled={busy || !draft.trim()}>
            보내기 <ArrowUp size={16} />
          </Button>
        </div>
      </form>
    </Card>
  );
}
