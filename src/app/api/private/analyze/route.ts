import { NextResponse, type NextRequest } from "next/server";
import { runPrivateTask } from "../../../../infrastructure/ai/engine-service";
import { jsonError } from "../../_utils";
import { parsePrivateRequest } from "../_request";

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const { input, userId, clientAddress } = await parsePrivateRequest(request);
    const result = await runPrivateTask(input, { userId, clientAddress, signal: request.signal });
    return NextResponse.json({ result }, { headers: { "cache-control": "no-store, private" } });
  } catch (error) {
    return jsonError(error);
  }
}
