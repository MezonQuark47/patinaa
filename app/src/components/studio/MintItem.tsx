"use client";

import Link from "next/link";
import { useState } from "react";

import { decodeNftMint } from "@/chain/accounts";
import { nftAddress } from "@/chain/addresses";
import { nftMintToIx } from "@/chain/instructions";
import { plateUri } from "@/chain/metadata";
import { PIECES_PER_COLLECTION, PROGRAM } from "@/chain/network";
import { PlateImage } from "@/components/plate/PlateImage";
import { MAX_DESCRIPTION, MAX_TRAITS } from "@/lib/upload-rules";
import { useBatch, type Step } from "@/wallet/batch";
import { creationProof } from "@/wallet/trade";
import { useSession } from "@/wallet/useSession";
import { ArtworkPanel, useArtwork } from "./ArtworkPanel";
import { pickInitial, useMyCollections, type MyCollection } from "./collections";
import { CreateFrame, Field, Section, WalletGate } from "./Frame";
import { CollectionPicker } from "./Picker";
import { ProgressDialog, type ProgressRow } from "./Progress";
import c from "./create.module.css";

/** A run of copies is one signing session; past this, a drop suits better. */
const MAX_COPIES = 20;
const NAME_LENGTH = 40;

type Trait = { type: string; value: string };

export function MintItem({ uploads, initial }: { uploads: boolean; initial: string | null }) {
  return (
    <WalletGate>
      <Form uploads={uploads} initial={initial} />
    </WalletGate>
  );
}

function blocked(col: MyCollection) {
  if (col.inDrop) return "In a drop: new pieces come from the drop";
  if (col.room === 0) return `Full: ${PIECES_PER_COLLECTION} pieces on betanet`;
  return null;
}

