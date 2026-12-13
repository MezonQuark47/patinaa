"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";

import { feeFor, fromRaw, toRaw } from "@/chain/amount";
import type { Currency } from "@/chain/network";
import type { ListingView, Piece } from "@/chain/server";
import { Artwork } from "@/components/piece/Artwork";
import { PieceCard, pieceName } from "@/components/piece/PieceCard";
import { StepLabel } from "@/components/shell/StepLabel";
import { forgetAfter, useBatch, type Step } from "@/wallet/batch";
import { listCall, readConfig, readRoyalty, withdrawCall } from "@/wallet/trade";
import { openUsdAccountCall, useUsdAccount } from "@/wallet/usd";
import { useSession, useTx } from "@/wallet/useSession";
import s from "./Bulk.module.css";

const parse = (value: string, currency: Currency) => {
  try {
    const raw = toRaw(value, currency);
    return raw > 0n ? raw : null;
  } catch {
    return null;
  }
};

function useSelection(keys: string[]) {
  const [on, setOn] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const live = useMemo(() => new Set([...picked].filter((k) => keys.includes(k))), [picked, keys]);
  return {
    on,
    picked: live,
    start: () => setOn(true),
    stop: () => {
      setOn(false);
      setPicked(new Set());
    },
    toggle: (key: string) =>
      setPicked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
    all: (every: string[]) => setPicked(new Set(every)),
    drop: (gone: string[]) => setPicked((prev) => new Set([...prev].filter((k) => !gone.includes(k)))),
  };
}

function Tile({ piece, on, onToggle, reason, extra }: { piece: Piece; on: boolean; onToggle: () => void; reason?: string; extra?: React.ReactNode }) {
  const name = pieceName(piece);
  return (
    <button className={s.tile} role="checkbox" aria-checked={on} onClick={onToggle} disabled={Boolean(reason)}>
      <span className={s.art}>
        <Artwork meta={piece.meta} address={piece.address} alt="" size={360} />
        <span className={s.box} aria-hidden />
      </span>
      <span className={s.label}>
        <b>{name}</b>
        <small>{reason ?? piece.meta.collection ?? "Untitled collection"}</small>
        {extra}
      </span>
    </button>
  );
}

function Toolbar({
  verb,
  hint,
  count,
  total,
  selecting,
  busy,
  onStart,
  onAll,
  onStop,
}: {
  verb: string;
  hint: string;
  count: number;
  total: number;
  selecting: boolean;
  busy: boolean;
  onStart: () => void;
  onAll: () => void;
  onStop: () => void;
}) {
  return (
    <div className={s.toolbar}>
      {selecting ? (
        <>
          <span className={s.k}>
            {count} of {total} selected
          </span>
          <button onClick={onAll} disabled={busy}>
            Select all
          </button>
          <button onClick={onStop} disabled={busy}>
            Done selecting
          </button>
        </>
      ) : (
        <>
          <span className={s.hint}>{hint}</span>
          <button onClick={onStart} disabled={total < 1}>
            {verb}
          </button>
        </>
      )}
    </div>
  );
}

