# Token Radar v2

[![Make.fun Token Radar bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![Submission rank](https://make.fun/badge/token-radar-01/mengruitu/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![Submission reward](https://make.fun/badge/token-radar-01/mengruitu/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

Token Radar accounts for every protocol in the frozen DefiLlama snapshot and ranks the pre-token candidates by implied FDV. Each row shows net expected airdrop value after estimated farm costs as a decision metric. Select the Net EV column to sort by it. The offline dashboard includes per-protocol valuation and score details, a costed farm plan, and a ledger with the reason for each set-aside.

## Run

Use Node 22 and its standard library. The entrypoint defaults to `/input/snapshot.json` and `/output`. For local use, pass a snapshot file or directory and an output directory. `MAKEFUN_OUTPUT_DIR` also sets the output location.

```sh
node /path/to/makefun-token-radar/main.ts --input /path/to/snapshot.json --output /tmp/radar-out
python3 -m http.server 18105 --directory /tmp/radar-out
```

Open the local server's `/dashboard/index.html`. The `shot` query accepts `board`, `detail`, `method`, and `accounting`. The entrypoint also produces `board.json`, `data.js`, and `dossier.json`.

## Model

1. Assign each protocol to one disposition in order. Record a live token when a CoinGecko ID or ticker appears, then set aside versioned deployments and screened products. Rank every remaining protocol that records no token. The house watchlist uses parent-protocol metadata outside the released fields.
2. Bound usable live peer market-cap-to-TVL ratios at the global 5th and 95th percentiles, then shrink category medians toward the global median. The implied FDV is bounded to $1M–$2B. A logistic scenario uses TVL, seven-day TVL change, listing age, chain count, category and watchlist inclusion, with an intercept set to a 25% candidate mean. The dashboard shows in-sample AUC against token recording status, the AUC with the watchlist term removed, and candidate mean scores by watchlist membership.
3. Multiply launch probability by implied FDV, a 7.5% community allocation and 0.002% capture of that allocation for one farmer. Subtract gas, modeled venue fees, time and capital carry. The plan details list the estimated capital at risk separately. All figures are modeled scenarios conditional on access and eligibility. The snapshot provides no future launch or payout labels.

See the dashboard's Methodology view for the complete coefficients, cost tables and limitations.

MIT licensed.
