import { useMemo, useState } from 'react'
import {
  formatDateIt,
  generateDailyChallenge,
  getActiveSongs,
  randomSalt,
} from '../../shared/game'
import type { DailyChallenge, SiteConfig } from '../../shared/types'
import {
  IconCalendar,
  IconChevronDown,
  IconExternal,
  IconRefresh,
} from '../ui'

export type EditDraft = (mutator: (next: SiteConfig) => void) => void

export function SongsTab({ draft }: { draft: SiteConfig }) {
  const [query, setQuery] = useState('')
  const [themeFilter, setThemeFilter] = useState<string>('all')

  const themeMap = useMemo(
    () => new Map(draft.themes.map((theme) => [theme.id, theme])),
    [draft.themes],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return draft.songs.filter((song) => {
      if (themeFilter !== 'all' && song.themeId !== themeFilter) return false
      if (!q) return true
      return [song.title, song.artist, song.answer, song.lyric, song.guessLyric]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [draft.songs, query, themeFilter])

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Catalogo brani</h2>
          <p>
            {draft.songs.length} brani totali · {draft.songs.filter((song) => song.enabled).length}{' '}
            attivi. Il catalogo è in sola lettura: i brani cambiano solo con una nuova versione
            del sito.
          </p>
        </div>
      </div>

      <div className="filter-bar">
        <label className="search-field">
          <span className="sr-only">Cerca brani</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cerca per titolo, artista, risposta..."
          />
        </label>
        <label className="select-field">
          <span className="sr-only">Filtra per tema</span>
          <select value={themeFilter} onChange={(event) => setThemeFilter(event.target.value)}>
            <option value="all">Tutti i temi</option>
            {draft.themes.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.emoji} {theme.name}
              </option>
            ))}
          </select>
        </label>
        <span className="filter-count">{filtered.length} risultati</span>
      </div>

      <div className="song-list">
        {filtered.length === 0 && (
          <p className="admin-empty">Nessun brano corrisponde ai filtri.</p>
        )}
        {filtered.map((song) => {
          const theme = themeMap.get(song.themeId)
          return (
            <div key={song.id} className={`song-row${song.enabled ? '' : ' is-off'}`}>
              <div className="song-row-main">
                <strong>{song.title}</strong>
                <span>
                  {theme?.emoji ?? '🎵'} {theme?.name ?? song.themeId} · {song.artist}
                </span>
                <code className="song-lyric-mini">
                  {song.lyric}
                  {' → '}
                  {song.guessLyric.replace('___', `[${song.answer}]`)}
                </code>
              </div>
              <div className="song-row-meta">
                <span className="meta-chip">▶ {song.start}s</span>
                <span className="meta-chip">Risposta: {song.answer}</span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function DailyTab({
  draft,
  onEdit,
  todayKey,
}: {
  draft: SiteConfig
  onEdit: EditDraft
  todayKey: string
}) {
  const [genDate, setGenDate] = useState(todayKey)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const dailies = useMemo(
    () =>
      Object.values(draft.dailyChallenges).sort((a, b) => b.date.localeCompare(a.date)),
    [draft.dailyChallenges],
  )
  const activeSongs = useMemo(() => getActiveSongs(draft), [draft])
  const todayExists = Boolean(draft.dailyChallenges[todayKey])

  function archive(date: string, replace: boolean) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setMessage({ kind: 'error', text: 'Scegli una data valida.' })
      return
    }
    if (activeSongs.length === 0) {
      setMessage({
        kind: 'error',
        text: 'Attiva almeno un brano in un tema attivo prima di generare una daily.',
      })
      return
    }
    if (draft.dailyChallenges[date]) {
      if (!replace) {
        setMessage({
          kind: 'error',
          text: `La daily del ${formatDateIt(date)} esiste già. Usa "Rigenera" per sostituirla.`,
        })
        return
      }
      if (!window.confirm(`Rigenerare la daily del ${formatDateIt(date)}? La composizione attuale verrà sostituita.`))
        return
    }
    const challenge = generateDailyChallenge(draft, date, {
      salt: randomSalt(),
      source: 'admin',
      createdAt: new Date().toISOString(),
    })
    if (challenge.songs.length === 0) {
      setMessage({ kind: 'error', text: 'Nessun brano attivo disponibile per questa daily.' })
      return
    }
    onEdit((next) => {
      next.dailyChallenges[date] = challenge
    })
    setExpanded(date)
    const requested = draft.settings.dailySongs
    const extra =
      challenge.songs.length < requested
        ? ` (brani attivi insufficienti per arrivare a ${requested}: la sfida ne ha ${challenge.songs.length})`
        : ''
    setMessage({
      kind: 'ok',
      text: `Daily del ${formatDateIt(date)} archiviata con ${challenge.songs.length} brani${extra}. Premi "Salva modifiche" per pubblicarla.`,
    })
  }

  function regenerate(entry: DailyChallenge) {
    archive(entry.date, true)
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Daily challenge e archivio</h2>
          <p>
            Ogni daily è una fotografia di {draft.settings.dailySongs} canzoni. L'archivio
            conserva tutte le sfide: rigenerare una data la sostituisce, le altre restano.
          </p>
        </div>
      </div>

      <div className="daily-admin-tools">
        <div className="daily-gen-card">
          <span className="panel-kicker">Genera una sfida</span>
          <h3>Archivia una data</h3>
          <p>
            La selezione è bilanciata tra i temi attivi e usa i brani attivi del catalogo.{' '}
            {activeSongs.length < draft.settings.dailySongs
              ? `Attenzione: ci sono ${activeSongs.length} brani attivi, meno di ${draft.settings.dailySongs}.`
              : `Brani attivi disponibili: ${activeSongs.length}.`}
          </p>
          <div className="daily-gen-form">
            <label className="field">
              <span>Data della challenge</span>
              <input
                type="date"
                value={genDate}
                onChange={(event) => setGenDate(event.target.value)}
              />
            </label>
            <div className="daily-gen-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => archive(genDate, Boolean(draft.dailyChallenges[genDate]))}
              >
                <IconCalendar size={18} /> {draft.dailyChallenges[genDate] ? 'Rigenera data' : 'Genera e archivia'}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => {
                  setGenDate(todayKey)
                  if (!todayExists) archive(todayKey, false)
                }}
              >
                Oggi
              </button>
            </div>
          </div>
          {!todayExists && (
            <p className="daily-admin-warning">
              La daily di oggi ({formatDateIt(todayKey)}) non è ancora nell'archivio. Puoi
              generarla ora: senza archivio il gioco usa comunque una selezione deterministica
              uguale per tutti.
            </p>
          )}
        </div>

        <div className="daily-gen-card daily-gen-card--stats">
          <span className="panel-kicker">Archivio</span>
          <strong className="daily-big-number">{dailies.length}</strong>
          <span className="daily-big-label">giorni conservati</span>
          <p>
            Le challenge archiviate usano copie complete dei brani: restano giocabili anche se
            in futuro il catalogo cambia.
          </p>
        </div>
      </div>

      {message && (
        <div
          className={`admin-alert ${message.kind === 'ok' ? 'admin-alert--ok' : 'admin-alert--error'}`}
          role={message.kind === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </div>
      )}

      <div className="daily-archive">
        {dailies.length === 0 && (
          <p className="admin-empty">
            Nessuna daily archiviata. Genera quella di oggi per iniziare l'archivio.
          </p>
        )}
        {dailies.map((entry) => {
          const open = expanded === entry.date
          return (
            <article key={entry.date} className={`daily-entry${entry.date === todayKey ? ' is-today' : ''}`}>
              <div className="daily-entry-head">
                <div className="daily-entry-date">
                  <strong>{formatDateIt(entry.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong>
                  <span>
                    <code>{entry.date}</code> · {entry.songs.length} canzoni ·{' '}
                    {entry.source === 'admin' ? 'generata dal pannello' : 'automatica'}
                    {entry.date === todayKey ? ' · oggi' : ''}
                  </span>
                </div>
                <div className="daily-entry-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => setExpanded(open ? null : entry.date)}
                    aria-expanded={open}
                  >
                    {open ? 'Nascondi brani' : 'Mostra brani'}
                    <IconChevronDown size={16} className={open ? 'icon-rotate' : ''} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-small"
                    onClick={() => regenerate(entry)}
                  >
                    <IconRefresh size={15} /> Rigenera
                  </button>
                </div>
              </div>
              {open && (
                <ol className="daily-entry-songs">
                  {entry.songs.map((song, index) => (
                    <li key={`${entry.date}-${song.id}-${index}`}>
                      <span className="daily-song-index">{String(index + 1).padStart(2, '0')}</span>
                      <div>
                        <strong>{song.title}</strong>
                        <span>
                          {song.artist} · {song.themeName}
                        </span>
                      </div>
                      <code>{song.answer}</code>
                    </li>
                  ))}
                </ol>
              )}
            </article>
          )
        })}
      </div>
    </div>
  )
}
