import type { ForecastChange } from "@/lib/foreteller/change";
import type { Card, Evidence, NflGameStatus, PickForecast } from "@/lib/foreteller/types";
import { canonicalMarketUrl } from "./client";
import { OddsChart, oddsSeries } from "./OddsChart";
import { SolanaLeg } from "./SolanaLeg";

export const percent = (n: number) => new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 }).format(n);
const cents = (n: number | null) => n === null ? "Unavailable" : `${Number((n * 100).toFixed(2))}¢`;
export function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(+date) ? "Time unavailable" : date.toLocaleString(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
}
function Time({ value }: { value: string }) { return <time dateTime={value}>{timeLabel(value)}</time>; }

function SourceList({ sources }: { sources: (Omit<Evidence, "detail"> & { detail?: string })[] }) {
  return <ul className="ft-sources">{sources.map((source, i) => {
    let address: URL | null = null;
    try { const url = new URL(source.url); if (url.protocol === "https:" || url.protocol === "http:") address = url; } catch {}
    return <li key={source.id ?? i}>
      {address ? <a href={address.href} target="_blank" rel="noopener noreferrer">{source.label}</a> : <strong>{source.label}</strong>}
      {source.at && <small><Time value={source.at} /></small>}
      {source.detail && <p>{source.detail}</p>}
    </li>;
  })}</ul>;
}

export function finalScoreline(game: Extract<NflGameStatus, { phase: "final" }>) {
  return `${game.away} ${game.score.away} · ${game.home} ${game.score.home}`;
}

function NflStatus({ game }: { game: NflGameStatus }) {
  return <section className="ft-section">
    {game.phase === "pregame" ? <>
      <h3>{game.projection ? "ESPN pregame projection" : "Scheduled kickoff"}</h3>
      <p>{game.away} at {game.home} · <Time value={game.startsAt} /></p>
      {game.projection ? <dl className="ft-book">
        <div><dt>{game.away} win</dt><dd>{percent(game.projection.away)}</dd></div>
        <div><dt>{game.home} win</dt><dd>{percent(game.projection.home)}</dd></div>
      </dl> : <p>Pregame probabilities are unavailable.</p>}
    </> : <>
      <h3>Final score</h3>
      <p>{finalScoreline(game)}</p>
    </>}
    <small><a href={game.url} target="_blank" rel="noopener noreferrer">ESPN game summary</a> · Checked <Time value={game.checkedAt} /></small>
  </section>;
}

export function ForecastChangeView({ change, outcome }: { change: ForecastChange; outcome: string }) {
  if ("unavailable" in change) return <p role="status">{change.unavailable}</p>;
  const signed = (n: number) => (n > 0 ? "+" : "") + n.toFixed(1);
  return <section className="ft-comparison" aria-label="Forecast comparison">
    {change.modelChanged && <p>The model or its event mapping changed between these reads.</p>}
    {(change.modelPoints !== null || change.venuePoints !== null) && <dl className="ft-book">
      {change.modelPoints !== null && <div><dt>Model change</dt><dd>{signed(change.modelPoints)} percentage points</dd></div>}
      {change.venuePoints !== null && <div><dt>Venue midpoint change</dt><dd>{signed(change.venuePoints)} percentage points</dd></div>}
    </dl>}
    {[change.baseline, change.latest].map((read, i) => <div className="ft-comparison-read" key={i}>
      <strong>{i ? "Latest read" : "Earlier read"} · <Time value={read.at} /></strong>
      <p>{read.result ? "Settled " + read.result : read.call?.probability != null ? percent(read.call.probability) :
        read.call?.direction ? "Leans " + read.call.direction + " " + outcome : "Independent estimate unavailable"}
        {read.call && <> · <Time value={read.call.asOf} /></>}</p>
      <p>{read.quote ? <>Venue midpoint {percent(read.quote.probability)} · <Time value={read.quote.asOf} /></> : "Venue midpoint unavailable for this read."}</p>
      <p>{read.call?.rationale || read.note}</p>
      {!!read.call?.sources.length && <details><summary>Evidence for this read</summary><SourceList sources={read.call.sources} /></details>}
    </div>)}
  </section>;
}

