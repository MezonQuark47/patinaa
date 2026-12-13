"use client";

import { useState } from "react";

import { fromRaw, toRaw } from "@/chain/amount";
import type { Currency } from "@/chain/network";
import { Popover } from "@/components/shell/Popover";
import { useSession } from "@/wallet/useSession";
import { useFollowed } from "@/wallet/useFollowed";
import a from "@/components/shell/actions.module.css";
import { Select } from "@/components/shell/Select";

/**
 * Follow a collection, optionally with a price alert. Alerts are matched in the
 * browser against the live event feed and arrive through the bell, so they need
 * Patinaa open and a wallet connected; nothing is sent anywhere.
 */
export function Follow({ mint, name, currencies }: { mint: string; name: string; currencies: Currency[] }) {
  const { get } = useFollowed();
  const current = get(mint);
  return (
    <Popover
      label={`Follow ${name}`}
      className={a.action}
      button={
        <>
          <svg viewBox="0 0 20 20" width="15" height="15" aria-hidden>
            <path
              d="M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7Z"
              fill={current ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          {current ? (current.alert ? "Alert set" : "Following") : "Follow"}
        </>
      }
    >
      {(close) => <FollowForm mint={mint} name={name} currencies={currencies} close={close} />}
    </Popover>
  );
}

/** Mounted each time the panel opens, so it starts from what is saved now. */
function FollowForm({ mint, name, currencies, close }: { mint: string; name: string; currencies: Currency[]; close: () => void }) {
  const { get, follow, unfollow } = useFollowed();
  const { address } = useSession();
  const current = get(mint);
  const choices = currencies.length ? currencies : (["THRUSD", "THRU"] as Currency[]);
  const [currency, setCurrency] = useState<Currency>(current?.alert?.currency ?? choices[0]);
  const [value, setValue] = useState(current?.alert ? fromRaw(BigInt(current.alert.price), current.alert.currency, 9).replace(/,/g, "") : "");
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    if (!value.trim()) {
      follow(mint, name, null);
      close();
      return;
    }
    try {
      const raw = toRaw(value, currency);
      if (raw <= 0n) throw new Error("Enter a price above zero");
      follow(mint, name, { price: raw.toString(), currency });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Enter a price");
    }
  };

  return (
    <form
      className={a.form}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div>
        <p className={a.title}>{current ? `Following ${name}` : `Follow ${name}`}</p>
        <p className={a.note}>Get a notification when something in this collection is listed, or only when it lists at or under your price.</p>
      </div>
      <label className={a.field}>
        <span>Alert me at or under (optional)</span>
        <div className={a.priceRow}>
          <input
            inputMode="decimal"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            placeholder="Any price"
            aria-invalid={Boolean(error)}
          />
          <Select label="Currency" value={currency} onChange={setCurrency} options={choices.map((c) => ({ value: c, label: c }))} />
        </div>
      </label>
      {error && <p className={a.error}>{error}</p>}
      {!address && <p className={a.note}>Alerts show up in the bell once a wallet is connected.</p>}
      <div className={a.buttons}>
        <button type="submit" className={a.primary}>
          {current ? "Save" : value.trim() ? "Follow and set alert" : "Follow"}
        </button>
        {current && (
          <button
            type="button"
            className={a.secondary}
            onClick={() => {
              unfollow(mint);
              close();
            }}
          >
            Unfollow
          </button>
        )}
      </div>
    </form>
  );
}
