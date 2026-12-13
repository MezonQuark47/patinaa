import type { Metadata } from "next";

import { getCollectionRows } from "@/chain/explore";
import { CollectionTable } from "@/components/explore/CollectionTable";
import { Colophon } from "@/components/shell/Colophon";
import { PageHead } from "@/components/shell/PageHead";
import s from "../market/market.module.css";

export const metadata: Metadata = { title: "Collections" };
// Served as a regenerated copy, rebuilt in the background at most this often.
export const revalidate = 15;

export default async function CollectionsPage() {
  const rows = await getCollectionRows().catch(() => []);
  return (
    <>
      <PageHead title="Collections">
        <p>Every collection trading on Patinaa. Rank by volume or by how far the floor moved, over a day, a week, a month or all time.</p>
      </PageHead>
      <main className={s.page} style={{ paddingTop: 0 }}>
        <CollectionTable rows={rows} />
      </main>
      <Colophon />
    </>
  );
}
