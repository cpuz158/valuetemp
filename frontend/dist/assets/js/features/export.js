/* ValueTemp high-DPI chart screenshot export (PNG download & Clipboard copy) */

import { getInstance } from "../charts/registry.js";
import { cssVar } from "../core/theme.js";

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("차트 이미지 렌더링 실패"));
    img.src = dataUrl;
  });
}

function resolveTargetsForTab(tabName) {
  if (tabName === "overlay") {
    const main = getInstance("overlay");
    if (!main) return null;
    const mddWrap = document.getElementById("mdd-panel-wrap");
    const mdd = mddWrap && !mddWrap.classList.contains("hidden") ? getInstance("mdd") : null;
    const title = (document.getElementById("overlay-title")?.textContent || "ValueTemp").trim();
    const caption = (document.getElementById("overlay-caption")?.textContent || "").trim();
    const mddSub = mdd ? (document.getElementById("mdd-summary-text")?.textContent || "").trim() : "";
    return {
      charts: mdd ? [main, mdd] : [main],
      layout: "stack",
      title,
      subtitle: mddSub ? `${caption}  |  ${mddSub}` : caption,
      fileSlug: "overlay"
    };
  }

  if (tabName === "valuations") {
    const main = getInstance("valuations");
    if (!main) return null;
    return {
      charts: [main],
      layout: "stack",
      title: (document.getElementById("val-title")?.textContent || "연말 10년 밸류에이션").trim(),
      subtitle: (document.getElementById("val-caption")?.textContent || "").trim(),
      fileSlug: "valuations"
    };
  }

  if (tabName === "compare") {
    const mat = getInstance("matrix");
    const dum = getInstance("dumbbell");
    const list = [mat, dum].filter(Boolean);
    if (!list.length) return null;
    return {
      charts: list,
      layout: list.length === 2 ? "row" : "stack",
      title: "4사분면 매트릭스 & 현행·선행 할인율",
      subtitle: (document.getElementById("matrix-baseline-pill")?.textContent || "").trim(),
      fileSlug: "matrix"
    };
  }

  if (tabName === "sectors") {
    const sv = getInstance("sectorVal");
    const sr = getInstance("sectorRot");
    const list = [sv, sr].filter(Boolean);
    if (!list.length) return null;
    return {
      charts: list,
      layout: list.length === 2 ? "row" : "stack",
      title: "S&P 500 섹터 밸류에이션 & 로테이션",
      subtitle: (document.getElementById("sector-as-of")?.textContent || "").trim(),
      fileSlug: "sectors"
    };
  }

  if (tabName === "dca") {
    const dca = getInstance("dca");
    if (!dca) return null;
    return {
      charts: [dca],
      layout: "stack",
      title: (document.getElementById("dca-chart-title")?.textContent || "적립식 백테스트").trim(),
      subtitle: (document.getElementById("dca-chart-sub")?.textContent || "").trim(),
      fileSlug: "dca"
    };
  }

  if (tabName === "stocks") {
    const main = getInstance("stockMain");
    if (!main) return null;
    const mddWrap = document.getElementById("stock-mdd-wrap");
    const mdd = mddWrap && !mddWrap.classList.contains("hidden") ? getInstance("stockMdd") : null;
    const title = (document.getElementById("stock-chart-title")?.textContent || "개별주 분석").trim();
    const sub = (document.getElementById("stock-chart-sub")?.textContent || "").trim();
    const mddSub = mdd ? (document.getElementById("stock-mdd-text")?.textContent || "").trim() : "";
    return {
      charts: mdd ? [main, mdd] : [main],
      layout: "stack",
      title,
      subtitle: mddSub ? `${sub}  |  ${mddSub}` : sub,
      fileSlug: "stock"
    };
  }
  return null;
}

