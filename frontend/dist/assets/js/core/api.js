/* ValueTemp API fetch & snapshot cache helpers */

import { normalizeSnapshot } from "../state/marks.js";

export const snapshotCache = new Map();
const inflightSnapshots = new Map();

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
    let detail = "";
    try {
      const body = await r.json();
      if (body && typeof body.detail === "string") detail = body.detail;
    } catch (_e) {}
    const err = new Error(detail || `API ${path} failed (${r.status})`);
    err.status = r.status;
    throw err;
  }
  return r.json();
}

export async function fetchPointSnapshot(symbol, date) {
  const key = `${symbol}:${date}`;
  if (snapshotCache.has(key)) return snapshotCache.get(key);
  if (inflightSnapshots.has(key)) return inflightSnapshots.get(key);
  const promise = (async () => {
    try {
      const raw = await apiGet(`/api/snapshot?symbol=${encodeURIComponent(symbol)}&date=${encodeURIComponent(date)}`);
      const snap = normalizeSnapshot(raw);
      snapshotCache.set(key, snap);
      return snap;
    } catch (_err) {
      snapshotCache.set(key, null);
      return null;
    } finally {
      inflightSnapshots.delete(key);
    }
  })();
  inflightSnapshots.set(key, promise);
  return promise;
}
