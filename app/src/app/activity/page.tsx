import type { Metadata } from "next";

import { eventReach, getActivity } from "@/chain/server";
import { Colophon } from "@/components/shell/Colophon";
import { PageHead } from "@/components/shell/PageHead";
import { LiveActivity } from "@/live/LiveActivity";
import s from "./page.module.css";

export const metadata: Metadata = { title: "Activity" };
// Served as a regenerated copy, rebuilt in the background at most this often.
export const revalidate = 60;

/** "45 minutes", "3 hours": how long ago the oldest event the page could reach happened. */
function stretch(since: number) {
  const minutes = Math.max(1, Math.round((Date.now() - since) / 60_000));
  if (minutes < 90) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.round(minutes / 60);
  return `${hours} hours`;
}

export default async function ActivityPage() {
  const [rows, reach] = await Promise.all([getActivity().catch(() => []), eventReach().catch(() => null)]);
  const sales = rows.filter((r) => r.kind === "sold").length;

  return (
    <>
      <PageHead title="Activity" aside={<span className={s.live}>Live</span>}>
        <p>
          Every mint, listing, offer, bid and sale on Patinaa, read from the marketplace program on Thru as it happens.
          {sales ? ` ${sales} sales in the latest ${rows.length} events.` : ""}
          {reach?.robot ? " Thru's own test robot, which lists and pulls a throwaway piece every few seconds, is left out." : ""}
        </p>
      </PageHead>
      <main className={s.body}>
        <LiveActivity rows={rows} empty={reach?.since ? `Nothing on Patinaa in the last ${stretch(reach.since)}.` : "No activity yet."} />
      </main>
      <Colophon />
    </>
  );
}
