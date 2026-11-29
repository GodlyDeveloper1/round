// Calendar reminders and the rules simulator. Pure functions, no network.

const pad = (n) => String(n).padStart(2, "0");
const icsDate = (sec) => {
  const d = new Date(sec * 1000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
};
const esc = (s) => String(s).replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");

/** One calendar event per payment deadline, each with an alert before it. */
export function circleCalendar(c, url, label) {
  const lead = c.periodLength >= 86400 ? "-P1D" : c.periodLength >= 3600 ? "-PT1H" : "-PT5M";
  const now = icsDate(Math.floor(Date.now() / 1000));
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Round//Savings circles on QIE//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (let i = c.period; i < c.size; i++) {
    const due = c.start + (i + 1) * c.periodLength;
    const who = label(c.members[i]);
    const amount = Number(c.contribution) / 1e6;
    lines.push(
      "BEGIN:VEVENT",
      `UID:round-${c.id}-${i}@round-theta.vercel.app`,
      `DTSTAMP:${now}`,
      `DTSTART:${icsDate(due - 900)}`,
      `DTEND:${icsDate(due)}`,
      `SUMMARY:${esc(`Round: pay ${amount.toFixed(2)} QUSDC (${c.title})`)}`,
      `DESCRIPTION:${esc(`Period ${i + 1} of ${c.size}. ${who} collects the pot. Pay before this time so your deposit isn't used. ${url}`)}`,
      `URL:${url}`,
      "BEGIN:VALARM", "ACTION:DISPLAY", `TRIGGER:${lead}`, `DESCRIPTION:${esc(`Round payment due for ${c.title}`)}`, "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function download(name, text, type = "text/calendar") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/**
 * Runs a circle through Round's exact settlement rules (a line-by-line port of Round._close).
 * miss[p][i] = true if member i misses period p. Amounts in whole units.
 */
export function simulate({ n, C, depositMult, miss }) {
  const D = C * depositMult;
  const m = Array.from({ length: n }, () => ({ dep: D, owedBack: 0, unpaid: 0, collected: false, defaulted: false, paidIn: D, received: 0 }));
  const shortBy = Array.from({ length: n }, () => Array(n).fill(0));
  const log = [];
  for (let p = 0; p < n; p++) {
    let pot = 0;
    const notes = [];
    for (let i = 0; i < n; i++) {
      if (!miss[p][i]) { pot += C; m[i].paidIn += C; continue; }
      const take = Math.min(m[i].dep, C);
      if (take > 0) {
        m[i].dep -= take; pot += take;
        if (m[i].collected) { m[i].defaulted = true; notes.push({ i, kind: "forfeit", amt: take }); }
        else { m[i].owedBack += take; notes.push({ i, kind: "cover", amt: take }); }
      }
      if (take < C) { shortBy[p][i] = C - take; m[i].unpaid += C - take; m[i].defaulted = true; notes.push({ i, kind: "short", amt: C - take }); }
    }
    const r = m[p];
    let net = pot;
    if (r.owedBack > 0) { const back = Math.min(r.owedBack, net); r.owedBack -= back; r.dep += back; net -= back; if (back) notes.push({ i: p, kind: "refill", amt: back }); }
    for (let q = 0; q < p && net > 0 && r.unpaid > 0; q++) {
      const s = shortBy[q][p]; if (!s) continue;
      const amt = Math.min(s, net); shortBy[q][p] -= amt; r.unpaid -= amt; net -= amt; m[q].received += amt;
      notes.push({ i: p, kind: "restitution", amt, to: q });
    }
    r.collected = true; r.received += net;
    log.push({ p, pot, net, notes });
  }
  for (const x of m) x.received += x.dep; // deposits withdrawn at the end
  return { members: m.map((x) => ({ paidIn: x.paidIn, received: x.received, net: x.received - x.paidIn, defaulted: x.defaulted })), log };
}
