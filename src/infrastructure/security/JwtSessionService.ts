import { jwtVerify, SignJWT } from "jose";

const encoder = new TextEncoder();
const guestAudience = "eumlog-guest-return";
export const isGuestId = (id: string) => /^guest:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);

export interface SessionPayload {
  userId: string;
  email: string;
}

export class JwtSessionService {
  private secret() {
    const value=process.env.JWT_SECRET;
    if(process.env.NODE_ENV==="production" && (!value || value.length<32)) throw new Error("JWT_SECRET 설정이 필요합니다.");
    return encoder.encode(value ?? "factline-development-secret-change-me");
  }

  async sign(payload: SessionPayload) {
    return new SignJWT({ email: payload.email })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(payload.userId)
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(this.secret());
  }

  async verify(token: string): Promise<SessionPayload | null> {
    try {
      const {payload} = await jwtVerify(token, this.secret(), {
        algorithms: ["HS256"], requiredClaims: ["sub", "exp"],
      });
      // A device return cookie only identifies a guest at the dedicated entry point.
      if (payload.aud !== undefined || !payload.sub || typeof payload.email !== "string") return null;
      return {
        userId: payload.sub,
        email: payload.email,
      };
    } catch {
      return null;
    }
  }

  async guestSession(activeId?: string, returnCookie?: string) {
    let id = activeId && isGuestId(activeId) ? activeId : undefined;
    if (!id && returnCookie) {
      try {
        const {payload} = await jwtVerify(returnCookie, this.secret(), {
          audience: guestAudience, algorithms: ["HS256"], requiredClaims: ["sub", "exp"],
        });
        if (payload.sub && isGuestId(payload.sub)) id = payload.sub;
      } catch {
        // An expired or invalid return cookie has no claim on the old vault.
      }
    }
    id ??= "guest:" + crypto.randomUUID();
    const token = await this.sign({userId: id, email: ""});
    const returnToken = await new SignJWT({}).setProtectedHeader({alg: "HS256"})
      .setAudience(guestAudience).setSubject(id).setIssuedAt().setExpirationTime("365d").sign(this.secret());
    return {id, token, returnToken};
  }
}

