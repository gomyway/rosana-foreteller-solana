import { NextRequest, NextResponse } from "next/server";
import { rosanaSession } from "@/lib/rosana/gate";
import { selectionFrom, SelectionError } from "@/lib/foreteller/forecast";
import { getStored } from "@/lib/foreteller/store";
import { buildBuy, buildOpenMarket, confirmDevnet, devnetFaucet, solanaMarket, SolanaLegError } from "@/lib/foreteller/solana";

export const runtime = "nodejs";

// The Solana leg of a forecast already made through /api/rosana/foreteller: it reads
// the paired PREDICT pm-AMM market on devnet and returns UNSIGNED devnet transactions
// for the user's own wallet to sign. It never signs or sends anything itself.
export async function POST(req: NextRequest) {
  const gate = await rosanaSession(req);
  if (gate.refusal) return gate.refusal;
  try {
    const body = await req.json().catch(() => null);
    if (!body || Array.isArray(body) || typeof body !== "object") throw new SelectionError("Invalid request.");
    const { action } = body;
    if (action === "faucet") return NextResponse.json(await devnetFaucet(body.wallet));
    if (action === "confirm") return NextResponse.json(await confirmDevnet(body.signature));
    if (!["market", "build_open", "build_buy"].includes(action)) throw new SelectionError("Unknown Solana action.");
    const stored = await getStored(selectionFrom(body));
    if (!stored?.card) throw new SelectionError("Ask for the forecast first.");
    const card = stored.card;
    const result = action === "market" ? await solanaMarket(card)
      : action === "build_open" ? await buildOpenMarket(card, body.wallet)
      : await buildBuy(card, body.wallet, body.side, body.usdc);
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof SelectionError || e instanceof SolanaLegError) return NextResponse.json({ error: e.message }, { status: 400 });
    console.warn("[foreteller/solana] request failed", e instanceof Error ? e.message.slice(0, 200) : "error");
    return NextResponse.json({ error: "The Solana devnet market could not be reached. Try again shortly." }, { status: 503 });
  }
}
