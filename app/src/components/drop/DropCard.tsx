import Link from "next/link";

import { fromRaw } from "@/chain/amount";
import type { DropView } from "@/chain/server";
import { Artwork } from "@/components/piece/Artwork";
import { Countdown } from "@/components/shell/Countdown";
import { Verified } from "@/components/shell/Verified";
import s from "./DropCard.module.css";

export function priceLabel(raw: string, currency: DropView["currency"]) {
  return raw === "0" ? "Free" : `${fromRaw(BigInt(raw), currency)} ${currency}`;
}

/** The price someone would pay right now, or at the next phase if nothing is open yet. */
export function currentPrice(d: DropView) {
  return d.phase === "allowlist" || (d.phase === "upcoming" && d.hasAllowlist) ? d.allowPrice : d.price;
}

export function PhaseChip({ drop, inline = false }: { drop: DropView; inline?: boolean }) {
  const at = inline || undefined;
  switch (drop.phase) {
    case "public":
      return (
        <span className={s.chip} data-phase="live" data-inline={at}>
          <i aria-hidden /> Minting now
        </span>
      );
    case "allowlist":
      return (
        <span className={s.chip} data-phase="live" data-inline={at}>
          <i aria-hidden /> Allowlist
        </span>
      );
    case "upcoming":
      return (
        <span className={s.chip} data-inline={at}>
          Opens in <Countdown at={drop.startsAt} done="a moment" />
        </span>
      );
    case "sold-out":
      return (
        <span className={s.chip} data-inline={at}>
          Sold out
        </span>
      );
    default:
      return (
        <span className={s.chip} data-inline={at}>
          Ended
        </span>
      );
  }
}

export function Progress({ drop, thick = false }: { drop: DropView; thick?: boolean }) {
  const minted = Number(drop.minted);
  const supply = Number(drop.supply);
  const share = supply ? Math.min(1, minted / supply) : 0;
  return (
    <div className={s.progress} data-thick={thick || undefined}>
      <div className={s.track} aria-hidden>
        {supply ? <span style={{ width: `${share * 100}%` }} /> : <span className={s.open} />}
      </div>
      <p>
        <b>{minted.toLocaleString("en-US")}</b>
        {supply ? ` / ${supply.toLocaleString("en-US")} minted` : " minted · open edition"}
        {supply ? <span>{Math.round(share * 100)}%</span> : null}
      </p>
    </div>
  );
}

export function DropCard({ drop }: { drop: DropView }) {
  const name = drop.name ?? "Untitled collection";
  return (
    <Link href={`/drop/${drop.mint}`} className={s.card} data-phase={drop.phase}>
      <div className={s.art}>
        <Artwork meta={drop.preview} address={drop.mint} alt={name} size={520} />
        <PhaseChip drop={drop} />
      </div>
      <div className={s.body}>
        <p className={s.kind}>{drop.edition ? "Edition" : "Series"}</p>
        <h3 className={s.name}>
          <span>{name}</span>
          {drop.verified && <Verified size={16} title="Verified by Patinaa" />}
        </h3>
        <p className={s.price}>
          {priceLabel(currentPrice(drop), drop.currency)}
          {drop.phase === "allowlist" && <small> allowlist</small>}
        </p>
        <Progress drop={drop} />
      </div>
    </Link>
  );
}
