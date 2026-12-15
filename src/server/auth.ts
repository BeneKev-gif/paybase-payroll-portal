/** Sign-in sessions: a signed (HS256) cookie that lasts 8 hours. */
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

export { hashPassword, verifyPassword } from "./password";

export interface SessionUser { id: string; name: string; email: string; role: "staff" | "client"; clientId: string | null }

const COOKIE = "pb_session";
const key = (env: CloudflareEnv) => new TextEncoder().encode(env.SESSION_SECRET);

export async function startSession(env: CloudflareEnv, user: SessionUser, secure: boolean) {
  const token = await new SignJWT({ ...user }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("8h").sign(key(env));
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 8 * 3600 });
}

export async function endSession() {
  (await cookies()).delete({ name: COOKIE, path: "/" });
}

export async function readSession(env: CloudflareEnv): Promise<{ user: SessionUser } | { error: string }> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return { error: "Not signed in" };
  try {
    const { payload } = await jwtVerify(token, key(env));
    return { user: payload as unknown as SessionUser };
  } catch {
    return { error: "Session expired" };
  }
}

/** Client users may only touch their own client. Staff may touch any client. */
export function canAccessClient(user: SessionUser, clientId: string) {
  return user.role === "staff" || user.clientId === clientId;
}
