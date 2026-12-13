"use client";

import Link from "next/link";
import {
  ClosingHero,
  Feed,
  NewsStrip,
  PreviewProvider,
  TaggedStrip,
} from "@/components/Feed";
import { OrgPicker } from "@/components/OrgPicker";
import { RetryButton } from "@/components/RetryButton";
import { SearchPicker } from "@/components/SearchPicker";
import type { Meta, Page } from "@/lib/api";
import {
  hrefWith,
  LINE_OA_URL,
  STATUS_LABEL,
  STATUS_SHORT,
} from "@/lib/filters";
import { useFollowCookie } from "@/lib/follow-client";

const PAGER =
  "inline-flex min-h-11 items-center rounded-xl border border-line-strong bg-surface px-4 whitespace-nowrap transition-colors hover:border-brand hover:text-brand";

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

export function ApiErrorState({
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
          rel="nofollow"
          prefetch={false}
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
      rel="nofollow"
      prefetch={false}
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

export function ListingContent({
  zone,
  current,
  data,
  meta,
  closing,
  latestNews,
  popular,
  tagged,
  followed: initialFollowed,
  followedTags,
  follow,
  onboarding,
  today,
  staleAt,
  emptyFollowing,
}: {
  zone: "open" | "news";
  current: Record<string, string>;
  data: Page;
  meta: Meta;
  closing: Page | null;
  latestNews: Page | null;
  popular: { tag: string; count: number }[];
  tagged: Page | null;
  followed: string[];
  followedTags: string[];
  follow: string | null;
  onboarding: boolean;
  today: string;
  staleAt: string | null;
  emptyFollowing?: React.ReactNode;
}) {
  const liveFollowed = useFollowCookie(initialFollowed);

  const news = zone === "news";
  const base = news ? "/news" : "/";
  const status = news ? "all" : (current.status ?? "open");
  const href = (change: Record<string, string | null>) =>
    hrefWith(current, change, base);

  const page = Number(current.page ?? 1);
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  const majors = Object.fromEntries(meta.majors.map((m) => [m.id, m.th]));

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

  const scopeOff = {
    pack: null,
    org: null,
    source: null,
    all: null,
    following: null,
  };
  const picker = <OrgPicker current={current} meta={meta} base={base} />;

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
  const shownCount = Math.max(liveFollowed.length, initialFollowed.length);

  const packFilter = (
    <div role="group" aria-label="แหล่ง" className="flex flex-wrap gap-1.5">
      <FilterLink
        href={href({
          ...scopeOff,
          following: shownCount > 0 ? null : "1",
        })}
        active={Boolean(follow) || onboarding}
      >
        ที่ติดตาม{shownCount > 0 && ` (${shownCount})`}
      </FilterLink>
      <FilterLink
        href={href({ ...scopeOff, all: shownCount > 0 ? "1" : null })}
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
      followed={initialFollowed}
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
          <div className="mt-3 space-y-3 text-sm">
            {packFilter}
            <div className="flex flex-wrap items-center gap-2">
              {tagPicker}
              {!news && majorPicker}
              {!news && (
                <>
                  <Segmented
                    label="สถานะ"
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
                    rel="nofollow"
                    prefetch={false}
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
        {onboarding && emptyFollowing ? (
          emptyFollowing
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
              <Link
                className={PAGER}
                rel="nofollow"
                prefetch={false}
                href={href({ page: String(page - 1) })}
              >
                ← ก่อนหน้า
              </Link>
            ) : (
              <span />
            )}
            <span className="whitespace-nowrap text-muted tabular-nums">
              หน้า {page} / {pages}
            </span>
            {page < pages ? (
              <Link
                className={PAGER}
                rel="nofollow"
                prefetch={false}
                href={href({ page: String(page + 1) })}
              >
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
