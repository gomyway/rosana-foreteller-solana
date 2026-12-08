import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { rosanaSession } from "@/lib/rosana/gate";
import { publishedSelection } from "@/lib/foreteller/featured-name";
import { nflGameView } from "@/lib/foreteller/nfl-outlook";
import { dailyEvents } from "@/lib/foreteller/daily";
import { timeCandidateBoard } from "@/lib/foreteller/candidate-board";
import { freshMarketMidpoint } from "@/lib/foreteller/quotes";
import { forecastRead } from "@/lib/foreteller/change";
import { comparisonTime, oddsScenario, resolveForecast, scenarioPoints, selectionFrom, SelectionError } from "@/lib/foreteller/forecast";
import { recordReading, setCamera, startTab, stopTab } from "@/lib/foreteller/observer";
import { changeSince, getStored, saveConfirmed, userSelections, viewCard, watch } from "@/lib/foreteller/store";
import { houseReading, HouseReadingError } from "@/lib/foreteller/house-reading";
import { houseSources } from "@/lib/foreteller/house-sources";
import { resolveScreenMarket } from "@/lib/foreteller/screen-market";
import { auspiciousDates, calendarNotes, eventCalendar, ForetellerCalendarError } from "@/lib/foreteller/calendar";
import { namingReading } from "@/lib/foreteller/naming";
import { interpretedBaziReading } from "@/lib/foreteller/bazi-interpretation";
import { commitForecast, retryDueCommitments, type Commitment } from "@/lib/foreteller/commit";

import { periodReading, seasonalCalendar, zodiacReading } from "@/lib/foreteller/seasons";
import { westernReading } from "@/lib/foreteller/western";

