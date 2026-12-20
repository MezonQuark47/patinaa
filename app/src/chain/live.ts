import "server-only";

import { Filter, FilterParamValue, PageRequest } from "@thru/sdk";
import { createThruClient } from "@thru/sdk/client";
import { encodeSignature } from "@thru/sdk/helpers";

import { PROGRAM, RPC_URL } from "./network";
import { decodeEvent, pieceOf, remembered, type ActivityRow } from "./server";

export type LiveRow = ActivityRow & { id: string };

const thru = createThruClient({ baseUrl: RPC_URL, apiKey: process.env.THRU_API_KEY });

/** How many of the newest market events one look returns. */
const RECENT = 40;

/**
 * The newest market events, newest first, with their pieces. Open tabs ask for
 * this every so often and the CDN answers almost all of them, so the chain is
 * read about once per cache window however many tabs are open.
 */
export function recentEvents(): Promise<LiveRow[]> {
  return remembered("live", 10_000, async () => {
    const filter = new Filter({
      expression: "event.program.value == params.address && event.payload_size == uint(74)",
      params: { address: FilterParamValue.pubkey(PROGRAM.market) },
    });
    const list = await thru.events.list({ filter, page: new PageRequest({ pageSize: RECENT }) });
    const rows: LiveRow[] = [];
    for (const ev of list.events) {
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
    const pieces = new Map<string, Awaited<ReturnType<typeof pieceOf>>>();
    await Promise.all([...new Set(rows.map((r) => r.nft))].map(async (nft) => pieces.set(nft, await pieceOf(nft).catch(() => null))));
    return rows.map((r) => ({ ...r, piece: pieces.get(r.nft) ?? null }));
  });
}
