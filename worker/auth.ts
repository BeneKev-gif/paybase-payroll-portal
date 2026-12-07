import { SignJWT, jwtVerify } from "jose";
import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv } from "./types";

const ITER = 100_000;
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64(salt)}$${b64(await derive(password, salt, ITER))}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [, iter, salt, hash] = stored.split("$");
  const got = new Uint8Array(await derive(password, unb64(salt), Number(iter)));
  const want = unb64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

export interface SessionUser { id: string; name: string; email: string; role: "staff" | "client"; clientId: string | null }

const secret = (c: Context<AppEnv>) => new TextEncoder().encode(c.env.SESSION_SECRET);
const COOKIE = "pb_session";

export async function startSession(c: Context<AppEnv>, user: SessionUser) {
  const token = await new SignJWT({ ...user }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("8h").sign(secret(c));
  setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", path: "/", maxAge: 8 * 3600 });
}

export const endSession = (c: Context<AppEnv>) => deleteCookie(c, COOKIE, { path: "/" });

export async function requireUser(c: Context<AppEnv>, next: Next) {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "Not signed in" }, 401);
  try {
    const { payload } = await jwtVerify(token, secret(c));
    c.set("user", payload as unknown as SessionUser);
  } catch {
    return c.json({ error: "Session expired" }, 401);
  }
  await next();
}

export function requireStaff(c: Context<AppEnv>, next: Next) {
  if (c.get("user").role !== "staff") return c.json({ error: "Bureau staff only" }, 403);
  return next();
}

/** Client users may only touch their own client. Staff may touch any client. */
export function canAccessClient(user: SessionUser, clientId: string) {
  return user.role === "staff" || user.clientId === clientId;
}
