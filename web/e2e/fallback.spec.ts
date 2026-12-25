import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { expect, test } from "@playwright/test";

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

function sampleSnapshot() {
  const futureDeadline = new Date(Date.now() + 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  return {
    generated_at: "2026-12-12T10:30:00+07:00",
    open: {
      items: [
        {
          id: 9001,
          source_id: "cmu-sci",
          source_name: "คณะวิทยาศาสตร์ มช.",
          url: "https://example.ac.th/9001",
          title: "ทุนสำรองฉุกเฉิน 2569",
          category: "scholarship",
          category_th: "ทุน",
          summary_th: "ทุนการศึกษาจาก snapshot สำรอง",
          deadline: futureDeadline,
          deadline_text: "20 ธ.ค. 69",
          eligible_years: null,
          eligible_majors: null,
          min_gpax: null,
          published_on: "2026-12-10",
          first_seen_at: "2026-12-10T09:00:00+07:00",
          image_url: null,
          tags: ["ทุน"],
          details: null,
          platform: null,
        },
      ],
      total: 1,
      page: 1,
      page_size: 50,
    },
    closing: { items: [], total: 0, page: 1, page_size: 4 },
    news: { items: [], total: 0, page: 1, page_size: 21 },
    meta: {
      categories: [
        { id: "scholarship", th: "ทุน" },
        { id: "internship", th: "สหกิจ/ฝึกงาน" },
        { id: "job", th: "งาน" },
        { id: "activity", th: "กิจกรรม" },
        { id: "general", th: "ประกาศทั่วไป" },
      ],
      majors: [{ id: "cs", th: "วิทยาการคอมพิวเตอร์" }],
      years: [1, 2, 3, 4],
      sources: [
        {
          id: "cmu-sci",
          name: "คณะวิทยาศาสตร์ มช.",
          url: "https://www.science.cmu.ac.th/",
          pack: "student",
          org: "มช.",
          platform: "web",
        },
      ],
      packs: [{ id: "student", th: "มหาวิทยาลัย" }],
      orgs: [{ id: "มช.", name: "มช.", count: 1 }],
      liff_id: "",
    },
    stats: {
      announcements: 1,
      open_with_deadline: 1,
      users: 10,
      followers: null,
      reminders_set: 2,
      reminders_sent: 1,
      sources: [
        {
          id: "cmu-sci",
          name: "คณะวิทยาศาสตร์ มช.",
          url: "https://www.science.cmu.ac.th/",
          last_success_at: "2026-12-12T10:00:00+07:00",
          healthy: true,
          last_error: null,
        },
      ],
    },
    tags: [{ tag: "ทุน", count: 1 }],
  };
}

async function startMockServers(serveSnapshot: boolean) {
  const apiServer = http.createServer((req, res) => {
    if (req.url === "/snapshot.json") {
      if (serveSnapshot) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(sampleSnapshot()));
      } else {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "snapshot down" }));
      }
      return;
    }
    res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "db down" }));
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
        DATABASE_URL: "",
        API_URL: mockUrl,
        NEXT_PUBLIC_API_URL: mockUrl,
        SNAPSHOT_BLOB_URL: serveSnapshot ? `${mockUrl}/snapshot.json` : "",
        REVALIDATE_SECRET: "test-revalidate-secret",
      },
      stdio: "ignore",
    },
  );

  const baseUrl = `http://127.0.0.1:${nextPort}`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/snapshot`, { method: "POST" });
      if (r.status === 401) break;
    } catch {
      // keep polling until Next server accepts connections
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

test.describe.configure({ mode: "serial" });

test("API 500 falls back to snapshot with degraded banner and clean responsive layout", async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const srv = await startMockServers(true);
  try {
    // Snapshot webhook security & validation checks
    const unauth = await request.post(`${srv.baseUrl}/api/snapshot`, { data: {} });
    expect(unauth.status()).toBe(401);
    const badSchema = await request.post(`${srv.baseUrl}/api/snapshot`, {
      headers: { Authorization: "Bearer test-revalidate-secret" },
      data: { bad: true },
    });
    expect(badSchema.status()).toBe(422);

    // Hit /filter (dynamic SSR route) so build-time prerendered "/" HTML does not mask the live 500.
    await page.goto(`${srv.baseUrl}/filter`);
    await expect(page.getByText(/ระบบหลักตอบช้าชั่วคราว/)).toBeVisible();
    await expect(page.getByRole("button", { name: "อัปเดตล่าสุด" })).toBeVisible();
    await expect(
      page.getByRole("region", { name: "รายการประกาศ" }).getByText("ทุนสำรองฉุกเฉิน 2569"),
    ).toBeVisible();

    for (const width of [360, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
    }

    // Filter with no match in snapshot renders retry UI + LINE OA link
    await page.goto(`${srv.baseUrl}/filter?q=ไม่มีคำนี้ในสแนปช็อต`);
    await expect(page.getByText("ตอนนี้ดึงรายการประกาศไม่สำเร็จ")).toBeVisible();
    await expect(page.getByRole("button", { name: "ลองโหลดใหม่" })).toBeVisible();
    await expect(page.getByRole("link", { name: /@524osura/ })).toHaveAttribute(
      "href",
      /line\.me\/R\/ti\/p\/@524osura/,
    );
  } finally {
    await srv.close();
  }
});

test("API 500 without snapshot renders retry UI and LINE OA link without overflow", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const srv = await startMockServers(false);
  try {
    await page.goto(`${srv.baseUrl}/filter`);
    await expect(page.getByText("ตอนนี้ดึงรายการประกาศไม่สำเร็จ")).toBeVisible();
    await expect(page.getByRole("button", { name: "ลองโหลดใหม่" })).toBeVisible();
    await expect(page.getByRole("link", { name: /@524osura/ })).toHaveAttribute(
      "href",
      /line\.me\/R\/ti\/p\/@524osura/,
    );

    for (const width of [360, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
    }
  } finally {
    await srv.close();
  }
});
