"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { feeFor, fromRaw, toRaw } from "@/chain/amount";
import { explorer, type Currency } from "@/chain/network";
import { Ago } from "@/components/shell/Ago";
import { Avatar } from "@/components/shell/Avatar";
import { short } from "@/lib/format";
import {
  auctionCall,
  bidPlan,
  cancelAuctionCall,
  settlePlan,
  type PieceRef,
  type Plan,
  type TradeConfig,
  type TradeRoyalty,
  type Vault,
} from "@/wallet/trade";
import { openUsdAccountCall, useUsdAccount } from "@/wallet/usd";
import { useSession, useTx } from "@/wallet/useSession";
import { remaining, useNow } from "@/components/shell/Countdown";
import { Status } from "./TradePanel";
import t from "./TradePanel.module.css";
import s from "./AuctionPanel.module.css";

export type AuctionInfo = {
  seller: string;
  payout: string;
  currency: Currency;
  stepBps: number;
  reserve: string;
  bid: string;
  bids: string;
  bidder: string | null;
  refund: string | null;
  next: string;
  endsAt: number | null;
  ended: boolean;
  /** False once the collection's authority has taken the piece back out. */
  held: boolean;
};

export type BidMark = { signature: string; actor: string | null; price: string | null; at: number | null };

type Clock = { height: string; msPerSlot: number } | null;

