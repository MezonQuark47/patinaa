import { recentEvents } from "@/chain/live";
import { allow, tooMany } from "@/lib/limit";

/**
 * The newest market events, for open tabs to poll. Every tab asks the same
 * address, so the CDN keeps one answer for a short while and the function
 * runs about once per window, not once per tab.
 */
export async function GET(req: Request) {
  if (!(await allow(req, "live", 30))) return tooMany();

  const rows = await recentEvents().catch(() => null);
  if (!rows) {
    return Response.json({ error: "The market feed is not answering right now." }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } });
  }
  return Response.json(
    { rows },
    {
      headers: {
        // The CDN keeps it; browsers always ask again, or they would hand the tab a stale copy and fetch twice.
        "vercel-cdn-cache-control": "max-age=20, stale-while-revalidate=40",
        "cache-control": "public, max-age=0, must-revalidate",
      },
    },
  );
}
