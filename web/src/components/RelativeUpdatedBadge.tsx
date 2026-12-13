"use client";

import { useEffect, useState } from "react";
import { minutesSince } from "@/lib/format";

function agoLabel(min: number): string {
  if (min < 1) return "เมื่อสักครู่";
  if (min < 60) return `${min} นาทีที่แล้ว`;
  if (min < 60 * 24) return `${Math.floor(min / 60)} ชั่วโมงที่แล้ว`;
  return `${Math.floor(min / 1440)} วันที่แล้ว`;
}

export function RelativeUpdatedBadge({
  lastSuccessAt,
}: {
  lastSuccessAt: string | null;
}) {
  const [minutes, setMinutes] = useState<number | null>(null);

  useEffect(() => {
    if (!lastSuccessAt) return;
    const update = () => setMinutes(minutesSince(lastSuccessAt));
    update();
    const id = window.setInterval(update, 60_000);
    return () => window.clearInterval(id);
  }, [lastSuccessAt]);

  if (!lastSuccessAt) {
    return (
      <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3 py-1 whitespace-nowrap tabular-nums">
        <span
          aria-hidden
          className="relative size-2 shrink-0 rounded-full bg-line-strong"
        />
        ยังไม่เคยดึงข้อมูล
      </p>
    );
  }

  // The collector runs hourly; older than 3 hours means it has stalled, so stop pulsing.
  const fresh = minutes === null || minutes <= 180;
  const label =
    minutes === null
      ? "อัปเดตล่าสุด"
      : `${fresh ? "อัปเดตล่าสุด" : "อัปเดตครั้งสุดท้าย"}\u00A0${agoLabel(minutes)}`;

  return (
    <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2/70 px-3 py-1 whitespace-nowrap tabular-nums">
      <span
        aria-hidden
        className={`relative size-2 shrink-0 rounded-full ${fresh ? "live-dot bg-live" : "bg-line-strong"}`}
      />
      {label}
    </p>
  );
}
