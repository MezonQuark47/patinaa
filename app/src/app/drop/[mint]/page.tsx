import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { similarCollections } from "@/chain/explore";
import { explorer } from "@/chain/network";
import { getConfig, getDrop, type DropDetail } from "@/chain/server";
import { Lookalikes } from "@/components/collection/Lookalikes";
import { Progress, PhaseChip, priceLabel } from "@/components/drop/DropCard";
import { RefreshAt } from "@/components/drop/RefreshAt";
import { ManageDrop } from "@/components/drop/ManageDrop";
import { MintPanel } from "@/components/drop/MintPanel";
import { Artwork } from "@/components/piece/Artwork";
import { PieceCard } from "@/components/piece/PieceCard";
import { Ago } from "@/components/shell/Ago";
import { Avatar } from "@/components/shell/Avatar";
import { Colophon } from "@/components/shell/Colophon";
import { Countdown } from "@/components/shell/Countdown";
import { Verified } from "@/components/shell/Verified";
import { NameText } from "@/components/shell/NameText";
import { short } from "@/lib/format";
import { isAddress } from "@/lib/limit";
import { LiveRefresh } from "@/live/LiveRefresh";
import s from "./drop.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: PageProps<"/drop/[mint]">): Promise<Metadata> {
  const { mint } = await props.params;
  const drop = isAddress(mint) ? await getDrop(mint).catch(() => null) : null;
  return { title: drop?.name ? `${drop.name} drop` : "Drop" };
}

const when = (ms: number | null) =>
  ms === null ? "—" : new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";

type Stage = { key: string; title: string; price: string; from: number | null; to: number | null; until: string; state: "done" | "now" | "next" };

function stages(d: DropDetail): Stage[] {
  const over = d.phase === "sold-out" || d.phase === "ended";
  const out: Stage[] = [];
  if (d.hasAllowlist) {
    out.push({
      key: "allow",
      title: "Allowlist",
      price: priceLabel(d.allowPrice, d.currency),
      from: d.startsAt,
      to: d.publicAt,
      until: when(d.publicAt),
      state: d.phase === "allowlist" ? "now" : d.phase === "upcoming" ? "next" : "done",
    });
  }
  out.push({
    key: "public",
    title: "Public sale",
    price: priceLabel(d.price, d.currency),
    from: d.hasAllowlist ? d.publicAt : d.startsAt,
    to: d.endsAt,
    until: d.endsAt ? when(d.endsAt) : d.supply === "0" ? "—" : "until sold out",
    state: over ? "done" : d.phase === "public" ? "now" : "next",
  });
  return out;
}

export default async function DropPage(props: PageProps<"/drop/[mint]">) {
  const { mint } = await props.params;
  if (!isAddress(mint)) notFound();
  const [drop, config] = await Promise.all([getDrop(mint), getConfig().catch(() => null)]);
  if (!drop) notFound();
  const lookalikes = await similarCollections(mint, drop.name).catch(() => []);

  const name = drop.name ?? "Untitled collection";
  const trade = config ? { feeBps: config.feeBps, treasury: config.treasury, treasuryUsd: config.treasuryUsd, usdMint: config.usdMint } : null;
  const live = drop.phase === "public" || drop.phase === "allowlist";

  return (
    <>
      <LiveRefresh mint={mint} />
      <RefreshAt times={[drop.startsAt, drop.publicAt, drop.endsAt]} />
      <main className={s.page}>
        <div className={s.stage}>
          <figure className={s.art}>
            <div className={s.frame}>
              <Artwork meta={drop.preview} address={mint} alt={drop.preview.name || name} size={1100} />
            </div>
            <figcaption>
              {drop.edition ? (
                <>
                  <b>Edition.</b> Every mint is this same work, numbered in the order it was minted.
                </>
              ) : (
                <>
                  <b>Series.</b> Every mint is its own piece. This is #{drop.nextNumber}, the next one up.
                </>
              )}
            </figcaption>
          </figure>

          <section className={s.side}>
            <div className={s.title}>
              <p className={s.eyebrow}>
                {drop.edition ? "Edition drop" : "Series drop"} · <PhaseChip drop={drop} inline />
              </p>
              <h1>
                <NameText text={name} />
                {drop.verified && <Verified size={28} title="Verified by Patinaa" />}
              </h1>
              <p className={s.by}>
                <Link href={`/u/${drop.creator}`}>
                  <Avatar address={drop.creator} size={22} />
                  By <b>{short(drop.creator)}</b>
                </Link>
                <span aria-hidden>·</span>
                <Link href={`/collection/${mint}`}>View collection</Link>
              </p>
              {drop.about && <p className={s.about}>{drop.about}</p>}
            </div>

            <Lookalikes verified={drop.verified} lookalikes={lookalikes} verb="mint" />

            <Progress drop={drop} thick />

            {live && drop.endsAt && (
              <p className={s.clock}>
                {drop.phase === "allowlist" ? "Public sale in " : "Ends in "}
                <Countdown at={drop.phase === "allowlist" ? drop.publicAt : drop.endsAt} done="a moment" />
              </p>
            )}
            {drop.phase === "allowlist" && !drop.endsAt && (
              <p className={s.clock}>
                Public sale in <Countdown at={drop.publicAt} done="a moment" />
              </p>
            )}

            <MintPanel drop={drop} config={trade} />

            <ol className={s.rail}>
              {stages(drop).map((st) => (
                <li key={st.key} data-state={st.state}>
                  <span className={s.node} aria-hidden />
                  <div>
                    <p className={s.stageTitle}>
                      {st.title}
                      {st.state === "now" && <em>Live</em>}
                    </p>
                    <p className={s.stageWhen}>
                      {when(st.from)} → {st.until}
                    </p>
                  </div>
                  <p className={s.stagePrice}>{st.price}</p>
                </li>
              ))}
            </ol>

            <ManageDrop drop={drop} />

            <dl className={s.facts}>
              <div>
                <dt>Supply</dt>
                <dd>{drop.supply === "0" ? "Open edition" : Number(drop.supply).toLocaleString("en-US")}</dd>
              </div>
              <div>
                <dt>Per wallet</dt>
                <dd>{drop.walletLimit ? drop.walletLimit : "No limit"}</dd>
              </div>
              <div>
                <dt>Creator earnings on resales</dt>
                <dd>{drop.royaltyBps / 100}%</dd>
              </div>
              <div>
                <dt>Collectors</dt>
                <dd>{drop.collectors}</dd>
              </div>
            </dl>

            <p className={s.fine}>
              {drop.open
                ? "While this drop runs, its account holds the collection's mint key: pieces only come out of it on these terms, and the terms can't change once the first one is minted. When the drop ends, the key goes back to the creator."
                : "This drop has closed and the collection's mint key is back with its creator."}{" "}
              <a href={explorer.address(drop.address)} target="_blank" rel="noreferrer">
                Drop account {short(drop.address, 4, 4)} ↗
              </a>
            </p>
          </section>
        </div>

        {drop.recent.length > 0 && (
          <section className={s.minted} aria-labelledby="minted">
            <header>
              <h2 id="minted">Minted so far</h2>
              <Link href={`/collection/${mint}`}>All items</Link>
            </header>
            <div className={s.grid}>
              {drop.recent.map((m) => (
                <div key={m.piece.address} className={s.cell}>
                  <PieceCard piece={m.piece} />
                  <p className={s.when}>
                    <Avatar address={m.piece.owner} size={16} /> {short(m.piece.owner)}
                    {m.at !== null && (
                      <>
                        {" · "}
                        <Ago at={m.at} />
                      </>
                    )}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
      <Colophon />
    </>
  );
}
