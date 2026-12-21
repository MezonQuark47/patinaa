import "server-only";

import { Filter, FilterParamValue, PageRequest, isThruRateLimitError } from "@thru/sdk";
import { createThruClient } from "@thru/sdk/client";
import { encodeAddress, encodeSignature } from "@thru/sdk/helpers";

import { PROGRAM, RPC_URL } from "./network";
import { decodeEvent, pieceOf, remembered, robotNfts, type ActivityRow, type Piece, type Signed } from "./server";

export type LiveRow = ActivityRow & { id: string };

const thru = createThruClient({ baseUrl: RPC_URL, apiKey: process.env.THRU_API_KEY });

/** How many of the newest market events one look returns. */
const RECENT = 40;
/** Pieces read at once; the node's key allows about a hundred requests a second, shared with every page. */
const AT_ONCE = 4;

/**
 * Pieces the feed has named lately. A name or a picture does not change from
 * one look to the next, so each piece is read once, not every few seconds.
 */
const named = new Map<string, { at: number; piece: Piece }>();
const NAMED_MS = 10 * 60_000;

async function pieceFor(nft: string): Promise<Piece | null> {
  const hit = named.get(nft);
  if (hit && Date.now() - hit.at < NAMED_MS) return hit.piece;
  const piece = await pieceOf(nft).catch(() => null);
  if (piece) {
    named.delete(nft);
    named.set(nft, { at: Date.now(), piece });
    if (named.size > 500) named.delete(named.keys().next().value!);
  }
  return piece;
}

async function newestEvents() {
  const filter = new Filter({
    expression: "event.program.value == params.address && event.payload_size == uint(74)",
    params: { address: FilterParamValue.pubkey(PROGRAM.market) },
  });
  const read = () => thru.events.list({ filter, page: new PageRequest({ pageSize: RECENT }) });
  try {
    return await read();
  } catch (err) {
    if (!isThruRateLimitError(err)) throw err;
    await new Promise((r) => setTimeout(r, Math.min(1_500, (err.retryAfterSeconds ?? 1) * 1000)));
    return read();
  }
}

/**
 * The newest market events, newest first, with their pieces, leaving out Thru's
 * test robot. Open tabs ask for this every so often and the CDN answers almost
 * all of them, so the chain is read about once per cache window however many
 * tabs are open.
 */
export function recentEvents(): Promise<LiveRow[]> {
  return remembered("live", 10_000, async () => {
    const list = await newestEvents();
    const all: LiveRow[] = [];
    const signed: Signed[] = [];
    for (const ev of list.events) {
      const e = ev.payload ? decodeEvent(ev.payload) : null;
      if (!e) continue;
      const at = ev.blockTimestampNs ? Number(ev.blockTimestampNs / 1_000_000n) : Date.now();
      all.push({
        ...e,
        id: ev.id,
        signature: ev.transactionSignature ? encodeSignature(ev.transactionSignature) : "",
        slot: String(ev.slot ?? ""),
        at,
        piece: null,
      });
      signed.push({ ...e, at, paidBy: ev.feePayer ? encodeAddress(ev.feePayer) : null });
    }
    const robot = await robotNfts(signed);
    const rows = all.filter((r) => !robot.has(r.nft));
    const nfts = [...new Set(rows.map((r) => r.nft))];
    const pieces = new Map<string, Piece | null>();
    for (let i = 0; i < nfts.length; i += AT_ONCE) {
      await Promise.all(nfts.slice(i, i + AT_ONCE).map(async (nft) => pieces.set(nft, await pieceFor(nft))));
    }
    return rows.map((r) => ({ ...r, piece: pieces.get(r.nft) ?? null }));
  });
}
