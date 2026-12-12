import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "pk_admin";
const SESSION_SECONDS = 8 * 60 * 60;

export function getBackendAdminToken(): string {
  return (
    process.env.ADMIN_TOKEN ||
    (process.env.NODE_ENV !== "production" ? (process.env.JOBS_TOKEN ?? "") : "")
  );
}

export function getCookieSecret(): string {
  return (
    process.env.ADMIN_COOKIE_SECRET ||
    getBackendAdminToken() ||
    process.env.REVALIDATE_SECRET ||
    ""
  );
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function signAdminCookie(secret: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const payload = Buffer.from(JSON.stringify({ exp: nowSec + SESSION_SECONDS })).toString(
    "base64url",
  );
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdminCookie(
  value: string | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!value || !secret) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const payload = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!constantTimeEqual(sig, expected)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      exp?: number;
    };
    return typeof parsed.exp === "number" && parsed.exp > nowSec;
  } catch {
    return false;
  }
}

export function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return new URL(req.url).protocol === "https:";
}

export function adminCookieHeader(value: string, maxAge: number, https: boolean): string {
  return `${ADMIN_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${https ? "; Secure" : ""}`;
}
