"""Macro economic releases (FRED), Fed speeches/FOMC RSS, official release calendar, and Gemini batch summarizer."""

from __future__ import annotations

import json
import os
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from html import unescape

from curl_cffi import requests as cffi_req

from ..config import GEMINI_MODEL

ECON_FRED_SPECS: tuple[tuple[str, str], ...] = (
    ("CPIAUCSL", "2019-01-01"),
    ("CPILFESL", "2019-01-01"),
    ("PPIFIS", "2019-01-01"),
    ("PCEPILFE", "2019-01-01"),
    ("UNRATE", "2019-01-01"),
    ("PAYEMS", "2019-01-01"),
    ("ICSA", "2023-01-01"),
    ("CUSR0000SAH1", "2023-01-01"),
    ("CPIENGSL", "2023-01-01"),
    ("CUSR0000SASLE", "2023-01-01"),
)

FED_BOARD_MEMBERS: tuple[dict, ...] = (
    {"key": "Warsh", "ko": "케빈 워시", "role": "연준 의장", "stance": "hawk", "stance_ko": "금리 경계"},
    {"key": "Bowman", "ko": "미셸 보우만", "role": "금융감독 부의장", "stance": "hawk", "stance_ko": "금리 경계"},
    {"key": "Waller", "ko": "크리스토퍼 월러", "role": "연준 이사", "stance": "hawk", "stance_ko": "금리 경계"},
    {"key": "Jefferson", "ko": "필립 제퍼슨", "role": "연준 부의장", "stance": "neutral", "stance_ko": "중립"},
    {"key": "Powell", "ko": "제롬 파월", "role": "연준 이사 · 전 의장", "stance": "neutral", "stance_ko": "중립"},
    {"key": "Barr", "ko": "마이클 바", "role": "연준 이사", "stance": "neutral", "stance_ko": "중립"},
    {"key": "Cook", "ko": "리사 쿡", "role": "연준 이사", "stance": "dove", "stance_ko": "완화 우호"},
)

SPEAKER_META: dict[str, dict] = {
    **{m["key"]: m for m in FED_BOARD_MEMBERS},
    "Miran": {"key": "Miran", "ko": "스티븐 미란", "role": "전 연준 이사", "stance": "dove", "stance_ko": "완화 우호"},
    "Kugler": {"key": "Kugler", "ko": "아드리아나 쿠글러", "role": "전 연준 이사", "stance": "dove", "stance_ko": "완화 우호"},
    "FOMC": {"key": "FOMC", "ko": "FOMC 위원회", "role": "공식 통화정책 발표", "stance": "official", "stance_ko": "공식 발표"},
}

FED_SPEECHES_RSS = "https://www.federalreserve.gov/feeds/speeches.xml"
FED_PRESS_RSS = "https://www.federalreserve.gov/feeds/press_monetary.xml"
FOMC_CALENDAR_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm"
BEA_SCHEDULE_URL = "https://www.bea.gov/news/schedule"
BLS_CPI_URL = "https://www.bls.gov/schedule/news_release/cpi.htm"
BLS_PPI_URL = "https://www.bls.gov/schedule/news_release/ppi.htm"
BLS_NFP_URL = "https://www.bls.gov/schedule/news_release/empsit.htm"

_MONTHS = {
    "January": 1, "February": 2, "March": 3, "April": 4,
    "May": 5, "June": 6, "July": 7, "August": 8,
    "September": 9, "October": 10, "November": 11, "December": 12,
}
_WEEKDAYS_KO = ("월", "화", "수", "목", "금", "토", "일")


def is_us_dst(dt_obj: date) -> bool:
    """Return True if dt_obj falls inside US Daylight Saving Time (2nd Sun Mar -> 1st Sun Nov)."""
    y = dt_obj.year
    mar1 = date(y, 3, 1)
    dst_start = mar1 + timedelta(days=(6 - mar1.weekday()) % 7 + 7)
    nov1 = date(y, 11, 1)
    dst_end = nov1 + timedelta(days=(6 - nov1.weekday()) % 7)
    return dst_start <= dt_obj < dst_end


