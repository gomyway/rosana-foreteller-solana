/**
 * Ref T8831: a Solana DEVNET Memo transaction, built and signed in-process with node:crypto (ed25519),
 * so the commitment needs no new dependency. Devnet only: the RPC URL must name devnet and answer
 * devnet's genesis hash, or nothing is sent. The signer is a devnet-only key; nothing here ever
 * touches a user's key or mainnet.
 */
import { createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";

export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const ZERO = BigInt(0);
const B58 = BigInt(58);
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function base58(bytes: Uint8Array): string {
  let n = BigInt("0x" + (Buffer.from(bytes).toString("hex") || "0"));
  let out = "";
  while (n > ZERO) {
    out = ALPHABET[Number(n % B58)] + out;
    n /= B58;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function unbase58(text: string): Buffer {
  let n = ZERO;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error("invalid base58");
    n = n * B58 + BigInt(i);
  }
  const hex = n === ZERO ? "" : n.toString(16);
  const body = Buffer.from(hex.length % 2 ? "0" + hex : hex, "hex");
  const zeros = text.length - text.replace(/^1+/, "").length;
  return Buffer.concat([Buffer.alloc(zeros), body]);
}

function compactU16(n: number): Buffer {
  const out: number[] = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if (!n) {
      out.push(b);
      return Buffer.from(out);
    }
    out.push(b | 0x80);
  }
}

export type Signer = { key: KeyObject; publicKey: Buffer; address: string };

/** The secret as a JSON byte array (64-byte keypair or 32-byte seed) or a base58 keypair. */
export function signerFrom(secret: string): Signer {
  const text = secret.trim();
  const bytes = text.startsWith("[") ? Buffer.from(JSON.parse(text) as number[]) : unbase58(text);
  if (bytes.length !== 64 && bytes.length !== 32) throw new Error("devnet signer has the wrong length");
  const seed = bytes.subarray(0, 32);
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32);
  if (bytes.length === 64 && !publicKey.equals(bytes.subarray(32))) throw new Error("devnet signer keypair mismatch");
  return { key, publicKey, address: base58(publicKey) };
}

/** A signed legacy transaction: one Memo v2 instruction carrying `memo`, fee payer `signer`. */
export function memoTransaction(signer: Signer, blockhash: string, memo: string): { wire: Buffer; signature: string } {
  const data = Buffer.from(memo, "utf8");
  const message = Buffer.concat([
    Buffer.from([1, 0, 1]),
    compactU16(2),
    signer.publicKey,
    unbase58(MEMO_PROGRAM),
    unbase58(blockhash),
    compactU16(1),
    Buffer.from([1]),
    compactU16(0),
    compactU16(data.length),
    data,
  ]);
  const sig = sign(null, message, signer.key);
  return { wire: Buffer.concat([compactU16(1), sig, message]), signature: base58(sig) };
}

export function devnetRpcUrl(): string {
  const raw = process.env.FORETELLER_DEVNET_RPC_URL || "https://api.devnet.solana.com";
  const url = new URL(raw);
  if (url.protocol !== "https:" || !/(^|[.-])devnet([.-]|$)/.test(url.hostname))
    throw new Error("Foreteller commitments are devnet only; refusing a non-devnet RPC URL");
  return url.toString();
}

export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(devnetRpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message ?? "rpc error"}`);
  return body.result as T;
}

let genesisChecked: Promise<void> | null = null;
/** The URL check is about the name; this is about the chain. Mainnet answers a different genesis hash. */
export function assertDevnet(): Promise<void> {
  genesisChecked ??= rpc<string>("getGenesisHash", []).then((hash) => {
    if (hash !== DEVNET_GENESIS) throw new Error("RPC is not Solana devnet; refusing to commit");
  });
  return genesisChecked.catch((e) => {
    genesisChecked = null;
    throw e;
  });
}

export async function sendMemo(signer: Signer, memo: string): Promise<string> {
  await assertDevnet();
  const { value } = await rpc<{ value: { blockhash: string } }>("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const { wire, signature } = memoTransaction(signer, value.blockhash, memo);
  try {
    await rpc<string>("sendTransaction", [wire.toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
  } catch (e) {
    // A fresh or drained devnet key: ask the faucet (devnet test SOL only) and let the retry send it.
    if (e instanceof Error && /prior credit|insufficient|pay transaction fees/i.test(e.message))
      await rpc("requestAirdrop", [signer.address, 1_000_000_000]).catch(() => undefined);
    throw e;
  }
  return signature;
}

export async function signatureConfirmed(signature: string): Promise<boolean> {
  const { value } = await rpc<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>(
    "getSignatureStatuses",
    [[signature], { searchTransactionHistory: true }],
  );
  const status = value[0];
  if (status?.err) throw new Error("devnet transaction failed");
  return status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized";
}

export function explorerUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}