async function renderCompositeBlob(tabName) {
  const spec = resolveTargetsForTab(tabName);
  if (!spec || !spec.charts.length) {
    throw new Error("캡처할 차트가 아직 로드되지 않았습니다.");
  }
  const bg = cssVar("--surface", "#FFFFFF");
  const textCol = cssVar("--text", "#1F1A16");
  const mutedCol = cssVar("--text-muted", "#6B645C");
  const borderCol = cssVar("--border", "#DED7C9");
  const pixelRatio = 2;

  const urls = spec.charts.map((c) =>
    c.getDataURL({ type: "png", pixelRatio, backgroundColor: bg })
  );
  const imgs = await Promise.all(urls.map(loadImage));

  const padX = 28 * pixelRatio;
  const padTop = 22 * pixelRatio;
  const headerH = (spec.subtitle ? 58 : 38) * pixelRatio;
  const footerH = 30 * pixelRatio;
  const gap = 16 * pixelRatio;

  let bodyW = 0;
  let bodyH = 0;
  if (spec.layout === "row" && imgs.length === 2) {
    bodyW = imgs[0].width + imgs[1].width + gap;
    bodyH = Math.max(imgs[0].height, imgs[1].height);
  } else {
    bodyW = Math.max(...imgs.map((im) => im.width));
    bodyH = imgs.reduce((acc, im) => acc + im.height, 0) + gap * Math.max(0, imgs.length - 1);
  }

  const totalW = bodyW + padX * 2;
  const totalH = padTop + headerH + bodyH + footerH;
  const canvas = document.createElement("canvas");
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, totalW, totalH);

  ctx.fillStyle = textCol;
  ctx.font = `700 ${18 * pixelRatio}px "Noto Sans KR", "Work Sans", sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillText(spec.title, padX, padTop, totalW - padX * 2);

  if (spec.subtitle) {
    ctx.fillStyle = mutedCol;
    ctx.font = `500 ${11.5 * pixelRatio}px "Noto Sans KR", "Work Sans", sans-serif`;
    ctx.fillText(spec.subtitle, padX, padTop + 26 * pixelRatio, totalW - padX * 2);
  }

  ctx.strokeStyle = borderCol;
  ctx.lineWidth = pixelRatio;
  ctx.beginPath();
  ctx.moveTo(padX, padTop + headerH - 8 * pixelRatio);
  ctx.lineTo(totalW - padX, padTop + headerH - 8 * pixelRatio);
  ctx.stroke();

  let curY = padTop + headerH;
  if (spec.layout === "row" && imgs.length === 2) {
    ctx.drawImage(imgs[0], padX, curY);
    ctx.drawImage(imgs[1], padX + imgs[0].width + gap, curY);
  } else {
    imgs.forEach((im, idx) => {
      ctx.drawImage(im, padX, curY);
      curY += im.height + (idx < imgs.length - 1 ? gap : 0);
    });
  }

  const stamp = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = mutedCol;
  ctx.font = `500 ${10.5 * pixelRatio}px "Fira Code", monospace`;
  ctx.textBaseline = "bottom";
  ctx.fillText(`ValueTemp · ${stamp}`, padX, totalH - 10 * pixelRatio);

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG 생성 실패"))), "image/png");
  });
  const filename = `valuetemp-${spec.fileSlug}-${stamp}.png`;
  return { blob, filename };
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function savePng(tabName) {
  const { blob, filename } = await renderCompositeBlob(tabName);
  downloadBlob(blob, filename);
  return { mode: "download", filename };
}

export async function copyToClipboard(tabName) {
  const { blob, filename } = await renderCompositeBlob(tabName);
  if (navigator.clipboard && typeof window.ClipboardItem === "function" && window.isSecureContext) {
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
      return { mode: "clipboard", filename };
    } catch (_err) {
      downloadBlob(blob, filename);
      return { mode: "fallback-download", filename };
    }
  }
  downloadBlob(blob, filename);
  return { mode: "fallback-download", filename };
}

export const Export = { savePng, copyToClipboard };
