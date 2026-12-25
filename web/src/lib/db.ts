import { Pool, type PoolConfig } from "pg";
import type { Announcement, Category, Meta, Page, Stats } from "@/lib/api";
import { todayBangkok } from "@/lib/format";

const BROKEN_AFTER = 3;

const CATEGORY_TH: Record<Category, string> = {
  scholarship: "ทุน",
  internship: "สหกิจ/ฝึกงาน",
  job: "งาน",
  activity: "กิจกรรม",
  general: "ประกาศทั่วไป",
};

const CATEGORIES: { id: Category; th: string }[] = [
  { id: "scholarship", th: "ทุน" },
  { id: "internship", th: "สหกิจ/ฝึกงาน" },
  { id: "job", th: "งาน" },
  { id: "activity", th: "กิจกรรม" },
  { id: "general", th: "ประกาศทั่วไป" },
];

const MAJORS: { id: string; th: string }[] = [
  { id: "cs", th: "วิทยาการคอมพิวเตอร์" },
  { id: "data-science", th: "วิทยาการข้อมูล" },
  { id: "math", th: "คณิตศาสตร์" },
  { id: "stat", th: "สถิติ" },
  { id: "physics", th: "ฟิสิกส์" },
  { id: "chemistry", th: "เคมี" },
  { id: "biology", th: "ชีววิทยา" },
  { id: "geology", th: "ธรณีวิทยา" },
  { id: "microbiology", th: "จุลชีววิทยา" },
  { id: "materials", th: "วัสดุศาสตร์" },
  { id: "engineering", th: "วิศวกรรมศาสตร์" },
  { id: "camt", th: "CAMT (สื่อศิลปะและเทคโนโลยีสื่อ)" },
  { id: "business", th: "บริหารธุรกิจ / บัญชี / เศรษฐศาสตร์" },
  { id: "other", th: "อื่นๆ" },
];

const YEARS = [1, 2, 3, 4, 5, 6];

const PACKS: Record<string, string> = {
  student: "มหาวิทยาลัย",
  teacher: "ครู / การศึกษา",
  career: "งาน / อาชีพ",
  general: "ทั่วไป",
};

const VALID_CATEGORIES = new Set<string>(CATEGORIES.map((c) => c.id));
const VALID_PACKS = new Set<string>(Object.keys(PACKS));

const globalForPg = globalThis as typeof globalThis & { __pkPool?: Pool };

