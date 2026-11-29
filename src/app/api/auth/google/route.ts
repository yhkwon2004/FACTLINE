import { NextResponse, type NextRequest } from "next/server";
import { AuthNavigationPolicy } from "../../../../application/services/AuthNavigationPolicy";
import { GoogleLinkPasswordRequiredError, GoogleSignupRequiredError } from "../../../../application/services/AuthService";
import { createContainer } from "../../../../infrastructure/di/container";
import { googleChallengeCookie, googleChallengePath, verifyGoogleIdentity } from "../../../../infrastructure/security/GoogleIdentity";
import { currentSession, jsonError, parseRequestBody, requireSession, setSessionCookie } from "../../_utils";

export async function POST(request: NextRequest) {
  try {
    const body = await parseRequestBody(request);
    const name = googleChallengeCookie(body.nonce);
    const legacy = request.cookies.get("eumlog_google_nonce")?.value === body.nonce;
    if (!name || (request.cookies.get(name)?.value !== "1" && !legacy))
      return NextResponse.json({ code: "CHALLENGE_EXPIRED", error: "인증 시간이 지났어요. Google 로그인을 다시 시작해 주세요." }, { status: 401 });

    let identity;
    try {
      identity = await verifyGoogleIdentity(String(body.credential ?? ""), body.nonce, process.env.GOOGLE_CLIENT_ID?.trim() ?? "");
    } catch {
      return NextResponse.json({ code: "CREDENTIAL_INVALID", error: "Google 인증을 확인하지 못했어요. 계정을 다시 선택해 주세요." }, { status: 401 });
    }
    let link;
    if (body.link === true || body.confirmLink === true) {
      const session = body.link === true ? await requireSession() : await currentSession();
      link = {
        userId: session?.isGuest ? undefined : session?.userId,
        password: typeof body.password === "string" ? body.password : "",
      };
    }
    const result = await createContainer().authService.googleLogin(identity, link, body.mode === "register" ? "register" : "login");
    const next = new AuthNavigationPolicy().normalizeReturnPath(body.next);
    const response = NextResponse.json({ user: result.user, next });
    setSessionCookie(response, result.token);
    response.cookies.set(legacy ? "eumlog_google_nonce" : name, "", { path: googleChallengePath, maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof GoogleLinkPasswordRequiredError)
      return NextResponse.json({ code: "LINK_PASSWORD_REQUIRED", error: error.message }, { status: 409 });
    if (error instanceof GoogleSignupRequiredError)
      return NextResponse.json({ code: "SIGNUP_REQUIRED", error: error.message }, { status: 409 });
    return jsonError(error, 401);
  }
}
