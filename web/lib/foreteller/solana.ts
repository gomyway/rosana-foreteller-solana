import { createHash } from "node:crypto";
import { BN } from "@anchor-lang/core";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ComputeBudgetProgram, Connection, PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import { PmAmmClient, decodeName, deriveMarketPda, type MarketAccount } from "@pm-amm/sdk";
import { estimateSwapOutput, i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";
import type { Card, Market } from "./types";

// PREDICT pm-AMM. The same program id also runs on mainnet with real USDC, so every
// read and every built transaction here is pinned to devnet: the devnet RPC, the
// devnet mock-USDC mint, and the devnet genesis hash checked before a build.
export const PM_AMM_PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const DEVNET_USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const DEVNET_RPC = process.env.FORETELLER_SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const SEED_USDC = 100;
const MAX_BUY_USDC = 100;

export class SolanaLegError extends Error {}

export type SolanaMarket = {
  program: "PREDICT pm-AMM";
  cluster: "devnet";
  marketPda: string;
  name: string;
  outcome: string;
  exists: boolean;
  price: number | null;
  readAt: string | null;
  slot: number | null;
  resolved: boolean;
  // Whoever signed initializeMarket at the PDA; anyone can be first, so it is shown.
  authority: string | null;
  explorerUrl: string;
};

let connection: Connection | undefined;
let genesisChecked = false;
async function devnet() {
  connection ??= new Connection(DEVNET_RPC, "confirmed");
  if (!genesisChecked) {
    if (await connection.getGenesisHash() !== DEVNET_GENESIS) throw new SolanaLegError("The Solana RPC is not devnet.");
    genesisChecked = true;
  }
  return connection;
}
const client = async () => PmAmmClient.readOnly(await devnet(), PM_AMM_PROGRAM, DEVNET_USDC);
const explorer = (kind: "address" | "tx", id: string) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;

// One devnet market per venue contract, at a PDA derived from the contract, so the
// pairing needs no lookup table and no server key: whoever opens it signs for it.
export function marketIdFor(market: Pick<Market, "venue" | "id">) {
  const digest = createHash("sha256").update(`foreteller:${market.venue}:${market.id}`).digest();
  return digest.readUIntBE(0, 6);
}
export function marketNameFor(market: Pick<Market, "venue" | "outcome" | "question">) {
  let name = `${market.venue === "kalshi" ? "Kalshi" : "Polymarket"}: ${market.outcome || market.question}`;
  while (Buffer.byteLength(name) > 64) name = name.slice(0, -1);
  return name;
}

// The stored reserves belong to lEff at lastAccrualTs. Accrual shrinks both in step,
// so the price is unchanged by it, but a swap's output is not.
function curve(m: MarketAccount, atTs = m.lastAccrualTs.toNumber()) {
  const stored = Math.max(m.endTs.toNumber() - m.lastAccrualTs.toNumber(), 1);
  const remaining = Math.min(Math.max(m.endTs.toNumber() - atTs, 1), stored);
  const k = Math.sqrt(remaining / stored);
  return { x: i80f48ToNumber(m.reserveYes) * k, y: i80f48ToNumber(m.reserveNo) * k, lEff: i80f48ToNumber(m.lZero) * Math.sqrt(remaining) };
}

function yesPrice(m: MarketAccount) {
  const { x, y, lEff } = curve(m);
  if (!(lEff > 0) || (m.reserveYes.isZero() && m.reserveNo.isZero())) return null;
  return priceFromReserves(x, y, lEff);
}

function contractOf(card: Card) {
  if (!card.market) throw new SolanaLegError("Choose one contract before opening its Solana market.");
  return card.market;
}

// A settled, void or closed venue contract gets no new devnet market.
export function venueOpen(market: Pick<Market, "status" | "result" | "closeAt">) {
  const close = market.closeAt ? Date.parse(market.closeAt) : NaN;
  return market.result == null && market.status === "active" && !(close <= Date.now());
}

export async function solanaMarket(card: Card): Promise<SolanaMarket> {
  const market = contractOf(card);
  const pda = deriveMarketPda(PM_AMM_PROGRAM, marketIdFor(market));
  const conn = await devnet();
  const { context, value } = await conn.getAccountInfoAndContext(pda, "confirmed");
  const base = {
    program: "PREDICT pm-AMM" as const, cluster: "devnet" as const, marketPda: pda.toBase58(),
    name: marketNameFor(market), outcome: market.outcome, explorerUrl: explorer("address", pda.toBase58()),
  };
  const blockTime = await conn.getBlockTime(context.slot).catch(() => null);
  const readAt = blockTime ? new Date(blockTime * 1000).toISOString() : null;
  if (!value) return { ...base, exists: false, price: null, readAt, slot: context.slot, resolved: false, authority: null };
  const decoded = (await client()).program.coder.accounts.decode("market", value.data) as MarketAccount;
  if (!decoded.collateralMint.equals(DEVNET_USDC)) throw new SolanaLegError("The paired Solana market is not on devnet mock USDC.");
  return {
    ...base, name: decodeName(decoded.name), exists: true, price: yesPrice(decoded), readAt,
    slot: context.slot, resolved: decoded.resolved, authority: decoded.authority.toBase58(),
  };
}

function wallet(value: unknown) {
  try {
    if (typeof value === "string") return new PublicKey(value);
  } catch {}
  throw new SolanaLegError("Connect a Phantom or Solflare wallet on devnet.");
}

// The user's wallet is the fee payer and the only signer. Nothing here holds a key.
async function unsigned(owner: PublicKey, ixs: TransactionInstruction[]) {
  const conn = await devnet();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(...ixs);
  const signers = tx.compileMessage().accountKeys.slice(0, tx.compileMessage().header.numRequiredSignatures);
  if (signers.length !== 1 || !signers[0].equals(owner)) throw new SolanaLegError("The transaction must need only the wallet's signature.");
  return {
    cluster: "devnet" as const,
    transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
    signer: owner.toBase58(),
    lastValidBlockHeight,
  };
}

export async function buildOpenMarket(card: Card, walletKey: unknown) {
  const market = contractOf(card);
  const owner = wallet(walletKey);
  if (!venueOpen(market)) throw new SolanaLegError("The venue contract is no longer open, so no Solana market can be opened for it.");
  const id = marketIdFor(market);
  const pda = deriveMarketPda(PM_AMM_PROGRAM, id);
  if (await (await devnet()).getAccountInfo(pda)) throw new SolanaLegError("This Solana market is already open.");
  const mid = market.bid != null && market.ask != null ? (market.bid + market.ask) / 2 : market.ask ?? market.bid;
  const initialPriceBps = mid == null ? 5000 : Math.min(9900, Math.max(100, Math.round(mid * 10_000)));
  const close = market.closeAt ? Date.parse(market.closeAt) : NaN;
  const endTs = Math.floor((Number.isFinite(close) && close > Date.now() + 3_600_000 ? close : Date.now() + 7 * 86_400_000) / 1000);
  const pm = await client();
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    await pm.ix.initializeMarket({ authority: owner, marketId: id, endTs, name: marketNameFor(market), initialPriceBps, collateralMint: DEVNET_USDC }),
    createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(DEVNET_USDC, owner), owner, DEVNET_USDC),
    await pm.ix.depositLiquidity({ signer: owner, market: pda, amount: new BN(SEED_USDC * 1e6), collateralMint: DEVNET_USDC }),
  ];
  return { ...(await unsigned(owner, ixs)), marketPda: pda.toBase58(), seedUsdc: SEED_USDC, initialPriceBps };
}