def format_kst_release(category: str, us_date_iso: str) -> tuple[str, str]:
    """Convert an official US/KR release date into KST calendar date and display label."""
    dt_obj = date.fromisoformat(us_date_iso)
    dst = is_us_dst(dt_obj)
    if category == "FOMC":
        kst_d = dt_obj + timedelta(days=1)
        tm = "새벽 03:00" if dst else "새벽 04:00"
        return kst_d.isoformat(), f"{kst_d.month}/{kst_d.day}({_WEEKDAYS_KO[kst_d.weekday()]}) {tm} KST"
    if category == "BOK":
        return dt_obj.isoformat(), f"{dt_obj.month}/{dt_obj.day}({_WEEKDAYS_KO[dt_obj.weekday()]}) 오전 10:00 KST"
    tm = "밤 21:30" if dst else "밤 22:30"
    return dt_obj.isoformat(), f"{dt_obj.month}/{dt_obj.day}({_WEEKDAYS_KO[dt_obj.weekday()]}) {tm} KST"


def _fetch_one_econ_fred(spec: tuple[str, str]) -> list[tuple[str, str, float, str]]:
    sid, cosd = spec
    url = f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={sid}&cosd={cosd}"
    r = cffi_req.get(url, impersonate="chrome", timeout=20)
    r.raise_for_status()
    rows: list[tuple[str, str, float, str]] = []
    for line in r.text.strip().splitlines()[1:]:
        parts = line.split(",")
        if len(parts) < 2:
            continue
        dt_s, val_s = parts[0].strip(), parts[1].strip()
        if not dt_s or not val_s or val_s == ".":
            continue
        try:
            rows.append((sid, dt_s, round(float(val_s), 4), f"fred:{sid}"))
        except ValueError:
            continue
    return rows


def fetch_econ_fred_series() -> tuple[list[tuple[str, str, float, str]], list[str]]:
    """Fetch all 10 monthly/weekly FRED economic release series in parallel."""
    rows: list[tuple[str, str, float, str]] = []
    errs: list[str] = []

    def _safe(spec: tuple[str, str]):
        try:
            return spec[0], _fetch_one_econ_fred(spec), None
        except Exception as exc:
            return spec[0], [], f"econ_fred:{spec[0]}:{exc}"

    with ThreadPoolExecutor(max_workers=5) as ex:
        for _sid, r_list, err in ex.map(_safe, ECON_FRED_SPECS):
            if err:
                errs.append(err)
            else:
                rows.extend(r_list)
    return rows, errs


def extract_fed_article_text(url: str) -> str:
    """Fetch official federalreserve.gov page and extract only the #article body paragraphs."""
    try:
        r = cffi_req.get(url, impersonate="chrome", timeout=15)
        if r.status_code != 200:
            return ""
        html = r.text
        idx = html.find('id="article"')
        chunk = html[idx : idx + 20000] if idx >= 0 else html
        paras = re.findall(r"<p[^>]*>(.*?)</p>", chunk, flags=re.S | re.I)
        clean: list[str] = []
        for p in paras:
            t = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", unescape(p))).strip()
            if len(t) > 40 and not t.startswith("For release at") and not t.startswith("Share"):
                clean.append(t)
            if len(" ".join(clean)) > 2400:
                break
        return " ".join(clean)[:2600]
    except Exception:
        return ""


def _parse_fed_rss(url: str, kind: str, limit: int = 10) -> list[dict]:
    r = cffi_req.get(url, impersonate="chrome", timeout=15)
    r.raise_for_status()
    root = ET.fromstring(r.text)
    out: list[dict] = []
    for it in root.findall(".//item")[:limit]:
        title = (it.findtext("title") or "").strip()
        link = (it.findtext("link") or "").strip()
        guid = (it.findtext("guid") or link or f"{kind}:{title}").strip()
        desc = re.sub(r"<[^>]+>", " ", unescape(it.findtext("description") or "")).strip()
        pub_raw = (it.findtext("pubDate") or "").strip()
        try:
            pub_iso = parsedate_to_datetime(pub_raw).strftime("%Y-%m-%d")
        except Exception:
            pub_iso = date.today().isoformat()

        speaker_key = "FOMC"
        if kind == "speech" and "," in title:
            speaker_key = title.split(",")[0].strip().split()[-1]
        meta = SPEAKER_META.get(
            speaker_key,
            {"key": speaker_key, "ko": speaker_key, "role": "연준 인사", "stance": "neutral", "stance_ko": "중립"},
        )
        out.append(
            {
                "guid": guid,
                "kind": kind,
                "published_at": pub_iso,
                "speaker_en": speaker_key,
                "speaker_ko": meta["ko"],
                "role_ko": meta["role"],
                "stance": meta["stance"],
                "stance_ko": meta["stance_ko"],
                "title_en": title,
                "desc_en": desc[:450],
                "url": link,
            }
        )
    return out


