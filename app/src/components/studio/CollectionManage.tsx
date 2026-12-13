"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode, type CSSProperties } from "react";

import type { CollectionInfo } from "@/chain/accounts";
import { PIECES_PER_COLLECTION } from "@/chain/network";
import { Verified } from "@/components/shell/Verified";
import { useBatch, type Step } from "@/wallet/batch";
import { collectionCall, infoCall, readInfo } from "@/wallet/trade";
import { openUsdAccountCall, useUsdAccount } from "@/wallet/usd";
import { useSession } from "@/wallet/useSession";
import { pickInitial, useMyCollections, type MyCollection } from "./collections";
import { CreateFrame, Field, Section, WalletGate } from "./Frame";
import { CollectionPicker, Cover } from "./Picker";
import { ProgressDialog, type ProgressRow } from "./Progress";
import c from "./create.module.css";

const bytes = (v: string) => new TextEncoder().encode(v.trim()).length;
const LABELS: Record<string, string> = {
  usd: "Open a THRUSD account for earnings",
  profile: "Save the name and earnings",
  info: "Save the description and links",
};

export function CollectionManage({ usdMint, initial }: { usdMint: string | null; initial: string | null }) {
  return (
    <WalletGate>
      <Pick usdMint={usdMint} initial={initial} />
    </WalletGate>
  );
}

function Pick({ usdMint, initial }: { usdMint: string | null; initial: string | null }) {
  const { address } = useSession();
  const { collections, loading, reload } = useMyCollections(address);
  const [chosen, setChosen] = useState<string | null>(null);
  const current = collections.find((col) => col.address === chosen) ?? pickInitial(collections, initial);

  if (!current) {
    return (
      <CreateFrame
        step="Collection settings"
        title="Collection settings"
        aside={null}
        bar={
          <Link href="/studio" className={c.secondary}>
            Back to Create
          </Link>
        }
      >
        {loading ? (
          <p className={c.help}>Reading your collections…</p>
        ) : (
          <div className={c.notice}>
            <p>You don&apos;t have a collection yet.</p>
            <Link href="/studio/collection">Create a collection</Link>
          </div>
        )}
      </CreateFrame>
    );
  }
  const picker = <CollectionPicker collections={collections} value={current.address} onChange={setChosen} next="settings" />;
  return <Settings key={current.address} collection={current} picker={picker} usdMint={usdMint} onSaved={reload} />;
}

