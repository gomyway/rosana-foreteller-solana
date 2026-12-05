"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ConnectionProvider, WalletProvider, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { Transaction } from "@solana/web3.js";
import type { Card } from "@/lib/foreteller/types";
import { withBase } from "@/lib/rosana/basePath";

// Devnet only. The server returns unsigned devnet transactions; the user's own wallet
// (Phantom or Solflare, found through the wallet standard) signs them, and they are
// sent to the devnet RPC from here.
const DEVNET_RPC = "https://api.devnet.solana.com";

type SolanaMarket = {
  program: string; marketPda: string; name: string; outcome: string; exists: boolean;
  price: number | null; readAt: string | null; resolved: boolean; authority: string | null; explorerUrl: string;
};

async function call(card: Card, body: Record<string, unknown>) {
  const res = await fetch(withBase("/api/rosana/foreteller/solana"), {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...card.selection, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "The Solana devnet market is unavailable.");
  return data;
}

function Leg({ card }: { card: Card }) {
  const { connection } = useConnection();
  const { wallets, wallet, select, connect, connected, publicKey, signTransaction } = useWallet();
  const [market, setMarket] = useState<SolanaMarket | null>(null);
  const [status, setStatus] = useState("");
  const [sent, setSent] = useState<{ signature: string; confirmed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => call(card, { action: "market" }).then(setMarket, e => setStatus(e.message)), [card]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (wallet && !connected) connect().catch(() => setStatus("Wallet connection was declined.")); }, [wallet, connected, connect]);

  const run = async (label: string, body: Record<string, unknown>) => {
    if (!publicKey || !signTransaction) return setStatus("Connect a wallet first.");
    setBusy(true); setSent(null); setStatus(label);
    try {
      const built = await call(card, { ...body, wallet: publicKey.toBase58() });
      const tx = Transaction.from(Uint8Array.from(atob(built.transaction), c => c.charCodeAt(0)));
      const signed = await signTransaction(tx);
      const signature = await connection.sendRawTransaction(signed.serialize());
      setStatus("Waiting for devnet confirmation…");
      const { value } = await connection.confirmTransaction({ signature, blockhash: tx.recentBlockhash!, lastValidBlockHeight: built.lastValidBlockHeight }, "confirmed");
      if (value.err) return setStatus(`The transaction failed on devnet (${signature.slice(0, 12)}…).`);
      const confirmed = await call(card, { action: "confirm", signature });
      setSent({ signature, confirmed: confirmed.confirmed });
      setStatus("");
      await refresh();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "The transaction failed.");
    } finally { setBusy(false); }
  };
  const faucet = async () => {
    if (!publicKey) return setStatus("Connect a wallet first.");
    setBusy(true);
    try { await call(card, { action: "faucet", wallet: publicKey.toBase58() }); setStatus("Devnet test USDC requested."); }
    catch (e) { setStatus(e instanceof Error ? e.message : "The faucet failed."); }
    finally { setBusy(false); }
  };

  const solanaWallets = wallets.filter(w => /phantom|solflare/i.test(w.adapter.name));
  // Mirrors venueOpen in lib/foreteller/solana.ts, which the server enforces.
  const venue = card.market;
  const venueOpen = !!venue && venue.result == null && venue.status === "active" &&
    !(venue.closeAt && Date.parse(venue.closeAt) <= Date.now());
  return <section className="ft-section" data-solana-leg>
    <h3>Solana devnet market · PREDICT pm-AMM</h3>
    {market ? <>
      <p><a href={market.explorerUrl} target="_blank" rel="noopener noreferrer">{market.name}</a></p>
      {market.exists ? <dl className="ft-book">
        <div><dt>YES price</dt><dd>{market.price == null ? "Unavailable" : `${(market.price * 100).toFixed(1)}¢`}</dd></div>
        <div><dt>Status</dt><dd>{market.resolved ? "Resolved" : "Open"}</dd></div>
        {market.authority && <div><dt>Opened by</dt><dd>{market.authority === publicKey?.toBase58() ? "Your wallet" : `${market.authority.slice(0, 4)}…${market.authority.slice(-4)}`}</dd></div>}
      </dl> : <p>No devnet market is open for this contract yet.</p>}
      {market.readAt && <small>Read from chain state at <time dateTime={market.readAt}>{new Date(market.readAt).toLocaleString()}</time></small>}
    </> : !status && <p>Reading the Solana market…</p>}
    {!connected ? <p>{solanaWallets.length ? solanaWallets.map(w =>
      <button key={w.adapter.name} type="button" onClick={() => select(w.adapter.name)}>Connect {w.adapter.name}</button>)
      : "Install Phantom or Solflare and switch it to devnet to take a position."}</p>
      : <p>
        <small>Wallet {publicKey?.toBase58().slice(0, 4)}…{publicKey?.toBase58().slice(-4)} · devnet test funds only</small>{" "}
        <button type="button" disabled={busy} onClick={faucet}>Get devnet USDC</button>{" "}
        {market && !market.exists && !venueOpen && <small>The venue contract is closed, so no devnet market can be opened.</small>}
        {market && !market.exists && venueOpen && <button type="button" disabled={busy} onClick={() => run("Opening the market…", { action: "build_open" })}>Open this market (100 devnet USDC)</button>}
        {market?.exists && !market.resolved && <>
          <button type="button" disabled={busy} onClick={() => run("Buying YES…", { action: "build_buy", side: "yes", usdc: 10 })}>Buy YES · 10 USDC</button>{" "}
          <button type="button" disabled={busy} onClick={() => run("Buying NO…", { action: "build_buy", side: "no", usdc: 10 })}>Buy NO · 10 USDC</button>
        </>}
      </p>}
    {sent && <p>{sent.confirmed ? "Confirmed on devnet" : "Sent to devnet"} · <a href={`https://explorer.solana.com/tx/${sent.signature}?cluster=devnet`} target="_blank" rel="noopener noreferrer">{sent.signature.slice(0, 12)}…</a></p>}
    {status && <p className="ft-note">{status}</p>}
  </section>;
}

export function SolanaLeg({ card }: { card: Card }) {
  const wallets = useMemo(() => [], []);
  return <ConnectionProvider endpoint={DEVNET_RPC}>
    <WalletProvider wallets={wallets}><Leg card={card} /></WalletProvider>
  </ConnectionProvider>;
}
