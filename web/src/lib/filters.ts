import { ADD_FRIEND_URL } from "@/lib/line";

export type Search = Record<string, string | string[] | undefined>;

export const FILTER_KEYS = [
  "q",
  "category",
  "status",
  "major",
  "year",
  "source",
  "org",
  "following",
  "sort",
  "pack",
  "tag",
  "all",
  "page",
] as const;

export const LINE_OA_URL = ADD_FRIEND_URL || "https://line.me/R/ti/p/@524osura";

export const STATUS_LABEL: Record<string, string> = {
  open: "ยังเปิดรับ",
  closing: "ปิดรับใน 14 วัน",
  all: "รวมที่ปิดแล้ว",
};

export const STATUS_SHORT: Record<string, string> = {
  open: "ยังเปิดรับ",
  closing: "ปิดใน 14 วัน",
  all: "รวมที่ปิดแล้ว",
};

export function pickFilters(sp: Search): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of FILTER_KEYS) {
    const v = sp[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

export function hrefWith(
  current: Record<string, string>,
  change: Record<string, string | null>,
  base = "/",
): string {
  const next = { ...current, ...change };
  delete next.page;
  if (change.page) next.page = change.page;
  const qs = new URLSearchParams(
    Object.entries(next).filter((e): e is [string, string] => Boolean(e[1])),
  ).toString();
  if (!qs) return base;
  // Route filtered navigations directly to /filter or /news/filter so Next.js client
  // navigation transitions out of the CDN-cached static "/" and "/news" pages.
  const target =
    base === "/" ? "/filter" : base === "/news" ? "/news/filter" : base;
  return `${target}?${qs}`;
}
