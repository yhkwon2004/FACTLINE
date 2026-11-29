import { NextResponse, type NextRequest } from "next/server";
import { redirectToPath, SESSION_COOKIE } from "../../_utils";

export async function POST(request: NextRequest) {
  const response = request.headers.get("accept")?.includes("application/json")
    ? NextResponse.json({ok: true}, {headers: {"cache-control": "no-store"}})
    : redirectToPath(request, "/login");
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
