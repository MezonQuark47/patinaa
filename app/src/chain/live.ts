import "server-only";

import { Filter, FilterParamValue, PageRequest, isThruRateLimitError } from "@thru/sdk";
import { createThruClient } from "@thru/sdk/client";
import { encodeSignature } from "@thru/sdk/helpers";

import { PROGRAM, RPC_URL } from "./network";
import { MARKET_EVENTS, REAL_EVENTS, coverOf, decodeEvent, getHeight, pieceOf, remembered, type ActivityRow, type Piece } from "./server";

export type LiveRow = ActivityRow & { id: string };

const thru = createThruClient({ baseUrl: RPC_URL, apiKey: process.env.THRU_API_KEY });

/** How many of the newest market events one look returns. */
const RECENT = 40;
/**
 * How far back a look reaches, in slots (about a quarter of an hour). Tabs ask
 * every minute or less, and a range keeps the node from paging through the
 * test robot's events to find the few real ones.
 */
const RECENT_SLOTS = 6_000n;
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
  const height = await getHeight();
  const since = height ? BigInt(height) - RECENT_SLOTS : 0n;
  const filter = new Filter({
    expression: `${MARKET_EVENTS} && ${REAL_EVENTS} && event.slot >= params.slot`,
    params: { address: FilterParamValue.pubkey(PROGRAM.market), slot: FilterParamValue.uint(since > 0n ? since : 0n) },
  });
  const read = (pageToken?: string) => thru.events.list({ filter, page: new PageRequest({ pageSize: RECENT, pageToken }) });
  const events = [];
  let pageToken: string | undefined;
  // The node can answer a filtered range with empty pages before the end; a few cover a quarter of an hour.
  for (let page = 0; page < 10 && events.length < RECENT; page++) {
    let list;
    try {
      list = await read(pageToken);
    } catch (err) {
      if (!isThruRateLimitError(err)) throw err;
      await new Promise((r) => setTimeout(r, Math.min(1_500, (err.retryAfterSeconds ?? 1) * 1000)));
      list = await read(pageToken);
    }
    events.push(...list.events);
    pageToken = list.page?.nextPageToken || undefined;
    if (!pageToken) break;
  }
  return events.slice(0, RECENT);
}

/**
 * The newest market events, newest first, with their pieces, leaving out Thru's
 * test robot. Open tabs ask for this every so often and the CDN answers almost
 * all of them, so the chain is read about once per cache window however many
 * tabs are open.
 */
export function recentEvents(): Promise<LiveRow[]> {
  return remembered("live", 10_000, async () => {
    const rows: LiveRow[] = [];
    for (const ev of await newestEvents()) {
      const e = ev.payload ? decodeEvent(ev.payload) : null;
      if (!e) continue;
      rows.push({
        ...e,
        id: ev.id,
        signature: ev.transactionSignature ? encodeSignature(ev.transactionSignature) : "",
        slot: String(ev.slot ?? ""),
        at: ev.blockTimestampNs ? Number(ev.blockTimestampNs / 1_000_000n) : Date.now(),
        piece: null,
      });
    }
    const nfts = [...new Set(rows.map((r) => coverOf(r.kind, r.nft)))];
    const pieces = new Map<string, Piece | null>();
    for (let i = 0; i < nfts.length; i += AT_ONCE) {
      await Promise.all(nfts.slice(i, i + AT_ONCE).map(async (nft) => pieces.set(nft, await pieceFor(nft))));
    }
    return rows.map((r) => ({ ...r, piece: pieces.get(coverOf(r.kind, r.nft)) ?? null }));
  });
}
