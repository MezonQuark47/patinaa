"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";

import { nftMintAddress } from "@/chain/addresses";
import { nftInitializeMintIx } from "@/chain/instructions";
import { PIECES_PER_COLLECTION, PROGRAM } from "@/chain/network";
import { useBatch, type Step } from "@/wallet/batch";
import { collectionCall, creationProof, infoCall } from "@/wallet/trade";
import { openUsdAccountCall, useUsdAccount } from "@/wallet/usd";
import { useSession } from "@/wallet/useSession";
import { rememberCollection } from "./collections";
import { CreateFrame, Field, Section, WalletGate } from "./Frame";
import { ProgressDialog, type ProgressRow } from "./Progress";
import c from "./create.module.css";

const NAME_BYTES = 48;
const ABOUT_BYTES = 200;
const bytes = (v: string) => new TextEncoder().encode(v.trim()).length;

const LABELS: Record<string, string> = {
  usd: "Open a THRUSD account for earnings",
  create: "Create the collection",
  profile: "Save its name and earnings",
  info: "Save the description",
};

export function NewCollection({ usdMint, next }: { usdMint: string | null; next: "mint" | "drop" | null }) {
  return (
    <WalletGate>
      <Form usdMint={usdMint} next={next} />
    </WalletGate>
  );
}

function Form({ usdMint, next }: { usdMint: string | null; next: "mint" | "drop" | null }) {
  const { address, thru } = useSession();
  const batch = useBatch();
  const usd = useUsdAccount(address, usdMint);
  const [name, setName] = useState("");
  const [bps, setBps] = useState(500);
  const [about, setAbout] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);

  const problem = !name.trim()
    ? "Give the collection a name."
    : bytes(name) > NAME_BYTES
      ? `The name is longer than ${NAME_BYTES} bytes.`
      : bytes(about) > ABOUT_BYTES
        ? `The description is longer than ${ABOUT_BYTES} bytes.`
        : null;
  const busy = batch.phase === "session" || batch.phase === "running";

  const create = async () => {
    if (!thru || !address || problem) return;
    setError(null);
    setMade(null);
    const title = name.trim();
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const mint = nftMintAddress(seed);

    const steps: Step[] = [];
    // Earnings in THRUSD land in the creator's THRUSD account, so it has to exist first.
    if (usdMint && usd && bps > 0 && usd.balance === null) {
      steps.push({ key: "usd", prepare: async () => openUsdAccountCall(thru, address, usdMint, usd.address) });
    }
    steps.push({
      key: "create",
      prepare: async () => ({
        program: PROGRAM.nft,
        readWrite: [mint],
        stateUnits: 1,
        label: `Create collection “${title}”`,
        build: async (at) => nftInitializeMintIx(at, { mint, authority: address, seed, proof: await creationProof(thru, mint) }),
      }),
    });
    if (usdMint && usd) {
      steps.push({
        key: "profile",
        prepare: async () => collectionCall(thru, { mint, creator: address, usdAccount: usd.address, royaltyBps: bps, name: title }),
      });
    }
    if (about.trim()) {
      steps.push({ key: "info", prepare: async () => infoCall(thru, mint, title, { about: about.trim(), website: "", x: "", discord: "" }) });
    }

    setOpen(true);
    const done = await batch.run(steps, `Create the collection “${title}” on Patinaa`);
    // The rows show what went wrong; nothing more to do until the collection exists.
    if (!done.includes("create")) return;
    rememberCollection(mint, title);
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ owner: address, mint }) }).catch(() => undefined);
    setMade(mint);
    if (steps.some((st) => st.key === "profile") && !done.includes("profile")) {
      setError("The collection exists, but its name and earnings didn't save. Set them in its settings.");
    }
  };

  const rows: ProgressRow[] = Object.keys(batch.steps).map((key) => ({ key, label: LABELS[key] ?? key, state: batch.steps[key], done: "Done" }));
  const title = name.trim() || "Untitled collection";

  const result = made && (
    <div className={c.dialogBody}>
      <h2>{title} is ready</h2>
      <p>
        It&apos;s yours and empty. Its first piece becomes its cover. {error}
      </p>
      <div className={c.dialogActions}>
        <Link href={`/studio/${next === "drop" ? "drop" : "mint"}?c=${made}`} className={c.primary}>
          {next === "drop" ? "Set up its drop" : "Mint the first item"}
        </Link>
        <Link href="/studio" className={c.secondary}>
          Back to Create
        </Link>
      </div>
    </div>
  );

  return (
    <CreateFrame
      step="New collection"
      title="Create a collection"
      intro="A collection holds your pieces under one name. Patinaa creates it in your wallet now; you add pieces to it, or sell them through a drop, after."
      aside={
        <>
          <div className={c.preview}>
            <div className={c.previewArt}>
              <span className={c.blankArt} />
            </div>
            <div className={c.previewBody}>
              <b data-empty={name.trim() ? undefined : ""}>{title}</b>
              <small>
                By you · 0 items · {(bps / 100).toFixed(1)}% creator earnings
              </small>
              {about.trim() && <p>{about.trim()}</p>}
            </div>
          </div>
          <p className={c.previewNote}>How it shows on its page. The first piece you mint becomes the cover.</p>
        </>
      }
      bar={
        <>
          {problem && name && <p className={c.barNote} data-tone="bad">{problem}</p>}
          <Link href="/studio" className={c.secondary}>
            Cancel
          </Link>
          <button className={c.primary} onClick={create} disabled={busy || Boolean(problem) || !thru}>
            Create collection
          </button>
        </>
      }
    >
      <Section>
        <Field label="Name" help="Shown on the collection page and in search. You can rename it later in its settings.">
          <input className={c.input} value={name} maxLength={NAME_BYTES} onChange={(e) => setName(e.target.value)} placeholder="e.g. Harbour Bells" autoFocus />
        </Field>
        <Field
          label="Creator earnings"
          note={`${(bps / 100).toFixed(1)}%`}
          help="Paid to you on every resale, in the sale's currency, and enforced on chain. You can change it later."
        >
          <input type="range" className={c.range} min={0} max={1000} step={50} value={bps} onChange={(e) => setBps(Number(e.target.value))} style={{ "--fill": `${bps / 10}%` } as CSSProperties} />
        </Field>
        <Field label="Description" note="Optional" help="A sentence or two for the collection page. Website and social links go in its settings.">
          <textarea className={c.input} rows={3} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="What the collection is about" />
        </Field>
      </Section>
      <p className={c.help}>
        Up to {PIECES_PER_COLLECTION} pieces fit in a collection on betanet.
      </p>

      <ProgressDialog
        open={open}
        title="Creating your collection"
        rows={rows}
        busy={busy}
        note={batch.phase === "session" ? "Approve the signing session in your wallet; it covers every step below." : batch.note}
        error={made ? null : error}
        result={result || undefined}
        onClose={() => setOpen(false)}
      />
    </CreateFrame>
  );
}
