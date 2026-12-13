"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { fromRaw, toRaw } from "@/chain/amount";
import type { Drop } from "@/chain/accounts";
import type { DropTerms } from "@/chain/instructions";
import { plateTemplate } from "@/chain/metadata";
import { PIECES_PER_COLLECTION, type Currency } from "@/chain/network";
import { Select } from "@/components/shell/Select";
import { parseAddresses } from "@/lib/address";
import { useBatch, type Step } from "@/wallet/batch";
import { allowlistCalls, dropCall, openUsdAccountCall, readAllowlist, readDrop } from "@/wallet/trade";
import { useUsdAccount } from "@/wallet/usd";
import { useSession } from "@/wallet/useSession";
import { ArtworkPanel, useArtwork, type ArtworkState } from "./ArtworkPanel";
import { pickInitial, useMyCollections, type MyCollection } from "./collections";
import { CreateFrame, Field, Section, WalletGate } from "./Frame";
import { CollectionPicker } from "./Picker";
import { ProgressDialog, type ProgressRow } from "./Progress";
import s from "./Studio.module.css";
import c from "./create.module.css";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALLOW_WINDOWS = [
  { label: "1 hour", ms: HOUR },
  { label: "6 hours", ms: 6 * HOUR },
  { label: "1 day", ms: DAY },
  { label: "3 days", ms: 3 * DAY },
];
/** In the edit form: leave this part of the schedule as the drop has it. */
const KEEP = -1;
const RUNS = [
  { label: "Until sold out", ms: 0 },
  { label: "1 day", ms: DAY },
  { label: "3 days", ms: 3 * DAY },
  { label: "7 days", ms: 7 * DAY },
  { label: "30 days", ms: 30 * DAY },
];

type Clock = { msPerSlot: number } | null;

