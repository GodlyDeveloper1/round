import React from "react";

/**
 * The payout rotation as a watch dial. One segment per member, clockwise from 12 o'clock.
 * black = collected, blue = collects now, grey = waiting, faded black = defaulted.
 */
export default function Dial({ members, current, size = 320, children, label }) {
  const n = Math.max(members.length, 1);
  const c = size / 2;
  const r = size * 0.37;
  const sw = size * 0.07;
  const circ = 2 * Math.PI * r;
  const slot = circ / n;
  const gap = Math.min(slot * 0.35, sw * 1.6 + size * 0.02);
  const dash = Math.max(slot - gap, 1);
  const ticks = [];
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const major = i % 5 === 0;
    const r1 = size * 0.462, r2 = major ? size * 0.437 : size * 0.45;
    ticks.push(
      <line key={i} x1={c + r1 * Math.cos(a)} y1={c + r1 * Math.sin(a)} x2={c + r2 * Math.cos(a)} y2={c + r2 * Math.sin(a)}
        stroke={major ? "var(--ink)" : "var(--tick)"} strokeWidth={major ? size * 0.006 : size * 0.004} strokeLinecap="round" />
    );
  }
  const colorFor = (m, i) =>
    m.defaulted ? "var(--faded)" : m.collected ? "var(--ink)" : i === current ? "var(--accent)" : "var(--track)";

  return (
    <div className="dial" style={{ width: size, height: size, "--sz": `${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
        <g className="dial-ticks">{ticks}</g>
        {members.map((m, i) => {
          const startDeg = -90 + (i * 360) / n + ((gap / 2) / circ) * 360;
          const now = i === current && !m.collected && !m.defaulted;
          return (
            <g key={i}>
              {now && <circle className="dial-glow" cx={c} cy={c} r={r} fill="none" stroke="var(--accent)" strokeWidth={sw * 1.9}
                strokeDasharray={`${dash} ${circ - dash}`} strokeLinecap="round" transform={`rotate(${startDeg} ${c} ${c})`} />}
              <circle className="dial-seg" cx={c} cy={c} r={r} fill="none" stroke={colorFor(m, i)} strokeWidth={sw}
                strokeDasharray={`${dash} ${circ - dash}`} strokeLinecap="round" transform={`rotate(${startDeg} ${c} ${c})`}
                style={{ animationDelay: `${0.15 + i * 0.07}s` }} />
            </g>
          );
        })}
      </svg>
      <div className="dial-centre">{children}</div>
    </div>
  );
}

/** Small dial for lists. */
export function MiniDial({ size = 48, done, current, total }) {
  const c = size / 2, r = size * 0.38, sw = size * 0.12, circ = 2 * Math.PI * r;
  const seg = circ / Math.max(total, 1);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--track)" strokeWidth={sw} />
      {done > 0 && <circle cx={c} cy={c} r={r} fill="none" stroke="var(--ink)" strokeWidth={sw} strokeDasharray={`${seg * done} ${circ}`} transform={`rotate(-90 ${c} ${c})`} />}
      {current && <circle cx={c} cy={c} r={r} fill="none" stroke="var(--accent)" strokeWidth={sw} strokeDasharray={`0 ${seg * done} ${seg} ${circ}`} transform={`rotate(-90 ${c} ${c})`} />}
    </svg>
  );
}
