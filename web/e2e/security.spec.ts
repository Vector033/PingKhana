import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { icsFor, safeHttpUrl } from "../src/lib/share";
import type { Announcement } from "../src/lib/api";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("failed to get port"));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function startAdminBffServer(adminToken: string) {
  const apiServer = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${adminToken}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "unauthorized" }));
      return;
    }
    if (req.url === "/api/admin/overview") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          pending_sources: 0,
          announcements: 5,
          extraction: { gemini: 5 },
          users: 2,
          reminders_set: 1,
          pushes_this_month: 0,
          push_monthly_limit: 300,
          last_run: { ok: true },
        }),
      );
      return;
    }
    if (req.url === "/api/admin/sources") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([]));
      return;
    }
    if (req.url?.startsWith("/api/admin/moderation")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify([]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => apiServer.listen(0, "127.0.0.1", resolve));
  const apiAddr = apiServer.address() as net.AddressInfo;
  const mockUrl = `http://127.0.0.1:${apiAddr.port}`;

  const nextPort = await freePort();
  const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
  const child: ChildProcess = spawn(
    process.execPath,
    [nextBin, "start", "-p", String(nextPort), "-H", "127.0.0.1"],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        API_URL: mockUrl,
        NEXT_PUBLIC_API_URL: mockUrl,
        ADMIN_TOKEN: adminToken,
      },
      stdio: "ignore",
    },
  );

  const baseUrl = `http://127.0.0.1:${nextPort}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/admin/session`);
      if (r.status === 401) break;
    } catch {
      // wait for Next server startup
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  return {
    baseUrl,
    async close() {
      child.kill();
      await new Promise<void>((resolve) => apiServer.close(() => resolve()));
    },
  };
}

test("security headers are present on web pages", async ({ request }) => {
  const res = await request.get("/");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  expect(res.headers()["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(res.headers()["permissions-policy"]).toContain("camera=()");
  expect(res.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
});

test("safeHttpUrl and icsFor sanitize dangerous schemes and CRLF", () => {
  expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
  expect(safeHttpUrl("data:text/html,hi")).toBeNull();
  expect(safeHttpUrl("https://www.cmu.ac.th/news?a=1")).toBe("https://www.cmu.ac.th/news?a=1");

  const sample: Announcement = {
    id: 1,
    source_id: "s",
    source_name: "S",
    url: "https://example.ac.th/post\r\nX-EVIL:1",
    title: "Test",
    category: "scholarship",
    category_th: "ทุน",
    summary_th: null,
    deadline: "2026-12-20",
    deadline_text: null,
    eligible_years: null,
    eligible_majors: null,
    min_gpax: null,
    published_on: null,
    first_seen_at: "2026-12-01T00:00:00Z",
  };
  const ics = icsFor(sample);
  expect(ics).not.toContain("\r\nX-EVIL:1");
  expect(ics).toContain("URL:https://example.ac.th/postX-EVIL:1");
});

test("admin login uses HttpOnly cookie BFF without sessionStorage token", async ({ page }) => {
  test.setTimeout(60_000);
  const srv = await startAdminBffServer("bff-secret-token");
  try {
    await page.goto(`${srv.baseUrl}/admin`);
    await page.getByLabel(/รหัสแอดมิน/).fill("bff-secret-token");
    const loginResp = page.waitForResponse((r) => r.url().endsWith("/api/admin/session"));
    await page.getByRole("button", { name: "เข้าสู่หน้าแอดมิน" }).click();
    const resp = await loginResp;
    expect(resp.status()).toBe(200);
    const setCookie = (await resp.headerValue("set-cookie")) ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    const adminCookie = (await page.context().cookies()).find((c) => c.name === "pk_admin");
    expect(adminCookie?.httpOnly).toBe(true);
    expect(adminCookie?.sameSite).toBe("Strict");

    await expect(page.getByRole("heading", { name: /แหล่งที่รอตรวจ/ })).toBeVisible();
    const leaked = await page.evaluate(() => ({
      cookie: document.cookie,
      ss: sessionStorage.getItem("pk.adminToken"),
    }));
    expect(leaked.cookie).not.toContain("pk_admin");
    expect(leaked.ss).toBeNull();

    await page.getByRole("button", { name: "ออกจากระบบแอดมิน" }).click();
    await expect(page.getByRole("button", { name: "เข้าสู่หน้าแอดมิน" })).toBeVisible();
  } finally {
    await srv.close();
  }
});
