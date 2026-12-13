import type { Metadata } from "next";
import { Suspense } from "react";
import { HomeHero } from "@/components/HomeHero";
import {
  Listing,
  ListSkeleton,
  pickFilters,
  type Search,
} from "@/components/Listing";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

async function FilteredHero({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const active = Object.keys(pickFilters(await searchParams)).length > 0;
  return <HomeHero active={active} />;
}

export default function FilteredHomePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <>
      <Suspense fallback={<div className="mb-5 h-14 rounded-2xl border border-line bg-surface" />}>
        <FilteredHero searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={<ListSkeleton />}>
        <Listing searchParams={searchParams} zone="open" />
      </Suspense>
    </>
  );
}
