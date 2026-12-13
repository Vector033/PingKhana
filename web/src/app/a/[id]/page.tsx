import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  BulletCheckIcon,
  CategoryChip,
  SourceTrustPill,
} from "@/components/AnnouncementCard";
import { AnnouncementDetails } from "@/components/AnnouncementDetails";
import { FollowButton } from "@/components/FollowButton";
import { remindBlockedReason, RemindSlot } from "@/components/RemindButton";
import { ShareRow } from "@/components/ShareRow";
import { TagLinks } from "@/components/TagLinks";
import { Thumb } from "@/components/Thumb";
import { getAnnouncement, getMeta } from "@/lib/api";
import { thDate, tidyWrap, todayBangkok } from "@/lib/format";
import { safeHttpUrl } from "@/lib/share";

export async function generateMetadata({
  params,
}: PageProps<"/a/[id]">): Promise<Metadata> {
  const { id } = await params;
  const a = await getAnnouncement(id).catch(() => null);
  if (!a) return { title: "ไม่พบประกาศ" };
  const description =
    (a.deadline ? `ปิดรับ ${thDate(a.deadline)} · ` : "") +
    (a.summary_th ?? a.source_name).slice(0, 160);
  return {
    title: a.title.slice(0, 90),
    description,
    openGraph: {
      title: a.title,
      description,
      images: a.image_url ? [{ url: a.image_url }] : undefined,
    },
  };
}

export default function AnnouncementPage({ params }: PageProps<"/a/[id]">) {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-xl border border-line bg-surface" />
      }
    >
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CachedDetail id={id} />;
}

async function CachedDetail({ id }: { id: string }) {
  "use cache";
  cacheLife({ stale: 300, revalidate: 1800, expire: 86400 });
  cacheTag("announcements");

  const [a, meta] = await Promise.all([getAnnouncement(id), getMeta()]);
  if (!a) notFound();
  const today = todayBangkok();
  const majors = Object.fromEntries(meta.majors.map((m) => [m.id, m.th]));
  const canRemind = remindBlockedReason(a.deadline, today) === null;
  // General news has no deadline to remind about, so no reminder block (as in the drawer).
  const isNews = a.category === "general" && !a.deadline;

  const points = (a.summary_th ?? "")
    .split(/\n+/)
    .map((s) => s.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);

  return (
    <article className="mx-auto max-w-2xl pb-4">
      <Link
        href="/"
        className="-ml-2 inline-flex min-h-11 items-center px-2 text-sm whitespace-nowrap text-muted hover:text-fg"
      >
        ← ประกาศทั้งหมด
      </Link>
      <div className="mt-4 flex flex-wrap items-center gap-2.5">
        <CategoryChip category={a.category} label={a.category_th} />
        <SourceTrustPill
          name={a.source_name}
          publishedOn={a.published_on}
          platform={a.platform}
        />
        <FollowButton
          id={a.source_id}
          name={a.source_name}
          following={false}
          className="-my-2.5 -ml-1.5"
        />
      </div>
      <h1 className="mt-3 text-2xl leading-[1.3] font-semibold tracking-[-0.02em] text-balance [overflow-wrap:anywhere]">
        {tidyWrap(a.title)}
      </h1>

      {a.image_url && (
        <Thumb
          src={a.image_url}
          category={a.category}
          label={a.category_th}
          sizes="(min-width: 768px) 672px, 100vw"
          eager
          className="mt-6 aspect-[16/9] rounded-2xl border border-line"
        />
      )}

      {points.length > 0 && (
        <section className="mt-6" aria-labelledby="detail-summary-heading">
          <h2
            id="detail-summary-heading"
            className="text-sm font-medium text-muted"
          >
            สรุป
          </h2>
          {points.length > 1 ? (
            <ul className="mt-2 max-w-[65ch] space-y-2 leading-[1.6] text-pretty [overflow-wrap:anywhere]">
              {points.map((p, idx) => (
                <li key={`${idx}-${p}`} className="flex items-start gap-2.5">
                  <BulletCheckIcon />
                  <span>{tidyWrap(p)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 max-w-[65ch] leading-[1.6] text-pretty [overflow-wrap:anywhere]">
              {tidyWrap(points[0])}
            </p>
          )}
        </section>
      )}

      <div className="mt-6">
        <AnnouncementDetails
          a={a}
          today={today}
          majors={majors}
          variant="page"
        />
      </div>

      <div className="contents sm:mt-6 sm:flex sm:flex-row sm:items-start sm:gap-3">
        {/* Phones: the LINE button rides the bottom edge. A "cannot remind" note is not an
            action, so it stays in the flow instead of floating over the text.
            Bar radius = button radius (12px) + padding (12px). */}
        {!isNews && (
          <div
            className={
              canRemind
                ? "sticky bottom-3 z-10 mt-6 rounded-3xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur-md sm:static sm:mt-0 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none"
                : "mt-6 sm:mt-0"
            }
          >
            <RemindSlot
              id={a.id}
              deadline={a.deadline}
              today={today}
              className="w-full sm:w-auto"
            />
          </div>
        )}
        {safeHttpUrl(a.url) && (
          <a
            href={safeHttpUrl(a.url)!}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-3 flex min-h-12 w-full shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface px-5 font-medium whitespace-nowrap hover:border-brand hover:text-brand sm:mt-0 sm:inline-flex sm:w-auto"
          >
            เปิดประกาศต้นทาง ↗
          </a>
        )}
      </div>
      <div className="mt-3">
        <ShareRow a={a} today={today} />
      </div>
      <div className="mt-4">
        <TagLinks a={a} />
      </div>
      {a.also_on && (
        <p className="mt-4 text-sm text-pretty text-muted">
          ประกาศนี้ลงในเว็บอื่นด้วย:{" "}
          {a.also_on
            .filter((o) => safeHttpUrl(o.url))
            .map((o, i) => (
              <span key={o.url}>
                {i > 0 && ", "}
                <a
                  href={safeHttpUrl(o.url)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-fg underline underline-offset-2 hover:text-brand"
                >
                  {o.source_name}
                </a>
              </span>
            ))}
        </p>
      )}
    </article>
  );
}
