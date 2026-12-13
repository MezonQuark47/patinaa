"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import type { DropView } from "@/chain/server";
import { Status } from "@/components/item/TradePanel";
import { StepLabel } from "@/components/shell/StepLabel";
import { parseAddresses } from "@/lib/address";
import { useBatch } from "@/wallet/batch";
import { allowlistCalls, closeDropCall, readAllowlist } from "@/wallet/trade";
import { useSession, useTx } from "@/wallet/useSession";
import a from "@/components/shell/actions.module.css";
import s from "./ManageDrop.module.css";

const MAX_LIST = 5000;

/** For the creator: end the drop, and keep the allowlist up to date. */
export function ManageDrop({ drop }: { drop: DropView }) {
  const { address } = useSession();
  if (!address || address !== drop.creator || !drop.open) return null;
  return <Tools drop={drop} />;
}

function Tools({ drop }: { drop: DropView }) {
  const router = useRouter();
  const { thru } = useSession();
  const end = useTx();
  const save = useBatch();
  const [confirm, setConfirm] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  const name = drop.name ?? "Untitled collection";
  const over = drop.phase === "sold-out" || drop.phase === "ended";

  useEffect(() => {
    if (!thru || !drop.hasAllowlist) return;
    let live = true;
    readAllowlist(thru, drop.mint).then((list) => {
      if (!live) return;
      setSaved(list);
      setText((t) => t ?? list.join("\n"));
    });
    return () => {
      live = false;
    };
  }, [thru, drop.mint, drop.hasAllowlist]);

  const after = async (ok: boolean) => {
    if (!ok) return;
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ mint: drop.mint }) }).catch(() => undefined);
    router.refresh();
  };

  const parsed = parseAddresses(text ?? "");
  const changed = saved !== null && parsed.good.join() !== saved.join();

  return (
    <section className={s.tools} aria-label="Manage your drop">
      <header>
        <p className={s.title}>Your drop</p>
        <p className={a.small}>Only you see this.</p>
      </header>

      {drop.minted === "0" && !over && (
        <p className={a.note}>
          Nobody has minted yet, so you can still change the price, dates and supply in{" "}
          <Link href={`/studio/drop?c=${drop.mint}`} className={s.inline}>
            Create
          </Link>
          . After the first mint they&apos;re fixed.
        </p>
      )}

      {drop.hasAllowlist && drop.phase !== "public" && !over && (
        <div className={s.list}>
          <label className={a.field}>
            <span>
              Allowlist <small>{saved ? `${saved.length} saved` : "reading…"}</small>
            </span>
            <textarea rows={5} value={text ?? ""} onChange={(e) => setText(e.target.value)} placeholder="One wallet address per line" spellCheck={false} />
          </label>
          {parsed.bad.length > 0 && (
            <p className={a.error}>
              Not addresses: {parsed.bad.slice(0, 3).join(", ")}
              {parsed.bad.length > 3 ? "…" : ""}
            </p>
          )}
          {parsed.good.length > MAX_LIST && <p className={a.error}>An allowlist holds at most {MAX_LIST.toLocaleString("en-US")} wallets.</p>}
          <button
            className={a.secondary}
            disabled={!changed || save.busy || parsed.bad.length > 0 || parsed.good.length > MAX_LIST}
            onClick={async () => {
              if (!thru) return;
              const calls = await allowlistCalls(thru, drop.mint, parsed.good);
              const done = await save.run(
                calls.map((call, i) => ({ key: `chunk-${i}`, prepare: async () => call })),
                `Save the allowlist for ${name} on Patinaa`,
              );
              if (done.length === calls.length) setSaved(parsed.good);
            }}
          >
            Save allowlist ({parsed.good.length})
          </button>
          {Object.entries(save.steps).map(([k, st]) => (
            <p key={k} className={s.step}>
              <span>Part {Number(k.slice(6)) + 1}</span>
              <StepLabel state={st} done="Saved" />
            </p>
          ))}
        </div>
      )}

      <div className={s.end}>
        {confirm ? (
          <>
            <p className={a.note}>
              {over
                ? "This hands the collection's mint key back to you."
                : "Ending the drop stops all minting now and hands the collection's mint key back to you. You can open a new drop later."}
            </p>
            <div className={a.buttons}>
              <button
                className={a.primary}
                disabled={end.busy}
                onClick={async () => {
                  const sig = await end.run(closeDropCall({ mint: drop.mint, name }));
                  await after(Boolean(sig));
                }}
              >
                {over ? "Take back the mint key" : "End drop now"}
              </button>
              <button className={a.secondary} onClick={() => setConfirm(false)} disabled={end.busy}>
                Keep it
              </button>
            </div>
          </>
        ) : (
          <button className={a.secondary} onClick={() => setConfirm(true)}>
            {over ? "Take back the mint key" : "End drop early"}
          </button>
        )}
        <Status state={end.state} />
      </div>
    </section>
  );
}
