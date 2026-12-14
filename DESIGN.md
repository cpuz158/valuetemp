# ValueTemp Design System — Kyoto Cedar & Sumi

## Direction
- **Theme ID**: `kyoto-cedar` (user-selected from 10-theme studio).
- **Surface Mode**: Operate (calm long-term valuation, sentiment, and macro workbench).
- **Modes**: `자동` (default — resolves Light/Dark automatically from local seasonal sunrise/sunset schedule without location permissions, re-checked every 5 minutes and on tab focus, plus pre-paint `<head>` script to prevent dark flash), plus manual `Light` and `Dark` overrides persisted in `localStorage`.

## Typography
- **Display / Headings**: `'Spectral', 'Noto Serif KR', Georgia, serif`
- **Body / Controls**: `'Work Sans', 'Noto Sans KR', system-ui, sans-serif`
- **Numeric / Tabular Data**: `'Fira Code', ui-monospace, monospace` with `font-variant-numeric: tabular-nums`

## Color Tokens

| Role | Light (`[data-theme="light"]`) | Dark (`[data-theme="dark"]`) | Usage |
| :--- | :--- | :--- | :--- |
| `--bg` | `#F2EFE7` | `#151816` | Page ground |
| `--surface` | `#FCFBF7` | `#1D221F` | Primary panels, cards, tooltips |
| `--surface-alt` | `#E9E3D7` | `#262D28` | Segmented controls, tracks, yield-gap strip |
| `--border` | `#D6CEC0` | `#343E37` | 1px structural dividers |
| `--border-strong` | `#2A6049` | `#6DC19B` | 1px emphasis borders on masthead, watch editor, and popovers |
| `--text` | `#1E2420` | `#ECE7DC` | Primary copy and headings |
| `--text-muted` | `#565E57` | `#A5ADA4` | Captions, axis labels, metadata |
| `--accent` | `#2A6049` | `#6DC19B` | Active selection, primary button, Live bar |
| `--cheap` | `#2A6049` | `#6DC19B` | Undervalued gap, fear regime opportunity |
| `--expensive` | `#A83E1C` | `#E7825E` | Overheated gap, greed regime caution (Light ≥ 4.5:1 AA on soft badge) |
| `--warn` | `#805712` | `#DEB25C` | Estimated-source tags, reference line (Light ≥ 4.5:1 AA on soft badge) |
| `--chart-macro` | `#007A8C` | `#22D3EE` | Macro & Fed Funds overlay series line |

## Geometry & Motion
- **Radii**: `6px` panels, `4px` controls/bars, `999px` badges and status pills.
- **Elevation**: Subtle warm shadow (`0 1px 2px rgba(30, 36, 32, 0.05)` Light, `0 4px 12px rgba(0, 0, 0, 0.30)` Dark).
- **Motion**: Fast `150ms–220ms` state transitions, zero decorative choreography.

## Structural Rules
- No eyebrow/kicker labels above headings.
- No nested cards, no gradient text, no emoji icons (inline SVG only).
- Price-change colors (`상승 빨강` vs `상승 초록`) are cleanly separated from valuation/sentiment semantics.
- Estimated KR valuations (when `KRX_ID`/`KRX_PW` are unset) carry an explicit `추정` tag and source footnote.
