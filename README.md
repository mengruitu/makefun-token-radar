[![make.fun token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Rank](https://make.fun/badge/token-radar-01/mengruitu/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Reward](https://make.fun/badge/token-radar-01/mengruitu/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Launch Radar (`token-radar-01`)

A deterministic, zero-network pre-token launch radar and farming dashboard built for the [make.fun `token-radar-01`](https://make.fun/bounty/token-radar-01) competition. It reads a sealed DefiLlama protocol snapshot (`snapshot.json`), separates protocols that already record a token from those that record no token, estimates implied token launch values solely from snapshot metrics, generates concrete cost- and duration-quantified farming plans, and outputs a static interactive web dashboard plus a verifiable `dossier.json`.

## What This Radar Does

1. **Clean Universe Separation**: Separates the 758 snapshot protocols into ranked pre-token candidates, traded-token peer benchmarks (used strictly for empirical valuation calibration), and excluded wrapper/exchange/custodial infrastructure (`CEX`, `Bridge`, `Canonical Bridge`, `Liquid Staking`, `Liquid Restaking`, `Restaked BTC`, exchange-prefixed, and wrapped/staked names).
2. **Empirical Implied Value Model**: Derives implied launch value directly from each protocol's TVL, 7-day TVL momentum, pre-token operating tenure (`as_of - listed_at`), chain footprint, and Empirical Bayes category `mcap/TVL` multiples fitted on traded peers in the same snapshot—zero hardcoded protocol name lists.
3. **Concrete 5-Step Farm Plans**: Generates protocol-specific steps tailored to category mechanics, primary and secondary chain gas economics, capital sizing, momentum regime, and operating tenure, with explicit USD cost and time commitments.
4. **Zero-Network Dashboard**: Pure HTML, CSS, and vanilla JavaScript under `dashboard/` (< 64 KiB total) with instant search, tier chips, category/chain/momentum/effort filters, multi-column sorting, a slide-over protocol detail inspector with valuation waterfall, a separated Traded Peers benchmark view, and a Value Model transparency view.

## Empirical Implied Value Model

All implied valuations are derived deterministically from the sealed DefiLlama snapshot (`as_of: 2026-11-14`, 758 protocols ≥ $5M TVL) with zero hardcoded protocol name lists:

```text
Implied Value = round(
  TVL^0.92 * $50,000,000^0.08
  * M_cat        (log-space Empirical Bayes shrunk traded peer mcap/TVL, k=6, winsorized [0.06, 0.85])
  * F_momentum   (market-relative 7d TVL delta via tanh vs -3.94% pre-token median, bounded [0.78, 1.38])
  * F_tenure     (3-phase pre-token age curve from as_of - listed_at, peak 1.24x at ~14 months, [0.82, 1.24])
  * F_chains     (multi-chain breadth 1 + 0.045 * ln(chains), capped at 1.14x)
  * F_structure  (1.00x standalone, 0.88x parent-linked above-floor sub-arm, 0.78x versioned deployment)
)
```

### Snapshot Universe Separation (758 Protocols)

| Bucket | Count | Role in Radar |
| --- | ---: | --- |
| **Watchlist Core** (`≥ $50M`, clean, standalone) | 40 | 100% covered on ranked board (`1.00x` structure) |
| **Early-Stage Discovered** (`$5M–$50M`, clean) | 138 | Below-floor pre-token discoveries (`1.00x` structure) |
| **Above-Floor Discovered** (`≥ $50M`, clean sub-arms) | 20 | Ranked with conservative `0.88x` sub-arm factor |
| **Versioned Pre-Token** (V2/V3/V12, no token recorded) | 11 | Ranked with conservative `0.78x` dilution factor |
| **Total Ranked Pre-Token Board** | **209** | Written to `/output/board.json` & `/output/data.js` |
| **Traded-Token Peers** (`gecko_id` or `symbol` present) | 416 | Set aside; 128 with valid `mcap/TVL` calibrate `M_cat` (`0.214x` global median) |
| **Excluded Infrastructure / Wrappers** | 133 | `42` CEX, `43` Bridge/Canonical Bridge, `41` Liquid (Re)Staking/Restaked BTC, `7` wrapped/staked/exchange-prefixed |

## How to Run

Requires Node.js 22.18+ (standard library only, no dependencies to install).

```bash
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Outputs written to `$MAKEFUN_OUTPUT_DIR` (or `/output` inside the grading container):
- `board.json` — Ranked pre-token board covering 100% of the snapshot watchlist plus discovered early-stage protocols
- `data.js` — Dashboard data payload (`window.RADAR_DATA`)
- `dashboard/` — Static zero-network web dashboard (`index.html`, `styles.css`, `app.js`, < 60 KiB total so 100% fits inside the 65,536-byte dossier text cap)
- `screenshots/` — Three 1440×900 JPEG screenshots rendered via headless Chromium over local HTTP (`1-board.jpg`, `2-detail.jpg`, `3-filtered.jpg`)
- `dossier.json` — Canonical dossier produced by `vendor/makefun-board.ts` (byte-for-byte deterministic across repeated runs)

## Disclaimer

A protocol listed on this board records no token (`gecko_id` and `symbol` null) in the sealed DefiLlama snapshot; this is not proof that it has no token, nor a prediction of whether or when a token will launch.

## License

MIT — see [LICENSE](LICENSE).
