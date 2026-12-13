import type { Metadata } from "next";
import Link from "next/link";

import { getExhibitions } from "@/chain/exhibitions";
import { Artwork } from "@/components/piece/Artwork";
import { Colophon } from "@/components/shell/Colophon";
import { PageHead } from "@/components/shell/PageHead";
import { mailto } from "@/lib/contact";
import { showDates } from "./dates";
import s from "./exhibitions.module.css";

export const metadata: Metadata = { title: "Exhibitions", description: "Shows curated by the Patinaa team, hung from collections trading on Patinaa." };
export const revalidate = 60;

export default async function ExhibitionsPage() {
  const shows = await getExhibitions().catch(() => []);
  return (
    <>
      <PageHead title="Exhibitions">
        <p>Shows curated by the Patinaa team, hung from collections trading here. Every work on the wall can be collected, and its history is on chain.</p>
      </PageHead>
      <main className={s.index}>
        {shows.map((show) => (
          <Link key={show.slug} href={`/exhibitions/${show.slug}`} className={s.card}>
            <div className={s.cardArt}>
              {show.cover && <Artwork meta={show.cover.meta} address={show.cover.address} alt="" size={900} />}
            </div>
            <div className={s.cardText}>
              <span className={s.status}>{showDates(show).state}</span>
              <h2>{show.title}</h2>
              <p>{show.dek}</p>
              <span className={s.meta}>
                {showDates(show).text} · {show.count} works · Curated by {show.curator}
              </span>
            </div>
          </Link>
        ))}
        <aside className={s.propose}>
          <h2>Have a show in mind?</h2>
          <p>Artists and collectors can propose an exhibition built from collections on Patinaa. Tell us the idea and the pieces.</p>
          <a href={mailto("Exhibition proposal", "The idea:\n\nCollections and pieces:\n")}>Propose an exhibition</a>
        </aside>
      </main>
      <Colophon />
    </>
  );
}
