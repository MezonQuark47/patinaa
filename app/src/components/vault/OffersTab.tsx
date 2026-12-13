"use client";

import Link from "next/link";

import { fromRaw } from "@/chain/amount";
import type { NamedCollectionOffer, OfferWithPiece } from "@/chain/server";
import { Artwork } from "@/components/piece/Artwork";
import { Until } from "@/components/shell/Ago";
import { short } from "@/lib/format";
import s from "./OffersTab.module.css";

function Rows({ rows, verb }: { rows: OfferWithPiece[]; verb: string }) {
  return (
    <ol className={s.list}>
      {rows.map((o) => (
        <li key={o.address}>
          <Link href={`/item/${o.nft}`} className={s.row}>
            <span className={s.thumb}>{o.piece && <Artwork meta={o.piece.meta} address={o.nft} size={120} alt="" />}</span>
            <span className={s.name}>
              <b>{o.piece?.meta.name ?? `Item ${short(o.nft)}`}</b>
              <small>{o.piece?.meta.collection ?? "Untitled collection"}</small>
            </span>
            <span className={s.price}>
              {fromRaw(BigInt(o.price), o.currency)} <small>{o.currency}</small>
            </span>
            <span className={s.meta}>
              <Until at={o.expiresAt} />
            </span>
            <span className={s.go}>{verb} →</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function CollectionRows({ rows, verb, note }: { rows: NamedCollectionOffer[]; verb: string; note: (o: NamedCollectionOffer) => string }) {
  return (
    <ol className={s.list}>
      {rows.map((o) => (
        <li key={o.address}>
          <Link href={`/collection/${o.mint}`} className={s.row}>
            <span className={s.thumb} data-collection aria-hidden>
              {(o.name ?? "?").slice(0, 1)}
            </span>
            <span className={s.name}>
              <b>{o.name ?? "Untitled collection"}</b>
              <small>{note(o)}</small>
            </span>
            <span className={s.price}>
              {fromRaw(BigInt(o.price), o.currency)} <small>{o.currency} each</small>
            </span>
            <span className={s.meta}>
              <Until at={o.expiresAt} open="no end date" />
            </span>
            <span className={s.go}>{verb} →</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

export function OffersTab({
  made,
  received,
  collectionMade = [],
  collectionReceived = [],
}: {
  made: OfferWithPiece[];
  received: OfferWithPiece[];
  collectionMade?: NamedCollectionOffer[];
  collectionReceived?: NamedCollectionOffer[];
}) {
  return (
    <div className={s.wrap}>
      <section>
        <h3 className={s.h3}>
          Offers received <sup>{received.length}</sup>
        </h3>
        {received.length ? <Rows rows={received} verb="Review" /> : <p className={s.muted}>No offers on your items yet.</p>}
      </section>
      {collectionReceived.length > 0 && (
        <section>
          <h3 className={s.h3}>
            Collection offers you can sell into <sup>{collectionReceived.length}</sup>
          </h3>
          <CollectionRows rows={collectionReceived} verb="Sell" note={(o) => `From ${short(o.buyer)}, wants ${o.quantity}. Open one of your items to sell.`} />
        </section>
      )}
      {collectionMade.length > 0 && (
        <section>
          <h3 className={s.h3}>
            Your collection offers <sup>{collectionMade.length}</sup>
          </h3>
          <CollectionRows rows={collectionMade} verb="Manage" note={(o) => `${o.quantity} still wanted${o.filled !== "0" ? `, ${o.filled} bought` : ""}`} />
        </section>
      )}
      <section>
        <h3 className={s.h3}>
          Offers made <sup>{made.length}</sup>
        </h3>
        {made.length ? (
          <Rows rows={made} verb="Manage" />
        ) : (
          <p className={s.muted}>
            No active offers. You can make an offer on any item on <Link href="/market">Patinaa</Link>, listed or not.
          </p>
        )}
      </section>
    </div>
  );
}
