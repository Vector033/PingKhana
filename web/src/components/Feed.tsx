"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnnouncementCard,
  BulletCheckIcon,
  CategoryChip,
  CompactCard,
  LeadCard,
  SourceTrustPill,
} from "@/components/AnnouncementCard";
import { AnnouncementDetails } from "@/components/AnnouncementDetails";
import { FollowButton } from "@/components/FollowButton";
import { Thumb } from "@/components/Thumb";
import { RemindSlot } from "@/components/RemindButton";
import { CalendarIcon, ShareRow } from "@/components/ShareRow";
import { TagLinks } from "@/components/TagLinks";
import type { Announcement } from "@/lib/api";
import { useFollowCookie, useTodayBangkok } from "@/lib/follow-client";
import { daysLeft, thDate, tidyWrap } from "@/lib/format";
import { googleCalendarUrl, safeHttpUrl } from "@/lib/share";

type Ctx = {
  open: (a: Announcement) => void;
  today: string;
  majors: Record<string, string>;
  q?: string;
  /** Source ids the visitor follows (cookie), for the bookmark on each card. */
  followed: string[];
};
const PreviewCtx = createContext<Ctx | null>(null);

function usePreview(): Ctx {
  const c = useContext(PreviewCtx);
  if (!c) throw new Error("usePreview outside PreviewProvider");
  return c;
}

/** One quick-preview drawer for everything inside. Without JS every card is a plain link. */
export function PreviewProvider({
  today: initialToday,
  majors,
  q,
  followed: initialFollowed,
  children,
}: {
  today: string;
  majors: Record<string, string>;
  q?: string;
  followed: string[];
  children: React.ReactNode;
}) {
  const [current, setCurrent] = useState<Announcement | null>(null);
  const today = useTodayBangkok(initialToday);
  const followed = useFollowCookie(initialFollowed);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const d = dialog.current;
    if (current && d && !d.open) {
      d.showModal();
      // Start on the title (read out by screen readers) rather than ringing the close button.
      d.querySelector<HTMLElement>("#preview-title")?.focus();
    }
  }, [current]);

  const open = useCallback((a: Announcement) => {
    opener.current = document.activeElement as HTMLElement | null;
    setCurrent(a);
  }, []);
  const ctx = useMemo(
    () => ({ open, today, majors, q, followed }),
    [open, today, majors, q, followed],
  );

  function close() {
    dialog.current?.close();
  }

  // Phones: drag the sheet's header down to dismiss it, like a native bottom sheet.
  const drag = useRef<{ y: number; dy: number } | null>(null);
  function endDrag(el: HTMLDialogElement, cancelled = false) {
    const far = !cancelled && (drag.current?.dy ?? 0) > 90;
    drag.current = null;
    el.style.transition = "transform 0.2s ease";
    if (far) close();
    else el.style.transform = "";
  }

  return (
    <PreviewCtx.Provider value={ctx}>
      {children}
      <dialog
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-title"
        className="drawer"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClose={(e) => {
          e.currentTarget.style.transform = "";
          e.currentTarget.style.transition = "";
          setCurrent(null);
          if (opener.current?.isConnected) opener.current.focus();
        }}
        onPointerDown={(e) => {
          const t = e.target as HTMLElement;
          if (
            e.pointerType === "mouse" ||
            !t.closest("[data-sheet-handle]") ||
            t.closest("a, button") ||
            window.matchMedia("(min-width: 768px)").matches
          )
            return;
          drag.current = { y: e.clientY, dy: 0 };
          e.currentTarget.style.transition = "none";
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Synthetic pointers (tests) cannot be captured; moves still arrive here.
          }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          drag.current.dy = Math.max(0, e.clientY - drag.current.y);
          e.currentTarget.style.transform = `translateY(${drag.current.dy}px)`;
        }}
        onPointerUp={(e) => drag.current && endDrag(e.currentTarget)}
        onPointerCancel={(e) => drag.current && endDrag(e.currentTarget, true)}
        // A click on the backdrop lands on the <dialog> itself.
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        {current && (
          <Preview
            a={current}
            today={today}
            majors={majors}
            following={followed.includes(current.source_id)}
            onClose={close}
          />
        )}
      </dialog>
    </PreviewCtx.Provider>
  );
}

/**
 * The main list: image cards, three columns on desktop with uniform 16px/24px alignment rails.
 * `eager`: this list starts the page (nothing above it), so its first row holds the LCP poster.
 */
