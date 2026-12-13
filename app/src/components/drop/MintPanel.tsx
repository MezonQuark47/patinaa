"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { fromRaw } from "@/chain/amount";
import type { DropView } from "@/chain/server";
import { Countdown } from "@/components/shell/Countdown";
import { StepLabel } from "@/components/shell/StepLabel";
import { useBatch, type Step } from "@/wallet/batch";
import { mintCall, mintedBy, openUsdAccountCall, readAllowlist, readDrop, type TradeConfig } from "@/wallet/trade";
import { useUsdAccount } from "@/wallet/usd";
import { useSession } from "@/wallet/useSession";
import a from "@/components/shell/actions.module.css";
import s from "./MintPanel.module.css";

/** One run mints at most this many; each is its own transaction inside one signing session. */
const MAX_RUN = 10;

type Eligibility = { listed: boolean; pos: number; mine: number } | null;

export function MintPanel({ drop, config }: { drop: DropView; config: TradeConfig | null }) {
  const router = useRouter();
  const { address, thru, signIn, isConnecting } = useSession();
  const batch = useBatch();
  const [qty, setQty] = useState(1);
  const [tick, setTick] = useState(0);
  const [who, setWho] = useState<(Eligibility & { key: string }) | null>(null);
  const [made, setMade] = useState<string[]>([]);
  const pieceOf = useRef<Record<string, string>>({});
  const usd = useUsdAccount(address, drop.currency === "THRUSD" ? config?.usdMint : null, tick);

  const key = `${address}:${drop.minted}:${tick}`;
  useEffect(() => {
    if (!thru || !address) return;
    let live = true;
    Promise.all([
      drop.hasAllowlist ? readAllowlist(thru, drop.mint) : Promise.resolve([] as string[]),
      mintedBy(thru, drop.mint, address, BigInt(drop.openedSlot)),
    ]).then(
      ([list, mine]) => {
        const pos = list.indexOf(address);
        if (live) setWho({ key, listed: pos !== -1, pos: Math.max(0, pos), mine });
      },
      () => live && setWho({ key, listed: false, pos: 0, mine: 0 }),
    );
    return () => {
      live = false;
    };
  }, [thru, address, drop.mint, drop.hasAllowlist, drop.openedSlot, key]);
  const me = who?.key === key ? who : null;

  const early = drop.phase === "allowlist";
  const price = BigInt(early ? drop.allowPrice : drop.price);
  const left = drop.supply === "0" ? Infinity : Number(drop.supply) - Number(drop.minted);
  const allowance = drop.walletLimit ? Math.max(0, drop.walletLimit - (me?.mine ?? 0)) : Infinity;
  const most = Math.max(0, Math.min(MAX_RUN, left, allowance));
  const count = Math.min(qty, Math.max(1, most));
  const total = price * BigInt(count);
  const needsUsd = drop.currency === "THRUSD" && price > 0n && usd !== null && usd.balance === null;
  const short = drop.currency === "THRUSD" && price > 0n && usd?.balance !== null && usd?.balance !== undefined && usd.balance < total;
  const busy = batch.phase === "session" || batch.phase === "running";

  const run = async () => {
    if (!thru || !address || !config || !most) return;
    pieceOf.current = {};
    const steps: Step[] = [];
    if (needsUsd && config.usdMint && usd) {
      steps.push({ key: "usd", prepare: async () => openUsdAccountCall(thru, address, config.usdMint, usd.address) });
    }
    const shown = early ? "allowlist" : "public";
    let moved = false;
    for (let i = 0; i < count; i++) {
      const stepKey = `mint-${i}`;
      steps.push({
        key: stepKey,
        prepare: async () => {
          // Read the drop again each time: the next piece's number moves with every mint, ours or anyone's.
          const fresh = await readDrop(thru, drop.mint);
          if (!fresh || !fresh.open) return "The drop has closed.";
          if (fresh.supply && fresh.minted >= fresh.supply) return "Sold out.";
          const height = BigInt((await thru.blocks.getBlockHeight()).finalized);
          const phase = height < fresh.publicSlot ? "allowlist" : "public";
          // The creator can still change the terms until the first mint: mint only on the ones this page shows.
          if (fresh.openedSlot !== BigInt(drop.openedSlot)) {
            moved = true;
            return "The creator changed this drop's terms. The page has been refreshed; check them and mint again.";
          }
          // Never charge a price the button did not show: if the public sale began meanwhile, stop and refresh.
          if (phase !== shown) {
            moved = true;
            return "The public sale has started, at a different price. The page has been refreshed; check the price and mint again.";
          }
          const call = await mintCall(thru, address, { ...fresh, name: drop.name ?? "this drop" }, phase, config, usd?.address ?? null, me?.pos ?? 0);
          pieceOf.current[stepKey] = call.readWrite[2];
          return call;
        },
      });
    }
    const done = await batch.run(steps, `Mint ${count} from ${drop.name ?? "a drop"} on Patinaa`);
    if (moved) router.refresh();
    if (!done.length) return;
    const pieces = done.map((k) => pieceOf.current[k]).filter(Boolean);
    setMade(pieces);
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ mint: drop.mint, owner: address, nfts: pieces }) }).catch(() => undefined);
    setTick((t) => t + 1);
    router.refresh();
  };

  const closed = drop.phase === "sold-out" || drop.phase === "ended";

  return (
    <section className={s.panel} aria-label="Mint">
      <div className={s.top}>
        <div>
          <p className={s.k}>{early ? "Allowlist price" : drop.phase === "upcoming" && drop.hasAllowlist ? "Allowlist price" : "Price"}</p>
          <p className={s.price}>{price === 0n ? "Free" : `${fromRaw(price, drop.currency)} ${drop.currency}`}</p>
        </div>
        {!closed && drop.phase !== "upcoming" && most > 1 && (
          <div className={s.qty} role="group" aria-label="How many">
            <button type="button" onClick={() => setQty(Math.max(1, count - 1))} disabled={count <= 1 || busy} aria-label="One fewer">
              −
            </button>
            <output aria-live="polite">{count}</output>
            <button type="button" onClick={() => setQty(Math.min(most, count + 1))} disabled={count >= most || busy} aria-label="One more">
              +
            </button>
          </div>
        )}
      </div>

      {closed ? (
        <p className={s.note}>{drop.phase === "sold-out" ? "Sold out. Pieces from this drop trade on the collection page now." : "This drop has ended."}</p>
      ) : drop.phase === "upcoming" ? (
        <button className={`${a.primary} ${s.go}`} disabled>
          Opens in&nbsp;
          <Countdown at={drop.startsAt} done="a moment" />
        </button>
      ) : !address ? (
        <button className={`${a.primary} ${s.go}`} onClick={() => signIn().catch(() => undefined)} disabled={isConnecting}>
          {isConnecting ? "Connecting…" : "Connect wallet to mint"}
        </button>
      ) : early && me && !me.listed ? (
        <>
          <button className={`${a.primary} ${s.go}`} disabled>
            Allowlist only
          </button>
          <p className={s.note}>
            This wallet isn&apos;t on the allowlist. The public sale opens in <Countdown at={drop.publicAt} done="a moment" />.
          </p>
        </>
      ) : most === 0 && me ? (
        <>
          <button className={`${a.primary} ${s.go}`} disabled>
            Limit reached
          </button>
          <p className={s.note}>
            You&apos;ve minted {me.mine} of the {drop.walletLimit} this drop allows per wallet.
          </p>
        </>
      ) : (
        <>
          <button
            className={`${a.primary} ${s.go}`}
            onClick={run}
            disabled={busy || !me || !config || short || (drop.currency === "THRUSD" && price > 0n && !usd)}
          >
            {busy ? "Minting…" : `Mint ${count > 1 ? `${count} ` : ""}${price ? `for ${fromRaw(total, drop.currency)} ${drop.currency}` : "for free"}`}
          </button>
          {short && <p className={a.error}>Not enough THRUSD in this wallet for {count > 1 ? "that many" : "this mint"}.</p>}
          {early && me?.listed && <p className={s.ok}>You&apos;re on the allowlist.</p>}
          {needsUsd && <p className={s.note}>Your wallet has no THRUSD account yet; it will be opened first, in the same approval.</p>}
          {drop.walletLimit > 0 && me && (
            <p className={s.note}>
              {me.mine ? `You've minted ${me.mine}. ` : ""}Up to {drop.walletLimit} per wallet.
            </p>
          )}
        </>
      )}

      {Object.keys(batch.steps).length > 1 && (
        <ol className={s.steps}>
          {Object.entries(batch.steps).map(([k, st]) => (
            <li key={k}>
              <span>{k === "usd" ? "THRUSD account" : `Mint ${Number(k.slice(5)) + 1}`}</span>
              <StepLabel state={st} done={k === "usd" ? "Opened" : "Minted"} />
            </li>
          ))}
        </ol>
      )}
      {Object.keys(batch.steps).length === 1 &&
        Object.values(batch.steps).map((st, i) =>
          st.stage === "error" || st.stage === "skipped" ? (
            <p key={i} className={a.error}>
              {st.message}
            </p>
          ) : st.stage === "sign" ? (
            <p key={i} className={s.note}>
              Confirm in your wallet.
            </p>
          ) : st.stage === "submit" ? (
            <p key={i} className={s.note}>
              Minting on Thru…
            </p>
          ) : null,
        )}
      {batch.note && <p className={s.note}>{batch.note}</p>}
      {made.length > 0 && batch.phase === "done" && (
        <p className={s.ok}>
          Minted.{" "}
          {made.map((nft, i) => (
            <Link key={nft} href={`/item/${nft}`}>
              {made.length > 1 ? `See piece ${i + 1}` : "See your piece"} →{" "}
            </Link>
          ))}
        </p>
      )}

      {price > 0n && !closed && config && <p className={s.fine}>Patinaa keeps {config.feeBps / 100}% of each mint; the rest goes straight to the creator.</p>}
    </section>
  );
}