def fetch_fed_rss_items(limit_each: int = 14) -> tuple[list[dict], list[str]]:
    """Fetch official Federal Reserve speeches & monetary policy press release RSS items."""
    items: list[dict] = []
    errs: list[str] = []
    for kind, url in (("fomc", FED_PRESS_RSS), ("speech", FED_SPEECHES_RSS)):
        try:
            items.extend(_parse_fed_rss(url, kind, limit=limit_each))
        except Exception as exc:
            errs.append(f"fed_rss:{kind}:{exc}")
    items.sort(key=lambda x: x["published_at"], reverse=True)
    return items, errs


def _rule_based_fallback(item: dict, article_text: str) -> dict:
    """Zero-dependency fallback when GEMINI_API_KEY is unset or Gemini API fails."""
    low = (item["title_en"] + " " + article_text).lower()
    hawk_hits = sum(low.count(w) for w in ("raise the target", "inflation remains elevated", "tighten", "higher for longer", "restrictive"))
    dove_hits = sum(low.count(w) for w in ("lower the target", "rate cut", "easing", "labor market cooling", "downside risks to employment"))
    policy_hits = sum(low.count(w) for w in ("federal funds", "inflation", "fomc", "monetary policy", "employment", "interest rate"))
    is_policy = item["kind"] == "fomc" or policy_hits >= 2
    if hawk_hits > dove_hits and hawk_hits >= 1:
        tone = "hawkish"
        pos = "미국 경제와 고용이 버티고 있다는 신호는 기업 실적 방어에 도움이 됩니다."
        neg = "물가 경계와 긴축 기조가 이어지면 성장주와 채권에 단기 부담이 될 수 있습니다."
    elif dove_hits > hawk_hits and dove_hits >= 1:
        tone = "dovish"
        pos = "금리 완화 여지가 커지면 증시 밸류에이션과 성장주에 우호적입니다."
        neg = "경기 둔화 우려가 동반된 완화라면 기업 이익 추정치가 낮아질 수 있습니다."
    else:
        tone = "neutral"
        pos = "단기 증시 호재로 볼 만한 새 내용은 없습니다."
        neg = "단기 증시 악재로 볼 만한 새 내용은 없습니다."
    return {
        "title_ko": item["title_en"],
        "summary_ko": (item["desc_en"] or item["title_en"])[:220],
        "stock_positive_ko": pos,
        "stock_negative_ko": neg,
        "tone": tone,
        "is_policy_relevant": is_policy,
        "model_used": "rule-fallback",
    }


def _call_gemini_json(prompt: str, api_key: str, model: str | None = None) -> list | dict:
    mdl = (model or GEMINI_MODEL).removeprefix("models/")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{mdl}:generateContent?key={api_key}"
    r = cffi_req.post(
        url,
        json={
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.15},
        },
        timeout=55,
    )
    r.raise_for_status()
    text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
    return json.loads(text)