export function hasDatabase(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function buildPoolConfig(rawUrl: string): PoolConfig {
  const normalized = rawUrl
    .trim()
    .replace(/^postgresql\+asyncpg:\/\//, "postgresql://");
  const u = new URL(normalized);
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const hadSsl = u.searchParams.has("sslmode") || u.searchParams.has("ssl");
  // Strip libpq SSL params so pg uses our explicit ssl object instead of rejecting pooler certs.
  u.searchParams.delete("sslmode");
  u.searchParams.delete("ssl");
  u.searchParams.delete("channel_binding");

  return {
    connectionString: u.toString(),
    max: 3,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 8_000,
    ssl: !isLocal || hadSsl ? { rejectUnauthorized: false } : undefined,
  };
}

function getPool(): Pool {
  if (!globalForPg.__pkPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not configured");
    globalForPg.__pkPool = new Pool(buildPoolConfig(url));
  }
  return globalForPg.__pkPool;
}

type AnnRow = {
  id: number;
  source_id: string;
  source_name: string | null;
  source_platform: string | null;
  url: string;
  title: string;
  category: string;
  summary_th: string | null;
  deadline: string | null;
  deadline_text: string | null;
  eligible_years: number[] | null;
  eligible_majors: string[] | null;
  min_gpax: string | number | null;
  published_on: string | null;
  first_seen_at: Date | string;
  image_url: string | null;
  tags: string[] | null;
  details: Announcement["details"];
};

function toAnnouncement(row: AnnRow): Announcement {
  const cat = (
    VALID_CATEGORIES.has(row.category) ? row.category : "general"
  ) as Category;
  const socialPlatform =
    row.source_platform === "facebook" || row.source_platform === "instagram"
      ? row.source_platform
      : null;
  return {
    id: Number(row.id),
    source_id: row.source_id,
    source_name: row.source_name || row.source_id,
    url: row.url,
    title: row.title,
    category: cat,
    category_th: CATEGORY_TH[cat],
    summary_th: row.summary_th,
    deadline: row.deadline,
    deadline_text: row.deadline_text,
    eligible_years: row.eligible_years,
    eligible_majors: row.eligible_majors,
    min_gpax: row.min_gpax != null ? Number(row.min_gpax) : null,
    published_on: row.published_on,
    first_seen_at:
      row.first_seen_at instanceof Date
        ? row.first_seen_at.toISOString()
        : String(row.first_seen_at),
    image_url: row.image_url,
    tags: row.tags && row.tags.length > 0 ? row.tags : null,
    details:
      row.details && Object.keys(row.details).length > 0 ? row.details : null,
    platform: socialPlatform,
  };
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

export async function dbListAnnouncements(query: string): Promise<Page> {
  const sp = new URLSearchParams(query);
  const today = todayBangkok();
  const q = sp.get("q")?.trim().slice(0, 120) || null;
  const category = sp.get("category");
  const source = sp.get("source")?.trim() || null;
  const status = sp.get("status") || "all";
  const yearRaw = sp.get("year");
  const year = yearRaw ? Number(yearRaw) : null;
  const major = sp.get("major")?.trim() || null;
  const sort = sp.get("sort") === "deadline" ? "deadline" : "new";
  const kind = sp.get("kind") || "all";
  const pack = sp.get("pack");
  const org = sp.get("org")?.trim().slice(0, 80) || null;
  const sourcesParam = sp.get("sources");
  const tag = sp.get("tag")?.trim().slice(0, 48) || null;
  const tagsParam = sp.get("tags");
  const page = Math.max(1, Number.parseInt(sp.get("page") || "1", 10) || 1);
  const pageSize = Math.min(
    50,
    Math.max(1, Number.parseInt(sp.get("page_size") || "20", 10) || 20),
  );

  const conds: string[] = [
    "a.duplicate_of_id IS NULL",
    "a.needs_extraction = FALSE",
    "a.moderation_status = 'published'",
  ];
  const params: unknown[] = [];
  const add = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (q) {
    const like = add(`%${escapeLike(q)}%`);
    conds.push(
      `(a.title ILIKE ${like} ESCAPE '\\' OR a.summary_th ILIKE ${like} ESCAPE '\\' OR a.body_text ILIKE ${like} ESCAPE '\\')`,
    );
  }
  if (category && VALID_CATEGORIES.has(category)) {
    conds.push(`a.category = ${add(category)}`);
  }
  if (source) {
    conds.push(`a.source_id = ${add(source)}`);
  }
  if (kind === "open") {
    conds.push(`a.category <> 'general'`);
  } else if (kind === "news") {
    conds.push(`a.category = 'general'`);
  }
  if (tag) {
    conds.push(`${add(tag)} = ANY(a.tags)`);
  }
  if (tagsParam) {
    const wanted = tagsParam
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 30);
    if (wanted.length > 0) {
      conds.push(`a.tags::text[] && ${add(wanted)}::text[]`);
    }
  }
  if (sourcesParam) {
    const ids = sourcesParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 100);
    if (ids.length > 0) {
      conds.push(`a.source_id = ANY(${add(ids)}::text[])`);
    }
  }
  if (pack && VALID_PACKS.has(pack)) {
    conds.push(
      `a.source_id IN (SELECT id FROM sources WHERE pack = ${add(pack)})`,
    );
  }
  if (org) {
    conds.push(
      `a.source_id IN (SELECT id FROM sources WHERE org = ${add(org)})`,
    );
  }
  if (status === "open") {
    const be = Number(today.slice(0, 4)) + 543;
    const pastYears = Array.from({ length: 15 }, (_, i) =>
      String(be - 15 + i),
    ).join("|");
    const currentYears = `${be}|${be + 1}`;
    const todayP = add(today);
    const pastP = add(`(${pastYears})`);
    const currP = add(`(${currentYears})`);
    conds.push(`(a.deadline IS NULL OR a.deadline >= ${todayP}::date)`);
    conds.push(
      `(a.deadline IS NOT NULL OR a.published_on >= (${todayP}::date - INTERVAL '120 days') OR (a.published_on IS NULL AND a.first_seen_at >= (${todayP}::date - INTERVAL '45 days') AND (a.title !~ ${pastP} OR a.title ~ ${currP})))`,
    );
  } else if (status === "closing") {
    const todayP = add(today);
    conds.push(
      `a.deadline >= ${todayP}::date AND a.deadline <= (${todayP}::date + INTERVAL '14 days')`,
    );
  }
  if (year && Number.isInteger(year) && year >= 1 && year <= 6) {
    conds.push(
      `(a.eligible_years IS NULL OR ${add(year)} = ANY(a.eligible_years))`,
    );
  }
  if (major) {
    conds.push(
      `(a.eligible_majors IS NULL OR ${add(major)} = ANY(a.eligible_majors))`,
    );
  }

  const where = conds.join(" AND ");
  const orderBy =
    sort === "deadline"
      ? "a.deadline ASC NULLS LAST, a.id DESC"
      : "a.published_on DESC NULLS LAST, a.first_seen_at DESC, a.id DESC";

  const pool = getPool();
  const countRes = await pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM announcements a WHERE ${where}`,
    params,
  );
  const total = Number(countRes.rows[0]?.total ?? 0);

  const offsetP = add((page - 1) * pageSize);
  const limitP = add(pageSize);
  const rowsRes = await pool.query<AnnRow>(
    `SELECT
       a.id, a.source_id, s.name AS source_name, s.platform AS source_platform,
       a.url, a.title, a.category, a.summary_th,
       a.deadline::text AS deadline, a.deadline_text,
       a.eligible_years, a.eligible_majors, a.min_gpax,
       a.published_on::text AS published_on, a.first_seen_at,
       a.image_url, a.tags, a.details
     FROM announcements a
     LEFT JOIN sources s ON s.id = a.source_id
     WHERE ${where}
     ORDER BY ${orderBy}
     OFFSET ${offsetP} LIMIT ${limitP}`,
    params,
  );

  return {
    items: rowsRes.rows.map(toAnnouncement),
    total,
    page,
    page_size: pageSize,
  };
}

export async function dbGetAnnouncement(
  idStr: string,
): Promise<Announcement | null> {
  if (!/^\d+$/.test(idStr)) return null;
  const id = Number(idStr);
  const pool = getPool();

  const selectCols = `
    SELECT
       a.id, a.source_id, s.name AS source_name, s.platform AS source_platform,
       a.url, a.title, a.category, a.summary_th,
       a.deadline::text AS deadline, a.deadline_text,
       a.eligible_years, a.eligible_majors, a.min_gpax,
       a.published_on::text AS published_on, a.first_seen_at,
       a.image_url, a.tags, a.details,
       a.duplicate_of_id, a.moderation_status
     FROM announcements a
     LEFT JOIN sources s ON s.id = a.source_id
     WHERE a.id = $1`;

  const res = await pool.query<
    AnnRow & { duplicate_of_id: number | null; moderation_status: string }
  >(selectCols, [id]);
  let row = res.rows[0];
  if (!row) return null;

  if (row.duplicate_of_id != null) {
    const parent = await pool.query<
      AnnRow & { duplicate_of_id: number | null; moderation_status: string }
    >(selectCols, [row.duplicate_of_id]);
    row = parent.rows[0];
    if (!row) return null;
  }
  if (row.moderation_status !== "published") return null;

  const copies = await pool.query<{
    source_id: string;
    source_name: string | null;
    url: string;
  }>(
    `SELECT a.source_id, s.name AS source_name, a.url
     FROM announcements a
     LEFT JOIN sources s ON s.id = a.source_id
     WHERE a.duplicate_of_id = $1 AND a.source_id <> $2`,
    [row.id, row.source_id],
  );

  const out = toAnnouncement(row);
  out.also_on =
    copies.rows.length > 0
      ? copies.rows.map((c) => ({
          source_name: c.source_name || c.source_id,
          url: c.url,
        }))
      : null;
  return out;
}

export async function dbGetMeta(): Promise<Meta> {
  const pool = getPool();
  const [srcRes, orgRes] = await Promise.all([
    pool.query<{
      id: string;
      name: string;
      url: string;
      pack: string;
      org: string | null;
      platform: string;
    }>(
      `SELECT id, name, url, pack, org, platform FROM sources WHERE enabled = TRUE ORDER BY name`,
    ),
    pool.query<{ org: string; cnt: string }>(
      `SELECT s.org, COUNT(*)::text AS cnt
       FROM sources s
       JOIN announcements a ON a.source_id = s.id
       WHERE s.enabled = TRUE
         AND s.org IS NOT NULL
         AND a.duplicate_of_id IS NULL
         AND a.needs_extraction = FALSE
         AND a.moderation_status = 'published'
       GROUP BY s.org`,
    ),
  ]);

  const counts = new Map(orgRes.rows.map((r) => [r.org, Number(r.cnt)]));
  const orgNames = Array.from(
    new Set(srcRes.rows.map((s) => s.org).filter((v): v is string => Boolean(v))),
  );
  const orgs = orgNames
    .map((name) => ({ id: name, name, count: counts.get(name) ?? 0 }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const activePacks = new Set(srcRes.rows.map((s) => s.pack));
  const packs = Object.entries(PACKS)
    .filter(([id]) => activePacks.has(id))
    .map(([id, th]) => ({ id, th }));

  return {
    categories: CATEGORIES,
    majors: MAJORS,
    years: YEARS,
    sources: srcRes.rows,
    orgs,
    packs,
    liff_id: process.env.NEXT_PUBLIC_LIFF_ID ?? "",
  };
}

export async function dbGetStats(): Promise<Stats> {
  const today = todayBangkok();
  const pool = getPool();
  const [countsRes, extRes, srcRes] = await Promise.all([
    pool.query<{
      announcements: string;
      open_with_deadline: string;
      users: string;
      reminders_set: string;
      reminders_sent: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM announcements WHERE duplicate_of_id IS NULL AND needs_extraction = FALSE AND moderation_status = 'published')::text AS announcements,
         (SELECT COUNT(*) FROM announcements WHERE deadline >= $1::date AND duplicate_of_id IS NULL)::text AS open_with_deadline,
         (SELECT COUNT(*) FROM users)::text AS users,
         (SELECT COUNT(*) FROM reminders)::text AS reminders_set,
         (SELECT COUNT(*) FROM deliveries WHERE kind LIKE 'reminder%' AND status = 'sent')::text AS reminders_sent`,
      [today],
    ),
    pool.query<{ extraction_method: string | null; cnt: string }>(
      `SELECT extraction_method, COUNT(*)::text AS cnt
       FROM announcements
       WHERE duplicate_of_id IS NULL AND needs_extraction = FALSE AND moderation_status = 'published'
       GROUP BY extraction_method`,
    ),
    pool.query<{
      id: string;
      name: string;
      url: string;
      pack: string;
      last_success_at: Date | string | null;
      consecutive_failures: number;
      last_error: string | null;
    }>(
      `SELECT id, name, url, pack, last_success_at, consecutive_failures, last_error
       FROM sources
       WHERE enabled = TRUE
       ORDER BY name`,
    ),
  ]);

  const extraction: Record<string, number> = {};
  for (const row of extRes.rows) {
    const method = row.extraction_method || "";
    const key = method.startsWith("gemini:") ? "gemini" : method || "unknown";
    extraction[key] = (extraction[key] ?? 0) + Number(row.cnt);
  }

  const c = countsRes.rows[0];
  return {
    announcements: Number(c?.announcements ?? 0),
    open_with_deadline: Number(c?.open_with_deadline ?? 0),
    users: Number(c?.users ?? 0),
    followers: null,
    reminders_set: Number(c?.reminders_set ?? 0),
    reminders_sent: Number(c?.reminders_sent ?? 0),
    extraction,
    sources: srcRes.rows.map((s) => ({
      id: s.id,
      name: s.name,
      url: s.url,
      pack: PACKS[s.pack] ?? s.pack,
      last_success_at:
        s.last_success_at instanceof Date
          ? s.last_success_at.toISOString()
          : s.last_success_at,
      healthy: s.consecutive_failures < BROKEN_AFTER,
      last_error: s.consecutive_failures ? s.last_error : null,
    })),
  };
}

export async function dbGetTags(
  limit = 40,
): Promise<{ tag: string; count: number }[]> {
  const pool = getPool();
  const capped = Math.min(100, Math.max(1, limit));
  const res = await pool.query<{ tag: string; cnt: string }>(
    `SELECT t AS tag, COUNT(*)::text AS cnt
     FROM announcements a, LATERAL unnest(a.tags) AS t
     WHERE a.duplicate_of_id IS NULL
       AND a.needs_extraction = FALSE
       AND a.moderation_status = 'published'
       AND a.first_seen_at >= (NOW() - INTERVAL '120 days')
     GROUP BY t
     ORDER BY COUNT(*) DESC, t ASC
     LIMIT $1`,
    [capped],
  );
  return res.rows.map((r) => ({ tag: r.tag, count: Number(r.cnt) }));
}
