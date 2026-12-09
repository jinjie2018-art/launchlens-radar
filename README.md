# LaunchLens — Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jinjie2018-art/launchlens-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jinjie2018-art/launchlens-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar: it reads the sealed DefiLlama snapshot of 758 protocols,
finds the ones that still record no token of their own, and ranks them by what
their launch would be worth — each with a concrete plan for farming it.

Entered in make.fun's [Build the best token launch radar](https://make.fun/bounty/token-radar-01) bounty.

## The model

No name is hardcoded; every number comes from the snapshot itself.

1. **Calibrate.** For each DefiLlama category, take the token-bearing
   protocols and compute the median market-cap / TVL multiple the market
   already pays for that kind of protocol. Peer ratios are winsorised at 3x
   (past that, a token's price is speculation about the token, not a price
   for TVL), and each category median is shrunk toward the global median
   (0.214x) with a prior weight of 4, so a category priced from one peer
   barely moves off the global figure.
2. **Adjust.** A candidate's implied value is
   `TVL x category multiple x momentum factor x maturity factor`, where the
   momentum factor reads the protocol's 7-day TVL change (clamped to
   0.60x–2.00x) and the maturity factor reads how long it has run with no
   token (0.72x when brand new, rising to 1.28x at four years) — a launch
   prices the record behind it.
3. **Screen.** Protocols whose token already trades are set aside, and so
   are wrapped, staked or bridged products of a traded token (the house
   watchlist's own rule: bridge/staking categories, version-suffixed names,
   "wrapped/staked" names, exchange-prefixed names). What remains is the
   board: 198 candidates on this snapshot, covering all 40 watchlist
   protocols plus 158 early ones below the $50M floor.

An implied value is this radar's own claim about what a launch would be
worth if the protocol's record stayed as it is — never a prediction that a
token will launch.

## The board

`board.json` holds one row per candidate: `slug`, `name`, `rank`,
`implied_value_usd`, and `farm_steps` — five steps per protocol, written
from its own record: the setup on its main chain with a gas budget for that
chain class, a category-specific core position (lending supply/borrow loop,
DEX liquidity, curator vault allocation, CDP minting, …), a second line of
activity, an 8–12 week cadence, and a cost/risk note with concrete figures.

## The dashboard

`dashboard/` is a static page (no network, no framework) that `main.ts`
fills from the same board via `data.js`: a sortable, filterable board
(search, category, chain, watchlist/early scope), a detail view per
protocol showing the model's own arithmetic for that row — its category
multiple and peer count, its momentum and maturity factors — and its full
farm plan.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node.js 22.18 or later, standard library only. The program writes
`board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json`
(via `vendor/makefun-board.ts`) into the output directory, deterministically:
two runs over the same snapshot write the same bytes.

## Layout

- `main.ts` — the entry program
- `lib/model.ts` — the screen, the calibration, the valuation, the farm plans
- `vendor/makefun-board.ts` — the kit's dossier library, copied unchanged
- `dashboard/` — the page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — the board, a detail view, a filtered view

## License

MIT — see `LICENSE`.
