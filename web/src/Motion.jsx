import React, { useEffect, useRef, useState } from "react";

export const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Adds `.in` to every [data-reveal] element as it scrolls into view. Re-run when the page changes. */
export function useReveal(dep) {
  useEffect(() => {
    const els = document.querySelectorAll("[data-reveal]:not(.in)");
    if (reduced() || !("IntersectionObserver" in window)) { els.forEach((e) => e.classList.add("in")); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [dep]);
}

/** 0 → 1 as the element scrolls through the viewport (0 when its top hits the bottom of the screen). */
export function useScrollProgress(ref, { start = 1, end = 0 } = {}) {
  const [p, setP] = useState(0);
  useEffect(() => {
    let raf = 0;
    const f = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const total = r.height + vh * (start - end);
      const done = vh * start - r.top;
      setP(Math.max(0, Math.min(1, done / total)));
    };
    const on = () => { if (!raf) raf = requestAnimationFrame(f); };
    f();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => { window.removeEventListener("scroll", on); window.removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, [ref, start, end]);
  return p;
}

/** Counts up to `value` when it first appears (or whenever value changes). */
export function CountUp({ value, decimals = 2, duration = 900 }) {
  const [v, setV] = useState(reduced() ? value : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduced()) { setV(value); return; }
    const a = from.current, b = value, t0 = performance.now();
    let raf;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / duration);
      const e = 1 - Math.pow(1 - k, 3);
      setV(a + (b - a) * e);
      if (k < 1) raf = requestAnimationFrame(step); else from.current = b;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{v.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</>;
}

/** Splits a headline into words that rise in one after another. */
export function Rise({ text, delay = 0, step = 0.06 }) {
  return text.split(" ").map((w, i) => (
    <React.Fragment key={i}><span className="rise"><span style={{ animationDelay: `${delay + i * step}s` }}>{w}</span></span>{" "}</React.Fragment>
  ));
}
