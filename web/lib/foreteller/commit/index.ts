/**
 * Ref T8831: every Foreteller forecast or abstention is committed on Solana devnet so its track
 * record can be audited. The canonical record (venue contract, quote and its read time, probability
 * or abstention with its reason, forecast time, sha256 of the sources) is hashed, and a Memo
 * transaction carrying exactly that hex sha256 is signed by the devnet-only key in the alpha-secrets
 * Connection secret_foreteller_devnet_signer. The record is stored first, so a failed send never loses
 * the forecast: it stays pending and a later request retries it.
 *
 * Verify a row: sha256(record) === hash, and getTransaction(signature) on devnet carries a memo of hash
 * signed by `signer`. No person and no question text is in a record, so the ledger is public.
 */
import { createHash } from "node:crypto";
import { readAlphaSecret } from "@/lib/rosana/speaker";
import { eventKey } from "../forecast";
import {
  claimCommitment,
  commitmentConfirmed,
  commitmentFailed,
  commitmentSent,
  dueCommitments,
  getCommitment,
  insertCommitment,
  type CommitmentRow,
} from "../store";
import type { Card } from "../types";
import { explorerUrl, sendMemo, signatureConfirmed, signerFrom, type Signer } from "./solana";

export const SIGNER_SECRET_NAME = "FORETELLER_DEVNET_SIGNER";
const CONFIRM_WAIT_MS = 8_000;
/** A sent transaction's blockhash expires after ~150 slots (~60-90 s); only then is resending safe. */
const RESEND_AFTER_MS = 120_000;

export type Commitment = {
  status: "pending" | "committed";
  hash: string;
  forecast_at: string;
  signature: string | null;
  explorer_url: string | null;
  signer: string | null;
  cluster: "devnet";
};

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** The exact text hashed and stored. Keys are written in a fixed order; null when there is no contract yet. */
export function canonicalRecord(card: Card, at: Date): string | null {
  const { market, estimate } = card;
  const contract = market?.id ?? estimate?.eventId;
  if (!contract || (card.eventChoices.length && !market)) return null;
  const probability = estimate?.probability ?? null;
  const sources = (estimate?.sources ?? []).map((s) => [s.url, s.at, s.label, s.detail]);
  return JSON.stringify({
    v: 1,
    venue: market?.venue ?? null,
    contract_id: contract,
    quote: market ? { bid: market.bid, ask: market.ask } : null,
    quote_read_at: market?.quotedAt ?? null,
    probability,
    abstention: probability === null ? (estimate?.direction ? card.note : estimate?.rationale) || card.note || "No forecast." : null,
    forecast_at: estimate?.asOf ?? at.toISOString(),
    model: estimate?.model ?? null,
    ...(estimate?.direction || estimate?.range ? {
      direction: estimate.direction ?? null, sensitivity_range: estimate.range ?? null,
      thesis_sha256: sha256(JSON.stringify([estimate.rationale, estimate.counterargument, estimate.next])),
    } : {}),
    sources_sha256: sha256(JSON.stringify(sources)),
  });
}

export function commitmentView(row: CommitmentRow): Commitment {
  return {
    status: row.status,
    hash: row.hash,
    forecast_at: JSON.parse(row.record).forecast_at,
    signature: row.signature,
    explorer_url: row.signature ? explorerUrl(row.signature) : null,
    signer: row.signer,
    cluster: "devnet",
  };
}

let signer: Promise<Signer> | null = null;
function devnetSigner(): Promise<Signer> {
  // The secret is read in-process from alpha-secrets and kept only as a KeyObject; never env, never logged.
  signer ??= readAlphaSecret(SIGNER_SECRET_NAME).then((secret) => {
    if (!secret) throw new Error("devnet signer is not configured");
    return signerFrom(secret);
  });
  return signer.catch((e) => {
    signer = null;
    throw e;
  });
}

async function waitConfirmed(signature: string, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (await signatureConfirmed(signature)) return true;
    if (Date.now() >= until) return false;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/** One attempt on a pending row; a row another request holds, or already committed, is left alone. */
async function attempt(hash: string, wait: number): Promise<void> {
  const row = await claimCommitment(hash);
  if (!row) return;
  try {
    if (row.signature && (await signatureConfirmed(row.signature))) return await commitmentConfirmed(hash);
    if (row.signature && row.sentAt && Date.now() - Date.parse(row.sentAt) < RESEND_AFTER_MS)
      return await commitmentFailed(hash, "awaiting confirmation");
    const key = await devnetSigner();
    const signature = await sendMemo(key, hash);
    await commitmentSent(hash, signature, key.address);
    if (await waitConfirmed(signature, wait)) await commitmentConfirmed(hash);
    else await commitmentFailed(hash, "awaiting confirmation");
  } catch (e) {
    await commitmentFailed(hash, e instanceof Error ? e.message : "commit failed");
  }
}

/** Store the forecast's record, try to commit it now, and report where it stands. */
export async function commitForecast(card: Card, at: Date): Promise<Commitment | null> {
  const record = canonicalRecord(card, at);
  const key = eventKey(card.selection);
  if (!record || !key) return null;
  const hash = sha256(record);
  await insertCommitment(hash, record, key);
  await attempt(hash, CONFIRM_WAIT_MS);
  const row = await getCommitment(hash);
  return row ? commitmentView(row) : null;
}

/** Retry a few pending commitments in the background of a request. */
export async function retryDueCommitments(limit = 3): Promise<void> {
  for (const hash of await dueCommitments(limit)) await attempt(hash, 0);
}
