"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import type { CollectionRow } from "@/chain/explore";
import { Artwork } from "@/components/piece/Artwork";
import { Avatar } from "@/components/shell/Avatar";
import { NameText } from "@/components/shell/NameText";
import { short } from "@/lib/format";
import { pairText } from "@/lib/price";
import { Verified } from "@/components/shell/Verified";
import s from "./Featured.module.css";

const DWELL_MS = 6500;

/** Past this many characters a name no longer fits the card at full size, so it is set a size smaller. */
const LONG_TITLE = 14;

/** The top collections, one at a time, over a blurred field of their own art. */
export function Featured({ rows }: { rows: CollectionRow[] }) {
  const [at, setAt] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = rows.length;

  useEffect(() => {
    if (n < 2 || paused) return;
    const id = setTimeout(() => setAt((i) => (i + 1) % n), DWELL_MS);
    return () => clearTimeout(id);
  }, [at, n, paused]);

  if (!n) return null;

  return (
    <section className={s.featured} onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} aria-roledescription="carousel">
      {rows.map((c, i) => (
        <article key={c.address} className={s.slide} data-on={i === at} aria-hidden={i !== at}>
          <div className={s.backdrop} aria-hidden>
            <Artwork meta={c.cover.meta} address={c.cover.address} alt="" size={640} />
          </div>
          <div className={s.copy}>
            <p className={s.tag}>Featured collection</p>
            <h2 className={s.name} data-long={(c.name ?? "Untitled collection").length > LONG_TITLE || undefined}>
              <NameText text={c.name ?? "Untitled collection"} />
              {c.verified && <Verified size={30} title="Verified by Patinaa" />}
            </h2>
            {c.authority && (
              <p className={s.by}>
                <Avatar address={c.authority} size={22} /> By {short(c.authority, 5, 4)}
              </p>
            )}
            <dl className={s.stats}>
              <div>
                <dt>Floor price</dt>
                <dd>{pairText(c.floor)}</dd>
              </div>
              <div>
                <dt>Items</dt>
                <dd>{c.minted}</dd>
              </div>
              <div>
                <dt>Listed</dt>
                <dd>{c.minted ? `${Math.round((c.listed / c.minted) * 100)}%` : "—"}</dd>
              </div>
              <div>
                <dt>Total volume</dt>
                <dd>{pairText(c.volume, "0")}</dd>
              </div>
            </dl>
            <Link href={`/collection/${c.address}`} className={s.cta} tabIndex={i === at ? 0 : -1}>
              View collection
            </Link>
          </div>
          <div className={s.mosaic}>
            {c.preview.map((p, k) => (
              <Link key={p.address} href={`/item/${p.address}`} className={s.tile} data-k={k} tabIndex={i === at ? 0 : -1}>
                <Artwork meta={p.meta} address={p.address} alt={p.meta.name ?? ""} size={560} />
              </Link>
            ))}
          </div>
        </article>
      ))}

      {n > 1 && (
        <div className={s.dots} role="tablist" aria-label="Featured collections">
          {rows.map((c, i) => (
            <button key={c.address} role="tab" aria-selected={i === at} aria-label={c.name ?? `Collection ${i + 1}`} onClick={() => setAt(i)}>
              <i style={i === at && !paused ? { animationDuration: `${DWELL_MS}ms` } : undefined} data-run={i === at && !paused} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
