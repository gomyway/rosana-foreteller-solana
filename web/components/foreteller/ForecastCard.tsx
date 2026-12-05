import type { Card, Evidence, NflGameStatus } from "@/lib/foreteller/types";
import { canonicalMarketUrl } from "./client";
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

function SourceList({ sources }: { sources: Evidence[] }) {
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

export function ForecastCard({ card, shared = false }: { card: Card; shared?: boolean }) {
  const { estimate, market, history, nflOutlook } = card;
  const title = market?.outcome || estimate?.event || market?.question;
  const previous = history[1];
  const venue = market?.venue === "kalshi" ? "Kalshi" : "Polymarket";
  const contractUrl = market && canonicalMarketUrl(market.url);
  const game = estimate?.game;
  return <article className="ft-card">
    {title && <header className="ft-call">
      {market && market.question !== title && <p className="ft-question">{market.question}</p>}
      <h2>{title}</h2>
      {estimate?.probability != null ? <p className="ft-probability"><strong>{percent(estimate.probability)}</strong> chance <span>as of <Time value={estimate.asOf} /></span></p>
        : card.nflGameStatus?.phase !== "final" && <p>Independent estimate unavailable{estimate?.asOf && <> as of <Time value={estimate.asOf} /></>}.</p>}
      {previous?.probability != null && <small>Previously {percent(previous.probability)} on <Time value={previous.at} /></small>}
      {game?.state === "pre" && <p>Pregame</p>}
      {game && game.state !== "pre" && <p>{game.awayTeam} {game.awayScore} · {game.homeTeam} {game.homeScore}
        {game.state === "in" && <> · Period {game.period}, {Math.floor(game.clockSeconds / 60)}:{String(game.clockSeconds % 60).padStart(2, "0")}</>}</p>}
    </header>}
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
        <small><Time value={row.at} /></small><strong>{row.probability == null ? "Estimate unavailable" : percent(row.probability)}</strong><p>{row.rationale}</p>
      </li>)}</ol>
    </details>}
    {estimate?.model && <small className="ft-model">Model · {estimate.model}</small>}
  </article>;
}
