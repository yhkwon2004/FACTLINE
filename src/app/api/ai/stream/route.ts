import type { NextRequest } from "next/server";
import { encodeEvent } from "../../../../domain/ai/sse";
import { runPrivateTask } from "../../../../infrastructure/ai/engine-service";
import { jsonError } from "../../_utils";
import { parsePrivateRequest } from "../../private/_request";

export const maxDuration = 300;

/**
 * Answers a question or a conversation turn as server-sent events, so the
 * browser can show which engine is working while a slow analyser runs:
 *   meta   { engine, model }   which engine is answering (may be sent again on fallback)
 *   result { ... }             the final, verified result
 *   error  { message }
 */
export async function POST(request: NextRequest) {
  let parsed: Awaited<ReturnType<typeof parsePrivateRequest>>;
  try {
    parsed = await parsePrivateRequest(request);
    if (parsed.input.task !== "chat" && parsed.input.task !== "interview") throw Error("스트리밍은 대화와 질문에만 사용할 수 있습니다.");
  } catch (error) {
    return jsonError(error);
  }
  const { input, userId, clientAddress } = parsed;
  const encoder = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(encodeEvent(event, data)));
        } catch {
          open = false;
        }
      };
      try {
        send("result", await runPrivateTask(input, { userId, clientAddress, onMeta: (meta) => send("meta", meta) }));
      } catch (error) {
        send("error", { message: error instanceof Error ? error.message : "답변을 만들지 못했습니다." });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          /* The client already went away. */
        }
      }
    },
    cancel() {
      open = false;
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform, private",
      "x-accel-buffering": "no",
    },
  });
}
