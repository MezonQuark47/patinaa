import Link from "next/link";

import { short } from "@/lib/format";
import s from "./Lookalikes.module.css";

export type Lookalike = { address: string; name: string; verified: boolean };

function Mark() {
  return (
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
      <path d="M10 2.5 18 16.5H2Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M10 8v4M10 14.2v.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Names are not unique, so an unverified collection whose name is close to
 * another's gets a warning, a strong one when the other is verified.
 */
export function Lookalikes({ verified, lookalikes, verb = "buy" }: { verified: boolean; lookalikes: Lookalike[]; verb?: "buy" | "mint" }) {
  if (verified || !lookalikes.length) return null;
  const twin = lookalikes.find((l) => l.verified);
  if (twin) {
    return (
      <aside className={s.caution} data-strong role="note">
        <Mark />
        <p>
          <b>This is not the verified {twin.name}.</b> A collection with a verified badge goes by a name close to this one. If that is the project you mean,{" "}
          {verb} from{" "}
          <Link href={`/collection/${twin.address}`}>
            {twin.name} ({short(twin.address, 4, 4)})
          </Link>{" "}
          instead.
        </p>
      </aside>
    );
  }
  return (
    <aside className={s.caution} role="note">
      <Mark />
      <p>
        <b>{lookalikes.length === 1 ? "Another collection has" : `${lookalikes.length} other collections have`} a name close to this one.</b> Names on Patinaa
        are not unique. Before you {verb}, check the creator and contract address match the project you mean.{" "}
        {lookalikes.slice(0, 3).map((l, i) => (
          <span key={l.address}>
            {i > 0 && ", "}
            <Link href={`/collection/${l.address}`}>
              {l.name} ({short(l.address, 4, 4)})
            </Link>
          </span>
        ))}
      </p>
    </aside>
  );
}
