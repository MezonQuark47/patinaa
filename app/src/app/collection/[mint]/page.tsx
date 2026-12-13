import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { getCollectionAnalytics, similarCollections } from "@/chain/explore";
import { explorer, PIECES_PER_COLLECTION } from "@/chain/network";
import { getActivity, getChainClock, getCollection, getConfig, getVault } from "@/chain/server";
import { MakeCollectionOffer } from "@/components/collection/CollectionOffers";
import { currentPrice, PhaseChip, priceLabel, Progress } from "@/components/drop/DropCard";
import { CollectionView } from "@/components/collection/CollectionView";
import { Follow } from "@/components/collection/Follow";
import { Lookalikes } from "@/components/collection/Lookalikes";
import { Artwork } from "@/components/piece/Artwork";
import { Avatar } from "@/components/shell/Avatar";
import { Colophon } from "@/components/shell/Colophon";
import { Report } from "@/components/shell/Report";
import { Verified } from "@/components/shell/Verified";
import { NameText } from "@/components/shell/NameText";
import { short } from "@/lib/format";
import { isAddress } from "@/lib/limit";
import { money, pairText } from "@/lib/price";
import { LiveRefresh } from "@/live/LiveRefresh";
import s from "./collection.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: PageProps<"/collection/[mint]">): Promise<Metadata> {
  const { mint } = await props.params;
  const detail = isAddress(mint) ? await getCollection(mint).catch(() => null) : null;
  return { title: detail?.name ?? "Collection" };
}

export default async function CollectionPage(props: PageProps<"/collection/[mint]">) {
  const { mint } = await props.params;
  if (!isAddress(mint)) notFound();
  const [detail, activity] = await Promise.all([getCollection(mint), getActivity().catch(() => [])]);
  if (!detail) notFound();
  const [analytics, lookalikes, config, vault, clock] = await Promise.all([
    getCollectionAnalytics(detail),
    similarCollections(mint, detail.name),
    getConfig().catch(() => null),
    getVault().catch(() => null),
    getChainClock().catch(() => null),
  ]);
  const market = { usdMint: config?.usdMint ?? null, vault, clock };
  const topOffer = detail.offers[0] ?? null;
  const info = detail.info;
  const currencies = (["THRUSD", "THRU"] as const).filter((c) => detail.items.some((i) => (i.listing?.currency ?? i.auction?.currency) === c));

  const { stats } = detail;
  const cover = detail.items.find((i) => i.listing || i.auction) ?? detail.items[0];
  const listedShare = detail.items.length ? Math.round((stats.listed / detail.items.length) * 100) : 0;
  const ownerShare = detail.items.length ? Math.round((stats.owners / detail.items.length) * 100) : 0;
  const royalty = detail.profile?.royaltyBps ?? 0;
  const drop = detail.drop && detail.drop.open && detail.drop.phase !== "sold-out" && detail.drop.phase !== "ended" ? detail.drop : null;

  return (
    <>
      <LiveRefresh mint={mint} />
      <main className={s.page}>
        <header className={s.head}>
          <div className={s.banner} aria-hidden>
            {cover && <Artwork meta={cover.meta} address={cover.address} alt="" size={900} />}
          </div>
          <div className={s.identity}>
            <div className={s.logo}>{cover && <Artwork meta={cover.meta} address={cover.address} alt="" size={320} />}</div>
            <div className={s.titles}>
              <h1 className={s.name}>
                <NameText text={detail.name ?? "Untitled collection"} />
                {detail.verified && <Verified size={30} title="Verified by Patinaa" />}
              </h1>
              <p className={s.by}>
                <Link href={`/u/${detail.creator}`}>
                  <Avatar address={detail.creator} size={22} />
                  By <b>{short(detail.creator)}</b>
                </Link>
              </p>
            </div>
            <div className={s.actions}>
              <MakeCollectionOffer mint={mint} name={detail.name ?? "Untitled collection"} market={market} offers={detail.offers} />
              <Follow mint={mint} name={detail.name ?? "Untitled collection"} currencies={[...currencies]} />
              <Report kind="collection" name={detail.name ?? "Untitled collection"} address={mint} />
            </div>
          </div>
        </header>

        {drop && (
          <Link href={`/drop/${mint}`} className={s.dropBand}>
            <PhaseChip drop={drop} inline />
            <span className={s.dropText}>
              <b>{drop.edition ? "Edition drop" : "Drop"}</b> · {priceLabel(currentPrice(drop), drop.currency)}
            </span>
            <span className={s.dropBar}>
              <Progress drop={drop} />
            </span>
            <span className={s.dropGo}>{drop.phase === "upcoming" ? "See the drop" : "Mint"} →</span>
          </Link>
        )}

        {(info?.about || info?.website || info?.x || info?.discord) && (
          <section className={s.about}>
            {info.about && <p>{info.about}</p>}
            <ul className={s.links}>
              {info.website && (
                <li>
                  <a href={info.website} target="_blank" rel="noreferrer nofollow ugc">
                    {info.website.replace(/^https:\/\//, "").replace(/\/$/, "")} ↗
                  </a>
                </li>
              )}
              {info.x && (
                <li>
                  <a href={`https://x.com/${info.x}`} target="_blank" rel="noreferrer nofollow ugc">
                    @{info.x} on X ↗
                  </a>
                </li>
              )}
              {info.discord && (
                <li>
                  <a href={`https://discord.gg/${info.discord}`} target="_blank" rel="noreferrer nofollow ugc">
                    Discord ↗
                  </a>
                </li>
              )}
            </ul>
            {!detail.verified && (info.website || info.x) && (
              <p className={s.unverified}>Links are set by the collection&apos;s creator and have not been checked by Patinaa.</p>
            )}
          </section>
        )}

        <Lookalikes verified={detail.verified} lookalikes={lookalikes} />

        {detail.nextId > PIECES_PER_COLLECTION && (
          <p className={s.capped}>
            Showing the first {PIECES_PER_COLLECTION} of {detail.minted} pieces. On betanet Patinaa reads up to {PIECES_PER_COLLECTION} pieces
            per collection; the rest stay on chain but are not listed here.
          </p>
        )}

        <div className={s.meta}>
          <ul className={s.badges}>
            <li>Thru</li>
            <li>{detail.minted} items</li>
            <li>Creator earnings {royalty ? `${royalty / 100}%` : "0%"}</li>
            <li>
              <a href={explorer.address(mint)} target="_blank" rel="noreferrer">
                Contract {short(mint, 5, 4)} ↗
              </a>
            </li>
          </ul>
          <dl className={s.stats}>
            <div>
              <dt>Floor price</dt>
              <dd>{pairText(stats.floor)}</dd>
            </div>
            <div>
              <dt>Top offer</dt>
              <dd>{topOffer ? `${money(topOffer.price, topOffer.currency)} ${topOffer.currency}` : "—"}</dd>
            </div>
            <div>
              <dt>Total volume</dt>
              <dd>{pairText(stats.volume, "0")}</dd>
            </div>
            <div>
              <dt>Sales</dt>
              <dd>{stats.sales}</dd>
            </div>
            <div>
              <dt>Listed</dt>
              <dd>{listedShare}%</dd>
            </div>
            <div>
              <dt>Owners</dt>
              <dd>
                {stats.owners} <small>({ownerShare}% unique)</small>
              </dd>
            </div>
          </dl>
        </div>

        <CollectionView detail={detail} analytics={analytics} market={market} activity={activity.filter((a) => a.piece?.mint === mint)} />
      </main>
      <Colophon />
    </>
  );
}
