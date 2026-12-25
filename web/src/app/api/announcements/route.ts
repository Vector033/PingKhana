import { NextResponse } from "next/server";
import { getAnnouncements } from "@/lib/api";

/**
 * Same-origin public feed endpoint for client-side cookie personalization (DefaultFeedClient).
 * Reads directly from Supabase via cached getAnnouncements() when DATABASE_URL is configured,
 * so browser visits never depend on Render being awake.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const query = url.searchParams.toString();
  try {
    const page = await getAnnouncements(query);
    return NextResponse.json(page, {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=1800",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "failed to load announcements" },
      { status: 503 },
    );
  }
}
