import { eventReach, getChainClock, getHeight, marketEvents } from "@/chain/server";
import { Vitrine, type ChainPulse } from "@/components/landing/vitrine/Vitrine";
import { Colophon } from "@/components/shell/Colophon";

// The block clock runs on from the height and time it was rendered with, so a page a minute old still reads true.
export const revalidate = 60;

const DAY_MS = 24 * 60 * 60 * 1000;

/** "24 h", or less when the events the site reads do not go back a whole day. */
function spanOf(since: number | null, now: number) {
  if (since === null || since <= now - DAY_MS) return "24 h";
  const minutes = Math.max(1, Math.round((now - since) / 60_000));
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
}

/** Distinct market transactions in the last day, or as far back as the events reach; the page doesn't wait more than a moment for them. */
async function settledToday(): Promise<Pick<ChainPulse, "settled" | "settledOver">> {
  const late = new Promise<null>((r) => setTimeout(() => r(null), 2_500));
  const read = Promise.all([marketEvents(), eventReach()]);
  const answer = await Promise.race([read, late]).catch(() => null);
  if (!answer) return { settled: null, settledOver: "24 h" };
  const [rows, reach] = answer;
  const now = Date.now();
  const since = Math.max(now - DAY_MS, reach.since ?? 0);
  return {
    settled: new Set(rows.filter((r) => r.at !== null && r.at >= since).map((r) => r.signature)).size,
    settledOver: spanOf(reach.since, now),
  };
}

async function pulse(): Promise<ChainPulse> {
  const [height, clock, settled] = await Promise.all([getHeight().catch(() => null), getChainClock().catch(() => null), settledToday()]);
  return { height: height ?? clock?.height ?? null, msPerSlot: clock?.msPerSlot ?? 150, loadedAt: Date.now(), ...settled };
}

export default async function Home() {
  const chain = await pulse();
  return (
    <>
      <main>
        <Vitrine chain={chain} />
      </main>
      <Colophon />
    </>
  );
}