function Form({ uploads, initial }: { uploads: boolean; initial: string | null }) {
  const { address, thru } = useSession();
  const { collections, loading, reload } = useMyCollections(address);
  const art = useArtwork(uploads);
  const batch = useBatch();
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [copies, setCopies] = useState("1");
  const [description, setDescription] = useState("");
  const [traits, setTraits] = useState<Trait[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadedOk, setUploadedOk] = useState(false);
  const [minting, setMinting] = useState(false);
  const [made, setMade] = useState<{ title: string; pieces: string[] } | null>(null);

  const current = collections.find((col) => col.address === chosen) ?? pickInitial(collections, initial, (col) => !blocked(col));
  const count = Math.min(MAX_COPIES, Math.max(1, Number(copies) || 1));
  const named = art.mode !== "url";

  const problem = !current
    ? loading
      ? "Reading your collections…"
      : "Create a collection first."
    : (blocked(current) ??
      (count > current.room ? `${current.label} has room for ${current.room} more on betanet.` : null) ??
      (!art.ready ? (art.mode === "file" ? "Add an image to mint." : "Paste a link to the artwork.") : null) ??
      (named && !name.trim() ? "Give it a name." : null));
  const busy = art.stage !== null || batch.phase === "session" || batch.phase === "running";

  const setTrait = (i: number, patch: Partial<Trait>) => setTraits((list) => list.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  const mint = async () => {
    if (!thru || !address || !current || problem) return;
    const title = name.trim() || "Untitled";
    const into = current;
    setError(null);
    setMade(null);
    setUploadedOk(false);
    setMinting(false);
    setOpen(true);

    let uri: string;
    try {
      if (art.mode === "file") {
        const attributes = traits.filter((t) => t.type.trim() && t.value.trim()).map((t) => ({ trait_type: t.type.trim(), value: t.value.trim() }));
        uri = await art.upload({ name: title, description: description.trim(), collection: into.label, attributes });
        setUploadedOk(true);
      } else {
        uri = art.mode === "plate" ? plateUri(art.seed, title, into.label) : art.url.trim();
      }
      if (new TextEncoder().encode(uri).length > 256) throw new Error("That link is longer than the 256 bytes an item can store.");
    } catch (err) {
      setError((err as Error).message);
      return;
    }

    const pieces = new Map<string, string>();
    const steps: Step[] = Array.from({ length: count }, (_, i) => ({
      key: `mint-${i}`,
      prepare: async () => {
        // Each piece takes the collection's next number, so read it right before signing.
        const state = decodeNftMint((await thru.accounts.get(into.address)).data?.data ?? new Uint8Array());
        if (!state) return "Could not read the collection.";
        const nft = nftAddress(into.address, state.nextId);
        pieces.set(`mint-${i}`, nft);
        return {
          program: PROGRAM.nft,
          readWrite: [into.address, nft, address],
          stateUnits: 1,
          label: count > 1 ? `Mint copy ${i + 1} of ${count} of “${title}”` : `Mint “${title}” in ${into.label}`,
          build: async (at) => nftMintToIx(at, { mint: into.address, nft, owner: address, uri, flags: 3n, proof: await creationProof(thru, nft) }),
        };
      },
    }));

    setMinting(true);
    const done = await batch.run(steps, count > 1 ? `Mint ${count} copies of “${title}” on Patinaa` : `Mint “${title}” on Patinaa`);
    const minted = done.map((key) => pieces.get(key)).filter((a): a is string => Boolean(a));
    if (!minted.length) return;
    setMade({ title, pieces: minted });
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ owner: address, mint: into.address }) }).catch(() => undefined);
    reload();
  };

  const another = () => {
    art.reset();
    setName("");
    setDescription("");
    setTraits([]);
    setCopies("1");
    setMade(null);
    setOpen(false);
  };

  const rows: ProgressRow[] = [
    ...(art.mode === "file"
      ? [
          { key: "image", label: "Upload the image to IPFS", finished: uploadedOk || art.stage === "details", text: art.stage === "image" ? "Uploading" : undefined },
          { key: "details", label: "Save its details to IPFS", finished: uploadedOk, text: art.stage === "details" ? "Saving" : undefined },
        ]
      : []),
    ...(minting && Object.keys(batch.steps).length
      ? Object.keys(batch.steps).map((key, i) => ({
          key,
          label: count > 1 ? `Mint copy ${i + 1}` : "Mint it on Thru",
          state: batch.steps[key],
          done: "Minted",
        }))
      : [{ key: "mint", label: count > 1 ? `Mint ${count} copies on Thru` : "Mint it on Thru" }]),
  ];

  const result = made && (
    <div className={c.dialogBody}>
      <div className={c.resultArt}>
        {art.mode === "file" && art.preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art.preview} alt="" />
        ) : art.mode === "plate" ? (
          <PlateImage seed={art.seed} size={300} alt="" />
        ) : art.url.trim().startsWith("https://") ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={art.url.trim()} alt="" />
        ) : (
          <span className={c.blankArt} />
        )}
      </div>
      <h2>{made.pieces.length > 1 ? `You minted ${made.pieces.length} copies of ${made.title}` : `You minted ${made.title}`}</h2>
      <p>It&apos;s in your wallet now. You can list it for sale from its page whenever you like.</p>
      <div className={c.dialogActions}>
        <Link href={`/item/${made.pieces[0]}`} className={c.primary}>
          View item
        </Link>
        <button className={c.secondary} onClick={another}>
          Mint another
        </button>
      </div>
    </div>
  );

  return (
    <CreateFrame
      step="Mint an item"
      title="Mint an item"
      intro="Add a piece to one of your collections. It goes straight to your wallet, and you can list it right away."
      aside={<ArtworkPanel art={art} uploads={uploads} />}
      bar={
        <>
          {problem && <p className={c.barNote}>{problem}</p>}
          <Link href="/studio" className={c.secondary}>
            Cancel
          </Link>
          <button className={c.primary} onClick={mint} disabled={busy || Boolean(problem) || !thru}>
            {count > 1 ? `Mint ${count} copies` : "Mint"}
          </button>
        </>
      }
    >
      <Section>
        <Field as="div" label="Collection" help="The item gets the collection's next number. A collection in a drop takes new pieces through the drop only.">
          {collections.length ? (
            <CollectionPicker collections={collections} value={current?.address ?? null} onChange={setChosen} blocked={blocked} next="mint" />
          ) : loading ? (
            <div className={c.picker}>
              <span className={c.pickPlaceholder}>Reading your collections…</span>
            </div>
          ) : (
            <div className={c.notice}>
              <p>You don&apos;t have a collection yet. Every piece lives in one.</p>
              <Link href="/studio/collection?next=mint">Create a collection</Link>
            </div>
          )}
        </Field>
        {named ? (
          <Field label="Name" note={`${name.length}/${NAME_LENGTH}`}>
            <input className={c.input} value={name} maxLength={NAME_LENGTH} onChange={(e) => setName(e.target.value)} placeholder="Name your item" />
          </Field>
        ) : (
          <p className={c.help}>A link is minted as it is: the name, description and traits come from the metadata it points to.</p>
        )}
        <Field label="Supply" help="How many copies to mint. 1 makes it one of a kind; more are numbered as an edition, all with one approval.">
          <input
            className={c.input}
            value={copies}
            inputMode="numeric"
            onChange={(e) => setCopies(e.target.value.replace(/\D/g, "").slice(0, 2))}
            onBlur={() => setCopies(String(count))}
          />
        </Field>
      </Section>

      {art.mode === "file" ? (
        <Section title="Details" help="Saved with the image on IPFS, in the standard metadata format most NFT marketplaces read.">
          <Field label="Description" note="Optional">
            <textarea
              className={c.input}
              rows={4}
              maxLength={MAX_DESCRIPTION}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tell collectors about the piece"
            />
          </Field>
          <Field as="div" label="Traits" note="Optional" help="Traits show on the item page and become filters on the collection page.">
            <div className={c.traits}>
              {traits.map((t, i) => (
                <div key={i} className={c.trait}>
                  <input className={c.input} value={t.type} maxLength={60} onChange={(e) => setTrait(i, { type: e.target.value })} placeholder="Type, e.g. Background" aria-label={`Trait ${i + 1} type`} />
                  <input className={c.input} value={t.value} maxLength={60} onChange={(e) => setTrait(i, { value: e.target.value })} placeholder="Value, e.g. Teal" aria-label={`Trait ${i + 1} value`} />
                  <button className={c.remove} onClick={() => setTraits((list) => list.filter((_, j) => j !== i))} aria-label={`Remove trait ${i + 1}`}>
                    ×
                  </button>
                </div>
              ))}
              <button className={c.add} onClick={() => setTraits((list) => [...list, { type: "", value: "" }])} disabled={traits.length >= MAX_TRAITS}>
                + Add trait
              </button>
            </div>
          </Field>
        </Section>
      ) : (
        art.mode === "plate" && <p className={c.help}>A generated plate carries its own traits (coverage, alloy, grain and bloom), read from its seed.</p>
      )}

      <ProgressDialog
        open={open}
        title={count > 1 ? `Minting ${count} copies` : "Minting your item"}
        rows={rows}
        busy={busy}
        note={batch.phase === "session" ? "Approve the signing session in your wallet; it covers every copy." : batch.note}
        error={error}
        result={result || undefined}
        onClose={() => setOpen(false)}
      />
    </CreateFrame>
  );
}
