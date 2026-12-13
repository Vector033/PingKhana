"use client";

import { useEffect, useMemo, useState } from "react";
import { ListingContent } from "@/components/ListingContent";
import { API } from "@/lib/account";
import type { Meta, Page } from "@/lib/api";
import {
  useFollowCookie,
  useTagsCookie,
  useTodayBangkok,
} from "@/lib/follow-client";

type PersonalState = {
  key: string;
  data: Page;
  closing: Page | null;
  latestNews: Page | null;
  tagged: Page | null;
};

async function fetchPublicPage(
  query: string,
  signal: AbortSignal,
): Promise<Page | null> {
  try {
    const res = await fetch(`${API}/api/announcements?${query}`, { signal });
    if (!res.ok) return null;
    return (await res.json()) as Page;
  } catch {
    return null;
  }
}

export function DefaultFeedClient({
  zone,
  initialData,
  initialClosing,
  initialLatestNews,
  meta,
  popular,
  today: initialToday,
  staleAt,
}: {
  zone: "open" | "news";
  initialData: Page;
  initialClosing: Page | null;
  initialLatestNews: Page | null;
  meta: Meta;
  popular: { tag: string; count: number }[];
  today: string;
  staleAt: string | null;
}) {
  const followed = useFollowCookie();
  const followedTags = useTagsCookie();
  const today = useTodayBangkok(initialToday);
  const [fetched, setFetched] = useState<PersonalState | null>(null);

  const followParam = followed.length > 0 ? followed.join(",") : null;
  const tagsParam = followedTags.length > 0 ? followedTags.join(",") : "";
  const requestKey = `${zone}|${followParam ?? ""}|${tagsParam}`;
  const news = zone === "news";

  useEffect(() => {
    if (followed.length === 0 && followedTags.length === 0) {
      return;
    }
    const ac = new AbortController();
    const withFollow = (qs: string) =>
      followParam ? `${qs}&sources=${encodeURIComponent(followParam)}` : qs;

    (async () => {
      const mainQuery = new URLSearchParams({
        page_size: news ? "21" : "20",
        status: news ? "all" : "open",
        kind: zone,
        ...(followParam ? { sources: followParam } : {}),
      }).toString();

      const [nextData, nextClosing, nextNews, nextTagged] = await Promise.all([
        followParam ? fetchPublicPage(mainQuery, ac.signal) : Promise.resolve(null),
        followParam && !news
          ? fetchPublicPage(
              withFollow("kind=open&status=closing&sort=deadline&page_size=4"),
              ac.signal,
            )
          : Promise.resolve(null),
        followParam && !news
          ? fetchPublicPage(withFollow("kind=news&page_size=4"), ac.signal)
          : Promise.resolve(null),
        !news && followedTags.length > 0
          ? fetchPublicPage(
              `status=open&page_size=4&tags=${encodeURIComponent(followedTags.join(","))}`,
              ac.signal,
            )
          : Promise.resolve(null),
      ]);

      if (ac.signal.aborted) return;
      if (nextData || nextClosing || nextNews || nextTagged) {
        setFetched({
          key: requestKey,
          data: nextData ?? initialData,
          closing: nextClosing ?? initialClosing,
          latestNews: nextNews ?? initialLatestNews,
          tagged: nextTagged,
        });
      }
    })();

    return () => ac.abort();
  }, [
    followParam,
    followed.length,
    followedTags,
    initialClosing,
    initialData,
    initialLatestNews,
    news,
    requestKey,
    zone,
  ]);

  // Immediate client-side filtering fallback from cached SSR items while API loads or if offline.
  const active = useMemo(() => {
    if (followed.length === 0 && followedTags.length === 0) {
      return {
        data: initialData,
        closing: initialClosing,
        latestNews: initialLatestNews,
        tagged: null,
      };
    }
    if (fetched && fetched.key === requestKey) return fetched;
    const followSet = followed.length > 0 ? new Set(followed) : null;
    const filterPage = (p: Page | null): Page | null => {
      if (!p || !followSet) return p;
      const items = p.items.filter((a) => followSet.has(a.source_id));
      return { ...p, items, total: items.length };
    };
    const tagMatches =
      !news && followedTags.length > 0
        ? initialData.items
            .filter((a) => (a.tags ?? []).some((t) => followedTags.includes(t)))
            .slice(0, 4)
        : [];
    return {
      data: filterPage(initialData) ?? initialData,
      closing: filterPage(initialClosing),
      latestNews: filterPage(initialLatestNews),
      tagged:
        tagMatches.length > 0
          ? { items: tagMatches, total: tagMatches.length, page: 1, page_size: 4 }
          : null,
    };
  }, [
    fetched,
    followed,
    followedTags,
    initialClosing,
    initialData,
    initialLatestNews,
    news,
    requestKey,
  ]);

  return (
    <ListingContent
      zone={zone}
      current={{}}
      data={active.data}
      meta={meta}
      closing={active.closing}
      latestNews={active.latestNews}
      popular={popular}
      tagged={active.tagged}
      followed={followed}
      followedTags={followedTags}
      follow={followParam}
      onboarding={false}
      today={today}
      staleAt={staleAt}
    />
  );
}
