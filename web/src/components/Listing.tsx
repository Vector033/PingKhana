import { cacheLife, cacheTag } from "next/cache";
import Link from "next/link";
import { connection } from "next/server";
import { followOrg } from "@/app/follow/actions";
import { DefaultFeedClient } from "@/components/DefaultFeedClient";
import {
  ApiErrorState,
  ListingContent,
} from "@/components/ListingContent";
import { OrgPicker } from "@/components/OrgPicker";
import { RelativeUpdatedBadge } from "@/components/RelativeUpdatedBadge";
import {
  fetchAnnouncementsRaw,
  fetchMetaRaw,
  fetchStatsRaw,
  fetchTagsRaw,
  getAnnouncements,
  getMeta,
  getSnapshotFallback,
  getTags,
  type Announcement,
  type Page,
  type SnapshotData,
} from "@/lib/api";
import { LINE_OA_URL, pickFilters, type Search } from "@/lib/filters";
import { getFollowed, getFollowedTags } from "@/lib/follow";
import { daysLeft, todayBangkok } from "@/lib/format";

export { pickFilters, type Search };

const LISTING_CACHE = { stale: 300, revalidate: 1800, expire: 86400 } as const;

export async function StatsStrip({ compact = false }: { compact?: boolean }) {
  "use cache";
  cacheTag("announcements");

  const apiStats = await fetchStatsRaw().catch(() => null);
  const s = apiStats ?? (await getSnapshotFallback().catch(() => null))?.stats ?? null;
  if (!s) {
    cacheLife({ stale: 0, revalidate: 60, expire: 300 });
    return null;
  }
  cacheLife(apiStats ? LISTING_CACHE : { stale: 60, revalidate: 300, expire: 86400 });
  const last =
    s.sources
      .map((x) => x.last_success_at)
      .filter((x): x is string => Boolean(x))
      .sort()
      .at(-1) ?? null;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-muted ${
        compact ? "text-xs sm:text-sm" : "mt-4 text-sm"
      }`}
    >
      <RelativeUpdatedBadge lastSuccessAt={last} />
      <dl className="flex flex-wrap gap-x-4 gap-y-1 sm:gap-x-5">
        <div className="whitespace-nowrap">
          <dt className="inline">ประกาศ </dt>
          <dd className="inline font-semibold text-fg tabular-nums">
            {s.announcements}
          </dd>
        </div>
        <div className="whitespace-nowrap">
          <dt className="inline">มีวันปิดรับ </dt>
          <dd className="inline font-semibold text-fg tabular-nums">
            {s.open_with_deadline}
          </dd>
        </div>
        {!compact && (
          <div className="whitespace-nowrap">
            <dt className="inline">จาก </dt>
            <dd className="inline font-semibold text-fg tabular-nums">
              {s.sources.length}
              {"\u00A0"}เว็บ
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

/**
 * CDN-cached default feed for "/" and "/news" (zero connection/cookies/searchParams).
 * Real browser visitors with pk_follow/pk_tags cookies personalize client-side in DefaultFeedClient.
 */
export async function CachedDefaultListing({ zone }: { zone: "open" | "news" }) {
  "use cache";
  cacheTag("announcements");

  const news = zone === "news";
  const base = news ? "/news" : "/";
  const status = news ? "all" : "open";
  const today = todayBangkok();

  let data, meta, closing, latestNews, popular;
  let staleAt: string | null = null;
  try {
    [data, meta, closing, latestNews, popular] = await Promise.all([
      fetchAnnouncementsRaw(
        new URLSearchParams({
          page_size: news ? "21" : "20",
          status,
          kind: zone,
        }).toString(),
      ),
      fetchMetaRaw(),
      !news
        ? fetchAnnouncementsRaw(
            "kind=open&status=closing&sort=deadline&page_size=4",
          )
        : null,
      !news ? fetchAnnouncementsRaw("kind=news&page_size=4") : null,
      fetchTagsRaw().catch(() => []),
    ]);
    cacheLife(LISTING_CACHE);
  } catch {
    const snap = await getSnapshotFallback().catch(() => null);
    const resolved = snap
      ? fromSnapshot(snap, {
          current: {},
          zone,
          status,
          today,
          follow: null,
          followedTags: [],
          front: true,
          onboarding: false,
        })
      : null;
    if (!resolved) {
      cacheLife({ stale: 0, revalidate: 60, expire: 300 });
      return <ApiErrorState hasFilters={false} base={base} />;
    }
    cacheLife({ stale: 60, revalidate: 300, expire: 86400 });
    ({ data, meta, closing, latestNews, popular } = resolved);
    staleAt = snap!.generated_at;
  }

  return (
    <DefaultFeedClient
      zone={zone}
      initialData={data}
      initialClosing={closing}
      initialLatestNews={latestNews}
      meta={meta}
      popular={popular}
      today={today}
      staleAt={staleAt}
    />
  );
}

/**
 * Dynamic filtered listing for /filter and /news/filter (reached via beforeFiles rewrite when query keys exist).
 */
export async function Listing({
  searchParams,
  zone,
}: {
  searchParams: Promise<Search>;
  zone: "open" | "news";
}) {
  const current = pickFilters(await searchParams);
  const news = zone === "news";
  const base = news ? "/news" : "/";
  const status = news ? "all" : (current.status ?? "open");
  await connection(); // "today" must be computed per request, not at build time
  const today = todayBangkok();
  const front = Object.keys(current).length === 0;
  const [followed, followedTags] = await Promise.all([
    getFollowed(),
    getFollowedTags(),
  ]);
  const follow =
    followed.length > 0 &&
    !current.pack &&
    !current.source &&
    !current.org &&
    !current.all
      ? followed.join(",")
      : null;
  const onboarding = current.following === "1" && followed.length === 0;
  const apiParams = Object.fromEntries(
    Object.entries(current).filter(([k]) => k !== "following"),
  );
  const withFollow = (qs: string) => (follow ? `${qs}&sources=${follow}` : qs);

  let data, meta, closing, latestNews, popular, tagged;
  let staleAt: string | null = null;
  try {
    [data, meta, closing, latestNews, popular, tagged] = await Promise.all([
      getAnnouncements(
        new URLSearchParams({
          page_size: news ? "21" : "20",
          ...apiParams,
          status,
          kind: zone,
          ...(follow ? { sources: follow } : {}),
        }).toString(),
      ),
      getMeta(),
      front && !news
        ? getAnnouncements(
            withFollow("kind=open&status=closing&sort=deadline&page_size=4"),
          )
        : null,
      front && !news
        ? getAnnouncements(withFollow("kind=news&page_size=4"))
        : null,
      getTags().catch(() => []),
      front && followedTags.length
        ? getAnnouncements(
            `status=open&page_size=4&tags=${encodeURIComponent(followedTags.join(","))}`,
          )
        : null,
    ]);
  } catch {
    const snap = await getSnapshotFallback().catch(() => null);
    const resolved = snap
      ? fromSnapshot(snap, {
          current,
          zone,
          status,
          today,
          follow,
          followedTags,
          front,
          onboarding,
        })
      : null;
    if (!resolved) {
      return (
        <ApiErrorState hasFilters={Object.keys(current).length > 0} base={base} />
      );
    }
    ({ data, meta, closing, latestNews, popular, tagged } = resolved);
    staleAt = snap!.generated_at;
  }

  return (
    <ListingContent
      zone={zone}
      current={current}
      data={data}
      meta={meta}
      closing={closing}
      latestNews={latestNews}
      popular={popular}
      tagged={tagged}
      followed={followed}
      followedTags={followedTags}
      follow={follow}
      onboarding={onboarding}
      today={today}
      staleAt={staleAt}
      emptyFollowing={
        onboarding ? (
          <EmptyFollowing
            orgs={meta.orgs ?? []}
            picker={<OrgPicker current={current} meta={meta} base={base} />}
          />
        ) : undefined
      }
    />
  );
}

export function ListSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3"
      aria-hidden
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="animate-pulse overflow-hidden rounded-2xl border border-line bg-surface motion-reduce:animate-none"
        >
          <div className="aspect-[16/9] bg-surface-2" />
          <div className="space-y-2.5 p-4">
            <div className="h-3 w-1/3 rounded bg-surface-2" />
            <div className="h-4 w-11/12 rounded bg-surface-2" />
            <div className="h-4 w-2/3 rounded bg-surface-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** "ที่ติดตาม" before anything is followed: busiest institutions as one-click follows. */
function EmptyFollowing({
  orgs,
  picker,
}: {
  orgs: { name: string; count: number }[];
  picker: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
      <ol
        aria-label="ขั้นตอนเริ่มต้น"
        className="mb-4 flex flex-wrap items-center gap-2 text-xs"
      >
        <li className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 font-semibold text-brand tabular-nums">
          <span>1. เลือกคณะ / แหล่งข่าว</span>
        </li>
        <li aria-hidden="true" className="text-muted">
          →
        </li>
        <li className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-muted tabular-nums">
          <span>2. เปิดเตือนใน LINE</span>
        </li>
      </ol>
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"
        >
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          >
            <path d="M6.5 3.5h11a1 1 0 0 1 1 1V20l-6.5-4-6.5 4V4.5a1 1 0 0 1 1-1Z" />
          </svg>
        </span>
        <div className="min-w-0">
          <h3 className="text-lg leading-[1.3] font-semibold text-balance">
            เริ่มสร้างฟีดของคุณ
          </h3>
          <p className="mt-1 max-w-[60ch] text-pretty text-muted">
            กดเลือกมหาวิทยาลัยหรือหน่วยงานที่สนใจ แล้วแท็บนี้จะคัดมาให้ดูเฉพาะที่ติดตาม
            จำไว้ในเครื่องนี้เลย ไม่ต้องสมัครสมาชิก
          </p>
        </div>
      </div>
      {orgs.length > 0 && (
        <form action={followOrg} className="mt-4 flex flex-wrap gap-2">
          {orgs.slice(0, 3).map((o) => (
            <button
              key={o.name}
              name="org"
              value={o.name}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand bg-brand-soft px-4 text-sm font-medium text-brand transition-transform duration-150 active:scale-95"
            >
              + ติดตาม {o.name}
              <span className="font-normal tabular-nums opacity-80">
                ({o.count})
              </span>
            </button>
          ))}
        </form>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
        <span>หรือค้นหาเอง</span>
        {picker}
        <Link
          href="/follow"
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-brand underline-offset-4 hover:underline"
        >
          เลือกทีละแหล่ง
        </Link>
        <a
          href={LINE_OA_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center font-medium whitespace-nowrap text-muted underline-offset-4 hover:text-fg hover:underline"
        >
          เปิดเตือนใน LINE (@524osura) ↗
        </a>
      </div>
    </div>
  );
}

function fromSnapshot(
  snap: SnapshotData,
  opts: {
    current: Record<string, string>;
    zone: "open" | "news";
    status: string;
    today: string;
    follow: string | null;
    followedTags: string[];
    front: boolean;
    onboarding: boolean;
  },
) {
  const { current, zone, status, today, follow, followedTags, front, onboarding } =
    opts;
  const news = zone === "news";
  const pageNum = Number(current.page ?? 1);
  if (pageNum > 1) return null;
  if (!news && status === "all") return null;

  const sourcePack = new Map(
    snap.meta.sources.map((s) => [s.id, s.pack ?? ""]),
  );
  const sourceOrg = new Map(snap.meta.sources.map((s) => [s.id, s.org ?? ""]));
  const followSet = follow ? new Set(follow.split(",")) : null;

  const filterList = (items: Announcement[], closingOnly: boolean) => {
    const out = items.filter((a) => {
      if (closingOnly) {
        if (!a.deadline) return false;
        const left = daysLeft(a.deadline, today);
        if (left < 0 || left > 14) return false;
      }
      if (followSet && !followSet.has(a.source_id)) return false;
      if (current.source && a.source_id !== current.source) return false;
      if (current.pack && sourcePack.get(a.source_id) !== current.pack)
        return false;
      if (current.org && sourceOrg.get(a.source_id) !== current.org)
        return false;
      if (current.category && a.category !== current.category) return false;
      if (current.tag && !(a.tags ?? []).includes(current.tag)) return false;
      if (current.year) {
        const y = Number(current.year);
        if (a.eligible_years && !a.eligible_years.includes(y)) return false;
      }
      if (
        current.major &&
        a.eligible_majors &&
        !a.eligible_majors.includes(current.major)
      ) {
        return false;
      }
      if (current.q) {
        const q = current.q.toLowerCase();
        const hit =
          a.title.toLowerCase().includes(q) ||
          (a.summary_th ?? "").toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    if (current.sort === "deadline" || closingOnly) {
      out.sort((a, b) => {
        if (a.deadline && b.deadline) {
          return a.deadline.localeCompare(b.deadline) || b.id - a.id;
        }
        if (a.deadline) return -1;
        if (b.deadline) return 1;
        return b.id - a.id;
      });
    }
    return out;
  };

  let pool: Announcement[];
  if (news) {
    pool = snap.news.items;
  } else if (status === "closing") {
    const byId = new Map<number, Announcement>();
    for (const a of [...snap.closing.items, ...snap.open.items]) {
      byId.set(a.id, a);
    }
    pool = [...byId.values()];
  } else {
    pool = snap.open.items;
  }

  const filtered = filterList(pool, !news && status === "closing");
  const hasNarrowing =
    Object.keys(current).some((k) => k !== "following" && k !== "all") ||
    Boolean(follow);
  if (!onboarding && hasNarrowing && filtered.length === 0) return null;

  const pageSize = news ? 21 : 20;
  const pageItems = filtered.slice(0, pageSize);
  const data: Page = {
    items: pageItems,
    total:
      !hasNarrowing && !news && status === "open"
        ? snap.open.total
        : filtered.length,
    page: 1,
    page_size: pageSize,
  };

  const matchScope = (a: Announcement) =>
    !followSet || followSet.has(a.source_id);

  const closing: Page | null =
    front && !news
      ? {
          items: snap.closing.items.filter(matchScope).slice(0, 4),
          total: snap.closing.total,
          page: 1,
          page_size: 4,
        }
      : null;

  const latestNews: Page | null =
    front && !news
      ? {
          items: snap.news.items.filter(matchScope).slice(0, 4),
          total: snap.news.total,
          page: 1,
          page_size: 4,
        }
      : null;

  const tagged: Page | null =
    front && followedTags.length
      ? {
          items: snap.open.items
            .filter((a) => (a.tags ?? []).some((t) => followedTags.includes(t)))
            .slice(0, 4),
          total: 0,
          page: 1,
          page_size: 4,
        }
      : null;

  return {
    data,
    meta: snap.meta,
    closing,
    latestNews,
    popular: snap.tags,
    tagged,
  };
}
