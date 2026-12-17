/* ValueTemp Macro & Fed Briefing (/macro) client logic (pure SQLite API consumer) */

import { esc } from "./core/format.js";
import { attachCtrlWheelZoomGuard, attachMobileScrollGuard, buildCtrlWheelInsideZoom } from "./charts/registry.js";

let dataCache = null;
let fedFilter = "policy";
let selectedSpeaker = null;
let calRegion = "ALL";
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth() + 1;
let selectedCalDate = null;
let infChart = null;
let empChart = null;

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function getThemeColors() {
  const dark = document.documentElement.dataset.theme === "dark";
  return {
    dark,
    surface: cssVar("--surface", dark ? "#1E2229" : "#FFFFFF"),
    text: cssVar("--text", dark ? "#ECEFF4" : "#222428"),
    textMuted: cssVar("--text-muted", dark ? "#9DA5B4" : "#666B75"),
    border: cssVar("--border", dark ? "#323844" : "#E2DDD4"),
    grid: dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)",
    accent: cssVar("--accent", "#2F6B4F"),
    cheap: cssVar("--cheap", "#2F6B4F"),
    expensive: cssVar("--expensive", "#B8472A"),
    c1: dark ? "#E88B6E" : "#B8472A",
    c2: dark ? "#E5B45B" : "#B57214",
    c3: dark ? "#7FB2F0" : "#2B6CB0",
    c4: dark ? "#5CD3B2" : "#187A67",
    mono: cssVar("--font-mono", "Fira Code, monospace")
  };
}

