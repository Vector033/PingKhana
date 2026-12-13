import { list } from "@vercel/blob";
import { cacheLife, cacheTag } from "next/cache";

export type Category =
  "scholarship" | "internship" | "job" | "activity" | "general";

export type Announcement = {
  id: number;
  source_id: string;
  source_name: string;
  url: string;
  title: string;
  category: Category;
  category_th: string;
  summary_th: string | null;
  deadline: string | null;
  deadline_text: string | null;
  eligible_years: number[] | null;
  eligible_majors: string[] | null;
  min_gpax: number | null;
  published_on: string | null;
  first_seen_at: string;
  /** Thumbnail from the source's list page, if it has one. */
  image_url?: string | null;
  /** Short topic tags from Gemini, e.g. "สอบครูผู้ช่วย". */
  tags?: string[] | null;
  /** Category-specific facts from Gemini; only the ones the post states. */
  details?: {
    organization?: string;
    target_group?: string;
    /** YYYY-MM-DD, or YYYY-MM-DD/YYYY-MM-DD for a range. */
    event_date?: string;
    location?: string;
    work_mode?: "onsite" | "hybrid" | "remote";
    position?: string;
    employment_type?: string;
    education_level?: string;
    experience?: string;
    compensation?: string;
    fee?: string;
  } | null;
  /** facebook / instagram when the post came from a social feed. */
  platform?: string | null;
  /** Other sites that posted the same announcement (detail only). */
  also_on?: { source_name: string; url: string }[] | null;
};

export type Page = {
  items: Announcement[];
  total: number;
  page: number;
  page_size: number;
};

export type Meta = {
  categories: { id: Category; th: string }[];
  majors: { id: string; th: string }[];
  years: number[];
  sources: {
    id: string;
    name: string;
    url: string;
    pack?: string;
    /** Institution, e.g. "มช."; null for an independent site. */
    org?: string | null;
    platform?: string;
  }[];
  /** Groups of sources people can follow (student, teacher, ...). */
  packs?: { id: string; th: string }[];
  /** Institutions with their number of posts, busiest first. `id` is the name. */
  orgs?: { id: string; name: string; count: number }[];
  liff_id: string;
};

export type Stats = {
  announcements: number;
  open_with_deadline: number;
  users: number;
  followers: number | null;
  reminders_set: number;
  reminders_sent: number;
  /** How announcements were read: "gemini", "rules", "rules:gemini-error". */
  extraction?: Record<string, number>;
  sources: {
    id: string;
    name: string;
    url: string;
    last_success_at: string | null;
    healthy: boolean;
    pack?: string;
    last_error: string | null;
  }[];
};

export type SnapshotData = {
  generated_at: string;
  open: Page;
  closing: Page;
  news: Page;
  meta: Meta;
  stats: Stats;
  tags: { tag: string; count: number }[];
  stale: true;
};

export const API_URL =
  process.env.API_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:8100";

const API_CACHE = { stale: 300, revalidate: 1800, expire: 86400 } as const;
const RETRY_STATUS = new Set([502, 503, 504]);

async function fetchWithRetry(url: string): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (attempt === 0 && RETRY_STATUS.has(res.status)) continue;
      return res;
    } catch (err) {
      if (attempt === 1) throw err;
    }
  }
  throw new Error(`API retry exhausted for ${url}`);
}

async function get<T>(path: string): Promise<T> {
  const res = await fetchWithRetry(`${API_URL}${path}`);
  if (!res.ok) throw new Error(`API ${res.status} for ${path}`);
  return res.json() as Promise<T>;
}

export async function fetchAnnouncementsRaw(query: string): Promise<Page> {
  return get<Page>(`/api/announcements?${query}`);
}

export async function fetchMetaRaw(): Promise<Meta> {
  return get<Meta>("/api/meta");
}

export async function fetchStatsRaw(): Promise<Stats> {
  return get<Stats>("/api/stats");
}

export async function fetchTagsRaw(): Promise<{ tag: string; count: number }[]> {
  return get<{ tag: string; count: number }[]>("/api/tags?limit=40");
}

// Announcements change at most once an hour (the collector's interval), so caching up to
// 30m (24h expire) and revalidating via tag keeps pages fast even if the API sleeps.
export async function getAnnouncements(query: string): Promise<Page> {
  "use cache";
  cacheLife(API_CACHE);
  cacheTag("announcements");
  return fetchAnnouncementsRaw(query);
}

export async function getAnnouncement(
  id: string,
): Promise<Announcement | null> {
  "use cache";
  cacheLife(API_CACHE);
  cacheTag("announcements");
  const res = await fetchWithRetry(
    `${API_URL}/api/announcements/${encodeURIComponent(id)}`,
  );
  if (res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json();
}

export async function getMeta(): Promise<Meta> {
  "use cache";
  cacheLife(API_CACHE);
  cacheTag("announcements");
  return fetchMetaRaw();
}

export async function getStats(): Promise<Stats> {
  "use cache";
  cacheLife(API_CACHE);
  cacheTag("announcements");
  return fetchStatsRaw();
}

export async function getTags(): Promise<{ tag: string; count: number }[]> {
  "use cache";
  cacheLife(API_CACHE);
  cacheTag("announcements");
  return fetchTagsRaw();
}

async function resolveSnapshotUrl(): Promise<string | null> {
  if (process.env.SNAPSHOT_BLOB_URL) return process.env.SNAPSHOT_BLOB_URL;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  const { blobs } = await list({ prefix: "snapshot/latest.json", limit: 1 });
  return (
    blobs.find((b) => b.pathname === "snapshot/latest.json")?.url ??
    blobs[0]?.url ??
    null
  );
}

export async function getSnapshotFallback(): Promise<SnapshotData | null> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 300, expire: 86400 });
  cacheTag("announcements");
  try {
    const url = await resolveSnapshotUrl();
    if (!url) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = (await res.json()) as Omit<SnapshotData, "stale">;
    if (!data?.open?.items || !data?.meta || !data?.stats) return null;
    return { ...data, stale: true };
  } catch {
    return null;
  }
}
