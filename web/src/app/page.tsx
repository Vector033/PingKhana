import { Suspense } from "react";
import { HomeHero } from "@/components/HomeHero";
import { CachedDefaultListing, ListSkeleton } from "@/components/Listing";

export default function Home() {
  return (
    <>
      <HomeHero />
      <Suspense fallback={<ListSkeleton />}>
        <CachedDefaultListing zone="open" />
      </Suspense>
    </>
  );
}
