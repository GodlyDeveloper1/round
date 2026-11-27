import React from "react";

const RED = "var(--red)", BLUE = "var(--blue)", YELLOW = "var(--yellow)", INK = "var(--ink)", PAPER = "var(--paper)";

function arc(cx, cy, r0, r1, a0, a1) {
  const p = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const [x0, y0] = p(r1, a0), [x1, y1] = p(r1, a1), [x2, y2] = p(r0, a1), [x3, y3] = p(r0, a0);
  return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3}Z`;
}

/**
 * The rotation, drawn. One slice per member in payout order (clockwise from 12 o'clock).
 * red = already collected, yellow = collecting this period, paper = waiting.
 * A blue dot sits on each slice whose member has paid this period.
 * The pot (centre) leans toward whoever collects now.
 */
export default function Ring({ members, current, potLabel, size = 420, interactive = false, onPick }) {
  const n = Math.max(members.length, 2);
  const cx = size / 2, cy = size / 2;
  const R1 = size * 0.34, R0 = size * 0.205;
  const step = (Math.PI * 2) / n;
  const start = -Math.PI / 2;
  const mid = (i) => start + step * i + step / 2;
  const curA = mid(Math.min(current, n - 1));
  const lean = current < n ? size * 0.04 : 0;

  return (
    <svg className="ring" viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={`Payout rotation of ${members.length} members; ${current < n ? `period ${current + 1} pays ${members[current]?.label}` : "finished"}`}>
      {members.map((m, i) => {
        const fill = m.defaulted ? INK : m.collected ? RED : i === current ? YELLOW : PAPER;
        const a0 = start + step * i, a1 = a0 + step;
        const lx = cx + (R1 + size * 0.045) * Math.cos(mid(i));
        const ly = cy + (R1 + size * 0.045) * Math.sin(mid(i));
        const dx = cx + ((R0 + R1) / 2) * Math.cos(mid(i));
        const dy = cy + ((R0 + R1) / 2) * Math.sin(mid(i));
        const anchor = Math.abs(Math.cos(mid(i))) < 0.3 ? "middle" : Math.cos(mid(i)) > 0 ? "start" : "end";
        return (
          <g key={i} className={interactive ? "slice pick" : "slice"} onClick={() => onPick?.(i)}>
            <path d={arc(cx, cy, R0, R1, a0, a1)} fill={fill} stroke={INK} strokeWidth={size * 0.012} />
            {m.paid && <circle cx={dx} cy={dy} r={size * 0.028} fill={BLUE} stroke={INK} strokeWidth={size * 0.006} />}
            <text x={lx} y={ly} textAnchor={anchor} dominantBaseline="middle" className="ring-label"
              style={{ fontSize: size * (n > 8 ? 0.03 : 0.036) }}>
              {m.label}
            </text>
          </g>
        );
      })}
      <g className="pot" style={{ transform: `translate(${lean * Math.cos(curA)}px, ${lean * Math.sin(curA)}px)` }}>
        <circle cx={cx} cy={cy} r={R0 - size * 0.045} fill={BLUE} stroke={INK} strokeWidth={size * 0.012} />
        <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" className="pot-text" style={{ fontSize: size * 0.05 }}>
          {potLabel}
        </text>
      </g>
    </svg>
  );
}
