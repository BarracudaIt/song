import {
  formatDateIt,
  getRoundThemeName,
} from '../../shared/game'
import type { RoundResult, SiteConfig } from '../../shared/types'
import {
  IconArrowLeft,
  IconArrowRight,
  IconCheck,
  IconRefresh,
  IconSparkles,
  IconX,
} from '../ui'

export type SummaryData = {
  mode: 'quick' | 'daily'
  label: string
  themeId?: string
  date?: string
  results: RoundResult[]
  score: number
  correct: number
  total: number
  bestStreak: number
  accuracy: number
  bestScore: number
  isNewBest: boolean
}

export function SummaryScreen({
  config,
  summary,
  onReplay,
  onHome,
  onThemes,
}: {
  config: SiteConfig
  summary: SummaryData
  onReplay: () => void
  onHome: () => void
  onThemes: () => void
}) {
  const headline =
    summary.accuracy === 100
      ? 'Perfezione assoluta.'
      : summary.accuracy >= 60
        ? 'Ottimo orecchio.'
        : summary.accuracy > 0
          ? 'Ci sei quasi.'
          : 'La prossima è tua.'
  const eyebrow = summary.mode === 'daily' ? 'Daily completata' : 'Sfida completata'

  return (
    <main className="summary-shell">
      <button type="button" className="btn btn-ghost summary-back" onClick={onHome}>
        <IconArrowLeft size={18} /> Torna alla home
      </button>

      <section className="summary-card">
        <div className="summary-glow" aria-hidden="true" />
        <span className="eyebrow">
          <IconSparkles size={15} /> {eyebrow}
        </span>
        <h1>{headline}</h1>
        <p className="summary-mode">
          {summary.label}
          {summary.mode === 'daily' && summary.date
            ? ` · ${formatDateIt(summary.date, { day: 'numeric', month: 'long', year: 'numeric' })}`
            : ` · ${summary.total} canzoni`}
        </p>

        <div className="summary-score">
          <strong>{summary.score.toLocaleString('it-IT')}</strong>
          <span>punti</span>
          {summary.isNewBest && <em>Nuovo record!</em>}
        </div>

        <div className="summary-stats">
          <div>
            <span>Risposte esatte</span>
            <strong>
              {summary.correct}
              <small>/{summary.total}</small>
            </strong>
          </div>
          <div>
            <span>Serie migliore</span>
            <strong>
              {summary.bestStreak}
              <small> di fila</small>
            </strong>
          </div>
          <div>
            <span>Precisione</span>
            <strong>
              {summary.accuracy}
              <small>%</small>
            </strong>
          </div>
          <div>
            <span>Record personale</span>
            <strong>
              {summary.bestScore.toLocaleString('it-IT')}
              <small> pt</small>
            </strong>
          </div>
        </div>

        <div className="summary-actions">
          <button type="button" className="btn btn-primary" onClick={onReplay}>
            <IconRefresh size={18} />
            {summary.mode === 'daily' ? 'Rigioca la daily' : 'Gioca ancora'}
          </button>
          <button type="button" className="btn btn-outline" onClick={onThemes}>
            Cambia tema <IconArrowRight size={18} />
          </button>
        </div>
      </section>

      <section className="recap" aria-labelledby="recap-title">
        <div className="recap-head">
          <h2 id="recap-title">Riepilogo canzoni</h2>
          <span>
            {summary.total} round · {config.settings.listenSeconds}s ascolto ·{' '}
            {config.settings.guessSeconds}s risposta
          </span>
        </div>
        <ol className="recap-list">
          {summary.results.map((result, index) => (
            <li
              key={`${result.song.id}-${index}`}
              className={result.correct ? 'is-ok' : 'is-no'}
            >
              <span className="recap-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="recap-icon">
                {result.correct ? <IconCheck size={16} /> : <IconX size={16} />}
              </span>
              <div className="recap-main">
                <strong>{result.song.title}</strong>
                <span>
                  {result.song.artist} · {getRoundThemeName(result.song, config)}
                </span>
              </div>
              <div className="recap-answer">
                <span>{result.skipped ? 'Saltato' : 'Risposta'}</span>
                <strong>{result.song.answer}</strong>
              </div>
              <span className="recap-points">
                {result.skipped ? '—' : `+${result.points}`}
              </span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  )
}
