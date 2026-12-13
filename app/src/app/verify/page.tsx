import type { Metadata } from "next";

import { Colophon } from "@/components/shell/Colophon";
import { Verified } from "@/components/shell/Verified";
import { Apply } from "@/components/verify/Apply";
import { CONTACT } from "@/lib/contact";
import s from "./verify.module.css";

export const metadata: Metadata = {
  title: "Get verified",
  description: "How a collection earns the verified badge on Patinaa, and how to apply.",
};

const RULES = [
  {
    title: "You hold the collection's mint authority",
    text: "Apply from the wallet that created the collection. That key is the only one that can mint into it, so it is the proof the collection is yours.",
  },
  {
    title: "Your project points back here",
    text: "Save your website or X account in Create, signed by the creator wallet, and publish the contract address there. Buyers can then check, as we did, that the badge and the project match.",
  },
  {
    title: "The work is original",
    text: "No copies of another artist's work, no names or art borrowed from another collection. Collections built on licensed or public-domain work say so in their description.",
  },
  {
    title: "The collection is set up",
    text: "A name and creator earnings are saved in Create, and at least one item has been minted.",
  },
];

const FAQ = [
  {
    q: "Where is the badge kept?",
    a: "On Thru, in the collection's record in the market program, written by Patinaa's admin key. Anyone can read it from the chain; the site only displays it.",
  },
  {
    q: "Does it cost anything?",
    a: "No. Verification is free and does not change fees or creator earnings.",
  },
  {
    q: "Can a badge be taken away?",
    a: "Yes. A collection found copying others, impersonating a project, or linking to scams loses the badge. Changing the collection's name or links also lifts it until we check again.",
  },
  {
    q: "What about collections without one?",
    a: "They trade like any other. The badge only says we checked who is behind a collection. Without it, compare the creator and contract address with the project's own site before you buy.",
  },
];

export default function VerifyPage() {
  return (
    <>
      <main className={s.page}>
        <header className={s.hero}>
          <div className={s.seal}>
            <Verified size={64} title="Verified" />
          </div>
          <h1>Get your collection verified</h1>
          <p>
            The seal next to a collection&apos;s name means Patinaa has checked that it belongs to who it says it does. Collectors look for it before they buy, and
            look-alike collections can&apos;t borrow it.
          </p>
        </header>

        <section className={s.rules} aria-labelledby="rules">
          <h2 id="rules">What we check</h2>
          <ol>
            {RULES.map((r, i) => (
              <li key={r.title}>
                <span className={s.n}>{String(i + 1).padStart(2, "0")}</span>
                <h3>{r.title}</h3>
                <p>{r.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={s.apply} aria-labelledby="apply">
          <div className={s.applyText}>
            <h2 id="apply">Apply</h2>
            <p>
              Connect the wallet that created your collection and pick it. The links we check are the ones your wallet saved on chain. Your request goes to{" "}
              <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>. We reply within a few days, by email or on X at{" "}
              <a href={CONTACT.xUrl} target="_blank" rel="noreferrer">
                @{CONTACT.x}
              </a>
              .
            </p>
          </div>
          <Apply />
        </section>

        <section className={s.faq} aria-labelledby="faq">
          <h2 id="faq">Questions</h2>
          <dl>
            {FAQ.map((f) => (
              <div key={f.q}>
                <dt>{f.q}</dt>
                <dd>{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <Colophon />
    </>
  );
}
