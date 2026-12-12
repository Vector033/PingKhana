import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { API_URL } from "@/lib/api";
import {
  ADMIN_COOKIE,
  getBackendAdminToken,
  getCookieSecret,
  verifyAdminCookie,
} from "@/lib/adminSession";

function allowedPath(parts: string[]): string | null {
  if (parts.length === 1 && (parts[0] === "overview" || parts[0] === "sources" || parts[0] === "moderation")) {
    return parts[0];
  }
  if (
    parts.length === 3 &&
    (parts[0] === "sources" || parts[0] === "moderation") &&
    /^[a-zA-Z0-9._-]+$/.test(parts[1]) &&
    (parts[2] === "approve" || parts[2] === "reject")
  ) {
    return `${parts[0]}/${encodeURIComponent(parts[1])}/${parts[2]}`;
  }
  return null;
}

async function proxy(req: Request, pathParts: string[]) {
  const jar = await cookies();
  if (!verifyAdminCookie(jar.get(ADMIN_COOKIE)?.value, getCookieSecret())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const backendToken = getBackendAdminToken();
  if (!backendToken) {
    return NextResponse.json({ error: "admin token not configured" }, { status: 503 });
  }
  const sub = allowedPath(pathParts);
  if (!sub) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const upstreamUrl = `${API_URL}/api/admin/${sub}${url.search}`;
  const init: RequestInit = {
    method: req.method,
    headers: {
      Authorization: `Bearer ${backendToken}`,
      ...(req.method !== "GET" ? { "Content-Type": "application/json" } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  };
  if (req.method !== "GET") {
    init.body = await req.text();
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, init);
  } catch {
    return NextResponse.json({ error: "upstream unavailable" }, { status: 502 });
  }
  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
    },
  });
}

export async function GET(req: Request, ctx: RouteContext<"/api/admin/[...path]">) {
  const { path } = await ctx.params;
  return proxy(req, path);
}

export async function POST(req: Request, ctx: RouteContext<"/api/admin/[...path]">) {
  const { path } = await ctx.params;
  return proxy(req, path);
}
