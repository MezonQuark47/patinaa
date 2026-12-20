import type { Metadata } from "next";
import Link from "next/link";

import { getCollectionRows } from "@/chain/explore";
import { getAuctions, getDrops, getOpenListings } from "@/chain/server";
import { DropShelf } from "@/components/drop/DropShelf";
import { CollectionTable } from "@/components/explore/CollectionTable";
import { ExploreGrid } from "@/components/explore/ExploreGrid";
import { Featured } from "@/components/explore/Featured";
import { AuctionShelf } from "@/components/market/AuctionShelf";
import { Colophon } from "@/components/shell/Colophon";
import { LiveRefresh } from "@/live/LiveRefresh";
import s from "./market.module.css";

export const metadata: Metadata = { title: "Explore NFTs" };
// Served as a regenerated copy, rebuilt in the background at most this often.
export const revalidate = 60;

export default async function ExplorePage() {
  const [listings, auctions, rows, drops] = await Promise.all([
    getOpenListings().catch(() => []),
    getAuctions().catch(() => []),
    getCollectionRows().catch(() => []),
    getDrops().catch(() => []),
  ]);

  return (
    <>
      <LiveRefresh kinds={["listed", "repriced", "withdrawn", "sold", "auctioned", "bid", "unsold", "minted"]} />
      <main className={s.page}>
        <Featured rows={rows.slice(0, 4)} />

        <section className={s.section}>
          <header className={s.head}>
            <h2 className={s.title}>Trending collections</h2>
            <Link href="/collections" className={s.more}>
              View all
            </Link>
          </header>
          <CollectionTable rows={rows} limit={6} />
        </section>

        <DropShelf drops={drops} />

        <AuctionShelf auctions={auctions} />

        <section className={s.section} id="items">
          <header className={s.head}>
            <h2 className={s.title}>All items</h2>
          </header>
          <ExploreGrid listings={listings} auctions={auctions} />
        </section>
      </main>
      <Colophon />
    </>
  );
}
