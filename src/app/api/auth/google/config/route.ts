import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { googleChallengeCookie, googleChallengePath, googleChallengePrefix } from "../../../../../infrastructure/security/GoogleIdentity";

export async function GET(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const headers = { "cache-control": "private, no-store" };
  if (!clientId) return NextResponse.json({ configured: false }, { headers });

  const nonce = randomBytes(32).toString("base64url");
  const response = NextResponse.json({ configured: true, clientId, nonce }, { headers });
  const options = {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path: googleChallengePath,
  };
  // Each tab owns its challenge. Limit abandoned requests in this ten-minute window.
  const previous = request.cookies.getAll().filter(cookie => cookie.name.startsWith(googleChallengePrefix));
  for (const cookie of previous.slice(0, -7)) response.cookies.set(cookie.name, "", { ...options, maxAge: 0 });
  response.cookies.set(googleChallengeCookie(nonce)!, "1", { ...options, maxAge: 600 });
  return response;
}