export async function buildBuy(card: Card, walletKey: unknown, side: unknown, usdc: unknown) {
  const market = contractOf(card);
  const owner = wallet(walletKey);
  if (side !== "yes" && side !== "no") throw new SolanaLegError("Choose YES or NO.");
  if (typeof usdc !== "number" || !(usdc >= 1 && usdc <= MAX_BUY_USDC)) throw new SolanaLegError(`Choose 1 to ${MAX_BUY_USDC} devnet USDC.`);
  return buildBuyOn(deriveMarketPda(PM_AMM_PROGRAM, marketIdFor(market)), owner, side, usdc);
}

export async function buildBuyOn(pda: PublicKey, owner: PublicKey, side: "yes" | "no", usdc: number) {
  const pm = await client();
  const m = await pm.fetchMarket(pda);
  if (!m) throw new SolanaLegError("Open the Solana market first.");
  if (!m.collateralMint.equals(DEVNET_USDC)) throw new SolanaLegError("The paired Solana market is not on devnet mock USDC.");
  if (m.resolved || m.endTs.toNumber() * 1000 <= Date.now()) throw new SolanaLegError("This Solana market is closed.");
  const amountIn = Math.floor(usdc * 1e6);
  // estimateSwapOutput works in the curve's units and ignores the 2% fee; take the
  // fee off the input and allow 1% slippage on what is left. The program accrues to
  // its clock at the swap, so quote both the stored curve and the curve accrued to a
  // minute from now (time to sign) and floor on the smaller.
  const output = Math.min(...[curve(m), curve(m, Math.floor(Date.now() / 1000) + 60)].map(({ x, y, lEff }) =>
    estimateSwapOutput(x, y, lEff, amountIn * 0.98, side).output));
  const minOutput = Math.max(0, Math.floor(output * 0.99));
  const yesMint = pm.yesMint(pda), noMint = pm.noMint(pda);
  const ixs = [
    // A first swap creates token accounts and runs the pm-AMM curve; even 10 mock USDC can use 690k+ units.
    ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
    ...[yesMint, noMint].map(mint =>
      createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, owner), owner, mint)),
    await pm.ix.swap({
      signer: owner, market: pda, direction: side === "yes" ? "usdcToYes" : "usdcToNo",
      amountIn: new BN(amountIn), minOutput: new BN(minOutput), creatorAuthority: m.authority,
    }),
  ];
  return { ...(await unsigned(owner, ixs)), marketPda: pda.toBase58(), side, usdc, minOutput };
}

// Devnet test funds only: the faucet is sent the wallet's public key, nothing else.
export async function devnetFaucet(walletKey: unknown) {
  const owner = wallet(walletKey);
  const res = await fetch(FAUCET, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }), signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SolanaLegError(typeof data?.error === "string" ? data.error.slice(0, 200) : "The devnet faucet refused.");
  return { funded: true, cluster: "devnet" as const };
}

export async function confirmDevnet(signature: unknown) {
  if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(signature)) throw new SolanaLegError("Invalid signature.");
  const status = (await (await devnet()).getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0];
  return {
    signature, cluster: "devnet" as const, explorerUrl: explorer("tx", signature),
    confirmed: !!status && !status.err && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized"),
  };
}