export function Feed({
  items,
  eager = false,
}: {
  items: Announcement[];
  eager?: boolean;
}) {
  const { open, today, majors, q, followed } = usePreview();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
      {items.map((a, i) => (
        <AnnouncementCard
          key={a.id}
          a={a}
          today={today}
          index={i}
          q={q}
          majors={majors}
          onOpen={open}
          eager={eager && i < 3}
          following={followed.includes(a.source_id)}
        />
      ))}
    </div>
  );
}

/** Front page: open posts with a tag the visitor follows, whatever the source. */
export function TaggedStrip({
  items,
  tags,
}: {
  items: Announcement[];
  tags: string[];
}) {
  const { open, today } = usePreview();
  return (
    <section aria-labelledby="tagged-title" className="mb-10">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-line pb-3">
        <h2
          id="tagged-title"
          className="text-xl font-semibold tracking-tight sm:text-2xl"
        >
          ตามแท็กที่ติดตาม
        </h2>
        <p className="text-sm text-pretty text-muted">
          {tags
            .slice(0, 4)
            .map((t) => `#${t}`)
            .join(" ")}
          {tags.length > 4 ? ` และอีก\u00A0${tags.length - 4}` : ""} ·{" "}
          <Link
            href="/follow"
            className="whitespace-nowrap text-brand hover:underline"
          >
            แก้ไข
          </Link>
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map((a, i) => (
          <li key={a.id}>
            <CompactCard a={a} today={today} index={i} onOpen={open} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Front page, under the list: the latest news, with a way into /news. */
export function NewsStrip({ items }: { items: Announcement[] }) {
  const { open, today } = usePreview();
  return (
    <section aria-labelledby="news-title" className="mt-12">
      <div className="mb-3 flex items-end justify-between gap-3 border-b border-line pb-3">
        <h2
          id="news-title"
          className="text-xl font-semibold tracking-tight sm:text-2xl"
        >
          ข่าวสาร
        </h2>
        <Link
          href="/news"
          className="inline-flex min-h-11 items-center text-sm font-medium whitespace-nowrap text-brand hover:underline"
        >
          ดูข่าวทั้งหมด →
        </Link>
      </div>
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map((a, i) => (
          <li key={a.id}>
            <CompactCard a={a} today={today} index={i} onOpen={open} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Front-page lead: the soonest deadline as a big poster, the next few beside it. */
export function ClosingHero({
  items,
  total,
}: {
  items: Announcement[];
  total?: number;
}) {
  const { open, today, majors, followed } = usePreview();
  const [lead, ...rest] = items;
  if (!lead) return null;
  const count = total ?? items.length;
  return (
    <section aria-labelledby="closing-title" className="mb-10">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            id="closing-title"
            className="inline-flex items-center text-xl font-semibold tracking-tight whitespace-nowrap sm:text-2xl"
          >
            <span
              className="live-dot relative mr-2.5 inline-block size-2.5 shrink-0 rounded-full bg-danger"
              aria-hidden
            />
            ใกล้ปิดรับ
          </h2>
          {count > 0 && (
            <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-medium text-danger tabular-nums">
              {count} รายการใน 14 วัน
            </span>
          )}
        </div>
        <Link
          href="/filter?status=closing&sort=deadline"
          rel="nofollow"
          prefetch={false}
          className="inline-flex min-h-11 items-center text-sm font-medium whitespace-nowrap text-brand hover:underline"
        >
          ดูทั้งหมด →
        </Link>
      </div>
      <div
        className={
          rest.length
            ? "grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]"
            : "max-w-3xl"
        }
      >
        <LeadCard
          a={lead}
          today={today}
          majors={majors}
          onOpen={open}
          following={followed.includes(lead.source_id)}
        />
        {rest.length > 0 && (
          <ol className="grid grid-cols-1 content-start gap-3">
            {rest.map((a, i) => (
              <li key={a.id}>
                <CompactCard a={a} today={today} index={i + 1} onOpen={open} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function Preview({
  a,
  today,
  majors,
  following,
  onClose,
}: {
  a: Announcement;
  today: string;
  majors: Record<string, string>;
  following: boolean;
  onClose: () => void;
}) {
  // General news has no deadline, eligibility or reminder to show.
  const isNews = a.category === "general" && !a.deadline;
  const calendar =
    a.deadline && daysLeft(a.deadline, today) >= 0 ? googleCalendarUrl(a) : null;
  // Summaries are 2-3 lines; show up to 3 clean bullets when multiple lines exist.
  const points = (a.summary_th ?? "")
    .split(/\n+/)
    .map((s) => s.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);

  return (
    <>
      {/* data-sheet-handle: drag here to dismiss on phones (touch-none stops the page scrolling). */}
      <div
        data-sheet-handle
        className="sticky top-0 z-10 touch-none border-b border-line bg-surface/95 px-5 pt-2.5 pb-3 backdrop-blur-md md:touch-auto md:pt-4"
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-2 h-1 w-10 rounded-full bg-line-strong md:hidden"
        />
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <CategoryChip category={a.category} label={a.category_th} />
              <SourceTrustPill
                name={a.source_name}
                publishedOn={a.published_on}
                platform={a.platform}
              />
            </div>
            <h2
              id="preview-title"
              tabIndex={-1}
              title={a.title}
              className="mt-2 line-clamp-4 text-lg leading-[1.3] font-semibold tracking-[-0.015em] text-balance outline-none [overflow-wrap:anywhere]"
            >
              {tidyWrap(a.title)}
            </h2>
          </div>
          <div className="-mt-1 -mr-2 flex shrink-0">
            <FollowButton
              id={a.source_id}
              name={a.source_name}
              following={following}
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิด"
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <svg
                aria-hidden
                viewBox="0 0 20 20"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div className="touch-scroll flex-1 overflow-y-auto px-5 py-4">
        {a.image_url && (
          <Thumb
            src={a.image_url}
            category={a.category}
            label={a.category_th}
            sizes="(min-width: 768px) 440px, 100vw"
            className="mb-4 aspect-[16/9] rounded-xl"
          />
        )}
        <section aria-labelledby="pv-sum">
          <h3 id="pv-sum" className="text-sm font-medium text-muted">
            สรุป
          </h3>
          {points.length > 1 ? (
            <ul className="mt-2 max-w-[65ch] space-y-2 leading-[1.6] text-pretty [overflow-wrap:anywhere]">
              {points.slice(0, 3).map((p, idx) => (
                <li key={`${idx}-${p}`} className="flex items-start gap-2">
                  <BulletCheckIcon />
                  <span>{tidyWrap(p)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 max-w-[65ch] leading-[1.6] text-pretty [overflow-wrap:anywhere]">
              {points[0] ? tidyWrap(points[0]) : "ยังไม่มีสรุป เปิดอ่านที่ประกาศต้นทาง"}
            </p>
          )}
        </section>
        {a.tags?.length ? (
          <div className="mt-3">
            <TagLinks a={a} />
          </div>
        ) : null}

        <div className="mt-5">
          <AnnouncementDetails
            a={a}
            today={today}
            majors={majors}
            variant="drawer"
          />
        </div>
        <div className="mt-5">
          <ShareRow a={a} today={today} includeCalendar={false} />
        </div>
      </div>

      <div className="space-y-2 border-t border-line bg-surface/95 px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-md">
        {isNews ? (
          a.published_on && (
            <p className="text-sm text-muted">
              ประกาศเมื่อ {thDate(a.published_on)}
            </p>
          )
        ) : (
          <RemindSlot
            id={a.id}
            deadline={a.deadline}
            today={today}
            className="w-full"
          />
        )}
        {calendar && (
          <div className="grid grid-cols-2 gap-2 text-sm">
            <a
              href={calendar}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line-strong px-3 font-medium whitespace-nowrap transition-colors hover:border-brand hover:text-brand"
            >
              <CalendarIcon />
              Google Calendar
            </a>
            <a
              href={`/a/${a.id}/ics`}
              download
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line-strong px-3 font-medium whitespace-nowrap transition-colors hover:border-brand hover:text-brand"
            >
              <CalendarIcon />
              ไฟล์ปฏิทิน (.ics)
            </a>
          </div>
        )}
        <div className="flex gap-2 text-sm">
          {safeHttpUrl(a.url) && (
            <a
              href={safeHttpUrl(a.url)!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-line-strong px-3 font-medium whitespace-nowrap transition-colors hover:border-brand hover:text-brand"
            >
              ประกาศต้นทาง ↗
            </a>
          )}
          <Link
            href={`/a/${a.id}`}
            onClick={onClose}
            className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl border border-line-strong px-3 font-medium whitespace-nowrap transition-colors hover:border-brand hover:text-brand"
          >
            หน้าเต็ม
          </Link>
        </div>
        <p className="text-xs text-balance text-muted">
          อ่านจากเว็บอัตโนมัติ ไม่ใช่ช่องทางทางการ ตรวจที่ประกาศต้นทางก่อนสมัคร
        </p>
      </div>
    </>
  );
}