type Input = Record<string, unknown>;
const calendars = {
  auspicious_dates: (b: Input) => ({ reading: auspiciousDates(b.almanac), scope: "almanac" }),
  bazi: (b: Input) => ({ reading: interpretedBaziReading(b.births), scope: "bazi" }),
  event_calendar: (b: Input) => ({ reading: eventCalendar(b.birth, b.event), scope: "bazi" }),
  zodiac: (b: Input) => ({ reading: zodiacReading(b.birth, b.convention), scope: "zodiac" }),
  western_chart: (b: Input) => ({ reading: westernReading(b.birth), scope: "western" }),
  period_reading: (b: Input) => ({ reading: periodReading(b.period, b.birth), scope: "outlook" }),
  seasonal_calendar: (b: Input) => ({ reading: seasonalCalendar(b.period), scope: "seasons" }),
  naming: (b: Input) => ({ reading: namingReading(b.bazi, b.birth), scope: "naming" }),
} satisfies Record<string, (b: Input) => { reading: unknown; scope: Parameters<typeof calendarNotes>[0] }>;

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const gate = await rosanaSession(req);
  if (gate.refusal) return gate.refusal;
  const user = gate.session.user;
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return NextResponse.json({ error: "Expected JSON." }, { status: 415 });
  let personalReading = false;
  try {
    const body = await req.json().catch(() => null);
    if (!body || Array.isArray(body) || typeof body !== "object") throw new SelectionError("Invalid request.");
    if (body.expectedOwner !== undefined && body.expectedOwner !== user)
      return NextResponse.json(
        { error: "Rosana account changed. Connect the side panel again." },
        { status: 403 },
      );
    const { action } = body;
    if (action === "house_reading") {
      personalReading = true;
      return NextResponse.json(await houseReading(body.ratings, body.criticalConcern));
    }
    if (action === "house_source") {
      personalReading = true;
      return NextResponse.json(await houseSources(body.query, body.sourceKey, body.offset));
    }
    if (typeof action === "string" && Object.hasOwn(calendars, action)) {
      personalReading = true;
      const { reading, scope } = calendars[action as keyof typeof calendars](body);
      const knowledge = await calendarNotes(scope);
      return NextResponse.json({ reading, knowledge }, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "daily") return NextResponse.json(await dailyEvents());
    if (action === "list") return NextResponse.json({ watches: await userSelections(user) });
    if (
      !["forecast", "refresh", "watch", "unwatch", "camera", "stop_camera", "start_tab", "stop_tab", "observe"].includes(
        action,
      )
    )
      throw new SelectionError("Unknown forecast action.");
    const reading = action === "forecast" || action === "refresh";
    if (!reading && body.compareSince !== undefined) throw new SelectionError("Use a forecast to compare two reads.");
    const since = body.compareSince === undefined ? undefined : comparisonTime(body.compareSince, Date.now());
    const comparing = since !== undefined || body.compareLastRead === true;
    const points = action === "forecast" && body.scenarioPoints !== undefined ? scenarioPoints(body.scenarioPoints) : null;
    const screen = action === "forecast" && body.screenListing !== undefined
      ? await resolveScreenMarket(body.screenListing) : undefined;
    const selection = screen ? { query: screen.address } : await publishedSelection(selectionFrom(body));
    const cached = screen ? null : await getStored(selection);
    const start = new Date();
    let card = cached?.card;
    let refreshFailed = false;
    const needsFresh = reading || action === "watch";
    if (!card || (needsFresh && !cached?.fresh)) {
      try {
        card = await saveConfirmed(await resolveForecast(selection, screen?.markets), start);
      } catch (e) {
        if (!card || e instanceof SelectionError) throw e;
        refreshFailed = true;
        card = { ...card, note: "Live refresh unavailable. Showing the last confirmed update." };
      }
    }
    let token: string | undefined;
    if (action === "watch" || action === "unwatch") {
      if (body.alerts !== undefined && typeof body.alerts !== "boolean")
        throw new SelectionError("Invalid alert preference.");
      await watch(user, card, action === "watch", body.alerts);
    } else if (action === "camera" || action === "stop_camera") {
      await setCamera(user, card, action === "camera");
    } else if (action === "start_tab") {
      token = await startTab(user, card, body.sourceUrl);
    } else if (action === "stop_tab") {
      await stopTab(user, card, body.token);
    } else if (action === "observe") {
      if (typeof body.token !== "string" || typeof body.sourceUrl !== "string")
        throw new SelectionError("Start a scoreboard session first.");
      await recordReading(user, card, "website", body.token, body.reading, body.sourceUrl);
    }
    // Ref T8831: a forecast or abstention is committed on Solana devnet; a failed commit is kept pending
    // and retried by later requests, and never costs the forecast itself.
    let commitment: Commitment | null = null;
    if (action === "forecast" && !comparing) {
      commitment = await commitForecast(card, start).catch((e) => {
        console.warn("[foreteller] commitment not stored", e instanceof Error ? e.name : "error");
        return null;
      });
    }
    if (reading && !comparing) void retryDueCommitments().catch(() => undefined);
    const nflView = nflGameView(card.market ? [card.market] : card.choices);
    const [view, nfl] = await Promise.all([
      viewCard(body.shared === true && reading ? null : user, card, nflView.then((n) => n.nflGameStatus?.startsAt)),
      nflView,
    ]);
    const readAt = new Date().toISOString();
    const marketReference = reading && !refreshFailed ? freshMarketMidpoint(card, readAt) : null;
    const change = since === undefined ? undefined : refreshFailed ? { unavailable: "The current forecast could not be refreshed." }
      : await changeSince(forecastRead(card, readAt, marketReference), since);
    const board = reading && !refreshFailed && !view.market ? timeCandidateBoard(view.choices, readAt) : undefined;
    return NextResponse.json({
      card: { ...view, ...nfl, ...board },
      ...(reading && !refreshFailed && card.market ? { readAt } : {}),
      ...(change && { change }),
      ...(!gate.session.pilot && reading && (card.estimate?.direction || card.estimate?.range || board || comparing) ? {
        analysisReadout: await readFile(path.join(process.cwd(), "lib/agent/prompts/foreteller_readout.md"), "utf8"),
      } : {}),
      ...(marketReference ? { marketReference } : {}),
      ...(points === null
        ? {}
        : { scenario: refreshFailed ? { unavailable: "Live refresh unavailable, so there is no current baseline for this scenario." } : oddsScenario(card, points) }),
      ...(token ? { token } : {}),
      ...(action === "forecast" ? { commitment } : {}),
    });
  } catch (e) {
    if (e instanceof SelectionError || e instanceof HouseReadingError || e instanceof ForetellerCalendarError)
      return NextResponse.json({ error: e.message }, { status: 400 });
    console.warn("[foreteller] request failed", e instanceof Error ? e.name : "error");
    return NextResponse.json(
      { error: personalReading ? "Foreteller could not complete this reading. Try again shortly." : "Foreteller could not refresh this event. Try again shortly." },
      { status: 503 },
    );
  }
}
