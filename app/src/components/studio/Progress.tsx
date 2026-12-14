"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { StepLabel } from "@/components/shell/StepLabel";
import type { StepState } from "@/wallet/batch";
import c from "./create.module.css";

/** A row is either a wallet step (its batch state) or plain text for work that happens off chain. */
export type ProgressRow = { key: string; label: string; state?: StepState; done?: string; text?: string; finished?: boolean };

type Props = {
  open: boolean;
  title: string;
  rows: ProgressRow[];
  busy: boolean;
  note?: string | null;
  error?: string | null;
  result?: ReactNode;
  onClose: () => void;
};

/**
 * What happens after the main button, one row per step, in a modal that can't
 * be dismissed while something is in flight. `result` replaces the rows once
 * the work is through.
 */
export function ProgressDialog(props: Props) {
  if (!props.open) return null;
  return createPortal(<Sheet {...props} />, document.body);
}

/**
 * Not showModal(): that puts the dialog in the top layer, over the wallet's
 * frame, and makes the frame inert, so the steps listed here could never be
 * approved. The sheet sits under the frame instead and shuts off the page
 * behind it by hand. The frame is an iframe on body; it is left alone.
 */
function Sheet({ title, rows, busy, note, error, result, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const back = document.activeElement;
    dialog.show();
    const shut = Array.from(document.body.children).filter(
      (el) => el !== dialog && el.tagName !== "IFRAME" && !el.hasAttribute("inert"),
    );
    shut.forEach((el) => el.setAttribute("inert", ""));
    return () => {
      shut.forEach((el) => el.removeAttribute("inert"));
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return (
    <dialog ref={ref} className={c.dialog} aria-label={title} aria-modal="true">
      <div className={c.sheet}>
        {result ?? (
          <div className={c.dialogBody}>
            <h2>{title}</h2>
            <ol className={c.steps}>
              {rows.map((row) => {
                const waiting = !row.finished && !row.text && (!row.state || row.state.stage === "queued");
                return (
                  <li key={row.key} data-state={waiting ? "waiting" : undefined}>
                    <span>{row.label}</span>
                    {row.finished ? (
                      <span className={c.live} data-tone="ok">
                        Done
                      </span>
                    ) : row.text ? (
                      <span className={c.live}>{row.text}</span>
                    ) : row.state ? (
                      <StepLabel state={row.state} done={row.done ?? "Done"} />
                    ) : (
                      <span className={c.live}>Waiting</span>
                    )}
                  </li>
                );
              })}
            </ol>
            {note && <p className={c.help}>{note}</p>}
            {error && <p className={c.error}>{error}</p>}
            {!busy && (
              <div className={c.dialogActions}>
                <button className={c.secondary} onClick={onClose}>
                  Close
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
