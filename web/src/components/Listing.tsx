import Link from "next/link";
import { connection } from "next/server";
import {
  ClosingHero,
  Feed,
  NewsStrip,
  PreviewProvider,
  TaggedStrip,
} from "@/components/Feed";
import { followOrg } from "@/app/follow/actions";
import { RetryButton } from "@/components/RetryButton";
import { SearchPicker } from "@/components/SearchPicker";
import {
  getAnnouncements,
  getMeta,
  getSnapshotFallback,
  getStats,
  getTags,
  type Announcement,
  type Page,
  type SnapshotData,
} from "@/lib/api";
import { getFollowed, getFollowedTags } from "@/lib/follow";
import { daysLeft, minutesSince, todayBangkok } from "@/lib/format";
import { ADD_FRIEND_URL } from "@/lib/line";

export type Search = Record<string, string | string[] | undefined>;

const FILTER_KEYS = [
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

export function pickFilters(sp: Search): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of FILTER_KEYS) {
    const v = sp[k];
    if (typeof v === "string" && v.trim()) out[k] = v.trim();
  }
  return out;
}

function hrefWith(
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
  return qs ? `${base}?${qs}` : base;
}

export async function StatsStrip({ compact = false }: { compact?: boolean }) {
  await connection();
  const s =
    (await getStats().catch(() => null)) ??
    (await getSnapshotFallback().catch(() => null))?.stats ??
    null;
  if (!s) return null;
  const last = s.sources
    .map((x) => x.last_success_at)
    .filter((x): x is string => Boolean(x))
    .sort()
    .at(-1);
  const minutes = last != null ? minutesSince(last) : null;
  // The collector runs hourly; older than 3 hours means it has stalled, so stop pulsing.
  const fresh = minutes != null && minutes <= 180;
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-muted ${
        compact ? "text-xs sm:text-sm" : "mt-4 text-sm"
      }`}
    >
      <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3 py-1 whitespace-nowrap tabular-nums">
        <span
          aria-hidden
          className={`relative size-2 shrink-0 rounded-full ${fresh ? "live-dot bg-live" : "bg-line-strong"}`}
        />
        {minutes == null
          ? "ยังไม่เคยดึงข้อมูล"
          : `${fresh ? "อัปเดตล่าสุด" : "อัปเดตครั้งสุดท้าย"}\u00A0${agoLabel(minutes)}`}
      </p>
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

function agoLabel(min: number): string {
  if (min < 1) return "เมื่อสักครู่";
  if (min < 60) return `${min} นาทีที่แล้ว`;
  if (min < 60 * 24) return `${Math.floor(min / 60)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(min / 1440)} วันที่แล้ว`;
}

/**
 * "open": things to apply for (front page). "news": general news, no deadlines (/news).
 * Both read the same URL filters; links stay on the zone's own path.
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
  const href = (change: Record<string, string | null>) =>
    hrefWith(current, change, base);
  // Closed announcements are noise for most visits: show open ones unless asked otherwise.
  // News has no deadlines, so it is never filtered by status.
  const status = news ? "all" : (current.status ?? "open");
  await connection(); // "today" must be computed per request, not at build time
  const today = todayBangkok();
  // The front page (no filter, no search) leads with the deadlines closing soonest.
  const front = Object.keys(current).length === 0;
  // Followed sources (cookie) narrow every list unless the visitor picked a pack or asked for all.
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
  // "ที่ติดตาม" with nothing followed yet: show how to start instead of an empty list.
  const onboarding = current.following === "1" && followed.length === 0;
  // `following` is a page state, not an API filter.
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
      return <ApiErrorState hasFilters={Object.keys(current).length > 0} base={base} />;
    }
    ({ data, meta, closing, latestNews, popular, tagged } = resolved);
    staleAt = snap!.generated_at;
  }
  const page = Number(current.page ?? 1);
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  const majors = Object.fromEntries(meta.majors.map((m) => [m.id, m.th]));

  // Year is not a web filter: almost no post names one (those that don't match every year),
  // and half the feed is for teachers. The LINE settings still use year to pick what to send.
  const heading = current.tag
    ? `#${current.tag}`
    : current.q
      ? "ผลการค้นหา"
      : news
        ? "ข่าวล่าสุด"
        : current.category
          ? (meta.categories.find((c) => c.id === current.category)?.th ??
            "ประกาศ")
          : "เปิดรับสมัครล่าสุด";

  const sourceName = (id: string) =>
    meta.sources.find((s) => s.id === id)?.name ?? id;
  // Picking a scope replaces the others.
  const scopeOff = {
    pack: null,
    org: null,
    source: null,
    all: null,
    following: null,
  };
  const picker = (
    <SearchPicker
      label={
        current.org ??
        (current.source ? sourceName(current.source) : "เลือกสถาบัน / แหล่ง")
      }
      active={Boolean(current.org || current.source)}
      title="เลือกสถาบันหรือแหล่งข่าว"
      placeholder="พิมพ์ชื่อมหาวิทยาลัย หรือองค์กร..."
      groups={[
        {
          title: "สถาบัน / องค์กร",
          items: (meta.orgs ?? []).map((o) => ({
            name: o.name,
            count: o.count,
            href: href({ ...scopeOff, org: o.id }),
            active: current.org === o.id,
          })),
        },
        {
          title: "แหล่งข่าว",
          items: meta.sources.map((s) => ({
            name: s.name,
            meta: s.org,
            href: href({ ...scopeOff, source: s.id }),
            active: current.source === s.id,
          })),
        },
      ]}
      footer={{
        href: "/sources/new",
        label: "+ ไม่พบสถาบันของคุณ? เพิ่มลิงก์แหล่งข่าวใหม่",
      }}
    />
  );
  // Tags are many: one pill opens a searchable list instead of a long row of chips.
  const tagPicker = popular.length > 0 && (
    <SearchPicker
      icon="tag"
      label={current.tag ? `#${current.tag}` : "แท็ก"}
      active={Boolean(current.tag)}
      title="เลือกแท็ก"
      placeholder="พิมพ์ชื่อแท็ก เช่น สอบครู, ทุน"
      groups={[
        {
          title: "แท็กยอดนิยม",
          items: popular.map((t) => ({
            name: `#${t.tag}`,
            count: t.count,
            href: href({ tag: t.tag }),
            active: current.tag === t.tag,
          })),
        },
      ]}
    />
  );

  // What is narrowing the list right now, each removable on its own.
  const chips: [string, string][] = [];
  if (current.pack)
    chips.push([
      meta.packs?.find((p) => p.id === current.pack)?.th ?? current.pack,
      href({ pack: null }),
    ]);
  if (current.org) chips.push([current.org, href({ org: null })]);
  if (current.source)
    chips.push([sourceName(current.source), href({ source: null })]);
  if (current.major)
    chips.push([
      majors[current.major] ?? current.major,
      href({ major: null }),
    ]);
  if (current.year)
    chips.push([`ชั้นปี ${current.year}`, href({ year: null })]);
  if (current.tag) chips.push([`#${current.tag}`, href({ tag: null })]);
  if (!news && status !== "open")
    chips.push([STATUS_LABEL[status] ?? status, href({ status: null })]);
  if (current.q) chips.push([`“${current.q}”`, href({ q: null })]);

  const majorPicker = meta.majors.length > 0 && (
    <SearchPicker
      label={current.major ? (majors[current.major] ?? current.major) : "สาขาวิชา"}
      active={Boolean(current.major)}
      title="เลือกสาขาวิชา"
      placeholder="พิมพ์ชื่อสาขา เช่น วิทยาการคอมพิวเตอร์, วิศวกรรม"
      groups={[
        {
          title: "สาขาวิชา",
          items: meta.majors.map((m) => ({
            name: m.th,
            href: href({ major: current.major === m.id ? null : m.id }),
            active: current.major === m.id,
          })),
        },
      ]}
    />
  );

  const quickTags = popular.slice(0, 6);

  const packFilter = (
    <div role="group" aria-label="แหล่ง" className="flex flex-wrap gap-1.5">
      <FilterLink
        href={href({
          ...scopeOff,
          following: followed.length > 0 ? null : "1",
        })}
        active={Boolean(follow) || onboarding}
      >
        ที่ติดตาม{followed.length > 0 && ` (${followed.length})`}
      </FilterLink>
      <FilterLink
        href={href({ ...scopeOff, all: followed.length > 0 ? "1" : null })}
        active={
          !follow &&
          !onboarding &&
          !current.pack &&
          !current.org &&
          !current.source
        }
      >
        ทั้งหมด
      </FilterLink>
      {(meta.packs ?? []).map((p) => (
        <FilterLink
          key={p.id}
          href={href({ ...scopeOff, pack: p.id })}
          active={current.pack === p.id}
        >
          {p.th}
        </FilterLink>
      ))}
      {picker}
    </div>
  );

  return (
    <PreviewProvider
      today={today}
      majors={majors}
      q={current.q}
      followed={followed}
    >
      {staleAt && <DegradedBanner generatedAt={staleAt} />}
      {closing && closing.items.length > 0 && (
        <ClosingHero items={closing.items} total={closing.total} />
      )}
      {tagged && tagged.items.length > 0 && (
        <TaggedStrip items={tagged.items} tags={followedTags} />
      )}
      <section aria-label="รายการประกาศ" aria-live="polite" className="min-w-0">
        <div className="mb-6 border-b border-line pb-4 sm:mb-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
              {heading}
            </h2>
            {!onboarding && (
              <p className="text-sm text-pretty text-muted [overflow-wrap:anywhere]">
                <span className="whitespace-nowrap tabular-nums">
                  พบ {data.total} ประกาศ
                </span>
                {current.q && <> สำหรับ “{current.q}”</>}
              </p>
            )}
          </div>
          {/* Category and search live in the header. Here: 1. whose posts, 2. refinements
              (tags behind a search, status and order as two small switches), 3. what is
              filtering now, each removable. */}
          <div className="mt-3 space-y-3 text-sm">
            {packFilter}
            <div className="flex flex-wrap items-center gap-2">
              {tagPicker}
              {!news && majorPicker}
              {!news && (
                <>
                  <Segmented
                    label="สถานะ"
                    // Phones: tags and order share a line, status gets its own.
                    className="order-2 md:order-none"
                    options={Object.entries(STATUS_SHORT).map(
                      ([id, label]) => ({
                        label,
                        badge:
                          id === "closing" && closing && closing.total > 0
                            ? closing.total
                            : undefined,
                        href: href({ status: id === "open" ? null : id }),
                        active: status === id,
                      }),
                    )}
                  />
                  <Segmented
                    label="เรียงตาม"
                    className="order-1 md:order-none"
                    options={[
                      {
                        label: "ล่าสุด",
                        href: href({ sort: null }),
                        active: (current.sort ?? "new") === "new",
                      },
                      {
                        label: "ใกล้ปิดก่อน",
                        href: href({ sort: "deadline" }),
                        active: current.sort === "deadline",
                      },
                    ]}
                  />
                </>
              )}
            </div>
            {quickTags.length > 0 && (
              <div
                role="group"
                aria-label="แท็กยอดนิยม"
                className="flex flex-wrap items-center gap-1.5"
              >
                {quickTags.map((t) => {
                  const active = current.tag === t.tag;
                  return (
                    <FilterLink
                      key={t.tag}
                      href={href({ tag: active ? null : t.tag })}
                      active={active}
                    >
                      <span>#{t.tag}</span>
                      <span className="ml-1 text-xs tabular-nums opacity-70">
                        {t.count}
                      </span>
                    </FilterLink>
                  );
                })}
              </div>
            )}
            {chips.length > 0 && (
              <div
                role="group"
                aria-label="ตัวกรองที่ใช้อยู่"
                className="flex flex-wrap items-center gap-2"
              >
                {chips.map(([label, to]) => (
                  <Link
                    key={label}
                    href={to}
                    aria-label={`เอาตัวกรอง ${label} ออก`}
                    className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-brand-soft pr-3 pl-3.5 font-medium text-brand transition-transform duration-150 active:scale-95"
                  >
                    <span className="truncate">{label}</span>
                    <svg
                      aria-hidden
                      viewBox="0 0 20 20"
                      className="size-4 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    >
                      <path d="M6 6l8 8M14 6l-8 8" />
                    </svg>
                  </Link>
                ))}
                <Link
                  href={base}
                  className="inline-flex min-h-11 items-center px-2 font-medium whitespace-nowrap text-muted underline-offset-4 hover:text-fg hover:underline"
                >
                  ล้างตัวกรองทั้งหมด
                </Link>
              </div>
            )}
          </div>
        </div>
        {onboarding ? (
          <EmptyFollowing orgs={meta.orgs ?? []} picker={picker} />
        ) : data.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong p-8 text-center text-muted">
            <p className="text-pretty">
              ไม่พบประกาศที่ตรงกับตัวกรองนี้ ลองล้างตัวกรองดูใหม่นะ
            </p>
            <Link
              href={base}
              className="mt-2 inline-flex min-h-11 items-center px-3 font-medium whitespace-nowrap text-brand underline underline-offset-4"
            >
              ล้างตัวกรองทั้งหมด
            </Link>
          </div>
        ) : (
          <Feed
            items={data.items}
            eager={!closing?.items.length && !tagged?.items.length}
          />
        )}
        {pages > 1 && !onboarding && (
          <nav
            className="mt-6 flex items-center justify-between text-sm"
            aria-label="หน้า"
          >
            {page > 1 ? (
              <Link className={PAGER} href={href({ page: String(page - 1) })}>
                ← ก่อนหน้า
              </Link>
            ) : (
              <span />
            )}
            <span className="whitespace-nowrap text-muted tabular-nums">
              หน้า {page} / {pages}
            </span>
            {page < pages ? (
              <Link className={PAGER} href={href({ page: String(page + 1) })}>
                ถัดไป →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </section>
      {latestNews && latestNews.items.length > 0 && (
        <NewsStrip items={latestNews.items} />
      )}
    </PreviewProvider>
  );
}

const PAGER =
  "inline-flex min-h-11 items-center rounded-xl border border-line-strong bg-surface px-4 whitespace-nowrap transition-colors hover:border-brand hover:text-brand";

const STATUS_LABEL: Record<string, string> = {
  open: "ยังเปิดรับ",
  closing: "ปิดรับใน 14 วัน",
  all: "รวมที่ปิดแล้ว",
};
// Shorter labels inside the status switch.
const STATUS_SHORT: Record<string, string> = {
  open: "ยังเปิดรับ",
  closing: "ปิดใน 14 วัน",
  all: "รวมที่ปิดแล้ว",
};

/** Two or three choices of one setting, joined into a single control. */
function Segmented({
  label,
  options,
  className = "",
}: {
  label: string;
  options: { label: string; badge?: number; href: string; active: boolean }[];
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex max-w-full snap-x snap-proximity overflow-x-auto rounded-full border border-line bg-surface [scrollbar-width:none] ${className}`}
    >
      {options.map((o) => (
        <Link
          key={o.label}
          href={o.href}
          aria-current={o.active ? "page" : undefined}
          className={`inline-flex min-h-11 shrink-0 snap-start items-center gap-1 rounded-full px-3.5 whitespace-nowrap transition-[background-color,color] duration-150 active:scale-95 ${
            o.active
              ? "bg-brand-soft font-medium text-brand"
              : "text-muted hover:text-fg"
          }`}
        >
          <span>{o.label}</span>
          {o.badge != null && (
            <span className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[11px] leading-none font-semibold text-danger tabular-nums">
              {o.badge}
            </span>
          )}
        </Link>
      ))}
    </div>
  );
}

function FilterLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`inline-flex min-h-11 items-center rounded-full border px-3.5 transition-[transform,background-color,color,border-color] duration-150 active:scale-95 ${
        active
          ? "border-brand bg-brand-soft font-medium text-brand"
          : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg"
      }`}
    >
      {children}
    </Link>
  );
}

export function ListSkeleton() {
  return (
    // Same grid and card shape as <Feed>, so nothing jumps when the list arrives.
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

const LINE_OA_URL = ADD_FRIEND_URL || "https://line.me/R/ti/p/@524osura";

function formatSnapshotTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "ล่าสุด";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);
}

function DegradedBanner({ generatedAt }: { generatedAt: string }) {
  return (
    <div
      role="status"
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2/80 px-4 py-3 text-sm"
    >
      <p className="min-w-0 flex-1 text-pretty text-muted">
        <span className="font-medium text-fg">
          ระบบหลักตอบช้าชั่วคราว
        </span>{" "}
        ตอนนี้แสดงประกาศจากข้อมูลสำรองเมื่อ{" "}
        <span className="font-medium text-fg tabular-nums">
          {formatSnapshotTime(generatedAt)}
        </span>{" "}
        เพื่อให้ยังดูประกาศได้ต่อเนื่อง
      </p>
      <RetryButton label="อัปเดตล่าสุด" variant="subtle" />
    </div>
  );
}

function ApiErrorState({
  hasFilters,
  base,
}: {
  hasFilters: boolean;
  base: string;
}) {
  return (
    <section
      role="status"
      aria-label="โหลดประกาศไม่สำเร็จ"
      className="rounded-2xl border border-line bg-surface p-6 shadow-card sm:p-8"
    >
      <h2 className="text-lg leading-[1.3] font-semibold text-balance text-fg">
        ตอนนี้ดึงรายการประกาศไม่สำเร็จ
      </h2>
      <p className="mt-2 max-w-[60ch] text-sm leading-[1.6] text-pretty text-muted">
        เซิร์ฟเวอร์อาจกำลังพักหรือเริ่มทำงานใหม่อยู่ กดลองโหลดอีกครั้งในอีกสักครู่
        หรือแอด LINE OA{" "}
        <span className="font-medium text-fg">@524osura</span>{" "}
        ไว้รับแจ้งเตือนก่อนปิดรับได้เลย
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <RetryButton label="ลองโหลดใหม่" variant="primary" />
        <a
          href={LINE_OA_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-xl bg-line-green px-4 text-sm font-semibold text-line-green-fg whitespace-nowrap transition-transform duration-150 active:scale-95"
        >
          เปิด LINE OA (@524osura)
        </a>
        {hasFilters && (
          <Link
            href={base}
            className="inline-flex min-h-11 items-center px-2 text-sm font-medium whitespace-nowrap text-brand underline underline-offset-4"
          >
            ดูประกาศทั้งหมด
          </Link>
        )}
      </div>
    </section>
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