export function AuctionPanel({
  piece,
  auction,
  config,
  royalty,
  vault,
  history,
}: {
  piece: PieceRef;
  auction: AuctionInfo;
  config: TradeConfig | null;
  royalty: TradeRoyalty;
  vault: Vault | null;
  history: BidMark[];
}) {
  const router = useRouter();
  const now = useNow();
  const { address, thru, signIn } = useSession();
  const { state, run, busy, reset } = useTx();
  const [tick, setTick] = useState(0);
  const usd = useUsdAccount(address, config?.usdMint, tick);
  const [amount, setAmount] = useState(fromRaw(BigInt(auction.next), auction.currency, 9).replace(/,/g, ""));

  const { currency } = auction;
  const bid = BigInt(auction.bid);
  const next = BigInt(auction.next);
  const closed = auction.ended || (now !== null && auction.endsAt !== null && now >= auction.endsAt);
  const isSeller = address === auction.seller;
  const leading = Boolean(address) && address === auction.bidder;

  const parsed = (() => {
    try {
      const v = toRaw(amount, currency);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  })();

  const after = async (sig: string | null) => {
    if (!sig) return;
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ nft: piece.address, owner: address }) });
    setTick((n) => n + 1);
    router.refresh();
  };

  if (!config || !vault) {
    return (
      <div className={t.panel}>
        <p className={t.note}>Auctions aren&apos;t available on this network yet.</p>
      </div>
    );
  }

  const usdPay = currency === "THRUSD";
  const needsUsd = usdPay && usd !== null && usd.balance === null;
  const lacking = usdPay && parsed !== null && (usd?.balance ?? 0n) < parsed;
  const tooLow = parsed !== null && parsed < next;

  // Someone else's missing THRUSD account is opened first; that costs one extra approval and is rare.
  const runPlan = async (plan: Plan) => {
    if (!thru) return null;
    for (const open of plan.opens) {
      if (!(await run(openUsdAccountCall(thru, open.owner, config.usdMint, open.account)))) return null;
    }
    return run(plan.call);
  };

  const placeBid = async () => {
    if (!thru || !address || !parsed || tooLow) return;
    const terms = { currency, bidder: auction.bidder, refund: auction.refund };
    await after(await runPlan(await bidPlan(thru, address, piece, terms, parsed, vault, config, usd?.address ?? null)));
  };
  const settle = async () => {
    if (!thru) return;
    await after(await runPlan(await settlePlan(thru, piece, auction, config, royalty, vault)));
  };
  const callOff = async () => {
    if (address) await after(await run(cancelAuctionCall(address, piece)));
  };
  const openUsd = async () => {
    if (thru && address && usd) await after(await run(await openUsdAccountCall(thru, address, config.usdMint, usd.address)));
  };

  const net = bid - feeFor(bid, config.feeBps) - feeFor(bid, royalty?.bps ?? 0);

  let action: React.ReactNode;
  if (!auction.held && !closed) {
    action = (
      <p className={t.warn}>
        The collection&rsquo;s authority has removed this item from the auction (a collection authority can move any item it
        minted). Bidding is closed in effect: when the timer ends, settling refunds the top bid in full.
      </p>
    );
  } else if (closed && !auction.held) {
    action = (
      <>
        <p className={t.note}>
          The item left the auction before it ended, so it can&apos;t be sold.{" "}
          {bid ? "Settling refunds the top bid in full; Patinaa settles it automatically shortly." : "Settling simply closes it."}
        </p>
        {address && (
          <button className={t.cta} onClick={settle} disabled={busy}>
            {bid ? "Refund top bid" : "Close auction"}
          </button>
        )}
      </>
    );
  } else if (closed) {
    const verb = !bid
      ? isSeller
        ? "Reclaim item"
        : "Return item to seller"
      : leading
        ? "Claim item"
        : isSeller
          ? `Collect ${fromRaw(net, currency)} ${currency}`
          : "Settle auction";
    action = (
      <>
        <p className={t.note}>
          {bid
            ? `The auction has ended. ${leading ? "You won." : `${short(auction.bidder!)} won.`} Anyone can settle it: the item goes to the winner and the seller is paid from escrow, less the ${config.feeBps / 100}% marketplace fee${royalty?.bps ? ` and ${royalty.bps / 100}% creator earnings` : ""}.`
            : "The auction ended with no bids. Settling returns the item to its seller."}
        </p>
        {address ? (
          <button className={t.cta} onClick={settle} disabled={busy}>
            {verb}
          </button>
        ) : (
          <button className={t.cta} onClick={() => signIn().catch(() => undefined)}>
            Connect wallet to settle
          </button>
        )}
      </>
    );
  } else if (!address) {
    action = (
      <button className={t.cta} onClick={() => signIn().catch(() => undefined)}>
        Connect wallet to bid
      </button>
    );
  } else if (isSeller) {
    action = bid ? (
      <p className={t.note}>
        Your auction has bids, so it runs until the timer ends. At the current top bid you&apos;d receive{" "}
        {fromRaw(net, currency)} {currency}.
      </p>
    ) : (
      <>
        <p className={t.note}>Your auction. You can cancel it until the first bid comes in.</p>
        <button className={t.ghost} onClick={callOff} disabled={busy}>
          Cancel auction
        </button>
      </>
    );
  } else {
    action = (
      <div className={t.form}>
        <div className={t.row}>
          <input
            className={t.amount}
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              if (state.stage === "error") reset();
            }}
            aria-label={`Bid in ${currency}`}
          />
          <span className={s.cur}>{currency}</span>
        </div>
        <p className={t.note}>
          {bid ? `Minimum bid ${fromRaw(next, currency, 9)} ${currency} (${auction.stepBps / 100}% above the top bid).` : `Minimum bid ${fromRaw(next, currency, 9)} ${currency} (the reserve).`}{" "}
          Your bid is held in escrow and refunded automatically if you&apos;re outbid.
        </p>
        {tooLow && <p className={t.warn}>Bid at least {fromRaw(next, currency, 9)} {currency}.</p>}
        {needsUsd ? (
          <button className={t.cta} onClick={openUsd} disabled={busy}>
            Set up a THRUSD account to bid
          </button>
        ) : (
          <button className={t.cta} onClick={placeBid} disabled={busy || !parsed || tooLow || lacking}>
            {lacking ? "Not enough THRUSD" : leading ? "Raise bid" : "Place bid"}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={t.panel}>
      <div className={t.price}>
        <span className={t.k}>{bid ? (closed ? "Winning bid" : "Top bid") : "Reserve price"}</span>
        <span className={t.figure}>{fromRaw(bid || BigInt(auction.reserve), currency)}</span>
        <span className={t.unit}>{currency}</span>
      </div>

      <dl className={s.lot}>
        <div>
          <dt>{closed ? "Ended" : "Ends in"}</dt>
          <dd className={s.clock} data-late={!closed && now !== null && auction.endsAt !== null && auction.endsAt - now < 120_000}>
            {closed ? (auction.endsAt ? <Ago at={auction.endsAt} /> : "—") : now === null || auction.endsAt === null ? "…" : remaining(auction.endsAt - now)}
          </dd>
        </div>
        <div>
          <dt>Bids</dt>
          <dd>{auction.bids}</dd>
        </div>
        <div>
          <dt>{closed ? "Winner" : "Top bidder"}</dt>
          <dd>
            {auction.bidder ? (
              <Link href={`/u/${auction.bidder}`} className={s.who}>
                <Avatar address={auction.bidder} size={18} />
                {leading ? "You" : short(auction.bidder)}
              </Link>
            ) : (
              "No bids yet"
            )}
          </dd>
        </div>
      </dl>

      {action}
      {!closed && <p className={s.fine}>A bid in the final minute extends the auction by about a minute.</p>}
      <Status state={state} pending="Confirming on Thru" />

      {history.length > 0 && (
        <ol className={s.ladder} aria-label="Bids">
          {history.map((b) => (
            <li key={b.signature}>
              <span className={s.amt}>
                {b.price ? fromRaw(BigInt(b.price), currency) : "—"} <small>{currency}</small>
              </span>
              <span className={s.by}>{b.actor ? (b.actor === address ? "You" : short(b.actor)) : "—"}</span>
              <a href={explorer.tx(b.signature)} target="_blank" rel="noreferrer" className={s.when}>
                <Ago at={b.at} />
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const LENGTHS = [
  { label: "1 hour", ms: 3_600_000 },
  { label: "1 day", ms: 86_400_000 },
  { label: "3 days", ms: 3 * 86_400_000 },
  { label: "7 days", ms: 7 * 86_400_000 },
];
const STEP_BPS = 500;

/** The owner's side: put a held piece up for auction instead of listing it at a fixed price. */
export function StartAuction({
  piece,
  config,
  royalty,
  clock,
}: {
  piece: PieceRef;
  config: TradeConfig;
  royalty: TradeRoyalty;
  clock: Clock;
}) {
  const router = useRouter();
  const { address, thru } = useSession();
  const { state, run, busy, reset } = useTx();
  const [tick, setTick] = useState(0);
  const usd = useUsdAccount(address, config.usdMint, tick);
  const [currency, setCurrency] = useState<Currency>("THRUSD");
  const [reserve, setReserve] = useState("");
  const [length, setLength] = useState(LENGTHS[1].ms);

  const parsed = (() => {
    try {
      const v = toRaw(reserve, currency);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  })();

  const needsUsd = currency === "THRUSD" && usd !== null && usd.balance === null;
  const msPerSlot = Math.max(1, clock?.msPerSlot ?? 150);
  const durationSlots = BigInt(Math.min(20_000_000, Math.max(60, Math.ceil(length / msPerSlot))));

  const start = async () => {
    if (!thru || !address || !parsed) return;
    const payout = currency === "THRU" ? address : (usd?.address ?? "");
    const sig = await run(await auctionCall(thru, piece, { currency, reserve: parsed, stepBps: STEP_BPS, durationSlots, payout }));
    if (!sig) return;
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ nft: piece.address, owner: address }) });
    router.refresh();
  };
  const openUsd = async () => {
    if (thru && address && usd && (await run(await openUsdAccountCall(thru, address, config.usdMint, usd.address)))) setTick((n) => n + 1);
  };

  return (
    <div className={t.form}>
      <div className={t.row}>
        <div className={t.segment} role="radiogroup" aria-label="Currency">
          {(["THRUSD", "THRU"] as const).map((c) => (
            <button key={c} role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)} disabled={busy}>
              {c}
            </button>
          ))}
        </div>
        <input
          className={t.amount}
          inputMode="decimal"
          value={reserve}
          placeholder="Reserve"
          onChange={(e) => {
            setReserve(e.target.value);
            if (state.stage === "error") reset();
          }}
          aria-label={`Reserve in ${currency}`}
        />
      </div>
      <div className={s.lengths} role="radiogroup" aria-label="Auction length">
        {LENGTHS.map((l) => (
          <button key={l.ms} role="radio" aria-checked={length === l.ms} onClick={() => setLength(l.ms)} disabled={busy}>
            {l.label}
          </button>
        ))}
      </div>
      <p className={t.note}>
        The item is held in escrow for the auction. The first bid must meet your reserve, and each new bid must beat the last
        by {STEP_BPS / 100}%. When the timer ends the winner receives the item and you receive the final price, less the{" "}
        {config.feeBps / 100}% marketplace fee{royalty?.bps ? ` and ${royalty.bps / 100}% creator earnings` : ""}. You can
        cancel until the first bid.
      </p>
      {needsUsd ? (
        <button className={t.cta} onClick={openUsd} disabled={busy}>
          Set up a THRUSD account first
        </button>
      ) : (
        <button className={t.cta} onClick={start} disabled={busy || !parsed}>
          Start auction
        </button>
      )}
      <Status state={state} pending="Confirming on Thru" />
    </div>
  );
}
