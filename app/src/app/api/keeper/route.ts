import { timingSafeEqual } from "node:crypto";

import { closeFinished, keeperAddress, settleClosed } from "@/chain/keeper";
import { getAuctions, getDrops } from "@/chain/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Only a caller holding CRON_SECRET may spend the keeper's key. */
function authorized(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * One keeper pass on a host with no long-running process: closes drops that
 * are over and settles auctions that ended with a bid. A scheduler calls it
 * (the GitHub workflow every few minutes, Vercel's cron once a day).
 */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Not allowed" }, { status: 401 });
  // A key that is set but unreadable would otherwise make every pass a silent no-op.
  const keeper = await keeperAddress();
  if (!keeper) return Response.json({ error: "PATINA_KEEPER_KEY is missing or is not a 64-character hex key" }, { status: 503 });
  try {
    // The site's lists know where the real drops and auctions are among the test robot's leftovers;
    // if they cannot be read right now, the keeper looks for itself.
    const [drops, auctions] = await Promise.all([getDrops().catch(() => null), getAuctions().catch(() => null)]);
    const closed = await closeFinished(drops?.filter((d) => d.open).map((d) => d.address));
    const settled = await settleClosed(auctions?.filter((a) => BigInt(a.bid) > 0n).map((a) => a.address));
    return Response.json({ keeper, closed, settled }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    return Response.json({ error: String(err).slice(0, 200) }, { status: 502 });
  }
}
