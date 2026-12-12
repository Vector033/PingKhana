import { expect, test } from "@playwright/test";

test("privacy page discloses data, deletion, Gemini AI and subprocessors", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("contentinfo").getByRole("link", { name: /นโยบายความเป็นส่วนตัว/ }).click();
  await expect(page).toHaveURL(/\/privacy/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("นโยบายความเป็นส่วนตัว");
  await expect(page.getByText("Google Gemini AI").first()).toBeVisible();
  for (const vendor of ["Vercel", "Render", "Neon", "Google", "LINE"]) {
    await expect(page.getByText(vendor).first()).toBeVisible();
  }
});

test("behavioral UX cues: urgent count and 2-step onboarding", async ({ page }) => {
  await page.goto("/");
  const closingHero = page.getByRole("region", { name: "ใกล้ปิดรับ" });
  await expect(closingHero.getByText(/\d+ รายการใน 14 วัน/)).toBeVisible();

  await page.goto("/?following=1");
  const steps = page.getByRole("list", { name: "ขั้นตอนเริ่มต้น" });
  await expect(steps).toContainText("1. เลือกคณะ / แหล่งข่าว");
  await expect(steps).toContainText("2. เปิดเตือนใน LINE");
});

test("mobile inputs are at least 16px to prevent iOS zoom", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const route of ["/sources/new", "/admin"]) {
    await page.goto(route);
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll("main input, main select, main textarea")].map((el) =>
        parseFloat(getComputedStyle(el).fontSize),
      ),
    );
    for (const s of sizes) {
      expect(s, `font-size on ${route}`).toBeGreaterThanOrEqual(16);
    }
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`no horizontal overflow in ${scheme} mode across routes and viewports`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const routes = ["/", "/news", "/follow", "/sources", "/sources/new", "/admin", "/account", "/privacy"];
    for (const width of [360, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of routes) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `${scheme} overflow on ${route} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });
}