function fmtSignedPct(v, unit = "%") {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "-";
  const n = Number(v);
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}${unit}`;
}

function fmtJobsK(k) {
  if (k === null || k === undefined || !Number.isFinite(Number(k))) return "-";
  const n = Number(k);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 10) return `${sign}${(abs / 10).toFixed(1)}만명`;
  return `${sign}${Math.round(abs)}천명`;
}

function catTagInfo(cat, hasSep) {
  if (cat === "FOMC") return { cls: "tag-fomc", short: hasSep ? "FOMC★" : "FOMC" };
  if (cat === "CPI" || cat === "PPI" || cat === "PCE") return { cls: "tag-price", short: cat };
  if (cat === "NFP") return { cls: "tag-jobs", short: "고용" };
  return { cls: "tag-bok", short: "한은" };
}

function renderRegime(data) {
  const m = data.macro || {};
  const pce = m.core_pce && m.core_pce.latest_yoy;
  const cpi = m.cpi && m.cpi.latest_yoy;
  const ppi = m.ppi && m.ppi.latest_yoy;
  const un = m.unrate && m.unrate.latest;
  const nfp3m = m.nfp && m.nfp.avg_3m_k;
  const realRate = m.real_policy_rate;

  const badge = document.getElementById("regime-badge");
  const modelEl = document.getElementById("gemini-model-label");
  if (modelEl) modelEl.textContent = data.gemini_model || "gemini-4-hydrogen";

  const smartBadge = document.getElementById("nav-smart-badge");
  if (smartBadge && data.smart_alert && data.smart_alert.label) {
    smartBadge.textContent = data.smart_alert.label;
    smartBadge.classList.remove("hidden");
  }

  if (pce == null || un == null) {
    if (badge) badge.textContent = "초기 동기화 대기";
    document.getElementById("regime-summary").textContent =
      "거시 경제지표와 연준 발언 데이터가 아직 적재되지 않았습니다. 일일 배치가 실행되면 자동으로 채워집니다.";
    return;
  }

  const highInflation = pce >= 2.5;
  const softJobs = un >= 4.5 || (nfp3m !== null && nfp3m !== undefined && nfp3m < 50);

  let currentKey = "goldilocks";
  if (highInflation && !softJobs) currentKey = "overheat";
  else if (highInflation && softJobs) currentKey = "stagflation";
  else if (!highInflation && softJobs) currentKey = "slowdown";

  const seasons = [
    {
      key: "goldilocks",
      name: "골디락스",
      desc: "물가 안정 · 고용 탄탄",
      tip: "성장주와 지수 추종 모두 편안한 환경입니다. 과열 여부만 점검하면 됩니다.",
      good: true
    },
    {
      key: "overheat",
      name: "고물가·긴축 경계",
      desc: "물가 높음 · 고용 버팀",
      tip: "금리 부담이 커져 고밸류 성장주는 숨 고르기가 잦아집니다. 에너지·가치주나 현금흐름이 탄탄한 대형주가 상대적으로 잘 버팁니다.",
      good: false
    },
    {
      key: "stagflation",
      name: "스태그플레이션 경계",
      desc: "물가 높음 · 고용 둔화",
      tip: "연준이 금리를 내리기도 올리기도 어려운 구간입니다. 추격 매수를 줄이고 분할 매수 간격을 넓히는 편이 안전합니다.",
      good: false
    },
    {
      key: "slowdown",
      name: "침체 우려·인하 압력",
      desc: "물가 안정 · 고용 둔화",
      tip: "경기 둔화 충격이 먼저 오지만 연준의 금리 인하 여력이 커집니다. 국채와 방어주 비중을 점검할 시점입니다.",
      good: false
    }
  ];
  const active = seasons.find((s) => s.key === currentKey) || seasons[1];

  badge.textContent = active.name;
  badge.classList.toggle("is-good", active.good);
  const rrTxt = realRate != null ? ` · 실질 기준금리 ${realRate >= 0 ? "+" : ""}${realRate.toFixed(2)}%p` : "";
  document.getElementById("regime-metrics-inline").textContent =
    `연준 물가 ${pce.toFixed(2)}% (목표 2.0%) · 실업률 ${un.toFixed(1)}%${rrTxt}`;

  document.getElementById("regime-grid").innerHTML = seasons
    .map(
      (s) => `
        <div class="regime-season${s.key === currentKey ? " is-current" : ""}">
          <div class="regime-season-name">${esc(s.name)}</div>
          <div class="regime-season-desc">${esc(s.desc)}</div>
        </div>
      `
    )
    .join("");

  const cpiTxt = cpi != null ? `${cpi.toFixed(2)}%` : "-";
  const ppiTxt = ppi != null ? `${ppi.toFixed(2)}%` : "-";
  const nfpTxt = m.nfp && m.nfp.latest_k != null ? fmtJobsK(m.nfp.latest_k) : "-";
  document.getElementById("regime-summary").textContent =
    `소비자물가(${cpiTxt})와 연준 물가(${pce.toFixed(2)}%)가 목표선(2.0%) ${pce >= 2.0 ? "위에" : "아래에"} 있고 생산자물가(${ppiTxt}) 흐름을 함께 지켜볼 구간입니다. ` +
    `실업률은 ${un.toFixed(1)}%이며 최근 월간 신규 일자리는 ${nfpTxt}입니다.`;
  document.getElementById("regime-tip").innerHTML = `<strong>투자 체크포인트</strong> ${esc(active.tip)}`;
}

function filteredCalendarEvents() {
  if (!dataCache) return [];
  return (dataCache.calendar || []).filter((e) => calRegion === "ALL" || e.region === "US");
}

function renderCalendarSection() {
  if (!dataCache) return;
  const allEvs = filteredCalendarEvents();
  const byDate = new Map();
  allEvs.forEach((ev) => {
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  });

  document.getElementById("cal-month-label").textContent = `${viewYear}년 ${viewMonth}월`;
  const firstDay = new Date(viewYear, viewMonth - 1, 1);
  const startDow = firstDay.getDay();
  const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
  const todayStr = dataCache.as_of;

  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${viewYear}-${String(viewMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    cells.push({ day: d, iso, evs: byDate.get(iso) || [] });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const weekRowsHtml = [];
  for (let w = 0; w < cells.length; w += 7) {
    const slice = cells.slice(w, w + 7);
    const weekEvCount = slice.reduce((acc, c) => acc + (c ? c.evs.length : 0), 0);
    const isBusy = weekEvCount >= 2;
    const cellsHtml = slice
      .map((c, dow) => {
        if (!c) return `<div class="cal-cell is-empty"></div>`;
        const isToday = c.iso === todayStr;
        const isPast = c.iso < todayStr;
        const isSel = c.iso === selectedCalDate;
        const hasEv = c.evs.length > 0;
        const cls = [
          "cal-cell",
          dow === 0 ? "is-sun" : "",
          isToday ? "is-today" : "",
          isPast ? "is-past" : "",
          hasEv ? "has-event" : "",
          isSel ? "is-selected" : ""
        ]
          .filter(Boolean)
          .join(" ");
        const tagsHtml = c.evs
          .slice(0, 2)
          .map((ev) => {
            const ti = catTagInfo(ev.category, ev.has_sep);
            return `<span class="cal-mini-tag ${ti.cls}">${esc(ti.short)}</span>`;
          })
          .join("");
        const moreHtml = c.evs.length > 2 ? `<span class="cal-mini-tag tag-price">+${c.evs.length - 2}</span>` : "";
        if (hasEv) {
          return `
            <button type="button" class="${cls}" data-cal-pick="${c.iso}" title="${esc(c.evs.map((x) => x.title_ko).join(" / "))}">
              <span class="cal-day-num">${c.day}</span>
              <div class="cal-tags">${tagsHtml}${moreHtml}</div>
            </button>
          `;
        }
        return `<div class="${cls}"><span class="cal-day-num">${c.day}</span></div>`;
      })
      .join("");
    weekRowsHtml.push(
      `<div class="cal-week-row${isBusy ? " is-busy-week" : ""}" title="${isBusy ? "이 주에 주요 발표가 2건 이상 몰려 있습니다" : ""}">${cellsHtml}</div>`
    );
  }
  document.getElementById("cal-weeks").innerHTML = weekRowsHtml.join("");

  const clearBtn = document.getElementById("cal-clear-sel");
  let listEvs;
  if (selectedCalDate && byDate.has(selectedCalDate)) {
    listEvs = byDate.get(selectedCalDate);
    document.getElementById("cal-tl-label").textContent = `선택한 날짜 (${selectedCalDate}) 발표 일정`;
    clearBtn.classList.remove("hidden");
  } else {
    listEvs = allEvs.filter((e) => e.d_day >= 0).slice(0, 6);
    document.getElementById("cal-tl-label").textContent = "다가오는 발표 일정 (한국시간 KST 기준)";
    clearBtn.classList.add("hidden");
  }

  if (!listEvs.length) {
    document.getElementById("cal-ev-list").innerHTML = `<div class="fed-empty">표시할 발표 일정이 없습니다.</div>`;
    return;
  }

  document.getElementById("cal-ev-list").innerHTML = listEvs
    .map((ev) => {
      const ti = catTagInfo(ev.category, ev.has_sep);
      const isSel = ev.date === selectedCalDate;
      const dTxt = ev.d_day === 0 ? "오늘" : ev.d_day > 0 ? `D-${ev.d_day}` : `${Math.abs(ev.d_day)}일 전`;
      const urgent = ev.d_day >= 0 && ev.d_day <= 7;
      return `
        <button type="button" class="cal-ev-item${isSel ? " is-selected" : ""}" data-tl-date="${ev.date}">
          <div class="cal-ev-top">
            <span class="cal-ev-left">
              <span class="cal-mini-tag ${ti.cls}">${esc(ti.short)}</span>
              <span class="cal-kst">${esc(ev.kst_label)}</span>
            </span>
            <span class="cal-dday${urgent ? " is-urgent" : ""}">${esc(dTxt)}</span>
          </div>
          <div class="cal-ev-title">${esc(ev.title_ko)}</div>
          <div class="cal-ev-sub">${esc(ev.note)}${ev.prev_reading ? ` · ${esc(ev.prev_reading)}` : ""}</div>
        </button>
      `;
    })
    .join("");
}

function renderInflationPanel(data) {
  const m = data.macro || {};
  const rr = m.real_policy_rate;
  const rrEl = document.getElementById("real-rate-pill");
  if (rrEl) {
    rrEl.innerHTML =
      rr != null
        ? `실질 기준금리 <strong>${rr >= 0 ? "+" : ""}${rr.toFixed(2)}%p</strong>`
        : "실질 기준금리 <strong>-</strong>";
  }

  const defs = [
    { label: "소비자물가 CPI", obj: m.cpi },
    { label: "근원 CPI", obj: m.core_cpi },
    { label: "생산자물가 PPI", obj: m.ppi },
    { label: "연준 물가 PCE", obj: m.core_pce }
  ];
  document.getElementById("inf-kpis").innerHTML = defs
    .map(({ label, obj }) => {
      if (!obj || obj.latest_yoy == null) {
        return `<div class="kpi-box"><div class="kpi-name">${esc(label)}</div><div class="kpi-val">-</div></div>`;
      }
      const diff = obj.prev_yoy != null ? obj.latest_yoy - obj.prev_yoy : null;
      const hot = obj.latest_yoy >= 3.0;
      const cls = hot ? "tone-hot" : obj.latest_yoy <= 2.3 ? "tone-cool" : "tone-flat";
      const diffTxt = diff === null ? "" : `전달보다 ${diff > 0 ? "+" : ""}${diff.toFixed(2)}%p`;
      const momTxt = obj.latest_mom != null ? `월간 ${fmtSignedPct(obj.latest_mom, "%")}` : "";
      return `
        <div class="kpi-box">
          <div class="kpi-name">${esc(label)}</div>
          <div class="kpi-val ${cls}">${obj.latest_yoy.toFixed(2)}%</div>
          <div class="kpi-delta">${esc(diffTxt)}</div>
          <div class="kpi-delta">${esc(momTxt)} · ${(obj.latest_date || "").slice(0, 7)}</div>
        </div>
      `;
    })
    .join("");

  const breakdown = (m.cpi_breakdown || []).filter((b) => b.latest_yoy != null);
  const topItem = breakdown.reduce((best, cur) => (!best || cur.latest_yoy > best.latest_yoy ? cur : best), null);
  document.getElementById("cpi-culprit-summary").textContent = topItem
    ? `가장 큰 상승 요인 · ${topItem.label.split(" (")[0]} ${topItem.latest_yoy > 0 ? "+" : ""}${topItem.latest_yoy.toFixed(2)}%`
    : "";
  document.getElementById("cpi-culprit-grid").innerHTML = breakdown
    .map((b) => {
      const isTop = topItem && b.key === topItem.key;
      return `
        <div class="cpi-culprit-item${isTop ? " is-top" : ""}">
          <div class="cpi-culprit-top">
            <span class="cpi-culprit-name">${esc(b.label.split(" (")[0])}</span>
            <span class="cpi-culprit-val">${b.latest_yoy > 0 ? "+" : ""}${b.latest_yoy.toFixed(2)}%</span>
          </div>
          <div class="cpi-culprit-note">${esc(b.note)}</div>
        </div>
      `;
    })
    .join("");
}

function renderEmploymentKpis(data) {
  const m = data.macro || {};
  const un = m.unrate || {};
  const nfp = m.nfp || {};
  const icsa = m.icsa || {};

  const uDiff = un.latest != null && un.prev != null ? Number((un.latest - un.prev).toFixed(1)) : null;
  const uTxt = uDiff === null ? "" : uDiff === 0 ? "전달과 동일" : `전달보다 ${uDiff > 0 ? "+" : ""}${uDiff.toFixed(1)}%p`;
  const icsaMan = icsa.latest != null ? `${(icsa.latest / 10000).toFixed(1)}만건` : "-";
  const icsa4wMan = icsa.avg_4w != null ? `${(icsa.avg_4w / 10000).toFixed(1)}만건` : "-";

  document.getElementById("emp-kpis").innerHTML = `
    <div class="kpi-box">
      <div class="kpi-name">미국 실업률</div>
      <div class="kpi-val">${un.latest != null ? `${un.latest.toFixed(1)}%` : "-"}</div>
      <div class="kpi-delta">${esc(uTxt)}${un.latest_date ? ` · ${esc(un.latest_date.slice(0, 7))}` : ""}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-name">월간 신규 일자리</div>
      <div class="kpi-val ${nfp.latest_k != null && nfp.latest_k < 50 ? "tone-hot" : "tone-cool"}">${esc(fmtJobsK(nfp.latest_k))}</div>
      <div class="kpi-delta">최근 3개월 평균 ${esc(fmtJobsK(nfp.avg_3m_k))}</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-name">주간 실업수당 청구</div>
      <div class="kpi-val">${esc(icsaMan)}</div>
      <div class="kpi-delta">4주 평균 ${esc(icsa4wMan)}${icsa.latest_date ? ` · ${esc(icsa.latest_date.slice(5))}` : ""}</div>
    </div>
  `;
}

function renderCharts(data) {
  if (!window.echarts) return;
  const p = getThemeColors();
  const m = data.macro || {};
  const compact = window.innerWidth <= 640;

  const infEl = document.getElementById("chart-inflation");
  if (infEl && m.cpi && Array.isArray(m.cpi.yoy_series) && m.cpi.yoy_series.length) {
    attachMobileScrollGuard(infEl, "macroInf");
    attachCtrlWheelZoomGuard(infEl);
    if (infChart) infChart.dispose();
    infChart = window.echarts.init(infEl, null, { renderer: "canvas", useDirtyRect: false });
    const dates = m.cpi.yoy_series.map((x) => x.date.slice(0, 7));
    const mapByDate = (arr) => {
      const mp = new Map((arr || []).map((x) => [x.date.slice(0, 7), x.value]));
      return dates.map((d) => (mp.has(d) ? mp.get(d) : null));
    };
    infChart.setOption({
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono },
        valueFormatter: (v) => (v == null ? "-" : `${Number(v).toFixed(2)}%`)
      },
      legend: {
        type: "scroll",
        top: 0,
        left: "center",
        textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 11.5 }
      },
      grid: { left: compact ? 38 : 44, right: 16, top: 36, bottom: 24 },
      dataZoom: [buildCtrlWheelInsideZoom()],
      xAxis: {
        type: "category",
        data: dates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true }
      },
      yAxis: {
        type: "value",
        axisLabel: { color: p.textMuted, fontSize: 10, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
      },
      series: [
        {
          name: "소비자물가 CPI",
          type: "line",
          showSymbol: false,
          smooth: 0.15,
          data: mapByDate(m.cpi.yoy_series),
          lineStyle: { color: p.c1, width: 1.8 },
          itemStyle: { color: p.c1 },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: p.accent, type: "dashed", width: 1.2 },
            label: {
              formatter: "연준 목표 2.0%",
              position: "insideEndTop",
              color: p.accent,
              fontSize: 10,
              fontFamily: p.mono
            },
            data: [{ yAxis: 2.0 }]
          }
        },
        {
          name: "근원 CPI",
          type: "line",
          showSymbol: false,
          smooth: 0.15,
          data: mapByDate(m.core_cpi && m.core_cpi.yoy_series),
          lineStyle: { color: p.c2, width: 1.5 },
          itemStyle: { color: p.c2 }
        },
        {
          name: "생산자물가 PPI",
          type: "line",
          showSymbol: false,
          smooth: 0.15,
          data: mapByDate(m.ppi && m.ppi.yoy_series),
          lineStyle: { color: p.c3, width: 1.35, type: [4, 3] },
          itemStyle: { color: p.c3 }
        },
        {
          name: "연준 물가 PCE",
          type: "line",
          showSymbol: false,
          smooth: 0.15,
          data: mapByDate(m.core_pce && m.core_pce.yoy_series),
          lineStyle: { color: p.c4, width: 1.8 },
          itemStyle: { color: p.c4 }
        }
      ]
    });
  }

  const empEl = document.getElementById("chart-employment");
  if (empEl && m.nfp && Array.isArray(m.nfp.series) && m.nfp.series.length) {
    attachMobileScrollGuard(empEl, "macroEmp");
    attachCtrlWheelZoomGuard(empEl);
    if (empChart) empChart.dispose();
    empChart = window.echarts.init(empEl, null, { renderer: "canvas", useDirtyRect: false });
    const empDates = m.nfp.series.map((x) => x.date.slice(0, 7));
    const unMap = new Map(((m.unrate && m.unrate.series) || []).map((x) => [x.date.slice(0, 7), x.value]));
    empChart.setOption({
      animation: false,
      backgroundColor: p.surface,
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: p.surface,
        borderColor: p.border,
        borderWidth: 1,
        textStyle: { color: p.text, fontSize: compact ? 11 : 12, fontFamily: p.mono }
      },
      legend: {
        top: 0,
        left: "center",
        textStyle: { color: p.textMuted, fontSize: compact ? 10.5 : 11.5 }
      },
      grid: { left: compact ? 42 : 48, right: compact ? 38 : 44, top: 36, bottom: 24 },
      dataZoom: [buildCtrlWheelInsideZoom()],
      xAxis: {
        type: "category",
        data: empDates,
        axisLine: { lineStyle: { color: p.grid } },
        axisLabel: { color: p.textMuted, fontSize: 10, hideOverlap: true }
      },
      yAxis: [
        {
          type: "value",
          name: "천명",
          nameTextStyle: { color: p.textMuted, fontSize: 10 },
          axisLabel: { color: p.textMuted, fontSize: 10 },
          splitLine: { lineStyle: { color: p.grid, type: "dashed" } }
        },
        {
          type: "value",
          name: "실업률%",
          min: 3.0,
          max: 5.5,
          nameTextStyle: { color: p.c1, fontSize: 10 },
          axisLabel: { color: p.c1, fontSize: 10, formatter: "{value}%" },
          splitLine: { show: false }
        }
      ],
      series: [
        {
          name: "월간 신규 일자리 (천명)",
          type: "bar",
          yAxisIndex: 0,
          barMaxWidth: 14,
          data: m.nfp.series.map((x) => ({
            value: x.value,
            itemStyle: {
              color: x.value >= 0 ? p.c4 : p.c1,
              opacity: 0.72,
              borderRadius: x.value >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2]
            }
          }))
        },
        {
          name: "실업률 (%)",
          type: "line",
          yAxisIndex: 1,
          showSymbol: false,
          smooth: 0.15,
          data: empDates.map((d) => (unMap.has(d) ? unMap.get(d) : null)),
          lineStyle: { color: p.c1, width: 2 },
          itemStyle: { color: p.c1 }
        }
      ]
    });
  }
}

function renderStanceBar(data) {
  const board = data.fed_board || [];
  const feed = data.fed_feed || [];
  const counts = {};
  feed.forEach((it) => {
    counts[it.speaker_en] = (counts[it.speaker_en] || 0) + 1;
  });
  document.getElementById("stance-chips").innerHTML =
    `<button type="button" class="stance-chip" data-speaker-pick="" aria-pressed="${selectedSpeaker === null}">전체 위원</button>` +
    board
      .map((m) => {
        const cnt = counts[m.key] || 0;
        const active = selectedSpeaker === m.key;
        return `
          <button type="button" class="stance-chip" data-speaker-pick="${esc(m.key)}" aria-pressed="${active}" title="${esc(m.role)} · ${esc(m.stance_ko)}">
            <span class="stance-dot ${esc(m.stance)}" aria-hidden="true"></span>
            <span>${esc(m.ko)}</span>
            ${cnt > 0 ? `<span style="opacity:0.72;font-family:var(--font-mono);font-size:10.5px">${cnt}</span>` : ""}
          </button>
        `;
      })
      .join("");
}

function toneMeta(tone) {
  if (tone === "hawkish") return { label: "금리 경계 (매파)", cls: "tone-hawkish" };
  if (tone === "dovish") return { label: "완화 우호 (비둘기파)", cls: "tone-dovish" };
  return { label: "중립·일반", cls: "" };
}

function renderFedList(data) {
  const all = data.fed_feed || [];
  const policyCnt = all.filter((x) => x.is_policy_relevant).length;
  const polBtn = document.querySelector('[data-fed-filter="policy"]');
  const allBtn = document.querySelector('[data-fed-filter="all"]');
  if (polBtn) polBtn.textContent = `금리·물가 핵심만 (${policyCnt})`;
  if (allBtn) allBtn.textContent = `전체 보기 (${all.length})`;

  const filtered = all.filter((item) => {
    if (selectedSpeaker) return item.speaker_en === selectedSpeaker;
    if (fedFilter === "policy") return item.is_policy_relevant;
    if (fedFilter === "fomc") return item.kind === "fomc";
    if (fedFilter === "speech") return item.kind === "speech";
    return true;
  });

  if (!filtered.length) {
    document.getElementById("fed-list").innerHTML =
      `<div class="fed-empty">최근 연준 공식 피드에 조건에 맞는 새 발표가 없습니다. '전체 보기'를 눌러 확인하세요.</div>`;
    return;
  }

  document.getElementById("fed-list").innerHTML = filtered
    .map((it) => {
      const tm = toneMeta(it.tone);
      const kindBadge =
        it.kind === "fomc"
          ? '<span class="fed-pill is-official">FOMC 공식</span>'
          : `<span class="fed-pill">${esc(it.stance_ko)}</span>`;
      const diffHtml =
        Array.isArray(it.diff_from_prev) && it.diff_from_prev.length
          ? `
            <div class="fed-diff-box">
              <div class="fed-diff-title">지난 FOMC 회의 대비 달라진 점</div>
              <ul>${it.diff_from_prev.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>
            </div>
          `
          : "";
      return `
        <article class="fed-item${it.is_policy_relevant ? " is-policy" : ""}">
          <div class="fed-item-head">
            <span class="fed-speaker">
              <span>${esc(it.speaker_ko)}</span>
              <span class="fed-role">${esc(it.role_ko)}</span>
            </span>
            <span class="fed-date">${esc(it.published_at)}</span>
          </div>
          <div class="fed-badges">
            ${kindBadge}
            <span class="fed-pill ${tm.cls}">${esc(tm.label)}</span>
          </div>
          <h3 class="fed-title">${esc(it.title_ko)}</h3>
          <p class="fed-summary">${esc(it.summary_ko)}</p>
          ${diffHtml}
          <div class="fed-impact-grid">
            <div class="fed-impact-row is-pos">
              <span class="fed-impact-tag">증시 긍정</span>
              <span>${esc(it.stock_positive_ko || "단기 증시 호재로 볼 만한 새 내용은 없습니다.")}</span>
            </div>
            <div class="fed-impact-row is-neg">
              <span class="fed-impact-tag">증시 부담</span>
              <span>${esc(it.stock_negative_ko || "단기 증시 악재로 볼 만한 새 내용은 없습니다.")}</span>
            </div>
          </div>
          <div class="fed-foot">
            <a class="fed-origin-link" href="${esc(it.url)}" target="_blank" rel="noopener noreferrer">연준 원문 ↗</a>
          </div>
        </article>
      `;
    })
    .join("");
}

function bindGuideToggle(btnId, boxId) {
  const btn = document.getElementById(btnId);
  const box = document.getElementById(boxId);
  if (!btn || !box) return;
  btn.addEventListener("click", () => {
    const open = box.classList.toggle("hidden") === false;
    btn.setAttribute("aria-expanded", String(open));
  });
}

async function init() {
  const brandReload = document.getElementById("brand-reload-link");
  if (brandReload) {
    brandReload.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      window.location.reload();
    });
  }

  bindGuideToggle("toggle-inf-guide", "inf-guide");
  bindGuideToggle("toggle-emp-guide", "emp-guide");
  bindGuideToggle("toggle-fed-guide", "fed-guide");

  document.querySelectorAll("[data-cal-region]").forEach((btn) => {
    btn.addEventListener("click", () => {
      calRegion = btn.dataset.calRegion;
      selectedCalDate = null;
      document.querySelectorAll("[data-cal-region]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.calRegion === calRegion));
      });
      renderCalendarSection();
    });
  });

  document.getElementById("cal-prev-btn").addEventListener("click", () => {
    viewMonth--;
    if (viewMonth < 1) { viewMonth = 12; viewYear--; }
    renderCalendarSection();
  });
  document.getElementById("cal-next-btn").addEventListener("click", () => {
    viewMonth++;
    if (viewMonth > 12) { viewMonth = 1; viewYear++; }
    renderCalendarSection();
  });
  document.getElementById("cal-today-btn").addEventListener("click", () => {
    if (!dataCache) return;
    const [y, m] = dataCache.as_of.split("-").map(Number);
    viewYear = y;
    viewMonth = m;
    selectedCalDate = null;
    renderCalendarSection();
  });
  document.getElementById("cal-clear-sel").addEventListener("click", () => {
    selectedCalDate = null;
    renderCalendarSection();
  });

  document.getElementById("cal-weeks").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cal-pick]");
    if (!btn) return;
    const iso = btn.dataset.calPick;
    selectedCalDate = selectedCalDate === iso ? null : iso;
    renderCalendarSection();
  });

  document.getElementById("cal-ev-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tl-date]");
    if (!btn) return;
    const iso = btn.dataset.tlDate;
    const [y, m] = iso.split("-").map(Number);
    viewYear = y;
    viewMonth = m;
    selectedCalDate = iso;
    renderCalendarSection();
  });

  document.querySelectorAll("[data-fed-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedSpeaker = null;
      fedFilter = btn.dataset.fedFilter;
      document.querySelectorAll("[data-fed-filter]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.fedFilter === fedFilter));
      });
      if (dataCache) {
        renderStanceBar(dataCache);
        renderFedList(dataCache);
      }
    });
  });

  document.getElementById("stance-chips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-speaker-pick]");
    if (!chip) return;
    const val = chip.dataset.speakerPick || null;
    selectedSpeaker = selectedSpeaker === val ? null : val;
    if (dataCache) {
      renderStanceBar(dataCache);
      renderFedList(dataCache);
    }
  });

  const themeBtn = document.getElementById("macro-theme-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("valuetemp_theme_pref", next); } catch (_e) {}
      if (dataCache) renderCharts(dataCache);
    });
  }

  window.addEventListener("resize", () => {
    if (infChart) infChart.resize();
    if (empChart) empChart.resize();
  });

  try {
    const resp = await fetch("/api/macro-fed");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    dataCache = await resp.json();
    const [y, m] = (dataCache.as_of || new Date().toISOString().slice(0, 10)).split("-").map(Number);
    viewYear = y;
    viewMonth = m;
    renderRegime(dataCache);
    renderCalendarSection();
    renderInflationPanel(dataCache);
    renderEmploymentKpis(dataCache);
    renderStanceBar(dataCache);
    renderFedList(dataCache);
    renderCharts(dataCache);
  } catch (err) {
    document.getElementById("regime-summary").textContent = `데이터를 불러오지 못했습니다 (${err.message}).`;
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
