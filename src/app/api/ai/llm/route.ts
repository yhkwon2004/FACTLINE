import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { residualIdentifiers } from "../../../../domain/services/PrivateData";
import { BusyError, runConversation } from "../../../../infrastructure/ai/engine-service";
import { jsonError, parseRequestBody, requireSession } from "../../_utils";

export const maxDuration = 30;

const turn = z.object({ user: z.string().trim().min(1).max(500), reply: z.string().trim().min(1).max(1500) }).strict();
const schema = z
  .object({
    message: z.string().trim().min(1).max(500),
    history: z.array(turn).max(12).optional(),
    referenceDate: z.iso.date().optional(),
  })
  .strict();

/**
 * Free conversation with the in-house language model, run on this server.
 *
 * The app's own chat runs the same model in the browser and sends nothing
 * here. This endpoint serves clients that cannot run it. It needs a session,
 * refuses text that still carries a phone number, an e-mail address or a
 * similar identifier, is rate limited, and neither stores nor logs what it is
 * sent.
 */
export async function POST(request: NextRequest) {
  try {
    const session = await requireSession({ allowGuest: true });
    const input = schema.parse(await parseRequestBody(request));
    const sent = [input.message, ...(input.history ?? []).flatMap((entry) => [entry.user, entry.reply])].join("\n");
    if (residualIdentifiers(sent).length) throw Error("연락처 같은 식별 정보는 서버로 보내지 않아요. 지우고 다시 보내 주세요.");
    const reply = await runConversation(input, {
      userId: session.userId,
      clientAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    });
    return NextResponse.json(reply, { headers: { "cache-control": "no-store, private" } });
  } catch (error) {
    if (error instanceof BusyError) return jsonError(error, 429);
    if (error instanceof z.ZodError) return jsonError(new Error("메시지 형식을 확인해 주세요."));
    return jsonError(error);
  }
}
