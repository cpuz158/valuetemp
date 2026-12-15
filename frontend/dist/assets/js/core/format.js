/* ValueTemp shared formatters & safe HTML utilities */

export function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtNum(val, dec) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  return Number(val).toLocaleString("en-US", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec
  });
}

export function fmtSigned(val, suffix = "", dec = 1) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  const n = Number(val);
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(dec)}${suffix}`;
}

export function fmtKst(isoStr, includeSeconds = false) {
  if (!isoStr) return "—";
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr).slice(0, 16).replace("T", " ");
  const kst = new Date(dt.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const datePart = `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())}`;
  const timePart = includeSeconds
    ? `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())}`
    : `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}`;
  return `${datePart} ${timePart} KST`;
}

/**
 * Format an amount in 만원 (10,000 KRW) units into natural Korean 천만 / 억 units.
 * Examples:
 *   100   -> "100만원"
 *   1000  -> "1천만원"
 *   6100  -> "6천 100만원"
 *   10000 -> "1억원"
 *   12000 -> "1억 2천만원"
 *   13825 -> "1억 3,825만원"
 */
export function fmtKrwMan(val, signed = false) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "—";
  const n = Math.round(Number(val));
  const prefix = n < 0 ? "-" : signed && n >= 0 ? "+" : "";
  const abs = Math.abs(n);

  if (abs === 0) return `${prefix}0만원`;

  if (abs >= 100000000) {
    const jo = Math.floor(abs / 100000000);
    const eok = Math.floor((abs % 100000000) / 10000);
    if (eok === 0) return `${prefix}${jo.toLocaleString("en-US")}조원`;
    return `${prefix}${jo.toLocaleString("en-US")}조 ${eok.toLocaleString("en-US")}억원`;
  }

  if (abs >= 10000) {
    const eok = Math.floor(abs / 10000);
    const rem = abs % 10000;
    if (rem === 0) return `${prefix}${eok.toLocaleString("en-US")}억원`;
    if (rem % 1000 === 0) return `${prefix}${eok.toLocaleString("en-US")}억 ${rem / 1000}천만원`;
    return `${prefix}${eok.toLocaleString("en-US")}억 ${rem.toLocaleString("en-US")}만원`;
  }

  if (abs >= 1000) {
    const cheon = Math.floor(abs / 1000);
    const rem = abs % 1000;
    if (rem === 0) return `${prefix}${cheon}천만원`;
    return `${prefix}${cheon}천 ${rem.toLocaleString("en-US")}만원`;
  }

  return `${prefix}${abs.toLocaleString("en-US")}만원`;
}

export function fmtMins(m) {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function formatIndexTitle(name, symbol) {
  return name === symbol ? symbol : `${name} (${symbol})`;
}

export function zScoreClass(z, invert = false) {
  if (z === null || z === undefined) return "delta-neutral";
  if (invert) {
    return z >= 0.5 ? "delta-cheap" : z <= -0.5 ? "delta-expensive" : "delta-neutral";
  }
  return z <= -0.5 ? "delta-cheap" : z >= 0.5 ? "delta-expensive" : "delta-neutral";
}

export function extractAnchorYear(sourceStr) {
  const m = String(sourceStr || "").match(/(\d{4})/);
  return m ? `${m[1]}년 말` : "직전 연말";
}
