import { NextResponse, type NextRequest } from "next/server";
import { AuthNavigationPolicy } from "../../../../application/services/AuthNavigationPolicy";
import { localPrivacy } from "../../../../infrastructure/security/AccountPrivacy";
import { JwtSessionService } from "../../../../infrastructure/security/JwtSessionService";
import { currentSession, jsonError, parseRequestBody, redirectToPath, setSessionCookie } from "../../_utils";

const returnCookie = "eumlog_guest_return";

export async function POST(request: NextRequest) {
  try {
    if (!localPrivacy())
      return NextResponse.json({error: "게스트는 기기 보관 모드에서 이용할 수 있어요."}, {status: 403});
    const body = await parseRequestBody(request);
    const active = await currentSession();
    const requested = new AuthNavigationPolicy().normalizeReturnPath(body?.next);
    const {pathname, search, hash} = new URL(requested, request.url);
    const guest = active && !active.isGuest ? null : await new JwtSessionService().guestSession(
      active?.userId, request.cookies.get(returnCookie)?.value,
    );
    const next = !guest ? requested : pathname === "/vault" || pathname.startsWith("/vault/")
      ? pathname + search + hash : "/vault";
    const user = {id: guest?.id ?? active!.userId, isGuest: Boolean(guest)};
    const response = request.headers.get("accept")?.includes("application/json")
      ? NextResponse.json({user, next}) : redirectToPath(request, next);
    response.headers.set("cache-control", "no-store");
    if (guest) {
      setSessionCookie(response, guest.token);
      response.cookies.set(returnCookie, guest.returnToken, {
        httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
        path: "/api/auth/guest", maxAge: 365 * 24 * 60 * 60,
      });
    }
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
