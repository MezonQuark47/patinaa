"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { fromRaw } from "@/chain/amount";
import type { PieceMeta } from "@/chain/metadata";
import type { Currency } from "@/chain/network";
import { Artwork } from "@/components/piece/Artwork";
import { StepLabel } from "@/components/shell/StepLabel";
import { forgetAfter, useBatch, type Step } from "@/wallet/batch";
import { cart, useCart, type CartItem } from "@/wallet/cart";
import { buyCall, readConfig, readListing, readRoyalty, type TradeConfig, type TradeRoyalty } from "@/wallet/trade";
import { openUsdAccountCall } from "@/wallet/usd";
import { useBalances, useSession, useTx } from "@/wallet/useSession";
import s from "./CartDrawer.module.css";

type Check = { status: "ok" | "gone" | "yours"; was?: string };
type Review = { key: string; config: TradeConfig | null; checks: Record<string, Check>; royalties: Record<string, TradeRoyalty> };

const CURRENCIES: Currency[] = ["THRUSD", "THRU"];

const metaOf = (i: CartItem): PieceMeta => ({
  name: i.name,
  collection: i.collection,
  description: null,
  image: i.image,
  media: i.media ?? null,
  plate: i.plate,
  json: null,
  attributes: [],
});

export function CartDrawer() {
  const router = useRouter();
  const { items, open } = useCart();
  const { address, thru, signIn } = useSession();
  const batch = useBatch();
  const usdTx = useTx();
  const [tick, setTick] = useState(0);
  const [review, setReview] = useState<Review | null>(null);
  const [ran, setRan] = useState<CartItem[]>([]);

  const reviewKey = `${address}:${items.map((i) => i.nft).join(",")}:${tick}`;
  const config = review?.config ?? null;
  const balances = useBalances(config?.usdMint ?? null, tick);

  useEffect(() => {
    if (!open || !thru || !items.length) return;
    let live = true;
    (async () => {
      const market = await readConfig(thru);
      const checks: Record<string, Check> = {};
      const royalties: Record<string, TradeRoyalty> = {};
      await Promise.all(
        items.map(async (item) => {
          const l = await readListing(thru, item.nft);
          if (!l?.open) checks[item.nft] = { status: "gone" };
          else if (address && l.seller === address) checks[item.nft] = { status: "yours" };
          else if (l.price.toString() !== item.price || l.currency !== item.currency) {
            checks[item.nft] = { status: "ok", was: `${fromRaw(BigInt(item.price), item.currency)} ${item.currency}` };
            cart.reprice(item.nft, l.price.toString(), l.currency);
          } else checks[item.nft] = { status: "ok" };
        }),
      );
      await Promise.all([...new Set(items.map((i) => i.mint))].map(async (mint) => (royalties[mint] = await readRoyalty(thru, mint))));
      if (live) setReview((prev) => ({ key: reviewKey, config: market, checks: { ...prev?.checks, ...checks }, royalties }));
    })();
    return () => {
      live = false;
    };
    // reviewKey already covers the cart and the wallet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, thru, reviewKey]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !batch.busy && cart.show(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, batch.busy]);

  const fresh = review?.key === reviewKey;
  const buyable = useMemo(() => items.filter((i) => review?.checks[i.nft]?.status === "ok"), [items, review]);
  const totals = useMemo(() => {
    const sum: Record<Currency, bigint> = { THRU: 0n, THRUSD: 0n };
    for (const i of buyable) sum[i.currency] += BigInt(i.price);
    return sum;
  }, [buyable]);

  const showingRun = batch.phase !== "idle";
  const lines = showingRun ? ran : items;
  const doneCount = Object.values(batch.steps).filter((st) => st.stage === "done").length;

  const needsUsdAccount = totals.THRUSD > 0n && balances !== null && balances.usd === null;
  const lacking: Currency | null =
    balances === null ? null : totals.THRUSD > (balances.usd ?? 0n) ? "THRUSD" : totals.THRU > balances.thru ? "THRU" : null;

  const openUsd = async () => {
    if (!thru || !address || !config || !balances?.usdAccount) return;
    if (await usdTx.run(await openUsdAccountCall(thru, address, config.usdMint, balances.usdAccount))) setTick((t) => t + 1);
  };

  const checkout = async () => {
    if (!thru || !address || !config || !buyable.length) return;
    const lot = [...buyable];
    const royalties = review?.royalties ?? {};
    setRan(lot);
    const steps: Step[] = lot.map((item) => ({
      key: item.nft,
      prepare: async () => {
        const l = await readListing(thru, item.nft);
        if (!l?.open) return "Already sold";
        if (l.price.toString() !== item.price || l.currency !== item.currency) return "Price changed";
        return buyCall(
          thru,
          address,
          { address: item.nft, mint: item.mint, name: item.name },
          { payout: l.payout, price: l.price, currency: l.currency },
          config,
          royalties[item.mint] ?? null,
          balances?.usdAccount ?? null,
        );
      },
    }));
    const done = await batch.run(steps, lot.length > 1 ? `Buy ${lot.length} items on Patinaa` : `Buy ${lot[0].name}`);
    if (done.length) {
      cart.remove(done);
      await forgetAfter(done, address);
      router.refresh();
    }
  };

  const finish = () => {
    batch.reset();
    setRan([]);
    setTick((t) => t + 1);
  };

  let cta: React.ReactNode;
  if (showingRun) {
    cta =
      batch.phase === "done" ? (
        <button className={s.cta} onClick={finish}>
          {doneCount === ran.length ? "Done" : "Back to cart"}
        </button>
      ) : (
        <button className={s.cta} disabled>
          {batch.phase === "session" ? "Approve the session in your wallet" : `Buying ${doneCount + 1} of ${ran.length}`}
        </button>
      );
  } else if (!address) {
    cta = (
      <button className={s.cta} onClick={() => signIn().catch(() => undefined)}>
        Connect a wallet to check out
      </button>
    );
  } else if (!fresh) {
    cta = (
      <button className={s.cta} disabled>
        Checking prices
      </button>
    );
  } else if (needsUsdAccount) {
    cta = (
      <button className={s.cta} onClick={openUsd} disabled={usdTx.busy}>
        Open a THRUSD account first
      </button>
    );
  } else {
    cta = (
      <button className={s.cta} onClick={checkout} disabled={!buyable.length || Boolean(lacking)}>
        {lacking
          ? `Not enough ${lacking}`
          : buyable.length
            ? `Buy ${buyable.length} item${buyable.length === 1 ? "" : "s"}`
            : "Nothing to buy"}
      </button>
    );
  }

  return (
    <>
      <div className={s.scrim} data-open={open || undefined} onClick={() => !batch.busy && cart.show(false)} aria-hidden />
      <aside className={s.drawer} data-open={open || undefined} inert={!open} role="dialog" aria-modal="true" aria-label="Cart">
        <header className={s.head}>
          <h2>
            {showingRun ? "Checkout" : "Cart"} <sup>{lines.length}</sup>
          </h2>
          <button className={s.close} onClick={() => cart.show(false)} disabled={batch.busy}>
            Close
          </button>
        </header>

        {lines.length ? (
          <ol className={s.lines}>
            {lines.map((item) => {
              const check = review?.checks[item.nft];
              const gone = !showingRun && check && check.status !== "ok";
              return (
                <li key={item.nft} className={s.line} data-gone={gone || undefined}>
                  <Link href={`/item/${item.nft}`} className={s.thumb} onClick={() => cart.show(false)}>
                    <Artwork meta={metaOf(item)} address={item.nft} size={120} alt="" />
                  </Link>
                  <span className={s.name}>
                    <b>{item.name}</b>
                    <small>{item.collection ?? "Untitled collection"}</small>
                  </span>
                  <span className={s.price}>
                    <span>
                      {fromRaw(BigInt(item.price), item.currency)} <small>{item.currency}</small>
                    </span>
                    {check?.was && !showingRun && <em className={s.was}>was {check.was}</em>}
                  </span>
                  {showingRun ? (
                    <span className={s.side}>
                      <StepLabel state={batch.steps[item.nft]} done="Bought" />
                    </span>
                  ) : (
                    <span className={s.side}>
                      {check?.status === "gone" && (
                        <span className={s.flag} data-tone="bad">
                          Sold
                        </span>
                      )}
                      {check?.status === "yours" && <span className={s.flag}>Your listing</span>}
                      <button className={s.remove} onClick={() => cart.remove([item.nft])} aria-label={`Remove ${item.name}`}>
                        Remove
                      </button>
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <div className={s.empty}>
            <p>Your cart is empty.</p>
            <p className={s.muted}>
              Add items from{" "}
              <Link href="/market" onClick={() => cart.show(false)}>
                Explore
              </Link>
              , or sweep a collection&rsquo;s floor from its page.
            </p>
          </div>
        )}

        <footer className={s.foot}>
          {!showingRun && buyable.length > 0 && (
            <dl className={s.totals}>
              {CURRENCIES.filter((c) => totals[c] > 0n).map((c) => (
                <div key={c}>
                  <dt>{c}</dt>
                  <dd>{fromRaw(totals[c], c)}</dd>
                  {balances && (
                    <dd className={s.bal} data-lacking={lacking === c || undefined}>
                      of {fromRaw(c === "THRU" ? balances.thru : (balances.usd ?? 0n), c)} in your wallet
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          )}
          {batch.note && <p className={s.note}>{batch.note}</p>}
          {showingRun && batch.phase === "done" && (
            <p className={s.note}>
              {doneCount} of {ran.length} bought.{doneCount < ran.length ? " The rest stay in your cart." : " They're in your account."}
            </p>
          )}
          {!showingRun && buyable.length > 1 && (
            <p className={s.muted}>
              Your wallet asks once for a 15-minute signing session, then buys each item in turn. The session closes when checkout
              finishes.
            </p>
          )}
          {cta}
          {!showingRun && items.length > 0 && (
            <button className={s.clear} onClick={() => cart.clear()}>
              Empty the cart
            </button>
          )}
        </footer>
      </aside>
    </>
  );
}

export function CartButton() {
  const { items } = useCart();
  return (
    <button className={s.button} onClick={() => cart.show(true)} aria-label={items.length ? `Cart, ${items.length} items` : "Cart"}>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
        <path d="M3 4h2l1.6 8.2a1.4 1.4 0 0 0 1.4 1.1h6.4a1.4 1.4 0 0 0 1.4-1.1L17 7H6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <circle cx="8.5" cy="16.5" r="1.1" fill="currentColor" />
        <circle cx="14" cy="16.5" r="1.1" fill="currentColor" />
      </svg>
      {items.length > 0 && <sup>{items.length}</sup>}
    </button>
  );
}
