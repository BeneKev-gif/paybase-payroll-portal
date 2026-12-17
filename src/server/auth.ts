/** Sign-in sessions: a signed (HS256) cookie that lasts 8 hours. */
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";

export { hashPassword, verifyPassword } from "./password";

export interface SessionUser {
  id: string; name: string; email: string; role: "staff" | "client";
  /** For a client login: the payroll they are looking at now. Access is to this one payroll only. */
  clientId: string | null;
  /** For a client login whose employer has several payrolls: all of them, to switch between. */
  payrolls?: { id: string; name: string }[];
}

const COOKIE = "pb_session";
const key = (secret: string) => new TextEncoder().encode(secret);

export async function startSession(secret: string, user: SessionUser, secure: boolean) {
  const token = await new SignJWT({ ...user }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("8h").sign(key(secret));
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 8 * 3600 });
}

export async function endSession() {
  (await cookies()).delete({ name: COOKIE, path: "/" });
}

export async function readSession(secret: string): Promise<{ user: SessionUser } | { error: string }> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return { error: "Not signed in" };
  try {
    const { payload } = await jwtVerify(token, key(secret));
    return { user: payload as unknown as SessionUser };
  } catch {
    return { error: "Session expired" };
  }
}

/** Client users may only touch their own client. Staff may touch any client. */
export function canAccessClient(user: SessionUser, clientId: string) {
  return user.role === "staff" || user.clientId === clientId;
}
