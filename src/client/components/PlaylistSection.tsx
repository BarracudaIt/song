import { useEffect, useRef, useState } from 'react'
import type { DailySong, SiteConfig } from '../../shared/types'
import {
  loadPlaylistSongs,
  sanitizeYouTubeKey,
  searchYouTubePlaylists,
  type PlaylistSummary,
} from '../playlist'
import { IconMusic, IconPlay } from '../ui'
import { loadYouTubeApi } from './Game'

type LoadingState = {
  playlist: string
  stage: 'tracks' | 'search' | 'sync'
  found: number
  total: number
  processed: number
  synced: number
  ready: boolean
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Qualcosa non ha funzionato. Riprova.'
}

/** Apre (o riusa) il contesto audio del browser dentro il clic dell'utente. */
function openAudioContext(current: AudioContext | null): AudioContext | null {
  try {
    if (current && current.state !== 'closed') {
      void current.resume().catch(() => {})
      return current
    }
    const scope = window as unknown as {
      AudioContext?: typeof AudioContext
      webkitAudioContext?: typeof AudioContext
    }
    const Ctor = scope.AudioContext ?? scope.webkitAudioContext
    if (!Ctor) return null
    const ctx = new Ctor()
    void ctx.resume().catch(() => {})
    return ctx
  } catch {
    return null
  }
}

/** Suono di notifica: tre note che salgono, per dire che la playlist è pronta. */
function playReadyChime(ctx: AudioContext | null): void {
  if (!ctx || ctx.state === 'closed') return
  try {
    void ctx.resume().catch(() => {})
    const now = ctx.currentTime + 0.04
    const notes = [659.25, 783.99, 1046.5]
    notes.forEach((freq, index) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      const startAt = now + index * 0.17
      gain.gain.setValueAtTime(0.0001, startAt)
      gain.gain.exponentialRampToValueAtTime(0.3, startAt + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.6)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(startAt)
      osc.stop(startAt + 0.65)
    })
  } catch {
    // Se il suono non parte, la playlist è pronta lo stesso.
  }
}

