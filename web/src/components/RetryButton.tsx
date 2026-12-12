"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

export function RetryButton({
  label = "ลองโหลดใหม่",
  variant = "primary",
}: {
  label?: string;
  variant?: "primary" | "subtle";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => startTransition(() => router.refresh())}
      className={
        variant === "primary"
          ? "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand px-4 text-sm font-medium text-brand-fg transition-transform duration-150 active:scale-95 disabled:opacity-60"
          : "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface px-3.5 text-sm font-medium text-fg whitespace-nowrap transition-[border-color,color,transform] duration-150 hover:border-brand hover:text-brand active:scale-95 disabled:opacity-60"
      }
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className={`size-4 shrink-0 ${pending ? "animate-spin motion-reduce:animate-none" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <path d="M21 3v6h-6" />
      </svg>
      <span>{pending ? "กำลังโหลด..." : label}</span>
    </button>
  );
}