/** "In your wallet": pick several pieces and list them in one run. */
export function HeldShelf({
  pieces,
  usdMint,
  onChanged,
  corner,
}: {
  pieces: Piece[];
  usdMint: string | null;
  onChanged: () => void;
  corner?: (piece: Piece) => ReactNode;
}) {
  const { address, thru } = useSession();
  const keys = useMemo(() => pieces.map((p) => p.address), [pieces]);
  const sel = useSelection(keys);
  const batch = useBatch();
  const usdTx = useTx();
  const [tick, setTick] = useState(0);
  const usd = useUsdAccount(address, usdMint, tick);
  const [currency, setCurrency] = useState<Currency>("THRUSD");
  const [every, setEvery] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [terms, setTerms] = useState<{ feeBps: number; royalties: Record<string, number> } | null>(null);
  const [ran, setRan] = useState<Piece[]>([]);

  const chosen = pieces.filter((p) => sel.picked.has(p.address));
  const mintKey = [...new Set(chosen.map((p) => p.mint))].sort().join(",");

  useEffect(() => {
    if (!thru || !mintKey) return;
    let live = true;
    (async () => {
      const config = await readConfig(thru);
      const royalties: Record<string, number> = {};
      await Promise.all(mintKey.split(",").map(async (m) => (royalties[m] = (await readRoyalty(thru, m))?.bps ?? 0)));
      if (live) setTerms({ feeBps: config?.feeBps ?? 0, royalties });
    })();
    return () => {
      live = false;
    };
  }, [thru, mintKey]);

  const priceOf = (p: Piece) => parse(prices[p.address] ?? every, currency);
  const missing = chosen.filter((p) => !priceOf(p)).length;
  const net = chosen.reduce((sum, p) => {
    const raw = priceOf(p);
    if (!raw || !terms) return sum;
    return sum + raw - feeFor(raw, terms.feeBps) - feeFor(raw, terms.royalties[p.mint] ?? 0);
  }, 0n);
  const needsUsd = currency === "THRUSD" && usd !== null && usd.balance === null;

  const listAll = async () => {
    if (!thru || !address || !chosen.length || missing) return;
    const payout = currency === "THRU" ? address : (usd?.address ?? "");
    setRan(chosen);
    const steps: Step[] = chosen.map((p) => ({
      key: p.address,
      prepare: () => listCall(thru, { address: p.address, mint: p.mint, name: pieceName(p) }, priceOf(p)!, currency, payout),
    }));
    const done = await batch.run(steps, `List ${steps.length} items on Patinaa`);
    if (done.length) {
      await forgetAfter(done, address);
      sel.drop(done);
      onChanged();
    }
  };

  const openUsd = async () => {
    if (!thru || !address || !usdMint || !usd) return;
    if (await usdTx.run(await openUsdAccountCall(thru, address, usdMint, usd.address))) setTick((t) => t + 1);
  };

  const finish = () => {
    batch.reset();
    if (!chosen.length) sel.stop();
  };

  if (!sel.on) {
    return (
      <>
        <Toolbar
          verb="Select to list"
          hint="List several items at once. Your wallet approves them in one go."
          count={0}
          total={pieces.filter((p) => p.transferable).length}
          selecting={false}
          busy={false}
          onStart={sel.start}
          onAll={() => undefined}
          onStop={() => undefined}
        />
        <div className={s.grid}>
          {pieces.map((p) => (
            <PieceCard key={p.address} piece={p} note="Not listed" corner={corner?.(p)} />
          ))}
        </div>
      </>
    );
  }

  const running = batch.phase !== "idle";

  return (
    <>
      <Toolbar
        verb="Select to list"
        hint=""
        count={chosen.length}
        total={pieces.length}
        selecting
        busy={batch.busy}
        onStart={sel.start}
        onAll={() => sel.all(pieces.filter((p) => p.transferable).map((p) => p.address))}
        onStop={sel.stop}
      />
      <div className={s.grid}>
        {pieces.map((p) => (
          <Tile
            key={p.address}
            piece={p}
            on={sel.picked.has(p.address)}
            onToggle={() => !batch.busy && sel.toggle(p.address)}
            reason={p.transferable ? undefined : "Non-transferable"}
          />
        ))}
      </div>

      {(chosen.length > 0 || running) && (
        <div className={s.panel}>
          <div className={s.controls}>
            <div className={s.segment} role="radiogroup" aria-label="Currency">
              {(["THRUSD", "THRU"] as const).map((c) => (
                <button key={c} role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)} disabled={running}>
                  {c}
                </button>
              ))}
            </div>
            <label className={s.every}>
              <span className={s.k}>Price for each</span>
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={every}
                disabled={running}
                onChange={(e) => {
                  setEvery(e.target.value);
                  setPrices({});
                }}
              />
            </label>
            <span className={s.net}>
              {missing ? (
                <em>{missing} without a price</em>
              ) : (
                <>
                  <span className={s.k}>You receive</span>
                  {fromRaw(net, currency)} <small>{currency}</small>
                </>
              )}
            </span>
            {needsUsd ? (
              <button className={s.go} onClick={openUsd} disabled={usdTx.busy}>
                Set up a THRUSD account first
              </button>
            ) : running ? (
              <button className={s.go} onClick={finish} disabled={batch.busy}>
                {batch.busy ? "Listing" : "Done"}
              </button>
            ) : (
              <button className={s.go} onClick={listAll} disabled={Boolean(missing) || !chosen.length}>
                List {chosen.length} piece{chosen.length === 1 ? "" : "s"}
              </button>
            )}
          </div>

          <ol className={s.rows}>
            {(running ? ran : chosen).map((p) => (
              <li key={p.address}>
                <span className={s.thumb}>
                  <Artwork meta={p.meta} address={p.address} alt="" size={120} />
                </span>
                <span className={s.rowName}>{pieceName(p)}</span>
                {running ? (
                  <StepLabel state={batch.steps[p.address]} done="Listed" />
                ) : (
                  <>
                    {terms?.royalties[p.mint] ? <span className={s.royalty}>{terms.royalties[p.mint] / 100}% royalty</span> : <span />}
                    <input
                      className={s.price}
                      inputMode="decimal"
                      placeholder={every || "0.00"}
                      value={prices[p.address] ?? ""}
                      onChange={(e) => setPrices((prev) => ({ ...prev, [p.address]: e.target.value }))}
                      aria-label={`Price for ${pieceName(p)} in ${currency}`}
                    />
                  </>
                )}
              </li>
            ))}
          </ol>
          {batch.note && <p className={s.note}>{batch.note}</p>}
          {!running && chosen.length > 1 && (
            <p className={s.muted}>
              The {terms ? `${terms.feeBps / 100}% ` : ""}market fee and any creator royalty come out of each sale. Your wallet asks once for a short signing
              session, then lists each piece in turn.
            </p>
          )}
        </div>
      )}
    </>
  );
}