def enrich_fed_items(
    new_items: list[dict],
    all_rss_items: list[dict] | None = None,
    api_key: str | None = None,
) -> list[dict]:
    """Fetch article texts for new Fed items and summarize once via gemini-4-hydrogen (with rule fallback)."""
    if not new_items:
        return []
    key = (api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")).strip()
    mdl = GEMINI_MODEL.removeprefix("models/")

    with ThreadPoolExecutor(max_workers=5) as ex:
        excerpts = list(ex.map(lambda it: extract_fed_article_text(it["url"]), new_items))

    enriched_map: dict[int, dict] = {}
    if key:
        # Process in chunks of 6 to keep JSON output reliable
        for start in range(0, len(new_items), 6):
            batch_items = new_items[start : start + 6]
            batch_ex = excerpts[start : start + 6]
            prompt_payload = [
                {
                    "id": start + i,
                    "kind": it["kind"],
                    "date": it["published_at"],
                    "speaker": f"{it['speaker_ko']} ({it['role_ko']})",
                    "title": it["title_en"],
                    "article_text": ex_txt or it["desc_en"],
                }
                for i, (it, ex_txt) in enumerate(zip(batch_items, batch_ex))
            ]
            prompt = (
                "아래 연준 공식 발표와 연설의 실제 원문(article_text)만 근거로 개인 주식 투자자를 위한 한국어 브리핑을 작성하세요.\n"
                "작성 규칙:\n"
                "1. 자연스럽고 담백한 한국어 '합니다'체로 쓰세요. 번역투, 대시(—), 콜론(:), 과장 표현을 쓰지 마세요.\n"
                "2. 원문에 없는 수치나 전망은 절대 지어내지 마세요.\n"
                "3. title_ko는 핵심이 바로 보이는 간결한 한국어 제목입니다.\n"
                "4. summary_ko는 실제 발언·결정의 핵심 요약 1~2문장입니다.\n"
                "5. stock_positive_ko는 증시 입장에서 긍정적인 점 1문장입니다. 통화정책과 무관하거나 새 호재가 없으면 '단기 증시 호재로 볼 만한 새 내용은 없습니다.'로 쓰세요.\n"
                "6. stock_negative_ko는 증시 입장에서 부담·부정적인 점 1문장입니다. 통화정책과 무관하거나 새 악재가 없으면 '단기 증시 악재로 볼 만한 새 내용은 없습니다.'로 쓰세요.\n"
                "7. tone은 'hawkish'(금리 인상·유지 경계), 'dovish'(금리 인하 우호), 'neutral'(중립·감독/일반) 중 하나입니다.\n"
                "8. is_policy_relevant는 금리·물가·경기를 직접 다뤘으면 true, 은행 감독·학생 행사·연락처 안내문이면 false입니다.\n"
                "반드시 JSON 배열만 반환하세요:\n"
                '[{"id":0,"title_ko":"...","summary_ko":"...","stock_positive_ko":"...","stock_negative_ko":"...","tone":"neutral","is_policy_relevant":false}]\n\n'
                + json.dumps(prompt_payload, ensure_ascii=False)
            )
            try:
                parsed = _call_gemini_json(prompt, key, mdl)
                if isinstance(parsed, list):
                    for row in parsed:
                        if isinstance(row, dict) and isinstance(row.get("id"), int):
                            enriched_map[row["id"]] = {**row, "model_used": mdl}
            except Exception:
                pass

    # Optional FOMC statement diff against the previous FOMC statement in RSS
    fomc_diff_by_guid: dict[str, list[str]] = {}
    if key and all_rss_items:
        fomc_stmts = [
            it for it in all_rss_items
            if it["kind"] == "fomc" and "issues fomc statement" in it["title_en"].lower()
        ]
        fomc_stmts.sort(key=lambda x: x["published_at"], reverse=True)
        new_guids = {it["guid"] for it in new_items}
        if len(fomc_stmts) >= 2 and fomc_stmts[0]["guid"] in new_guids:
            try:
                cur_txt = extract_fed_article_text(fomc_stmts[0]["url"])
                prev_txt = extract_fed_article_text(fomc_stmts[1]["url"])
                if cur_txt and prev_txt:
                    diff_prompt = (
                        "아래 직전 FOMC 성명서(previous)와 최신 FOMC 성명서(current) 원문만 비교해서 투자자가 꼭 알아야 할 핵심 변화 2가지를 한국어 평서문으로 뽑아주세요.\n"
                        "규칙:\n"
                        "- 원문에 실제로 바뀐 표현(금리 수준, 경기/고용/물가 진단 문구)만 쓰세요.\n"
                        "- 자연스러운 '합니다'체로 한 문장씩 짧게 쓰세요. 대시(—)와 콜론(:) 연결을 쓰지 마세요.\n"
                        '- JSON 배열만 반환하세요: ["변화 1", "변화 2"]\n\n'
                        + json.dumps(
                            {
                                "previous_date": fomc_stmts[1]["published_at"],
                                "previous": prev_txt,
                                "current_date": fomc_stmts[0]["published_at"],
                                "current": cur_txt,
                            },
                            ensure_ascii=False,
                        )
                    )
                    diff_res = _call_gemini_json(diff_prompt, key, mdl)
                    if isinstance(diff_res, list):
                        clean_diff = [str(x).strip() for x in diff_res if str(x).strip()][:3]
                        if clean_diff:
                            fomc_diff_by_guid[fomc_stmts[0]["guid"]] = clean_diff
            except Exception:
                pass

    out: list[dict] = []
    for idx, (it, ex_txt) in enumerate(zip(new_items, excerpts)):
        s = enriched_map.get(idx) or _rule_based_fallback(it, ex_txt)
        tone = str(s.get("tone") or "neutral").lower()
        if tone not in ("hawkish", "dovish", "neutral"):
            tone = "neutral"
        out.append(
            {
                **it,
                "title_ko": str(s.get("title_ko") or it["title_en"]).strip(),
                "summary_ko": str(s.get("summary_ko") or it["desc_en"] or it["title_en"]).strip(),
                "stock_positive_ko": str(
                    s.get("stock_positive_ko") or "단기 증시 호재로 볼 만한 새 내용은 없습니다."
                ).strip(),
                "stock_negative_ko": str(
                    s.get("stock_negative_ko") or "단기 증시 악재로 볼 만한 새 내용은 없습니다."
                ).strip(),
                "tone": tone,
                "is_policy_relevant": 1 if s.get("is_policy_relevant", it["kind"] == "fomc") else 0,
                "diff_from_prev": fomc_diff_by_guid.get(it["guid"]),
                "model_used": str(s.get("model_used") or "rule-fallback"),
            }
        )
    return out


def fetch_econ_calendar(today: date | None = None) -> tuple[list[dict], list[str]]:
    """Parse upcoming & recent official FOMC, BLS (CPI/PPI/NFP), BEA (PCE), and BOK release dates."""
    ref_today = today or date.today()
    min_date = ref_today - timedelta(days=14)
    max_date = ref_today + timedelta(days=210)
    events: dict[str, dict] = {}
    errs: list[str] = []

    def add_ev(
        cat: str,
        us_date_iso: str,
        title_ko: str,
        note: str,
        source_url: str,
        region: str = "US",
        has_sep: bool = False,
    ) -> None:
        kst_date, kst_label = format_kst_release(cat, us_date_iso)
        kd = date.fromisoformat(kst_date)
        if kd < min_date or kd > max_date:
            return
        key = f"{cat}:{us_date_iso}"
        events[key] = {
            "event_key": key,
            "category": cat,
            "region": region,
            "us_date": us_date_iso,
            "kst_date": kst_date,
            "kst_label": kst_label,
            "title_ko": title_ko,
            "note": note,
            "has_sep": 1 if has_sep else 0,
            "source_url": source_url,
        }

    # 1. FOMC Calendar (current year & next year)
    try:
        fomc_html = cffi_req.get(FOMC_CALENDAR_URL, impersonate="chrome", timeout=15).text
        for yr in (ref_today.year, ref_today.year + 1):
            pat = rf"{yr} FOMC Meetings(.*?)(?:{yr - 1} FOMC Meetings|{yr + 1} FOMC Meetings|$)"
            m_yr = re.search(pat, fomc_html, flags=re.S)
            if not m_yr:
                continue
            for mon_str, day_str in re.findall(
                r'fomc-meeting__month[^>]*><strong>([^<]+)</strong>.*?fomc-meeting__date[^>]*>([^<]+)<',
                m_yr.group(1),
                flags=re.S,
            ):
                mon_first = mon_str.split("/")[0].strip()
                m_num = _MONTHS.get(mon_first)
                nums = re.findall(r"\d+", day_str)
                has_sep = "*" in day_str
                if not (m_num and nums):
                    continue
                d_num = int(nums[-1])
                if "/" in mon_str and len(nums) >= 2 and int(nums[-1]) < int(nums[0]):
                    m_num = _MONTHS.get(mon_str.split("/")[-1].strip(), m_num)
                try:
                    us_d = date(yr, m_num, d_num).isoformat()
                except ValueError:
                    continue
                add_ev(
                    "FOMC",
                    us_d,
                    "FOMC 기준금리 결정" + (" (점도표 포함)" if has_sep else ""),
                    "미국 기준금리 결정과 케빈 워시 의장 기자회견",
                    FOMC_CALENDAR_URL,
                    "US",
                    has_sep,
                )
    except Exception as exc:
        errs.append(f"calendar:fomc:{exc}")

    # 2. BLS CPI / PPI / NFP schedules
    bls_specs = (
        ("CPI", BLS_CPI_URL, "미국 소비자물가 CPI", "장바구니 물가 상승률 발표"),
        ("PPI", BLS_PPI_URL, "미국 생산자물가 PPI", "기업 출고가 도매 물가 발표"),
        ("NFP", BLS_NFP_URL, "미국 고용보고서", "실업률과 월간 신규 일자리 발표"),
    )
    for cat, url, lbl, note in bls_specs:
        try:
            h = cffi_req.get(url, impersonate="chrome", timeout=15).text
            for m in re.finditer(
                r"<td>([A-Z][a-z]+\s+\d{4})</td>\s*<td>([A-Z][a-z]{2}\.\s+\d{1,2},\s+\d{4})</td>",
                h,
            ):
                ref_m, rel_str = m.group(1), m.group(2)
                try:
                    dt = datetime.strptime(rel_str.replace(".", ""), "%b %d, %Y").date()
                except ValueError:
                    continue
                add_ev(cat, dt.isoformat(), f"{lbl} ({ref_m})", note, url, "US", False)
        except Exception as exc:
            errs.append(f"calendar:{cat.lower()}:{exc}")

    # 3. BEA PCE (Personal Income and Outlays) schedule
    try:
        for url in (BEA_SCHEDULE_URL, f"{BEA_SCHEDULE_URL}/full"):
            try:
                bea_html = cffi_req.get(url, impersonate="chrome", timeout=15).text
            except Exception:
                continue
            for row in re.findall(r"<tr[^>]*>(.*?)</tr>", bea_html, flags=re.S | re.I):
                if "Personal Income and Outlays" not in row:
                    continue
                dm = re.search(r'class="release-date">\s*([A-Z][a-z]+\s+\d{1,2}(?:,\s*\d{4})?)\s*<', row)
                rm = re.search(r"Personal Income and Outlays,\s*([A-Z][a-z]+\s+(\d{4}))", row)
                if not dm:
                    continue
                raw_d = dm.group(1).strip()
                ref_lbl = rm.group(1) if rm else ""
                ref_yr = int(rm.group(2)) if rm else ref_today.year
                if "," not in raw_d:
                    rel_yr = ref_yr + 1 if raw_d.startswith("January") and ref_lbl.startswith("December") else ref_yr
                    raw_d = f"{raw_d}, {rel_yr}"
                try:
                    dt = datetime.strptime(raw_d, "%B %d, %Y").date()
                except ValueError:
                    continue
                add_ev(
                    "PCE",
                    dt.isoformat(),
                    f"연준 물가 PCE ({ref_lbl})".strip(),
                    "연준이 금리 결정에 가장 중시하는 근원 PCE 물가",
                    url,
                    "US",
                    False,
                )
    except Exception as exc:
        errs.append(f"calendar:pce:{exc}")

    # 4. Bank of Korea MPC scheduled meetings (standard BOK annual schedule dates)
    bok_known = (
        ("2027-01-14", "한국은행 금통위 기준금리 결정"),
        ("2027-02-25", "한국은행 금통위 기준금리 결정"),
        ("2027-04-15", "한국은행 금통위 기준금리 결정"),
        ("2027-05-27", "한국은행 금통위 기준금리 결정"),
        ("2027-07-15", "한국은행 금통위 기준금리 결정"),
    )
    for b_dt, b_title in bok_known:
        add_ev(
            "BOK",
            b_dt,
            b_title,
            "한국 기준금리 결정과 원/달러 환율 영향",
            "https://www.bok.or.kr/portal/singl/baseRate/list.do?dataSeCd=01&menuNo=200643",
            "KR",
            False,
        )

    return sorted(events.values(), key=lambda x: (x["kst_date"], x["category"])), errs
