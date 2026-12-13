import type { Metadata } from "next";
import { Suspense } from "react";
import { Listing, ListSkeleton, type Search } from "@/components/Listing";

export const metadata: Metadata = {
  title: "ข่าวสาร",
  robots: { index: false, follow: false },
};

export default function FilteredNewsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  return (
    <>
      <section className="mb-6">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
          ข่าวสาร
        </h1>
        <p className="mt-2 max-w-xl text-balance text-muted">
          ข่าวที่ไม่มีวันปิดรับ เช่น ข่าวกิจกรรม ผลงาน และประกาศทั่วไป
          แยกไว้ตรงนี้ หน้าแรกจะได้เหลือแต่สิ่งที่ต้องสมัคร
        </p>
      </section>
      <Suspense fallback={<ListSkeleton />}>
        <Listing searchParams={searchParams} zone="news" />
      </Suspense>
    </>
  );
}
