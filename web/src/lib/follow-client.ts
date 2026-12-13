"use client";

import { useSyncExternalStore } from "react";
import { todayBangkok } from "@/lib/format";

export const FOLLOW_EVENT = "pk-follow-updated";

const EMPTY: string[] = [];

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length);
    }
  }
  return "";
}

let cachedFollowRaw = "";
let cachedFollowVal: string[] = EMPTY;

export function readFollowCookie(): string[] {
  const raw = readCookie("pk_follow");
  if (!raw) return EMPTY;
  if (raw === cachedFollowRaw) return cachedFollowVal;
  cachedFollowRaw = raw;
  cachedFollowVal = decodeURIComponent(raw)
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9_-]{1,64}$/.test(s))
    .slice(0, 100);
  return cachedFollowVal;
}

let cachedTagsRaw = "";
let cachedTagsVal: string[] = EMPTY;

export function readTagsCookie(): string[] {
  const raw = readCookie("pk_tags");
  if (!raw) return EMPTY;
  if (raw === cachedTagsRaw) return cachedTagsVal;
  cachedTagsRaw = raw;
  let decoded = raw;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  cachedTagsVal = decoded
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 32)
    .slice(0, 30);
  return cachedTagsVal;
}

export function notifyFollowUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(FOLLOW_EVENT));
  }
}

export function subscribeFollowCookies(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(FOLLOW_EVENT, onChange);
  return () => window.removeEventListener(FOLLOW_EVENT, onChange);
}

const noopSubscribe = () => () => {};

export function useTodayBangkok(initialToday: string): string {
  return useSyncExternalStore(
    noopSubscribe,
    () => todayBangkok(),
    () => initialToday,
  );
}

export function useFollowCookie(fallback: string[] = EMPTY): string[] {
  return useSyncExternalStore(
    subscribeFollowCookies,
    readFollowCookie,
    () => fallback,
  );
}

export function useTagsCookie(): string[] {
  return useSyncExternalStore(
    subscribeFollowCookies,
    readTagsCookie,
    () => EMPTY,
  );
}
