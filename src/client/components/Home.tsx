import { useMemo, useState } from 'react'
import { formatDateIt, getActiveSongs } from '../../shared/game'
import type { DailyChallenge, DailySong, PlayerStats, SiteConfig } from '../../shared/types'
import { PlaylistSection } from './PlaylistSection'
import {
  IconArrowRight,
  IconArrowUpRight,
  IconBolt,
  IconCalendar,
  IconHeadphones,
  IconLock,
  IconMusic,
  IconPlay,
  IconSparkles,
  IconVolume,
  LogoMark,
} from '../ui'

const DEMO_BARS = [34, 58, 42, 76, 52, 90, 66, 46, 82, 60, 38, 72, 54, 88, 44, 64, 30, 50]
const THEME_TONES = ['tone-0', 'tone-1', 'tone-2', 'tone-3']

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function Home({
  config,
  stats,
  todayKey,
  todayChallenge,
  onQuick,
  onQuickSong,
  onPlayPlaylist,
  onDaily,
  onAdmin,
}: {
  config: SiteConfig
  stats: PlayerStats
  todayKey: string
  todayChallenge: DailyChallenge
  onQuick: (themeId: string | 'all') => void
  onQuickSong: (songId: string) => void
  onPlayPlaylist: (playlistId: string, playlistName: string, songs: DailySong[]) => void
  onDaily: () => void
  onAdmin: () => void
}) {
  const { settings } = config
  const activeSongs = getActiveSongs(config)
  const [query, setQuery] = useState('')
  const searchQuery = query.trim()
  const searchResults = useMemo(() => {
    const tokens = normalizeText(searchQuery).split(' ').filter(Boolean)
    if (tokens.length === 0) return []
    return activeSongs
      .filter((song) => {
        const haystack = normalizeText(`${song.title} ${song.artist} ${song.themeName}`)
        return tokens.every((token) => haystack.includes(token))
      })
      .sort((a, b) => a.title.localeCompare(b.title, 'it'))
  }, [activeSongs, searchQuery])
  const activeThemeIds = new Set(activeSongs.map((song) => song.themeId))
  const themes = config.themes.filter((theme) => theme.enabled && activeThemeIds.has(theme.id))
  const hasSongs = activeSongs.length > 0
  const todayBest = stats.dailyBest[todayKey]
  const quickBests = Object.values(stats.quickBest)
  const overallBest =
    quickBests.length > 0 ? Math.max(...quickBests.map((best) => best.score)) : null
  const dailyCount = todayChallenge.songs.length || settings.dailySongs
  const todayLabel = formatDateIt(todayKey, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  const scoreFormula = `${settings.basePoints} base + ${settings.streakBonus} per ogni risposta in serie`

  return (
    <div id="top" className="site">
      <header className="site-header">
        <div className="container header-inner">
          <a className="brand" href="#top" aria-label={`${settings.siteName}, torna all'inizio`}>
            <LogoMark />
            <span>{settings.siteName}</span>
          </a>
          <nav className="site-nav" aria-label="Navigazione principale">
            <a href="#daily" className="nav-link">
              Daily
            </a>
            <a href="#playlist" className="nav-link nav-link--wide">
              Playlist
            </a>
            <a href="#temi" className="nav-link nav-link--wide">
              Temi
            </a>
            <a href="#come-funziona" className="nav-link nav-link--wide">
              Come funziona
            </a>
            <button type="button" className="nav-admin" onClick={onAdmin}>
              <IconLock size={14} /> Admin
            </button>
            <button
              type="button"
              className="btn btn-primary btn-small nav-cta"
              onClick={() => onQuick('all')}
              disabled={!hasSongs}
            >
              Gioca
            </button>
          </nav>
        </div>
      </header>

      <main>
        <section className="container hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <span className="eyebrow">
              <span className="pulse-dot" aria-hidden="true" />
              Il quiz musicale lampo
            </span>
            <h1 id="hero-title">
              Conosci la canzone.
              <br />
              <em>Indovina la parola.</em>
            </h1>
            <p className="hero-lead">
              {settings.tagline} Solo orecchio, memoria e riflessi.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="btn btn-primary btn-large"
                onClick={() => onQuick('all')}
                disabled={!hasSongs}
              >
                <IconPlay size={18} /> Gioca una sfida
              </button>
              <a className="btn btn-outline btn-large" href="#daily">
                <IconCalendar size={18} /> Apri la daily
              </a>
            </div>
            <dl className="hero-stats">
              <div>
                <dt>Ascolto</dt>
                <dd>
                  {settings.listenSeconds}
                  <small>s</small>
                </dd>
              </div>
              <div>
                <dt>Risposta</dt>
                <dd>
                  {settings.guessSeconds}
                  <small>s</small>
                </dd>
              </div>
              <div>
                <dt>Record veloce</dt>
                <dd>{overallBest === null ? '—' : overallBest.toLocaleString('it-IT')}</dd>
              </div>
            </dl>
          </div>

          <div className="hero-art" aria-hidden="true">
            <div className="hero-orbit hero-orbit--one" />
            <div className="hero-orbit hero-orbit--two" />
            <div className="demo-card">
              <div className="demo-cover">
                <div className="demo-cover-top">
                  <span className="demo-round">Round 03</span>
                  <span className="demo-timer">{settings.listenSeconds}s</span>
                </div>
                <div className="demo-disc">
                  <span>
                    <IconMusic size={22} />
                  </span>
                </div>
                <div className="demo-eq">
                  {DEMO_BARS.map((height, index) => (
                    <span key={index} style={{ height: `${height}%` }} />
                  ))}
                </div>
                <div className="demo-cover-bottom">
                  <span className="demo-chip">
                    <IconLock size={12} /> Copertina e anteprima
                  </span>
                  <span>Daily · 10 brani</span>
                </div>
              </div>
              <div className="demo-body">
                <span className="demo-tag">Hit Inglesi</span>
                <p className="demo-lyric demo-lyric--heard">
                  I wanna feel the heat with <mark className="demo-last">somebody</mark>
                </p>
                <p className="demo-lyric">
                  Yeah, I wanna dance with <span className="demo-blank">?</span>
                </p>
                <div className="demo-progress">
                  <span />
                </div>
                <div className="demo-controls">
                  <span className="demo-ctrl-btn">
                    <IconPlay size={14} />
                  </span>
                  <IconVolume size={16} />
                  <span className="demo-ctrl-time">00:{String(settings.listenSeconds).padStart(2, '0')}</span>
                  <span className="demo-ctrl-answer">
                    <IconBolt size={14} /> {settings.guessSeconds}.0s
                  </span>
                </div>
              </div>
            </div>
            <div className="float-card float-card--score">
              <strong>+{settings.basePoints}</strong>
              <span>punti</span>
            </div>
            <div className="float-card float-card--daily">
              <span className="float-icon">
                <IconCalendar size={18} />
              </span>
              <div>
                <strong>Daily</strong>
                <span>{settings.dailySongs} canzoni</span>
              </div>
            </div>
          </div>
        </section>

        <section className="container" id="daily" aria-labelledby="daily-title">
          <div className="daily-card">
            <div className="daily-copy">
              <span className="eyebrow eyebrow--on-card">
                <IconCalendar size={15} /> Daily challenge · {todayLabel}
              </span>
              <h2 id="daily-title">
                {settings.dailySongs} canzoni. <em>Una sfida al giorno.</em>
              </h2>
              <p>
                La stessa sequenza per tutti, bilanciata tra i temi. Le sfide di ogni giorno
                restano nell'archivio: oggi si gioca, domani si ricomincia.
              </p>
              <div className="daily-meta">
                <span>
                  <IconHeadphones size={15} /> {settings.listenSeconds}s di ascolto
                </span>
                <span>
                  <IconBolt size={15} /> {settings.guessSeconds}s per pensare
                </span>
                <span>
                  <IconSparkles size={15} /> {dailyCount} brani
                </span>
              </div>
            </div>
            <div className="daily-action">
              <div className="daily-status">
                <span className="daily-status-label">
                  {todayBest ? 'Fatta oggi' : 'Non ancora giocata'}
                </span>
                <strong>
                  {todayBest
                    ? `${todayBest.score.toLocaleString('it-IT')} pt`
                    : 'Tocca a te'}
                </strong>
                <div className="daily-dots" aria-hidden="true">
                  {Array.from({ length: Math.min(20, Math.max(1, dailyCount)) }).map(
                    (_, index) => (
                      <span
                        key={index}
                        className={index < (todayBest?.correct ?? 0) ? 'is-done' : ''}
                      />
                    ),
                  )}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-large btn-block"
                onClick={onDaily}
                disabled={!hasSongs}
              >
                {todayBest ? 'Rigioca la daily' : 'Gioca la daily'}
                <IconArrowRight size={18} />
              </button>
              <span className="daily-footnote">
                {todayBest
                  ? `Miglior punteggio di oggi: ${todayBest.score.toLocaleString('it-IT')} pt`
                  : 'Cambia a mezzanotte, ora locale.'}
              </span>
            </div>
          </div>
        </section>

        <PlaylistSection config={config} onPlay={onPlayPlaylist} />

        <section className="container section" id="temi" aria-labelledby="themes-title">
          <div className="section-head">
            <div>
              <span className="eyebrow">Scegli il territorio</span>
              <h2 id="themes-title">
                Da dove <em>partiamo?</em>
              </h2>
            </div>
            <p>
              Ogni sfida veloce pesca {settings.quickRounds} brani a caso dal tema scelto. I
              brani non si ripetono finché non hai giocato tutto il catalogo. Cerca qui sotto un
              brano o un artista per giocarlo subito.
            </p>
          </div>

          <div className="catalog-search">
            <label className="catalog-search-box">
              <span className="sr-only">Cerca un brano o un artista</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cerca un brano o un artista..."
                autoComplete="off"
              />
            </label>
            {searchQuery && (
              <div className="catalog-results" aria-live="polite">
                {searchResults.length === 0 ? (
                  <p className="catalog-no-results">
                    Nessun brano trovato per «{searchQuery}».
                  </p>
                ) : (
                  <>
                    <p className="catalog-results-count">
                      {searchResults.length}{' '}
                      {searchResults.length === 1 ? 'brano trovato' : 'brani trovati'}
                    </p>
                    <ul className="catalog-results-list">
                      {searchResults.map((song) => (
                        <li key={song.id}>
                          <button
                            type="button"
                            className="catalog-result"
                            onClick={() => onQuickSong(song.id)}
                            aria-label={`Gioca ${song.title} di ${song.artist}`}
                          >
                            <span className="catalog-result-main">
                              <strong>{song.title}</strong>
                              <span>{song.artist}</span>
                            </span>
                            <span className="catalog-result-theme">{song.themeName}</span>
                            <span className="catalog-result-go" aria-hidden="true">
                              <IconPlay size={14} />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>

          {themes.length === 0 ? (
            <div className="empty-panel">
              <IconMusic size={26} />
              <h3>Nessun tema disponibile</h3>
              <p>Controlla la configurazione del sito.</p>
            </div>
          ) : (
            <div className="theme-grid">
              {themes.map((theme, index) => {
                const songs = activeSongs.filter((song) => song.themeId === theme.id)
                const best = stats.quickBest[theme.id]
                return (
                  <button
                    key={theme.id}
                    type="button"
                    className={`theme-card ${THEME_TONES[index % THEME_TONES.length]}`}
                    onClick={() => onQuick(theme.id)}
                    aria-label={`Gioca una sfida veloce nel tema ${theme.name}, ${songs.length} brani`}
                  >
                    <span className="theme-card-top">
                      <span className="theme-emoji" aria-hidden="true">
                        {theme.emoji}
                      </span>
                      <span className="theme-count">{songs.length} brani</span>
                    </span>
                    <span className="theme-card-body">
                      <span className="theme-name">{theme.name}</span>
                      <span className="theme-tagline">{theme.tagline}</span>
                    </span>
                    <span className="theme-card-foot">
                      <span className="theme-best">
                        {best
                          ? `Record ${best.score.toLocaleString('it-IT')} pt`
                          : `${settings.quickRounds} canzoni a caso`}
                      </span>
                      <span className="theme-go">
                        Gioca <IconArrowUpRight size={17} />
                      </span>
                    </span>
                    <span className="theme-watermark" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <section className="container section" id="come-funziona" aria-labelledby="how-title">
          <div className="section-head">
            <div>
              <span className="eyebrow">Regole semplici</span>
              <h2 id="how-title">
                Dieci secondi. <em>Poi altri dieci.</em>
              </h2>
            </div>
            <p>
              Nessuna classifica da server, nessun account: giochi contro il tempo e il tuo
              record resta su questo browser.
            </p>
          </div>
          <div className="how-grid">
            <article className="how-card">
              <span className="how-num">01</span>
              <span className="how-icon">
                <IconHeadphones size={22} />
              </span>
              <h3>Guarda e ascolta</h3>
              <p>
                L'anteprima audio ufficiale parte dal punto giusto e va per {settings.listenSeconds}{' '}
                secondi. Al posto del video vedi la copertina dell'album con artista e titolo. Il
                testo scorre per intero: le parole si accendono una alla volta, sincronizzate con
                la voce.
              </p>
            </article>
            <article className="how-card">
              <span className="how-num">02</span>
              <span className="how-icon">
                <IconBolt size={22} />
              </span>
              <h3>Indovina la lyrics</h3>
              <p>
                Alla fine dell'ascolto compare la strofa successiva con tutte le parole
                nascoste, un trattino per ogni lettera. Hai {settings.guessSeconds} secondi per
                pensare a come continua. Allo scadere del tempo il testo si svela: scegli
                Giusta o Sbagliata.
              </p>
            </article>
            <article className="how-card">
              <span className="how-num">03</span>
              <span className="how-icon">
                <IconSparkles size={22} />
              </span>
              <h3>Fai punti</h3>
              <p>
                Ogni risposta esatta vale {scoreFormula}. Restare in serie aumenta il punteggio.
                La daily somma {settings.dailySongs} canzoni.
              </p>
            </article>
          </div>
          <p className="how-note">
            <IconLock size={14} /> La musica arriva da un'anteprima audio ufficiale di 30
            secondi con i tempi allineati al testo. Se l'anteprima non è riproducibile, il round
            offre Riprova o Salta brano.
          </p>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-brand">
            <LogoMark small />
            <div>
              <strong>{settings.siteName}</strong>
              <span>{settings.tagline}</span>
            </div>
          </div>
          <div className="footer-links">
            <a href="#daily">Daily</a>
            <a href="#playlist">Playlist</a>
            <a href="#temi">Temi</a>
            <a href="#come-funziona">Come funziona</a>
            <button type="button" onClick={onAdmin}>
              Admin
            </button>
          </div>
          <span className="footer-note">
            Sito statico pronto per GitHub Pages · configurazione e colori dal pannello admin.
          </span>
        </div>
      </footer>
    </div>
  )
}
