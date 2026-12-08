# Rosana Foreteller on Solana (devnet)

Can a sports fan check what a forecaster actually said before the game ended? Ask Rosana about a
prediction market. She reads the venue quote, gives a probability when she has independent evidence,
and records her answer on Solana devnet. An abstention gets the same public timestamp as a forecast.

[Watch the 1 min 39 s Jacksonville demo](https://gomyway.github.io/rosana-foreteller-solana/rosana-foreteller-demo.mp4)
and [open the exact record from the film](https://retroindex.ai/agent/foreteller/ledger?hash=51ae779782b766fe2bf241b64e9a4ab4687f80e777dde566ffd3f4e7211e4417).
Both open without a login or wallet.

- At 0:17 Rosana reads a 74.8¢ YES price from the PREDICT devnet pool. Kalshi separately quotes 70¢ bid
  and 74¢ ask. At 0:27 she abstains. Follow **Devnet tx** on the linked record to verify the memo
  committing that abstention and its Kalshi quote. The pool price came from a separate read.
- At 0:43 the film shows the team's earlier wallet-signed purchase through the review deployment.
  One 10 mock-USDC YES swap returned 13.394728 YES. Find the swap at slot 529907608 in the
  [devnet market's transaction history](https://explorer.solana.com/address/GQ3nyn778bJcD1zTYQtnciDqeY4vf38JG5vtianqcXS8?cluster=devnet).
- For a numeric example, [open the Dallas in-game forecast](https://retroindex.ai/agent/foreteller/ledger?hash=0a9096f4e992461d08231cd2f958c8d9516c8ae9f961922a84164d16b6017744).
  Rosana gave Dallas 42.9% against a 28–29¢ quote. The memo landed at 03:05:25 UTC on Dec 5.
  [The contract settled NO](https://api.elections.kalshi.com/trade-api/v2/markets/KXNBAGAME-26DEC04SASDAL-DAL)
  after Dallas lost 122–129.

## What runs on Solana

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
alpha-agent `cd1aff786bb6` (2026-12-08T04:46:25-08:00). They show the feature; they are not a standalone app.

## Devnet only, test tokens only

Everything here runs on Solana devnet. The RPC guard refuses mainnet-beta and non-https endpoints. Market
collateral is the pm-AMM faucet's devnet mUSDC, a test token with no value. No real money is involved.

## Verify the two records yourself

The exact record pages above link to Solana Explorer. To check the bytes independently, paste this
command in a terminal with Python 3 and internet access. It reads public data and prints the verified
slot for each example. A missing record, different signer or mismatched memo stops the check.

```bash
python3 - <<'PY'
import hashlib
import json
from urllib.request import Request, urlopen

def read(request):
    with urlopen(request, timeout=30) as response:
        return json.load(response)

signer = '3P7SfCRToFsdHkcrMkRm2xv2PEpwVkzRXcmpfCMNdjZ7'
memo_program = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
for label, digest in [('Jacksonville abstention', '51ae779782b766fe2bf241b64e9a4ab4687f80e777dde566ffd3f4e7211e4417'),
                      ('Dallas forecast', '0a9096f4e992461d08231cd2f958c8d9516c8ae9f961922a84164d16b6017744')]:
    row, = read('https://retroindex.ai/agent/foreteller/ledger?format=json&hash=' + digest)['commitments']
    if hashlib.sha256(row['record'].encode()).hexdigest() != digest or row['hash'] != digest:
        raise ValueError(label + ': record hash differs')
    params = [row['signature'], dict(encoding='jsonParsed', commitment='finalized', maxSupportedTransactionVersion=0)]
    body = json.dumps(dict(jsonrpc='2.0', id=1, method='getTransaction', params=params)).encode()
    tx = read(Request('https://api.devnet.solana.com', data=body, headers={'Content-Type': 'application/json'}))['result']
    msg = tx['transaction']['message']
    signers = [key['pubkey'] for key in msg['accountKeys'] if key['signer']]
    memos = [ix.get('parsed') for ix in msg['instructions'] if ix['programId'] == memo_program]
    if (tx['meta']['err'] is not None or tx['transaction']['signatures'][0] != row['signature']
            or signers != [signer] or row['signer'] != signer or memos != [digest]):
        raise ValueError(label + ': signed transaction differs')
    print(label, 'verified at finalized slot', tx['slot'])
PY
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

During the hackathon we added devnet memo commitments, a public ledger searchable by record hash,
reads of the PREDICT pm-AMM, and wallet-signed market opening and swaps to Rosana Studio.

<details><summary>Foreteller revision history (UTC dates, including other Rosana work)</summary>

| Revision | Landed | What | Touched an exported file |
|---|---|---|---|
| D14444 | 2026-12-04 | Design Foreteller for live sports and election forecasts in Rosana |  |
| D14452 | 2026-12-04 | Add Rosana Foreteller with on-demand forecasts and daily market picks | yes |
| D14460 | 2026-12-04 | Record Foreteller revisions only when the forecast changes |  |
| D14462 | 2026-12-04 | Bring the Ancient Science eye forward in Foreteller conversations |  |
| D14467 | 2026-12-04 | Resolve featured events by name and show live NFL game probabilities | yes |
| D14472 | 2026-12-04 | Show NFL pregame projections and final scores in Foreteller | yes |
| D14474 | 2026-12-04 | Give Rosana Foreteller a residential feng shui survey | yes |
| D14482 | 2026-12-04 | Add two classical residential references to Rosana Foreteller |  |
| D14483 | 2026-12-04 | Resolve on-demand NFL matchups outside the daily picks |  |
| D14484 | 2026-12-04 | Archive and retrieve residential feng shui source passages locally | yes |
| D14495 | 2026-12-04 | Resolve spoken NFL market requests and follow-up outcome selections |  |
| D14497 | 2026-12-04 | Give Rosana Foreteller date selection and birth-chart readings | yes |
| D14498 | 2026-12-04 | Resolve Foreteller matchups with a request for ESPN projections |  |
| D14500 | 2026-12-04 | Give Rosana zodiac, seasonal calendar and period readings | yes |
| D14501 | 2026-12-04 | Compare public participants with event dates in Foreteller market readings | yes |
| D14504 | 2026-12-04 | Give the Foreteller crystal translucent glass and call-triggered light |  |
| D14541 | 2026-12-04 | Offer Rosana’s Foreteller tools for spoken house surveys and calendar readings |  |
| D14543 | 2026-12-04 | Hear spoken BaZi requests and offer the full Foreteller reading menu |  |
| D14546 | 2026-12-04 | Find archived feng shui concepts within spoken queries |  |
| D14549 | 2026-12-04 | Read Kalshi and Polymarket events through Rosana's armed camera | yes |
| D14591 | 2026-12-04 | Rosana Foreteller: Five Elements (Wu Xing) naming guidance from a BaZi summary | yes |
| D14603 | 2026-12-04 | Foreteller crystal ball: a gentler eye, a breathing glow, and a white jade lotus pedestal |  |
| D14637 | 2026-12-05 | Foreteller commits each forecast and abstention on Solana devnet, with a public ledger | yes |
| D14639 | 2026-12-05 | Foreteller: read the paired Solana devnet market and let the user's wallet open and buy it | yes |
| D14646 | 2026-12-05 | Use the provisioned devnet signer for Foreteller commitments | yes |
| D14647 | 2026-12-05 | foreteller: Hetian jade lotus seat, slips that drift into the ball, ball-only end state |  |
| D14659 | 2026-12-05 | Name the Foreteller signer lookup separately from its credential | yes |
| D14684 | 2026-12-05 | Foreteller BaZi: give a brief default interpretation after every chart | yes |
| D14779 | 2026-12-05 | Route spoken camera-market requests through Foreteller | yes |
| D14776 | 2026-12-05 | Label recorded sports and election results in the public forecast ledger | yes |
| D14785 | 2026-12-05 | Give Foreteller devnet swaps enough compute to execute | yes |
| D14786 | 2026-12-05 | Recognize a previously connected wallet in the Foreteller market panel | yes |
| D14803 | 2026-12-06 | Keep automatic Foreteller card refreshes out of the devnet forecast ledger | yes |
| D14805 | 2026-12-06 | Give each confirmed Foreteller ledger entry a permanent proof link | yes |
| D14809 | 2026-12-06 | Verify Kalshi’s annual Bitcoin cards from camera titles |  |
| D14840 | 2026-12-06 | Give Foreteller dated primary-source calls and Bitcoin threshold forecasts | yes |
| D14847 | 2026-12-06 | Explain the missing NFL model in Foreteller abstentions |  |
| D14846 | 2026-12-06 | Let guests browse forecasts and results across the signed Foreteller ledger | yes |
| D14854 | 2026-12-06 | Give Rosana the recorded forecast time when she abstains | yes |
| D14856 | 2026-12-06 | Compare dated Foreteller calls and venue quotes for the same contract | yes |
| D14859 | 2026-12-06 | Foreteller finds a spoken NFL game and its side when the voice model adds a label, a month date or reporting requests |  |
| D14861 | 2026-12-06 | Use each contract’s live quote window when comparing Foreteller reads | yes |
| D14873 | 2026-12-06 | Notify Foreteller watchers when a forecast changes sides |  |
| D14898 | 2026-12-06 | Verify Kalshi shutdown and TIME camera cards and report the priced award leaders | yes |
| D14901 | 2026-12-06 | Read the pasted market link inside a Foreteller question |  |
| D14930 | 2026-12-06 | Foreteller: election-style probability bars on Today's events |  |
| D15194 | 2026-12-07 | Foreteller: chance-over-time line on the open forecast card | yes |
| D15192 | 2026-12-07 | Foreteller: every priced Today's-events pick shows its odds bar, and finished games show the final forecast |  |
| D15207 | 2026-12-07 | Foreteller: a bell link shows Back to chat, returning to the chat it was tapped in |  |
| D15212 | 2026-12-07 | Open Rosana chat from standalone Foreteller bell links |  |
| D15226 | 2026-12-07 | Foreteller: settled-price bar for post-result-only picks, masthead Rosana link stays in the window |  |
| D15238 | 2026-12-07 | Foreteller: feature each game-winner pick on both venues so their disagreement draws a range |  |
| D15237 | 2026-12-07 | Foreteller: plain-language headline on the forecast card | yes |
| D15314 | 2026-12-08 | Role badge art: a chibi medallion per Rosana role in bronze, silver and gold |  |
| D15333 | 2026-12-08 | Open Rosana Studio for signed pilots and run public roles on their billed turns | yes |
| D15341 | 2026-12-08 | Badges: redraw the user badge art so most subjects are not people |  |
| D15340 | 2026-12-08 | Badges: redraw the 41 user badges so most are machines, animals and objects, not people |  |

</details>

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
