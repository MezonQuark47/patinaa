import type { Metadata } from "next";
import Link from "next/link";

import { getDrops } from "@/chain/server";
import { DropCard } from "@/components/drop/DropCard";
import { Colophon } from "@/components/shell/Colophon";
import { PageHead } from "@/components/shell/PageHead";
import { LiveRefresh } from "@/live/LiveRefresh";
import m from "../market/market.module.css";
import s from "./drops.module.css";

export const metadata: Metadata = { title: "Drops", description: "Mint new work straight from the people who made it." };
// Served as a regenerated copy, rebuilt in the background at most this often.
export const revalidate = 60;

export default async function DropsPage() {
  const drops = await getDrops().catch(() => []);
  const live = drops.filter((d) => d.phase === "public" || d.phase === "allowlist");
  const soon = drops.filter((d) => d.phase === "upcoming").sort((a, b) => (a.startsAt ?? 0) - (b.startsAt ?? 0));
  const past = drops.filter((d) => d.phase === "sold-out" || d.phase === "ended");

  return (
    <>
      <LiveRefresh kinds={["minted", "drop_opened", "drop_closed"]} />
      <PageHead
        title="Drops"
        aside={
          <Link href="/studio/drop" className={m.more}>
            Launch a drop
          </Link>
        }
      >
        <p>
          Mint new work straight from the people who made it. While a drop runs, its account on Thru holds the collection&apos;s mint key, so nothing gets
          minted outside the sale and the supply can&apos;t grow behind your back.
        </p>
      </PageHead>
      <main className={m.page} style={{ paddingTop: 0 }}>
        {!drops.length && (
          <section className={s.empty}>
            <p>No drops yet.</p>
            <Link href="/studio/drop" className={m.more}>
              Launch the first one
            </Link>
          </section>
        )}

        {live.length > 0 && (
          <section className={m.section} aria-labelledby="live">
            <header className={m.head}>
              <h2 id="live" className={m.title}>
                Minting now
              </h2>
            </header>
            <div className={s.grid} data-size="large">
              {live.map((d) => (
                <DropCard key={d.address} drop={d} />
              ))}
            </div>
          </section>
        )}

        {soon.length > 0 && (
          <section className={m.section} aria-labelledby="soon">
            <header className={m.head}>
              <h2 id="soon" className={m.title}>
                Coming up
              </h2>
            </header>
            <div className={s.grid}>
              {soon.map((d) => (
                <DropCard key={d.address} drop={d} />
              ))}
            </div>
          </section>
        )}

        {past.length > 0 && (
          <section className={m.section} aria-labelledby="past">
            <header className={m.head}>
              <h2 id="past" className={m.title}>
                Past drops
              </h2>
            </header>
            <div className={s.grid} data-size="small">
              {past.map((d) => (
                <DropCard key={d.address} drop={d} />
              ))}
            </div>
          </section>
        )}
      </main>
      <Colophon />
    </>
  );
}
