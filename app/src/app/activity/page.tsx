import type { Metadata } from "next";

import { getActivity } from "@/chain/server";
import { Colophon } from "@/components/shell/Colophon";
import { PageHead } from "@/components/shell/PageHead";
import { LiveActivity } from "@/live/LiveActivity";
import s from "./page.module.css";

export const metadata: Metadata = { title: "Activity" };
// Served as a regenerated copy, rebuilt in the background at most this often.
export const revalidate = 60;

export default async function ActivityPage() {
  const rows = await getActivity().catch(() => []);
  const sales = rows.filter((r) => r.kind === "sold").length;

  return (
    <>
      <PageHead title="Activity" aside={<span className={s.live}>Live</span>}>
        <p>
          Every mint, listing, offer, bid and sale on Patinaa, read from the marketplace program on Thru as it happens.
          {sales ? ` ${sales} sales in the latest ${rows.length} events.` : ""} Thru&apos;s own test robot, which lists and pulls a throwaway
          piece every few seconds, is left out.
        </p>
      </PageHead>
      <main className={s.body}>
        <LiveActivity rows={rows} empty="No activity yet." />
      </main>
      <Colophon />
    </>
  );
}