/** Listings: cancel several in one run. */
export function ListedShelf({ listings, onChanged }: { listings: ListingView[]; onChanged: () => void }) {
  const { address } = useSession();
  const keys = useMemo(() => listings.map((l) => l.nft), [listings]);
  const sel = useSelection(keys);
  const batch = useBatch();

  const [ran, setRan] = useState<ListingView[]>([]);
  const chosen = listings.filter((l) => sel.picked.has(l.nft));
  const running = batch.phase !== "idle";

  const withdrawAll = async () => {
    if (!address || !chosen.length) return;
    setRan(chosen);
    const steps: Step[] = chosen.map((l) => ({
      key: l.nft,
      prepare: async () => withdrawCall(address, { address: l.nft, mint: l.mint, name: pieceName(l.piece) }),
    }));
    const done = await batch.run(steps, `Cancel ${steps.length} listings on Patinaa`);
    if (done.length) {
      await forgetAfter(done, address);
      sel.drop(done);
      onChanged();
    }
  };

  return (
    <>
      <Toolbar
        verb="Select to cancel"
        hint="Cancel several listings at once."
        count={chosen.length}
        total={listings.length}
        selecting={sel.on}
        busy={batch.busy}
        onStart={sel.start}
        onAll={() => sel.all(keys)}
        onStop={sel.stop}
      />
      <div className={s.grid}>
        {listings.map((l) =>
          sel.on ? (
            <Tile
              key={l.nft}
              piece={l.piece}
              on={sel.picked.has(l.nft)}
              onToggle={() => !batch.busy && sel.toggle(l.nft)}
              extra={
                <span className={s.tilePrice}>
                  {fromRaw(BigInt(l.price), l.currency)} <small>{l.currency}</small>
                </span>
              }
            />
          ) : (
            <PieceCard key={l.address} piece={l.piece} price={l.price} currency={l.currency} />
          ),
        )}
      </div>

      {sel.on && (chosen.length > 0 || running) && (
        <div className={s.panel}>
          <div className={s.controls}>
            <span className={s.net}>
              <span className={s.k}>Returns to your wallet</span>
              {running ? ran.length : chosen.length} piece{(running ? ran.length : chosen.length) === 1 ? "" : "s"}
            </span>
            {running ? (
              <button className={s.go} onClick={batch.reset} disabled={batch.busy}>
                {batch.busy ? "Cancelling" : "Done"}
              </button>
            ) : (
              <button className={s.go} data-tone="rust" onClick={withdrawAll}>
                Cancel {chosen.length} listings
              </button>
            )}
          </div>
          {running && (
            <ol className={s.rows}>
              {ran.map((l) => (
                <li key={l.nft}>
                  <span className={s.thumb}>
                    <Artwork meta={l.piece.meta} address={l.nft} alt="" size={120} />
                  </span>
                  <span className={s.rowName}>{pieceName(l.piece)}</span>
                  <span />
                  <StepLabel state={batch.steps[l.nft]} done="Cancelled" />
                </li>
              ))}
            </ol>
          )}
          {batch.note && <p className={s.note}>{batch.note}</p>}
        </div>
      )}
    </>
  );
}
