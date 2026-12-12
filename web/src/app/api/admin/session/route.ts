import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import {
  ADMIN_COOKIE,
  adminCookieHeader,
  constantTimeEqual,
  getBackendAdminToken,
  getCookieSecret,
  isHttpsRequest,
  signAdminCookie,
  verifyAdminCookie,
} from "@/lib/adminSession";

const FAIL_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
const fails = new Map<string, number[]>();

function clientKey(req: Request): string {
  const xff = req.headers.get("x-forwarded-for") ?? "";
  if (xff.trim()) return xff.split(",").at(-1)!.trim();
  return "local";
}

function isLocked(ip: string): boolean {
  const now = Date.now();
  const list = (fails.get(ip) ?? []).filter((t) => now - t < FAIL_WINDOW_MS);
  if (list.length === 0) fails.delete(ip);
  else fails.set(ip, list);
  return list.length >= MAX_FAILS;
}

function recordFail(ip: string): void {
  const now = Date.now();
  const list = (fails.get(ip) ?? []).filter((t) => now - t < FAIL_WINDOW_MS);
  list.push(now);
  fails.set(ip, list);
  if (fails.size > 2000) {
    const first = fails.keys().next().value;
    if (first !== undefined) fails.delete(first);
  }
}

export async function GET() {
  const secret = getCookieSecret();
  const jar = await cookies();
  const ok = verifyAdminCookie(jar.get(ADMIN_COOKIE)?.value, secret);
  if (!ok) return NextResponse.json({ authenticated: false }, { status: 401 });
  return NextResponse.json({ authenticated: true });
}

export async function POST(req: Request) {
  const ip = clientKey(req);
  if (isLocked(ip)) {
    return NextResponse.json(
      { error: "เดารหัสผิดหลายครั้ง กรุณารอ 15 นาที" },
      { status: 429 },
    );
  }

  let body: { token?: unknown };
  try {
    body = (await req.json()) as { token?: unknown };
  } catch {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  const provided = typeof body.token === "string" ? body.token.trim() : "";
  if (!provided) {
    return NextResponse.json({ error: "รหัสไม่ถูกต้อง" }, { status: 401 });
  }

  const backendToken = getBackendAdminToken();
  if (backendToken) {
    if (!constantTimeEqual(provided, backendToken)) {
      recordFail(ip);
      return NextResponse.json({ error: "รหัสไม่ถูกต้อง" }, { status: 401 });
    }
  } else {
    const check = await fetch(`${API_URL}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${provided}` },
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!check) {
      return NextResponse.json(
        { error: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง" },
        { status: 502 },
      );
    }
    if (check.status === 429) {
      return NextResponse.json(
        { error: "เดารหัสผิดหลายครั้ง กรุณารอ 15 นาที" },
        { status: 429 },
      );
    }
    if (!check.ok) {
      recordFail(ip);
      return NextResponse.json({ error: "รหัสไม่ถูกต้อง" }, { status: 401 });
    }
    return NextResponse.json(
      { error: "ยังไม่ได้ตั้งค่า ADMIN_TOKEN ฝั่งเว็บ" },
      { status: 503 },
    );
  }

  const secret = getCookieSecret();
  if (!secret) {
    return NextResponse.json(
      { error: "ยังไม่ได้ตั้งค่า ADMIN_TOKEN ฝั่งเว็บ" },
      { status: 503 },
    );
  }
  fails.delete(ip);
  const res = NextResponse.json({ ok: true });
  res.headers.set(
    "Set-Cookie",
    adminCookieHeader(signAdminCookie(secret), 8 * 60 * 60, isHttpsRequest(req)),
  );
  return res;
}

export async function DELETE(req: Request) {
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", adminCookieHeader("", 0, isHttpsRequest(req)));
  return res;
}