export function PlaylistSection({
  config,
  onPlay,
}: {
  config: SiteConfig
  onPlay: (playlistId: string, playlistName: string, songs: DailySong[]) => void
}) {
  const apiKey = sanitizeYouTubeKey(config.youtubeApiKey ?? '')
  const [query, setQuery] = useState('')
  const searchQuery = query.trim()
  const [results, setResults] = useState<PlaylistSummary[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [loading, setLoading] = useState<LoadingState | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    }
  }, [])

  // Ricerca playlist con attesa breve mentre si scrive.
  useEffect(() => {
    if (!apiKey || searchQuery.length < 2) {
      setResults(null)
      setSearchError(null)
      setSearching(false)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    setSearching(true)
    setSearchError(null)
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const items = await searchYouTubePlaylists(apiKey, searchQuery, controller.signal)
          if (cancelled) return
          setResults(items)
        } catch (caught) {
          if (cancelled) return
          setSearchError(errorMessage(caught))
          setResults([])
        } finally {
          if (!cancelled) setSearching(false)
        }
      })()
    }, 450)
    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [apiKey, searchQuery])

  async function handlePlay(playlist: PlaylistSummary) {
    if (!apiKey || loading) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPlayError(null)
    // Il contesto audio nasce dentro il clic: così il suono di fine caricamento non viene bloccato.
    audioCtxRef.current = openAudioContext(audioCtxRef.current)
    const audioCtx = audioCtxRef.current
    setLoading({
      playlist: playlist.name,
      stage: 'tracks',
      found: 0,
      total: playlist.tracks,
      processed: 0,
      synced: 0,
      ready: false,
    })
    // Precarica l'API del player YouTube mentre il gioco prepara i testi.
    void loadYouTubeApi().catch(() => {})
    try {
      const songs = await loadPlaylistSongs({
        key: apiKey,
        playlistId: playlist.id,
        playlistName: playlist.name,
        settings: config.settings,
        listenSeconds: config.settings.listenSeconds,
        signal: controller.signal,
        onProgress: (progress) =>
          setLoading((current) => ({
            playlist: current?.playlist ?? playlist.name,
            stage: progress.stage,
            found: progress.found,
            total: progress.total || current?.total || 0,
            processed: progress.processed,
            synced: progress.synced,
            ready: false,
          })),
      })
      if (controller.signal.aborted) return
      if (songs.length === 0) {
        setPlayError(
          `Nessuna canzone giocabile trovata in «${playlist.name}». Servono video riproducibili e testi sincronizzati su LRCLIB. Prova con un'altra playlist.`,
        )
        return
      }
      setLoading((current) =>
        current
          ? {
              ...current,
              stage: 'sync',
              found: songs.length,
              synced: songs.length,
              processed: current.total,
              ready: true,
            }
          : current,
      )
      playReadyChime(audioCtx)
      // Lascia il tempo di sentire il suono e leggere "Playlist pronta!".
      await new Promise<void>((resolve) => window.setTimeout(resolve, 1700))
      if (controller.signal.aborted) return
      onPlay(playlist.id, playlist.name, songs)
    } catch (caught) {
      if (controller.signal.aborted) return
      setPlayError(errorMessage(caught))
    } finally {
      if (!controller.signal.aborted) setLoading(null)
    }
  }

  const progressPct = (() => {
    if (!loading) return 0
    if (loading.ready) return 100
    if (loading.stage === 'tracks') return loading.total > 0 ? 8 : 4
    const total = Math.max(1, loading.total)
    const ratio = Math.max(0, Math.min(1, loading.processed / total))
    if (loading.stage === 'search') return Math.round(10 + ratio * 75)
    return Math.round(85 + ratio * 15)
  })()

  const stageText = loading
    ? loading.ready
      ? `«${loading.playlist}» è pronta: si parte con il primo brano.`
      : loading.stage === 'tracks'
        ? loading.total > 0
          ? `Leggo i brani di «${loading.playlist}»: ${loading.total} trovati...`
          : `Leggo i brani di «${loading.playlist}»...`
        : loading.stage === 'search'
          ? `Cerco testo e sincronia: ${loading.processed} di ${loading.total} brani, ${loading.found} pronti...`
          : `Preparo i round: ${loading.processed} di ${loading.total} brani, ${loading.synced} con testo sincronizzato...`
    : ''

  return (
    <section className="container section playlist-section" id="playlist" aria-labelledby="playlist-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">Categoria</span>
          <h2 id="playlist-title">
            Gioca da una <em>playlist</em>
          </h2>
        </div>
        <p>
          Cerca una playlist pubblica su YouTube e scegli un risultato: il gioco usa le canzoni
          della playlist con testo sincronizzato, con il video e le parole che seguono la voce.
        </p>
      </div>

      <div className="playlist-panel">
        {!apiKey ? (
          <>
            <p className="playlist-note">
              La chiave API di YouTube non è ancora configurata. Aggiungila nel pannello{' '}
              <strong>Admin</strong>, sezione <strong>Generali → Chiave YouTube</strong>: serve una
              chiave gratuita di Google Cloud (inizia con <code>AIza...</code>), con{' '}
              <strong>YouTube Data API v3</strong> attiva. La chiave si salva con la configurazione
              del sito.
            </p>
            <p className="playlist-error" role="alert">
              La categoria Playlist si attiva appena inserisci la chiave nel pannello Admin.
            </p>
          </>
        ) : (
          <div className="catalog-search playlist-search">
            <label className="catalog-search-box">
              <span className="sr-only">Cerca una playlist su YouTube</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cerca una playlist su YouTube (es. 90s rock)..."
                autoComplete="off"
              />
            </label>
            {searchQuery.length >= 2 && (
              <div className="catalog-results" aria-live="polite">
                {searching && <p className="catalog-no-results">Cerco playlist su YouTube...</p>}
                {!searching && searchError && (
                  <p className="catalog-no-results" role="alert">
                    {searchError}
                  </p>
                )}
                {!searching && !searchError && results && results.length === 0 && (
                  <p className="catalog-no-results">Nessuna playlist trovata per «{searchQuery}».</p>
                )}
                {!searching && !searchError && results && results.length > 0 && (
                  <>
                    <p className="catalog-results-count">
                      {results.length} {results.length === 1 ? 'playlist trovata' : 'playlist trovate'}
                    </p>
                    <ul className="catalog-results-list">
                      {results.map((playlist) => (
                        <li key={playlist.id}>
                          <button
                            type="button"
                            className="catalog-result playlist-result"
                            onClick={() => void handlePlay(playlist)}
                            disabled={loading !== null}
                            aria-label={`Gioca con la playlist ${playlist.name}`}
                          >
                            <span className="playlist-result-cover">
                              {playlist.image ? (
                                <img src={playlist.image} alt="" loading="lazy" />
                              ) : (
                                <IconMusic size={16} />
                              )}
                            </span>
                            <span className="catalog-result-main">
                              <strong>{playlist.name}</strong>
                              <span>
                                {playlist.owner}
                                {playlist.tracks > 0
                                  ? ` · ${playlist.tracks} ${playlist.tracks === 1 ? 'brano' : 'brani'}`
                                  : ''}
                              </span>
                            </span>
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
            {searchQuery.length < 2 && (
              <p className="playlist-hint">
                Scrivi almeno 2 lettere per cercare una playlist pubblica su YouTube.
              </p>
            )}
            {playError && (
              <p className="playlist-error" role="alert">
                {playError}
              </p>
            )}
            <p className="playlist-hint">
              La chiave API YouTube è configurata nel pannello Admin (Generali → Chiave YouTube).
            </p>
          </div>
        )}
      </div>

      {loading && (
        <div
          className={`playlist-loading${loading.ready ? ' is-ready' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label="Caricamento playlist"
        >
          <div className="playlist-loading-card">
            <div className={`coffee-scene${loading.ready ? ' is-ready' : ''}`} aria-hidden="true">
              <div className="coffee-steam">
                <span />
                <span />
                <span />
              </div>
              <span className="coffee-handle" />
              <div className="coffee-cup">
                <span className="coffee-fill" />
              </div>
              <span className="coffee-saucer" />
            </div>
            <h3 className="playlist-loading-title">
              {loading.ready ? 'Playlist pronta!' : config.settings.playlistLoadingText}
            </h3>
            <p className="playlist-loading-sub" role="status" aria-live="polite">
              {stageText}
            </p>
            <div
              className="playlist-loading-bar"
              role="progressbar"
              aria-label="Caricamento playlist"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
            >
              <span style={{ width: `${progressPct}%` }} />
            </div>
            <div className="playlist-loading-meta">
              <span>{loading.ready ? 'Pronta' : 'Preparazione in corso'}</span>
              <strong>{progressPct}%</strong>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
