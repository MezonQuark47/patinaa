"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { motion, reducedMotion } from "@/components/landing/motion";
import { BlockClock } from "@/components/shell/BlockClock";
import { useLive } from "@/live/LiveProvider";
import { useLenis } from "../lenis";
import { Magnetic } from "../Magnetic";
import { Vitrine as Scene, type Shape } from "./glass";
import s from "./vitrine.module.css";

const WORDS = ["Patinaa", "IN PLAIN\nSIGHT", "BOUND\nTOGETHER", "YOURS\nALONE", "STEP\nINSIDE"];
const RAIL = ["Patinaa", "In plain sight", "Bound together", "Yours alone", "Step inside"];
const STOPS = [0.12, 0.34, 0.56, 0.78];

/**
 * `settled`: market program transactions over `settledOver` ("24 h" unless the
 * event history the page reads covers less), or null when the chain did not
 * answer in time.
 */
export type ChainPulse = { height: string | null; msPerSlot: number; loadedAt: number; settled: number | null; settledOver: string };

export function Vitrine({ chain }: { chain: ChainPulse }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useLenis();

  useEffect(() => {
    const { gsap, ScrollTrigger } = motion();
    const scope = root.current!;
    const one = <T extends Element = HTMLElement>(sel: string) => scope.querySelector(sel) as T;
    const all = <T extends Element = HTMLElement>(sel: string) => Array.from(scope.querySelectorAll(sel)) as T[];

    let scene: Scene;
    try {
      scene = new Scene(canvas.current!);
    } catch {
      return;
    }
    const size = () => scene.resize(window.innerWidth, window.innerHeight);
    size();
    window.addEventListener("resize", size);

    let cancelled = false;
    document.fonts.ready.then(() => {
      if (cancelled) return;
      const family = getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim() || "sans-serif";
      scene.setWords(WORDS, family);
    });

    const scales: Record<Shape, number> = { gem: 1, lens: 0, rings: 0, vault: 0 };
    const word = { w: 0 };
    const spin = { v: 0 };
    const appear = { v: 0 };

    const step = (name: string) => one(`[data-step='${name}']`);
    // autoAlpha, not opacity: a faded-out layer is also hidden, so it stops catching the clicks
    // meant for whatever shows through it (the finale sits right over the hero's button).
    const tl = gsap.timeline({ paused: true, defaults: { ease: "power2.inOut" } });
    tl.to(one("[data-hero]"), { autoAlpha: 0, y: -40, duration: 6, ease: "power1.in" }, 3)
      .to(word, { w: 1, duration: 6 }, 11)
      .to(spin, { v: Math.PI, duration: 8 }, 11)
      .to(scales, { gem: 0, duration: 4, ease: "power2.in" }, 11)
      .to(scales, { lens: 1, duration: 6, ease: "back.out(1.6)" }, 14)
      .fromTo(step("sight"), { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 5, ease: "power2.out" }, 17)
      .to(step("sight"), { autoAlpha: 0, y: -30, duration: 4, ease: "power1.in" }, 31)
      .to(word, { w: 2, duration: 6 }, 33)
      .to(spin, { v: Math.PI * 2, duration: 8 }, 33)
      .to(scales, { lens: 0, duration: 4, ease: "power2.in" }, 33)
      .to(scales, { rings: 1, duration: 6, ease: "back.out(1.6)" }, 36)
      .fromTo(step("bound"), { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 5, ease: "power2.out" }, 39)
      .to(step("bound"), { autoAlpha: 0, y: -30, duration: 4, ease: "power1.in" }, 53)
      .to(word, { w: 3, duration: 6 }, 55)
      .to(spin, { v: Math.PI * 3, duration: 8 }, 55)
      .to(scales, { rings: 0, duration: 4, ease: "power2.in" }, 55)
      .to(scales, { vault: 1, duration: 6, ease: "back.out(1.6)" }, 58)
      .fromTo(step("alone"), { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 5, ease: "power2.out" }, 61)
      .to(step("alone"), { autoAlpha: 0, y: -30, duration: 4, ease: "power1.in" }, 75)
      .to(word, { w: 4, duration: 6 }, 77)
      .to(spin, { v: Math.PI * 4, duration: 8 }, 77)
      .to(scales, { vault: 0, duration: 4, ease: "power2.in" }, 77)
      .to(scales, { gem: 1.12, duration: 7, ease: "back.out(1.4)" }, 80)
      .fromTo(step("inside"), { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 6, ease: "power2.out" }, 85)
      .set({}, {}, 100);

    const film = one("[data-film]");
    let target = 0;
    let p = 0;
    const st = ScrollTrigger.create({
      trigger: film,
      start: "top top",
      end: "bottom bottom",
      onUpdate: (self) => (target = self.progress),
    });

    const rail = all<HTMLElement>("[data-rail] li");
    let active = -1;
    const pointer = (e: PointerEvent) => scene.pointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
    window.addEventListener("pointermove", pointer, { passive: true });

    const tick = () => {
      p += (target - p) * 0.12;
      if (Math.abs(target - p) < 0.00005) p = target;
      const r = film.getBoundingClientRect();
      if (r.bottom < 0) return;
      tl.progress(p);
      scene.setWord(word.w);
      const a = appear.v;
      scene.render(
        { gem: scales.gem * a, lens: scales.lens * a, rings: scales.rings * a, vault: scales.vault * a },
        spin.v + (1 - a) * -2.4,
        (1 - a) * -1.2,
      );
      const idx = STOPS.filter((x) => p >= x - 0.02).length;
      if (idx !== active) {
        active = idx;
        rail.forEach((li, i) => li.toggleAttribute("data-on", i === idx));
      }
    };
    gsap.ticker.add(tick);

    const ctx = gsap.context(() => {
      const calm = reducedMotion();
      const intro = gsap.timeline({ delay: 0.2 });
      intro
        .to(appear, { v: 1, duration: calm ? 0 : 2.4, ease: "expo.out" }, 0)
        .from(all("[data-hero] [data-rise]"), { yPercent: 110, duration: 1.5, stagger: 0.1, ease: "expo.out" }, 0.4)
        .from(all("[data-rail]"), { opacity: 0, y: -12, duration: 1.2, ease: "expo.out" }, 0.6);
    }, scope);

    return () => {
      cancelled = true;
      ctx.revert();
      st.kill();
      tl.kill();
      gsap.ticker.remove(tick);
      window.removeEventListener("resize", size);
      window.removeEventListener("pointermove", pointer);
      scene.dispose();
    };
  }, []);

  return (
    <div ref={root} className={s.page}>
      <div className={s.film} data-film>
        <div className={s.stage}>
          <canvas ref={canvas} className={s.canvas} />

          <ol className={s.rail} data-rail>
            {RAIL.map((r, i) => (
              <li key={r}>
                <span>0{i + 1}</span>
                <em>{r}</em>
              </li>
            ))}
          </ol>

          <div className={s.hero} data-hero>
            <p className={s.kicker}>
              <span data-rise>The NFT marketplace on Thru</span>
            </p>
            <h1 className={s.heroTitle}>
              <span data-rise>Nothing hidden.</span>
            </h1>
            <p className={s.heroText}>
              <span data-rise>
                Collect and trade NFTs where every listing, offer, bid and sale is recorded on chain, in public, for anyone
                to check.
              </span>
            </p>
            <div className={s.heroActions}>
              <span data-rise>
                <Magnetic href="/market" className={s.btn}>
                  Explore NFTs
                </Magnetic>
              </span>
            </div>
          </div>

          <section className={s.step} data-step="sight">
            <p className={s.index}>01</p>
            <h2 className={s.stepTitle}>In plain sight.</h2>
            <p className={s.stepText}>
              No private order books, no back room. Every listing, offer, bid and sale is an event on Thru, visible to anyone
              from the moment it happens.
            </p>
            <ul className={s.facts}>
              <li>Listings</li>
              <li>Offers</li>
              <li>Bids</li>
              <li>Sales</li>
              <li>Creator earnings</li>
            </ul>
          </section>

          <section className={s.step} data-step="bound">
            <p className={s.index}>02</p>
            <h2 className={s.stepTitle}>Bound together.</h2>
            <p className={s.stepText}>
              The NFT and the payment move in one transaction, along with creator earnings and the marketplace fee. Either all
              of it settles, or none of it does.
            </p>
            <p className={s.equation}>
              NFT <i>+</i> payment <i>+</i> creator earnings <i>+</i> fee{" "}
              <span className={s.sum}>
                <i>=</i> <b>1 transaction</b>
              </span>
            </p>
          </section>

          <section className={s.step} data-step="alone">
            <p className={s.index}>03</p>
            <h2 className={s.stepTitle}>Yours alone.</h2>
            <p className={s.stepText}>
              Sign in and sign trades with a passkey on your own device. No seed phrase to store, no browser extension to
              install, and Patinaa never sees your keys.
            </p>
            <ul className={s.facts}>
              <li>Passkey wallet</li>
              <li>No seed phrase</li>
              <li>No extension</li>
            </ul>
          </section>

          <section className={s.finale} data-step="inside">
            <h2 className={s.finaleTitle}>Step inside.</h2>
            <div className={s.finaleRow}>
              <dl className={s.spec}>
                <div>
                  <dt>Marketplace fee</dt>
                  <dd>2.5%</dd>
                </div>
                <div>
                  <dt>Creator earnings</dt>
                  <dd>Set by creators</dd>
                </div>
                <div>
                  <dt>Transactions, last {chain.settledOver}</dt>
                  <dd>
                    <Settled initial={chain.settled} />
                  </dd>
                </div>
                <div>
                  <dt>Thru block</dt>
                  <dd>
                    <BlockClock height={chain.height} msPerSlot={chain.msPerSlot} loadedAt={chain.loadedAt} />
                  </dd>
                </div>
              </dl>
              <div className={s.finaleActions}>
                <Magnetic href="/market" className={s.btn}>
                  Explore NFTs
                </Magnetic>
                <Link href="/studio" className={s.btnGhost}>
                  Create a collection
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/**
 * Transactions that went through the market program in the last day (sales,
 * listings, offers, bids, mints alike), counting up as new ones land, the way
 * the block height beside it does. Each counts once, however many events it wrote.
 */
function Settled({ initial }: { initial: number | null }) {
  const [count, setCount] = useState(initial);
  const seen = useRef(new Set<string>());
  useLive((row) => {
    if (!row.signature || seen.current.has(row.signature)) return;
    seen.current.add(row.signature);
    setCount((n) => (n ?? 0) + 1);
  });
  if (count === null) return <>—</>;
  return <>{`${count.toLocaleString("en-US")} ${count === 1 ? "transaction" : "transactions"}`}</>;
}