// Odds as printed, capped at ">99%" / "<1%" so a market price never reads as a certainty.
export function oddsLabel(p: number) {
  if (p >= 0.995) return ">99%";
  if (p <= 0.005) return "<1%";
  return `${(p * 100).toFixed(p >= 0.1 && p <= 0.9 ? 0 : 1).replace(/\.0$/, "")}%`;
}
// One number, or "60–64%" when Kalshi and Polymarket disagree on the same outcome.
export function shown(f: Pick<PickForecast, "probability" | "range">) {
  const [lo, hi] = f.range?.map(oddsLabel) ?? [];
  return lo && hi && lo !== hi ? `${lo.replace(/%$/, "")}–${hi}` : oddsLabel(f.probability);
}
// Plain-language read, the way election desks headline a race: "Patriots 62% to win". The verb only
// fits a two-way contest led by a named side; a lone event or a "Not X" complement reads "<outcome> 62%".
export const oddsHeadline = (f: Pick<PickForecast, "outcome" | "probability"> & Partial<PickForecast>, contest = false) =>
  `${f.outcome} ${shown(f)}${contest && !/^not\s/i.test(f.outcome) ? " to win" : ""}`;

const decided = (m: Card["market"]) => !!m && (m.result != null || ["settled", "void", "determined"].includes(m.status));
// Ref T9043: the card's headline. An open game reads the model estimate, else its latest priced reading
// (the odds line's end point). A finished game never headlines its result as a forecast: it shows the
// last reading before kickoff as its final forecast. With no known kickoff or no reading before it, the
// earliest reading not yet decided may be in play, so it is only the earliest reading. A decided price
// shows only as the settled price.
export function cardHeadline(card: Card): { text: string; final?: "Final forecast" | "Earliest reading" | "Settled price" } | null {
  const { estimate, market } = card;
  const outcome = market?.outcome || estimate?.event || market?.question;
  if (!outcome) return null;
  const contest = !!(estimate?.game || card.nflGameStatus || card.nflOutlook);
  const head = (probability: number) => oddsHeadline({ outcome, probability }, contest);
  const points = oddsSeries(card);
  if (!(card.nflGameStatus?.phase === "final" || decided(market) || estimate?.game?.state === "post")) {
    const p = estimate?.probability ?? points.at(-1)?.p;
    return p == null ? null : { text: head(p) };
  }
  const kickoff = Date.parse(estimate?.game?.startsAt ?? card.nflGameStatus?.startsAt ?? "");
  const before = points.filter(pt => pt.at < kickoff).at(-1);
  if (before) return { text: head(before.p), final: "Final forecast" };
  const open = points.find(pt => pt.p > 0.03 && pt.p < 0.97);
  if (open) return { text: head(open.p), final: "Earliest reading" };
  const last = points.at(-1);
  return last ? { text: head(last.p), final: "Settled price" } : null;
}

