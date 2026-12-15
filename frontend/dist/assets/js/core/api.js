/* ValueTemp API fetch & snapshot cache helpers */

import { normalizeSnapshot } from "../state/marks.js";

export const snapshotCache = new Map();

export function showError(msg) {
  const el = document.getElementById("error-banner");
  if (!el) return;
  if (!msg) {
    el.classList.add("hidden");
    return;
  }
  el.classList.remove("hidden");
  const txt = document.getElementById("error-text");
  if (txt) txt.textContent = msg;
}

export async function apiGet(path) {
  const r = await fetch(path);
  if (!r.ok) {
    throw new Error(`API ${path} failed (${r.status})`);
  }
  return r.json();
}

export async function fetchPointSnapshot(symbol, date) {
  const key = `${symbol}:${date}`;
  if (snapshotCache.has(key)) return snapshotCache.get(key);
  try {
    const raw = await apiGet(`/api/snapshot?symbol=${encodeURIComponent(symbol)}&date=${encodeURIComponent(date)}`);
    const snap = normalizeSnapshot(raw);
    snapshotCache.set(key, snap);
    return snap;
  } catch (_err) {
    return null;
  }
}
