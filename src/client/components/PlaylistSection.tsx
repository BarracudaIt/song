import { useEffect, useRef, useState } from 'react'
import type { DailySong, SiteConfig } from '../../shared/types'
import {
  loadPlaylistSongs,
  sanitizeYouTubeKey,
  searchYouTubePlaylists,
  type PlaylistSummary,
} from '../playlist'
import { IconMusic, IconPlay } from '../ui'

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Qualcosa non ha funzionato. Riprova.'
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
  const [loading, setLoading] = useState<{
    playlist: string
    stage: 'tracks' | 'search' | 'model' | 'sync'
    found: number
    total: number
    processed: number
    synced: number
    modelProgress?: number
  } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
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
    setLoading({
      playlist: playlist.name,
      stage: 'tracks',
      found: 0,
      total: playlist.tracks,
      processed: 0,
      synced: 0,
    })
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
            modelProgress: progress.modelProgress,
          })),
      })
      if (controller.signal.aborted) return
      if (songs.length === 0) {
        setPlayError(
          `Nessuna canzone giocabile trovata in «${playlist.name}». Servono anteprime audio su iTunes e testi su LRCLIB. Prova con un'altra playlist.`,
        )
        return
      }
      onPlay(playlist.id, playlist.name, songs)
    } catch (caught) {
      if (controller.signal.aborted) return
      setPlayError(errorMessage(caught))
    } finally {
      if (!controller.signal.aborted) setLoading(null)
    }
  }

  return (
    <section className="container section playlist-section" id="playlist" aria-labelledby="playlist-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">Nuova categoria</span>
          <h2 id="playlist-title">
            Gioca da una <em>playlist</em>
          </h2>
        </div>
        <p>
          Cerca una playlist pubblica su YouTube e scegli un risultato: il gioco usa tutte le
          canzoni disponibili della playlist, con la copertina, l&apos;anteprima audio e il testo.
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
            {loading && (
              <p className="playlist-progress" role="status">
                <span className="spinner" />{' '}
                {loading.stage === 'model'
                  ? `Scarico il modello vocale per sincronizzare il testo (una volta sola, circa 220 MB): ${Math.round((loading.modelProgress ?? 0) * 100)}%...`
                  : loading.stage === 'sync'
                    ? `Sincronizzo il testo: ${loading.processed} di ${loading.total} brani, ${loading.synced} con parole sincronizzate...`
                    : loading.stage === 'search' && loading.total > 0
                      ? `Cerco audio e testi: ${loading.processed} di ${loading.total} brani, ${loading.found} trovati...`
                      : `Leggo i brani di «${loading.playlist}»...`}
              </p>
            )}
            <p className="playlist-hint">
              La chiave API YouTube è configurata nel pannello Admin (Generali → Chiave YouTube).
            </p>
          </div>
        )}
      </div>
    </section>
  )
}