export function ForecastCard({ card, shared = false }: { card: Card; shared?: boolean }) {
  const { estimate, market, history, nflOutlook } = card;
  const title = market?.outcome || estimate?.event || market?.question;
  const previous = history[1];
  const venue = market?.venue === "kalshi" ? "Kalshi" : "Polymarket";
  const contractUrl = market && canonicalMarketUrl(market.url);
  const game = estimate?.game;
  const headline = cardHeadline(card);
  return <article className="ft-card">
    {title && <header className="ft-call">
      {headline && <p className="ft-headline">{headline.final && <em className="ft-final">{headline.final}</em>}{headline.text}</p>}
      {market && market.question !== title && <p className="ft-question">{market.question}</p>}
      <h2>{title}</h2>
      {estimate?.probability != null ? <p className="ft-probability"><strong>{percent(estimate.probability)}</strong> chance <span>as of <Time value={estimate.asOf} /></span></p>
        : estimate?.direction ? <p><strong>Rosana leans {estimate.direction} {market?.outcome}</strong> · <Time value={estimate.asOf} /></p>
        : card.nflGameStatus?.phase !== "final" && <p>Independent estimate unavailable{estimate?.asOf && <> as of <Time value={estimate.asOf} /></>}.</p>}
      {previous?.probability != null && <small>Previously {percent(previous.probability)} on <Time value={previous.at} /></small>}
      {game?.state === "pre" && <p>Pregame</p>}
      {game && game.state !== "pre" && <p>{game.awayTeam} {game.awayScore} · {game.homeTeam} {game.homeScore}
        {game.state === "in" && <> · Period {game.period}, {Math.floor(game.clockSeconds / 60)}:{String(game.clockSeconds % 60).padStart(2, "0")}</>}</p>}
    </header>}
    <OddsChart card={card} />
    {card.note && <p className="ft-note">{card.note}</p>}
    {nflOutlook && <section className="ft-section" data-nfl-outlook>
      <h3>ESPN game outlook</h3>
      <p>{nflOutlook.away.name} {nflOutlook.away.score} · {nflOutlook.home.name} {nflOutlook.home.score}
        {" · "}{nflOutlook.period <= 4 ? "Q" + nflOutlook.period : "OT" + (nflOutlook.period - 4)} {nflOutlook.clock}</p>
      <dl className="ft-book">
        {[nflOutlook.home, nflOutlook.away].map(team => team.probability != null &&
          <div key={team.name}><dt>{team.name} win</dt><dd>{percent(team.probability)}</dd></div>)}
        {nflOutlook.tieProbability != null && <div><dt>Tie</dt><dd>{percent(nflOutlook.tieProbability)}</dd></div>}
      </dl>
      {nflOutlook.play && <p>{nflOutlook.play}</p>}
      <small><a href={nflOutlook.url} target="_blank" rel="noopener noreferrer">ESPN play-by-play</a> · As of <Time value={nflOutlook.asOf} /></small>
    </section>}
    {card.nflGameStatus && <NflStatus game={card.nflGameStatus} />}
    {nflOutlook === null && <p className="ft-note">ESPN game update unavailable.</p>}
    {estimate?.range && <p>Model sensitivity range · {percent(estimate.range[0])}–{percent(estimate.range[1])}</p>}
    {estimate && <div className="ft-analysis">
      {estimate.rationale && <section><h3>Why this estimate</h3><p>{estimate.rationale}</p></section>}
      {estimate.counterargument && <section><h3>The counterargument</h3><p>{estimate.counterargument}</p></section>}
      {estimate.next && <section><h3>What could change it</h3><p>{estimate.next}</p></section>}
    </div>}
    {market && <section className="ft-section">
      <h3>{venue} contract</h3>
      <dl className="ft-book">
        <div><dt>YES bid</dt><dd>{cents(market.bid)}</dd></div>
        <div><dt>YES ask</dt><dd>{cents(market.ask)}</dd></div>
        <div><dt>Venue status</dt><dd>{market.status}</dd></div>
      </dl>
      {market.quotedAt && <small>Quote as of <Time value={market.quotedAt} /></small>}
      {market.result && <p>Venue result <strong>{market.result.toUpperCase()}</strong></p>}
      <details><summary>Contract rules and closing time</summary>
        <p className="ft-rules">{market.rules || "Rules unavailable."}</p>
        {market.closeAt && <p>Closes <Time value={market.closeAt} /></p>}
        {contractUrl && <a href={contractUrl} target="_blank" rel="noopener noreferrer">Open contract on {venue}</a>}
      </details>
    </section>}
    {market && !shared && <SolanaLeg card={card} />}
    {!shared && card.observation && <section className="ft-section ft-private" id="private-observation">
      <h3>Your {card.observation.source === "camera" ? "camera" : "scoreboard"} observation</h3>
      <small><Time value={card.observation.at} /></small><p>{card.observation.detail}</p>
      {card.observation.probability != null && <p>Provisional estimate {percent(card.observation.probability)}</p>}
    </section>}
    {!!estimate?.sources.length && <section className="ft-section"><h3>Sources</h3><SourceList sources={estimate.sources} /></section>}
    {!!card.leads?.length && <section className="ft-section"><h3>Unconfirmed reports</h3><SourceList sources={card.leads} /></section>}
    {card.coverage && <p className="ft-note">{card.coverage}</p>}
    {history.length > 0 && <details className="ft-section"><summary>{nflOutlook !== undefined || card.nflGameStatus ? "Contract forecast history" : "Why did this change?"} ({history.length})</summary>
      <ol className="ft-timeline">{history.map((row, i) => <li key={i}>
        <small><Time value={row.at} /></small><strong>{row.probability != null ? percent(row.probability) : row.direction ? "Leans " + row.direction + " " + (row.outcome ?? market?.outcome ?? "this outcome") : "Estimate unavailable"}</strong><p>{row.rationale}</p>
      </li>)}</ol>
    </details>}
    {estimate?.model && <small className="ft-model">Model · {estimate.model}</small>}
  </article>;
}