const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const HALF_HOUR = 30 * 60_000;
/** "2025-06-01T18:30" in the browser's own time zone, on a half hour. */
const localInput = (ms: number) => {
  const d = new Date(Math.ceil(ms / HALF_HOUR) * HALF_HOUR);
  return `${dayKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** A drop can be scheduled up to a month ahead, on any half hour. */
const DAYS_AHEAD = 30;
const TIMES = Array.from({ length: 48 }, (_, i) => `${pad(Math.floor(i / 2))}:${i % 2 ? "30" : "00"}`);

function dayOptions() {
  const now = new Date();
  return Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    return { value: dayKey(d), label };
  });
}

const STEP_LABELS = (updating: boolean): Record<string, string> => ({
  usd: "Open a THRUSD account for payouts",
  drop: updating ? "Update the drop" : "Publish the drop",
});

export function DropForm(props: { uploads: boolean; usdMint: string | null; clock: Clock; initial: string | null }) {
  return (
    <WalletGate>
      <Form {...props} />
    </WalletGate>
  );
}

function Form({ uploads, usdMint, clock, initial }: { uploads: boolean; usdMint: string | null; clock: Clock; initial: string | null }) {
  const { address } = useSession();
  const { collections, loading, reload } = useMyCollections(address);
  const art = useArtwork(uploads);
  const [chosen, setChosen] = useState<string | null>(null);
  const current = collections.find((col) => col.address === chosen) ?? pickInitial(collections, initial, (col) => col.hasProfile && col.room > 0);

  const picker = collections.length ? (
    <CollectionPicker
      collections={collections}
      value={current?.address ?? null}
      onChange={setChosen}
      blocked={(col) => (col.room === 0 ? `Full: ${PIECES_PER_COLLECTION} pieces on betanet` : null)}
      next="drop"
    />
  ) : loading ? (
    <div className={c.picker}>
      <span className={c.pickPlaceholder}>Reading your collections…</span>
    </div>
  ) : (
    <div className={c.notice}>
      <p>A drop sells the pieces of one of your collections, and you don&apos;t have one yet.</p>
      <Link href="/studio/collection?next=drop">Create a collection</Link>
    </div>
  );

  if (!current) {
    return (
      <Frame art={art} uploads={uploads} bar={<CancelOnly />}>
        <Section>
          <Field as="div" label="Collection">
            {picker}
          </Field>
        </Section>
      </Frame>
    );
  }
  return <Editor key={current.address} collection={current} picker={picker} art={art} uploads={uploads} usdMint={usdMint} clock={clock} onDone={reload} />;
}

function CancelOnly() {
  return (
    <Link href="/studio" className={c.secondary}>
      Cancel
    </Link>
  );
}

function Frame({ art, uploads, locked, bar, children }: { art: ArtworkState; uploads: boolean; locked?: string; bar: ReactNode; children: ReactNode }) {
  return (
    <CreateFrame
      step="Launch a drop"
      title="Launch a drop"
      intro="Collectors mint the pieces themselves from the drop's page, at your price and on your schedule. Each mint pays you directly, less the 2.5% marketplace fee."
      aside={<ArtworkPanel art={art} uploads={uploads} locked={locked} />}
      bar={bar}
    >
      {children}
    </CreateFrame>
  );
}

function Editor({
  collection,
  picker,
  art,
  uploads,
  usdMint,
  clock,
  onDone,
}: {
  collection: MyCollection;
  picker: ReactNode;
  art: ArtworkState;
  uploads: boolean;
  usdMint: string | null;
  clock: Clock;
  onDone: () => void;
}) {
  const { address, thru } = useSession();
  const batch = useBatch();
  const [existing, setExisting] = useState<Drop | null>(null);
  const [picked, setKind] = useState<"series" | "edition">("series");
  // One uploaded image has one set of details, so every mint is the same work.
  const kind = art.mode === "file" ? "edition" : picked;
  const [currency, setCurrency] = useState<Currency>("THRUSD");
  const [amount, setAmount] = useState("");
  const [open, setOpenEdition] = useState(false);
  const [supply, setSupply] = useState("100");
  const [limit, setLimit] = useState("5");
  const [start, setStart] = useState<"now" | "later" | "keep">("now");
  const [keepArt, setKeepArt] = useState(false);
  const [startAt, setStartAt] = useState(() => localInput(Date.now() + DAY));
  const [runMs, setRunMs] = useState(0);
  const [withList, setWithList] = useState(false);
  const [allowMs, setAllowMs] = useState(DAY);
  const [allowAmount, setAllowAmount] = useState("");
  const [list, setList] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const [uploadedOk, setUploadedOk] = useState(false);
  const [sending, setSending] = useState(false);
  const [published, setPublished] = useState(false);
  const usd = useUsdAccount(address, currency === "THRUSD" ? usdMint : null);

  // A drop nobody has minted from can still change; start from its current terms.
  useEffect(() => {
    if (!thru || !collection.inDrop) return;
    let live = true;
    Promise.all([readDrop(thru, collection.address), readAllowlist(thru, collection.address)]).then(([d, allow]) => {
      if (!live || !d) return;
      setExisting(d);
      setKind(d.uri.includes("{n}") ? "series" : "edition");
      setCurrency(d.currency);
      setAmount(fromRaw(d.price, d.currency, 9).replace(/,/g, ""));
      setOpenEdition(d.supply === 0n);
      setSupply(d.supply ? d.supply.toString() : "100");
      setLimit(String(d.walletLimit));
      setWithList(d.publicSlot > d.startSlot);
      // Editing the price should not move the schedule or swap the artwork by accident.
      setStart("keep");
      setRunMs(KEEP);
      setAllowMs(KEEP);
      setKeepArt(true);
      setAllowAmount(fromRaw(d.allowPrice, d.currency, 9).replace(/,/g, ""));
      setList(allow.join("\n"));
    });
    return () => {
      live = false;
    };
  }, [thru, collection.address, collection.inDrop]);

  // A drop numbers its pieces on from the collection's next free number.
  const room = BigInt(PIECES_PER_COLLECTION) - (existing ? existing.firstId : BigInt(collection.nextId));
  const parsed = parseAddresses(list);
  const busy = art.stage !== null || batch.phase === "session" || batch.phase === "running";
  const usesArt = !(existing && keepArt);
  const fixed = existing && existing.minted > 0n;

  const bar = (note: string | null) => (
    <>
      {note && <p className={c.barNote}>{note}</p>}
      <Link href="/studio" className={c.secondary}>
        Cancel
      </Link>
      <button className={c.primary} onClick={launch} disabled={busy || Boolean(note) || !clock || !thru || (currency === "THRUSD" && !usd)}>
        {existing ? "Update drop" : "Publish drop"}
      </button>
    </>
  );

  if (fixed) {
    return (
      <Frame art={art} uploads={uploads} locked="The drop's artwork is fixed now that collectors are minting." bar={<CancelOnly />}>
        <Section>
          <Field as="div" label="Collection">
            {picker}
          </Field>
          <div className={c.notice}>
            <p>
              <b>{collection.label}</b> has a drop running: {existing.minted.toString()}
              {existing.supply ? ` of ${existing.supply}` : ""} minted. Its terms are fixed now; you can end it or edit the allowlist on the drop page.
            </p>
            <Link href={`/drop/${collection.address}`}>Manage the drop</Link>
          </div>
        </Section>
      </Frame>
    );
  }

  const template = () => {
    if (art.mode === "plate") {
      return plateTemplate(art.seed, collection.label, collection.label, kind === "series");
    }
    const url = art.url.trim();
    if (!/^(https|ipfs|ar):\/\/\S+$/.test(url)) throw new Error("Link the artwork with an https://, ipfs:// or ar:// address.");
    if (kind === "series" && !url.includes("{n}")) throw new Error("A series needs {n} in the link, where each piece's number goes (for example …/{n}.json).");
    if (new TextEncoder().encode(url).length > 200) throw new Error("That link is too long to store on chain.");
    return url;
  };

  const note = !collection.hasProfile
    ? "Name the collection first."
    : room < 1n
      ? `${collection.label} is full on betanet.`
      : usesArt && !art.ready
        ? art.mode === "file"
          ? "Add an image for the drop."
          : "Paste a link to the artwork."
        : null;

  async function launch() {
    if (!thru || !address || !clock || note) return;
    setError(null);
    setUploadedOk(false);
    setSending(false);
    setPublished(false);
    setDialog(true);

    let terms: DropTerms;
    try {
      const price = amount.trim() ? toRaw(amount, currency) : 0n;
      const allowPrice = withList ? (allowAmount.trim() ? toRaw(allowAmount, currency) : 0n) : price;
      // On betanet an open edition still stops where the collection's room ends.
      const cap = open ? room : BigInt(supply.trim() || "0");
      if (!open && (cap < 1n || cap > room)) {
        throw new Error(`Supply has to be between 1 and ${room}: Patinaa shows up to ${PIECES_PER_COLLECTION} pieces per collection on betanet.`);
      }
      if (open && !runMs) throw new Error("An open edition needs an end date.");
      if (open && runMs === KEEP && existing && !existing.endSlot) throw new Error("An open edition needs an end date.");
      const perWallet = Number(limit.trim() || "0");
      if (!Number.isInteger(perWallet) || perWallet < 0 || perWallet > 65_535) throw new Error("The per-wallet limit has to be a whole number.");
      if (withList && !parsed.good.length) throw new Error("Add at least one wallet to the allowlist stage, or remove the stage.");
      if (parsed.bad.length && withList) throw new Error(`Not wallet addresses: ${parsed.bad.slice(0, 2).join(", ")}`);
      if (start === "later" && new Date(startAt).getTime() < Date.now()) throw new Error("Pick a start time in the future, or start right away.");

      const height = BigInt((await thru.blocks.getBlockHeight()).finalized);
      const slots = (ms: number) => BigInt(Math.ceil(ms / Math.max(1, clock.msPerSlot)));
      // Kept parts keep their length, so moving the start moves the whole schedule with it.
      const startSlot = start === "keep" && existing ? existing.startSlot : start === "later" ? height + slots(new Date(startAt).getTime() - Date.now()) : height;
      const window = allowMs === KEEP && existing ? existing.publicSlot - existing.startSlot : slots(allowMs === KEEP ? DAY : allowMs);
      const publicSlot = withList ? startSlot + window : startSlot;
      const run = runMs === KEEP && existing ? (existing.endSlot ? existing.endSlot - existing.publicSlot : 0n) : runMs > 0 ? slots(runMs) : 0n;
      const endSlot = run ? publicSlot + run : 0n;

      let uri: string;
      if (!usesArt && existing) {
        uri = existing.uri;
      } else if (art.mode === "file") {
        uri = await art.upload({ name: collection.label, description: "", collection: collection.label, attributes: [] });
        setUploadedOk(true);
      } else {
        uri = template();
      }
      terms = { currency, price, allowPrice, startSlot, publicSlot, endSlot, supply: cap, walletLimit: perWallet, uri };
    } catch (err) {
      setError((err as Error).message);
      return;
    }

    const payout = currency === "THRU" ? address : usd?.address;
    if (!payout) return;
    const coll = { mint: collection.address, name: collection.label };
    const steps: Step[] = [];
    if (currency === "THRUSD" && usd && usd.balance === null && usdMint) {
      steps.push({ key: "usd", prepare: async () => openUsdAccountCall(thru, address, usdMint, usd.address) });
    }
    steps.push({ key: "drop", prepare: async () => dropCall(thru, coll, terms, payout) });
    if (withList) {
      const saved = existing ? await readAllowlist(thru, collection.address) : [];
      if (saved.join() !== parsed.good.join()) {
        const calls = await allowlistCalls(thru, collection.address, parsed.good);
        calls.forEach((call, i) => steps.push({ key: `list-${i}`, prepare: async () => call }));
      }
    }

    setSending(true);
    const done = await batch.run(steps, existing ? `Update the drop for ${collection.label} on Patinaa` : `Open a drop for ${collection.label} on Patinaa`);
    if (!done.includes("drop")) return;
    setPublished(true);
    await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ mint: collection.address, owner: address }) }).catch(() => undefined);
    onDone();
  }

  const labels = STEP_LABELS(Boolean(existing));
  const rows: ProgressRow[] = [
    ...(usesArt && art.mode === "file"
      ? [
          { key: "image", label: "Upload the image to IPFS", finished: uploadedOk || art.stage === "details", text: art.stage === "image" ? "Uploading" : undefined },
          { key: "details", label: "Save its details to IPFS", finished: uploadedOk, text: art.stage === "details" ? "Saving" : undefined },
        ]
      : []),
    ...(sending && Object.keys(batch.steps).length
      ? Object.keys(batch.steps).map((key) => ({
          key,
          label: labels[key] ?? `Save the allowlist (part ${Number(key.slice(5)) + 1})`,
          state: batch.steps[key],
          done: "Done",
        }))
      : [{ key: "drop", label: labels.drop }]),
  ];

  const later = start === "later";
  const result = published && (
    <div className={c.dialogBody}>
      <h2>{existing ? "Drop updated" : later ? "Your drop is scheduled" : "Your drop is live"}</h2>
      <p>
        {later && !existing
          ? "It opens at the time you set. Its page is up already, so you can share it now."
          : "Collectors can mint from its page now. Share the link wherever your audience is."}
      </p>
      <div className={c.dialogActions}>
        <Link href={`/drop/${collection.address}`} className={c.primary}>
          See the drop page
        </Link>
        <Link href="/studio" className={c.secondary}>
          Back to Create
        </Link>
      </div>
    </div>
  );

  const startField = (
    <Field label="Starts">
      <Select
        label="Starts"
        size="lg"
        value={start}
        onChange={setStart}
        options={[
          ...(existing ? [{ value: "keep" as const, label: "As it is now" }] : []),
          { value: "now" as const, label: "Right away" },
          { value: "later" as const, label: "At a set time" },
        ]}
      />
    </Field>
  );
  const [startDay, startClock] = startAt.split("T");
  const now = new Date();
  const passed = (t: string) => startDay === dayKey(now) && t <= `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const startTime = later && (
    <Field as="div" label="Start time" help={`In your own time zone (${Intl.DateTimeFormat().resolvedOptions().timeZone}).`}>
      <div className={c.row}>
        <Select label="Start day" size="lg" value={startDay} onChange={(d) => setStartAt(`${d}T${startClock}`)} options={dayOptions()} />
        <Select
          label="Start time"
          size="lg"
          value={startClock}
          onChange={(t) => setStartAt(`${startDay}T${t}`)}
          options={TIMES.map((t) => ({ value: t, label: t, disabled: passed(t) }))}
        />
      </div>
    </Field>
  );

  return (
    <Frame art={art} uploads={uploads} locked={usesArt ? undefined : "The drop keeps its current artwork. Untick the box on the right to change it."} bar={bar(note)}>
      <Section>
        <Field as="div" label="Collection" help="The drop mints this collection's next pieces. While it runs, it holds the collection's mint key, so nobody mints outside it, you included.">
          {picker}
        </Field>
        {!collection.hasProfile && (
          <div className={c.notice}>
            <p>
              Give <b>{collection.label}</b> a name and creator earnings first. Collectors see both before they mint.
            </p>
            <Link href={`/studio/settings?c=${collection.address}`}>Open its settings</Link>
          </div>
        )}
      </Section>

      <Section title="What collectors mint">
        {usesArt && (
          <div className={c.options} role="radiogroup" aria-label="What collectors mint">
            <button className={c.option} role="radio" aria-checked={kind === "series"} onClick={() => setKind("series")} disabled={art.mode === "file"}>
              <b>Series</b>
              <span>
                {art.mode === "plate"
                  ? "Every mint is a new plate, numbered"
                  : art.mode === "file"
                    ? "Needs its own metadata per piece: use a link with {n}"
                    : "Every mint gets its own metadata, by number"}
              </span>
            </button>
            <button className={c.option} role="radio" aria-checked={kind === "edition"} onClick={() => setKind("edition")}>
              <b>Edition</b>
              <span>Every mint is this same work, numbered in order</span>
            </button>
          </div>
        )}
        {existing && (
          <label className={s.check}>
            <input type="checkbox" checked={keepArt} onChange={(e) => setKeepArt(e.target.checked)} />
            Keep the drop&apos;s current artwork
          </label>
        )}
        {usesArt && art.mode === "url" && kind === "series" && (
          <p className={c.help}>Put {"{n}"} in the link where the piece&apos;s number goes, for example ipfs://…/{"{n}"}.json.</p>
        )}
      </Section>

      <Section title="Supply">
        <div className={c.segment} role="radiogroup" aria-label="Supply">
          <button role="radio" aria-checked={!open} onClick={() => setOpenEdition(false)}>
            Limited
          </button>
          <button
            role="radio"
            aria-checked={open}
            onClick={() => {
              setOpenEdition(true);
              // An open edition has to end some time.
              if (runMs === 0) setRunMs(7 * DAY);
            }}
          >
            Open edition
          </button>
        </div>
        {open ? (
          <p className={c.help}>
            Anyone can mint until the end date. On betanet it stops at {room.toString()}, the room left in the collection.
          </p>
        ) : (
          <Field label="Number of items" help={`Up to ${room.toString()}: Patinaa shows up to ${PIECES_PER_COLLECTION} pieces per collection on betanet.`}>
            <input className={c.input} value={supply} onChange={(e) => setSupply(e.target.value.replace(/\D/g, ""))} inputMode="numeric" />
          </Field>
        )}
      </Section>

      <Section title="Stages" help="Collectors mint in this order. Every drop ends with its public stage; an allowlist stage before it is optional.">
        <ol className={c.stages}>
          {withList && (
            <li className={c.stage}>
              <div className={c.stageHead}>
                <div>
                  <b>Allowlist</b>
                  <small>Only the wallets on the list can mint</small>
                </div>
                <button onClick={() => setWithList(false)}>Remove</button>
              </div>
              <div className={c.row}>
                <Field label="Price">
                  <div className={c.affix}>
                    <input className={c.input} value={allowAmount} onChange={(e) => setAllowAmount(e.target.value)} placeholder="0 for free" inputMode="decimal" />
                    <span>{currency}</span>
                  </div>
                </Field>
                <Field label="Lasts">
                  <Select
                    label="Allowlist stage lasts"
                    size="lg"
                    value={allowMs}
                    onChange={setAllowMs}
                    options={[
                      ...(existing && existing.publicSlot > existing.startSlot ? [{ value: KEEP, label: "As long as it is now" }] : []),
                      ...ALLOW_WINDOWS.map((w) => ({ value: w.ms, label: w.label })),
                    ]}
                  />
                </Field>
              </div>
              {startField}
              {startTime}
              <Field
                label="Wallets"
                note={`${parsed.good.length} added${parsed.bad.length ? `, ${parsed.bad.length} unreadable` : ""}`}
                help="One address per line, up to 5,000."
              >
                <textarea className={`${c.input} ${c.mono}`} rows={5} value={list} onChange={(e) => setList(e.target.value)} placeholder="ta…" spellCheck={false} />
              </Field>
            </li>
          )}
          <li className={c.stage}>
            <div className={c.stageHead}>
              <div>
                <b>Public</b>
                <small>{withList ? "Anyone can mint, once the allowlist stage ends" : "Anyone can mint"}</small>
              </div>
            </div>
            <div className={c.row}>
              <Field label="Price">
                <div className={c.affix}>
                  <input className={c.input} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0 for free" inputMode="decimal" />
                  <span>{currency}</span>
                </div>
              </Field>
              <Field label="Currency" help={withList ? "Both stages use it." : undefined}>
                <Select
                  label="Currency"
                  size="lg"
                  value={currency}
                  onChange={setCurrency}
                  options={[
                    { value: "THRUSD" as Currency, label: "THRUSD" },
                    { value: "THRU" as Currency, label: "THRU" },
                  ]}
                />
              </Field>
            </div>
            {!withList && startField}
            {!withList && startTime}
            <div className={c.row}>
              <Field label="Runs">
                <Select
                  label="Runs"
                  size="lg"
                  value={runMs}
                  onChange={setRunMs}
                  options={[
                    ...(existing ? [{ value: KEEP, label: "As long as it is now" }] : []),
                    ...RUNS.map((r) => ({ value: r.ms, label: r.label, disabled: open && !r.ms, hint: open && !r.ms ? "An open edition needs an end" : undefined })),
                  ]}
                />
              </Field>
              <Field label="Per wallet" help="0 for no limit. Counts across both stages.">
                <input className={c.input} value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} inputMode="numeric" />
              </Field>
            </div>
          </li>
        </ol>
        {!withList && (
          <button className={c.add} onClick={() => setWithList(true)}>
            + Add an allowlist stage
          </button>
        )}
      </Section>

      <p className={c.help}>
        The terms can change until the first mint and are fixed after. Patinaa keeps 2.5% of each mint; the rest goes to you.
      </p>

      <ProgressDialog
        open={dialog}
        title={existing ? "Updating your drop" : "Publishing your drop"}
        rows={rows}
        busy={busy}
        note={batch.phase === "session" ? "Approve the signing session in your wallet; it covers every step below." : batch.note}
        error={error}
        result={result || undefined}
        onClose={() => setDialog(false)}
      />
    </Frame>
  );
}
