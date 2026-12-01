import { NextResponse } from "next/server";
import { engineStatus } from "../../../../infrastructure/ai/engine-service";
import { localAI } from "../../../../infrastructure/ai/local-worker";
import { jsonError, requireSession } from "../../_utils";

/**
 * Which engines can answer right now. The built-in engine always can; the
 * optional PC analyser's training details are included only when it responds.
 */
export async function GET(request: Request) {
  try {
    await requireSession({ allowGuest: true });
    const status = await engineStatus();
    let worker: unknown = null;
    if (status.engines.worker.available && new URL(request.url).searchParams.get("detail") === "1") {
      try {
        worker = await Promise.race([
          localAI("status"),
          new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000)),
        ]);
      } catch {
        status.engines.worker.available = false;
      }
    }
    return NextResponse.json({ ...status, worker }, { headers: { "cache-control": "no-store, private" } });
  } catch (error) {
    return jsonError(error);
  }
}
