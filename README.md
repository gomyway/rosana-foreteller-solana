# Rosana Foreteller on Solana (devnet)

Foreteller is the forecasting voice of Rosana Studio: ask Rosana about a sports game, an election or any
Kalshi / Polymarket contract and she answers with a **sourced probability set against the market price**
(the venue's bid and ask and when they were read), or she abstains and says why. This repo holds the code
that puts that on Solana for the Solana Perps and Prediction Markets hackathon:

- **On-chain auditable track record.** Every forecast and every abstention is reduced to a canonical JSON
  record (venue contract, quote and its read time, probability or abstention reason, forecast time, model,
  sha256 of the sources). Its sha256 is committed on Solana **devnet** as a Memo v2 transaction. The ledger
  also includes recorded outcomes. To verify a prospective forecast, compare the transaction time with
  the time the event resolved. A record sourced to an ESPN final score or official election result
  documents the outcome.
- **Live app.** https://retroindex.ai/agent/foreteller (sign in to ask Rosana for a forecast).
- **Public ledger.** [Open the ledger](https://retroindex.ai/agent/foreteller/ledger) to see commitments and devnet transactions. The
  [JSON feed](https://retroindex.ai/agent/foreteller/ledger?format=json) returns the stored records. Both links work without signing in.
- **Market leg.** A forecast card can open or trade a YES/NO market on the PREDICT pm-AMM devnet program,
  seeded at the venue mid. The user's own wallet (Phantom or Solflare, through the wallet standard) signs
  every transaction; the server holds no user key and never signs a position.

These files are extracted, byte for byte, from the larger private Rosana Studio web app (Next.js) at
alpha-agent `be3eb5419ca3` (2026-12-05T14:26:00-08:00). They show the feature; they are not a standalone app.

## Devnet only, test tokens only

Everything here runs on Solana devnet. The RPC guard refuses mainnet-beta and non-https endpoints. Market
collateral is the pm-AMM faucet's devnet mUSDC, a test token with no value. No real money is involved.

## Verify a forecast yourself

1. `curl 'https://retroindex.ai/agent/foreteller/ledger?format=json'` and take one commitment.
2. `sha256(record)` (the `record` string exactly as returned, UTF-8) must equal `hash`.
3. `getTransaction(signature)` on devnet (or open `explorer_url`) must carry a Memo whose text is `hash`,
   signed by `signer`, with a block time before the event resolved.

```bash
curl -fsS 'https://retroindex.ai/agent/foreteller/ledger?format=json' | python3 -c '
import json, hashlib, sys
for c in json.load(sys.stdin)["commitments"]:
    ok = hashlib.sha256(c["record"].encode()).hexdigest() == c["hash"]
    print(c["hash"][:16], "ok" if ok else "MISMATCH", c["explorer_url"])'
```

## Run it on devnet

Inside a Next.js 15 app with these paths under `web/` (the `@/` alias maps to `web/`):

1. `npm i @solana/web3.js @solana/spl-token @pm-amm/sdk` (and the wallet-standard adapter used by `SolanaLeg.tsx`).
2. Apply `alpha/migrations/*foreteller*.sql` to PostgreSQL (the forecast store and `foreteller_commitment`).
3. Make a devnet keypair for commitments (`solana-keygen new -o devnet.json`), fund it from
   https://faucet.solana.com, and give the app its JSON array through your own secret store (the original
   reads it from a secret named `secret_foreteller_devnet_signer`; never commit it).
4. Point the RPC at `https://api.devnet.solana.com` or another https devnet endpoint.
5. Make a forecast: the record is stored first, the memo is sent, and the ledger route shows it once confirmed.
   To trade, connect Phantom or Solflare set to devnet, take mUSDC from the pm-AMM faucet and sign open / buy.

## What was built Dec 1-8, 2026

Every alpha-agent revision touching Foreteller that landed on master since 2026-12-01 (UTC landed date);
"Solana" marks the ones whose files are in this repo.

| Revision | Landed | What | Solana |
|---|---|---|---|
| D14444 | 2026-12-03 | Design Foreteller for live sports and election forecasts in Rosana |  |
| D14452 | 2026-12-03 | Add Rosana Foreteller with on-demand forecasts and daily market picks |  |
| D14460 | 2026-12-03 | Record Foreteller revisions only when the forecast changes |  |
| D14462 | 2026-12-03 | Bring the Ancient Science eye forward in Foreteller conversations |  |
| D14467 | 2026-12-03 | Resolve featured events by name and show live NFL game probabilities |  |
| D14472 | 2026-12-03 | Show NFL pregame projections and final scores in Foreteller |  |
| D14474 | 2026-12-03 | Give Rosana Foreteller a residential feng shui survey |  |
| D14482 | 2026-12-03 | Add two classical residential references to Rosana Foreteller |  |
| D14483 | 2026-12-03 | Resolve on-demand NFL matchups outside the daily picks |  |
| D14484 | 2026-12-03 | Archive and retrieve residential feng shui source passages locally |  |
| D14495 | 2026-12-04 | Resolve spoken NFL market requests and follow-up outcome selections |  |
| D14497 | 2026-12-04 | Give Rosana Foreteller date selection and birth-chart readings |  |
| D14498 | 2026-12-04 | Resolve Foreteller matchups with a request for ESPN projections |  |
| D14500 | 2026-12-04 | Give Rosana zodiac, seasonal calendar and period readings |  |
| D14501 | 2026-12-04 | Compare public participants with event dates in Foreteller market readings |  |
| D14504 | 2026-12-04 | Give the Foreteller crystal translucent glass and call-triggered light |  |
| D14541 | 2026-12-04 | Offer Rosana’s Foreteller tools for spoken house surveys and calendar readings |  |
| D14543 | 2026-12-04 | Hear spoken BaZi requests and offer the full Foreteller reading menu |  |
| D14546 | 2026-12-04 | Find archived feng shui concepts within spoken queries |  |
| D14549 | 2026-12-04 | Read Kalshi and Polymarket events through Rosana's armed camera |  |
| D14591 | 2026-12-04 | Rosana Foreteller: Five Elements (Wu Xing) naming guidance from a BaZi summary |  |
| D14603 | 2026-12-04 | Foreteller crystal ball: a gentler eye, a breathing glow, and a white jade lotus pedestal |  |
| D14637 | 2026-12-04 | Foreteller commits each forecast and abstention on Solana devnet, with a public ledger | yes |
| D14639 | 2026-12-04 | Foreteller: read the paired Solana devnet market and let the user's wallet open and buy it | yes |
| D14646 | 2026-12-04 | Use the provisioned devnet signer for Foreteller commitments | yes |
| D14647 | 2026-12-04 | foreteller: Hetian jade lotus seat, slips that drift into the ball, ball-only end state |  |
| D14659 | 2026-12-04 | Name the Foreteller signer lookup separately from its credential | yes |
| D14684 | 2026-12-04 | Foreteller BaZi: give a brief default interpretation after every chart |  |

## Files

- `alpha/migrations/662_foreteller_commitment.sql`
- `web/app/api/rosana/foreteller/route.ts`
- `web/app/api/rosana/foreteller/solana/route.ts`
- `web/app/foreteller/ledger/route.ts`
- `web/components/foreteller/ForecastCard.tsx`
- `web/components/foreteller/SolanaLeg.tsx`
- `web/lib/foreteller/commit/index.ts`
- `web/lib/foreteller/commit/solana.ts`
- `web/lib/foreteller/solana.ts`

The calendar lens (zodiac, seasonal calendar, BaZi and Five Elements readings) is a cultural layer of
Rosana's Foreteller, not a forecasting edge: blending it into the forecasts moved the Brier score from
0.193726 to 0.194071, slightly worse, so it does not change a committed probability.
