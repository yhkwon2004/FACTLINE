import type { NextRequest } from "next/server";
import { encodeEvent } from "../../../../domain/ai/sse";
import { runPrivateTask } from "../../../../infrastructure/ai/engine-service";
import { jsonError } from "../../_utils";
import { parsePrivateRequest } from "../../private/_request";

export const maxDuration = 300;

/**
 * Streams a reply as server-sent events:
 *   meta   { engine, model }   which engine is answering
 *   delta  { text }            a piece of the draft as it is written
 *   result { ... }             the final, verified result (replaces the draft)
 *   error  { message }
 * The draft shown while streaming is provisional; only `result` has passed the
 * grounding check.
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
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (event: string, data: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(encodeEvent(event, data)));
        } catch {
          open = false;
        }
      };
      try {
        const result = await runPrivateTask(input, {
          userId,
          clientAddress,
          signal: abort.signal,
          onMeta: (meta) => send("meta", meta),
          onDelta: (text) => send("delta", { text }),
        });
        send("result", result);
      } catch (error) {
        if (!abort.signal.aborted)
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
      abort.abort();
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
