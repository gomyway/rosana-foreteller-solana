/**
 * Ref T8831: the public, read-only ledger of Foreteller forecasts committed on Solana devnet, so anyone
 * (a hackathon judge included) can audit the track record without signing in (PUBLIC_PATHS in
 * lib/auth/tierGate.ts). A route, not a page: every page renders inside the root layout's AuthGate.
 * Rows carry the market id, quote, probability or abstention, timestamps, hash and devnet transaction;
 * never a person or the question text. `?format=json` returns the stored records for recomputing hashes.
 */
import { committedLedger, getCommitment, type CommitmentRow } from "@/lib/foreteller/store";
import { explorerUrl } from "@/lib/foreteller/commit/solana";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Record_ = {
  venue: string | null;
  contract_id: string;
  quote: { bid: number | null; ask: number | null } | null;
  quote_read_at: string | null;
  probability: number | null;
  abstention: string | null;
  forecast_at: string;
  model?: string | null;
};

function reading(rec: Record_) {
  if (rec.probability === null) return `abstained: ${esc(rec.abstention)}`;
  if (rec.model === "ESPN final score" || rec.model === "Official election result") {
    if (rec.probability === 0) return `${rec.model}: selected side lost`;
    if (rec.probability === 1) return `${rec.model}: selected side won`;
  }
  return `Forecast ${(rec.probability * 100).toFixed(1)}%`;
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const hash = params.get("hash");
  let rows: CommitmentRow[];
  if (hash === null) {
    rows = await committedLedger(200);
  } else {
    if (!/^[0-9a-f]{64}$/.test(hash)) return Response.json({ error: "Invalid commitment hash." }, { status: 400 });
    const row = await getCommitment(hash);
    if (row?.status !== "committed") return Response.json({ error: "Committed record not found." }, { status: 404 });
    rows = [row];
  }
  if (params.get("format") === "json")
    return Response.json(
      {
        cluster: "devnet",
        verify: "sha256(record) equals hash, and the devnet transaction's memo equals hash",
        commitments: rows.map((r) => ({
          hash: r.hash,
          record: r.record,
          signature: r.signature,
          signer: r.signer,
          committed_at: r.committedAt,
          explorer_url: r.signature ? explorerUrl(r.signature) : null,
        })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  const body = rows
    .map((r) => {
      const rec = JSON.parse(r.record) as Record_;
      const quote = rec.quote ? `${rec.quote.bid ?? "–"} / ${rec.quote.ask ?? "–"}` : "–";
      return `<tr><td>${esc(rec.venue ?? "event")}<br><code>${esc(rec.contract_id)}</code></td>
<td>${esc(quote)}<br><small>${esc(rec.quote_read_at ?? "")}</small></td><td>${reading(rec)}</td>
<td>${esc(rec.forecast_at)}</td><td>${esc(r.committedAt)}</td><td><a href="?hash=${esc(r.hash)}"><code>${esc(r.hash)}</code></a></td>
<td><a href="${esc(r.signature ? explorerUrl(r.signature) : "")}">${esc(r.signature?.slice(0, 12))}…</a></td></tr>`;
    })
    .join("\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Foreteller ledger · Solana devnet</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#222}table{border-collapse:collapse;width:100%}
td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left;vertical-align:top}code{font-size:12px;word-break:break-all}</style>
</head><body><h1>Foreteller forecast ledger</h1>
<p>Each entry is committed on Solana <b>devnet</b> as a Memo transaction
carrying the sha256 of its canonical record. Check one: sha256 of the record in <a href="?format=json${hash ? `&amp;hash=${hash}` : ""}">the JSON</a>
equals the hash, and the transaction's memo equals the hash. Quotes are venue bid / ask in dollars per contract.</p>
<table><thead><tr><th>Market</th><th>Venue quote / read at</th><th>Reading</th><th>As of</th>
<th>Committed at</th><th>sha256</th><th>Devnet tx</th></tr></thead><tbody>
${body || '<tr><td colspan="7">No committed forecasts yet.</td></tr>'}
</tbody></table></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}
