import { createHash, timingSafeEqual } from "node:crypto";
import { put } from "@vercel/blob";
import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";

const MAX_BYTES = 2 * 1024 * 1024;
const BLOB_PATH = "snapshot/latest.json";

function verifySecret(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ") || !secret) return false;
  const provided = authHeader.slice(7).trim();
  if (!provided) return false;
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

function isValidSnapshot(body: unknown): body is Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const d = body as Record<string, unknown>;
  const hasItems = (v: unknown) =>
    Boolean(v && typeof v === "object" && Array.isArray((v as { items?: unknown }).items));
  if (typeof d.generated_at !== "string" || !d.generated_at) return false;
  if (!hasItems(d.open) || !hasItems(d.closing) || !hasItems(d.news)) return false;
  if (!d.meta || typeof d.meta !== "object") return false;
  const meta = d.meta as Record<string, unknown>;
  if (!Array.isArray(meta.categories) || !Array.isArray(meta.sources)) return false;
  if (!d.stats || typeof d.stats !== "object") return false;
  if (!Array.isArray((d.stats as Record<string, unknown>).sources)) return false;
  if (!Array.isArray(d.tags)) return false;
  return true;
}

export async function POST(request: Request) {
  const secret = process.env.REVALIDATE_SECRET ?? "";
  if (!secret) {
    return NextResponse.json({ error: "snapshot secret not configured" }, { status: 503 });
  }
  if (!verifySecret(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BYTES) {
    return NextResponse.json({ error: "payload too large" }, { status: 413 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }
  if (!isValidSnapshot(parsed)) {
    return NextResponse.json({ error: "invalid snapshot payload" }, { status: 422 });
  }

  const blob = await put(BLOB_PATH, raw, {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  revalidateTag("announcements", "max");
  return NextResponse.json({ ok: true, url: blob.url });
}