/** Everything a buyer reads about the collection, saved in one go like the rest of Create. */
function Settings({ collection, picker, usdMint, onSaved }: { collection: MyCollection; picker: ReactNode; usdMint: string | null; onSaved: () => void }) {
  const { address, thru } = useSession();
  const batch = useBatch();
  const usd = useUsdAccount(address, usdMint);
  const [info, setInfo] = useState<CollectionInfo | null | undefined>(undefined);
  const [name, setName] = useState(collection.name ?? collection.label);
  const [bps, setBps] = useState(collection.royaltyBps);
  const [about, setAbout] = useState("");
  const [website, setWebsite] = useState("");
  const [x, setX] = useState("");
  const [discord, setDiscord] = useState("");
  const [dialog, setDialog] = useState(false);
  const [saved, setSaved] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!thru) return;
    let live = true;
    readInfo(thru, collection.address).then((found) => {
      if (!live) return;
      setInfo(found);
      setAbout(found?.about ?? "");
      setWebsite(found?.website ?? "");
      setX(found?.x ?? "");
      setDiscord(found?.discord ?? "");
    });
    return () => {
      live = false;
    };
  }, [thru, collection.address, tick]);

  const handle = x.trim().replace(/^@/, "");
  const invite = discord.trim().replace(/^https:\/\/(www\.)?discord(\.gg|\.com\/invite)\//, "");
  const problem =
    (!name.trim() && "Give the collection a name.") ||
    (bytes(name) > 48 && "The name is longer than 48 bytes.") ||
    (bytes(about) > 200 && "The description is longer than 200 bytes.") ||
    (website.trim() && !/^https:\/\/[^\s<>"]+$/.test(website.trim()) && "The website has to start with https://.") ||
    (bytes(website) > 96 && "The website address is too long.") ||
    (handle && !/^[A-Za-z0-9_]{1,15}$/.test(handle) && "That is not an X handle.") ||
    (invite && !/^[A-Za-z0-9-]{2,32}$/.test(invite) && "Use the Discord invite code, like discord.gg/abc123.") ||
    null;

  const profileChanged = !collection.hasProfile || name.trim() !== (collection.name ?? "") || bps !== collection.royaltyBps;
  const infoChanged =
    info !== undefined &&
    (about.trim() !== (info?.about ?? "") || website.trim() !== (info?.website ?? "") || handle !== (info?.x ?? "") || invite !== (info?.discord ?? ""));
  const linksChanged = Boolean(info?.verified) && (website.trim() !== (info?.website ?? "") || handle !== (info?.x ?? "") || invite !== (info?.discord ?? ""));
  const busy = batch.phase === "session" || batch.phase === "running";

  const save = async () => {
    if (!thru || !address || problem || !usd) return;
    const title = name.trim();
    const steps: Step[] = [];
    if (profileChanged) {
      if (usdMint && bps > 0 && usd.balance === null) steps.push({ key: "usd", prepare: async () => openUsdAccountCall(thru, address, usdMint, usd.address) });
      steps.push({
        key: "profile",
        prepare: async () => collectionCall(thru, { mint: collection.address, creator: address, usdAccount: usd.address, royaltyBps: bps, name: title }),
      });
    }
    if (infoChanged) {
      steps.push({ key: "info", prepare: async () => infoCall(thru, collection.address, title, { about: about.trim(), website: website.trim(), x: handle, discord: invite }) });
    }
    if (!steps.length) return;
    setSaved(false);
    setDialog(true);
    const done = await batch.run(steps, `Update ${title} on Patinaa`);
    if (!done.length) return;
    setSaved(done.length === steps.length);
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ mint: collection.address, owner: address }) }).catch(() => undefined);
    setTick((t) => t + 1);
    onSaved();
  };

  const rows: ProgressRow[] = Object.keys(batch.steps).map((key) => ({ key, label: LABELS[key] ?? key, state: batch.steps[key], done: "Saved" }));
  const result = saved && (
    <div className={c.dialogBody}>
      <h2>Changes saved</h2>
      <p>The collection page shows them within a few seconds.</p>
      <div className={c.dialogActions}>
        <Link href={`/collection/${collection.address}`} className={c.primary}>
          View the collection
        </Link>
        <button className={c.secondary} onClick={() => setDialog(false)}>
          Keep editing
        </button>
      </div>
    </div>
  );

  return (
    <CreateFrame
      step="Collection settings"
      title="Collection settings"
      intro="What collectors read about the collection, and what you earn when its pieces sell again."
      aside={
        <>
          <div className={c.preview}>
            <div className={c.previewArt}>
              <Cover collection={collection} size={720} />
            </div>
            <div className={c.previewBody}>
              <b>{name.trim() || collection.label}</b>
              <small>
                {collection.nextId} of {PIECES_PER_COLLECTION} minted · {(bps / 100).toFixed(1)}% creator earnings
                {info?.verified && (
                  <>
                    {" · "}
                    <Verified size={13} /> Verified
                  </>
                )}
              </small>
              {about.trim() && <p>{about.trim()}</p>}
            </div>
          </div>
          <p className={c.previewNote}>
            <Link href={`/collection/${collection.address}`}>Open the collection page</Link>
            {collection.inDrop ? (
              <>
                {" · "}
                <Link href={`/drop/${collection.address}`}>Its drop</Link>
              </>
            ) : (
              <>
                {" · "}
                <Link href={`/studio/drop?c=${collection.address}`}>Launch a drop</Link>
              </>
            )}
          </p>
        </>
      }
      bar={
        <>
          {problem && <p className={c.barNote} data-tone="bad">{problem}</p>}
          <Link href="/studio" className={c.secondary}>
            Done
          </Link>
          <button className={c.primary} onClick={save} disabled={busy || Boolean(problem) || !usd || !(profileChanged || infoChanged)}>
            Save changes
          </button>
        </>
      }
    >
      <Section>
        <Field as="div" label="Collection">
          {picker}
        </Field>
      </Section>

      <Section title="Name and earnings">
        {!collection.hasProfile && (
          <div className={c.notice}>
            <p>This collection isn&apos;t named on chain yet. Save a name to list it on Explore and open a drop for it.</p>
          </div>
        )}
        <Field label="Name" help="Shown on the collection page and in search.">
          <input className={c.input} value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Creator earnings" note={`${(bps / 100).toFixed(1)}%`} help="Paid to you in the sale's currency whenever a piece sells on Patinaa. Other marketplaces set their own rules.">
          <input type="range" className={c.range} min={0} max={1000} step={50} value={bps} onChange={(e) => setBps(Number(e.target.value))} style={{ "--fill": `${bps / 10}%` } as CSSProperties} />
        </Field>
      </Section>

      <Section
        title="Description and links"
        help={
          info?.verified ? (
            <>
              <Verified size={13} /> Verified. Changing a link removes the badge until Patinaa checks the new one.
            </>
          ) : (
            <>
              Verified collections get a badge. <Link href="/verify">Get verified</Link>
            </>
          )
        }
      >
        <Field label="Description" note="Optional">
          <textarea className={c.input} rows={3} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="What the collection is, in a sentence or two" />
        </Field>
        <Field label="Website" note="Optional">
          <input className={c.input} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://" />
        </Field>
        <div className={c.row}>
          <Field label="X" note="Optional">
            <input className={c.input} value={x} onChange={(e) => setX(e.target.value)} placeholder="@handle" />
          </Field>
          <Field label="Discord invite" note="Optional">
            <input className={c.input} value={discord} onChange={(e) => setDiscord(e.target.value)} placeholder="discord.gg/…" />
          </Field>
        </div>
        {linksChanged && <p className={c.help}>Saving removes the verified badge until Patinaa checks the new links.</p>}
      </Section>

      <ProgressDialog
        open={dialog}
        title="Saving your changes"
        rows={rows}
        busy={busy}
        note={batch.phase === "session" ? "Approve the signing session in your wallet; it covers every step below." : batch.note}
        result={result || undefined}
        onClose={() => setDialog(false)}
      />
    </CreateFrame>
  );
}
