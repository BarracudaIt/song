import { useEffect, useRef, useState } from 'react'
import type { DailySong, SiteConfig } from '../../shared/types'
import {
  loadPlaylistSongs,
  searchDeezerPlaylists,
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
  const [query, setQuery] = useState('')
  const searchQuery = query.trim()
  const [results, setResults] = useState<PlaylistSummary[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [loading, setLoading] = useState<{ playlist: string; found: number; wanted: number } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  // Ricerca playlist con attesa breve mentre si scrive.
  useEffect(() => {
    if (searchQuery.length < 2) {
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
          const items = await searchDeezerPlaylists(searchQuery, controller.signal)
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
  }, [searchQuery])

  async function handlePlay(playlist: PlaylistSummary) {
    if (loading) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPlayError(null)
    const wanted = Math.max(1, Math.min(10, config.settings.quickRounds))
    setLoading({ playlist: playlist.name, found: 0, wanted })
    try {
      const songs = await loadPlaylistSongs({
        playlistId: playlist.id,
        playlistName: playlist.name,
        count: wanted,
        settings: config.settings,
        signal: controller.signal,
        onProgress: (found, total) =>
          setLoading((current) =>
            current ? { ...current, found, wanted: total } : { playlist: playlist.name, found, wanted: total },
          ),
      })
      if (controller.signal.aborted) return
      if (songs.length === 0) {
        setPlayError(
          `Nessuna canzone giocabile trovata in «${playlist.name}». Servono testi e anteprime audio. Prova con un'altra playlist.`,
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
          Cerca una playlist pubblica su Deezer e scegli un risultato: il gioco usa le canzoni che
          contiene, con testi e anteprime audio preparati al momento. Non serve alcun account.
        </p>
      </div>

      <div className="playlist-panel">
        <div className="catalog-search playlist-search">
          <label className="catalog-search-box">
            <span className="sr-only">Cerca una playlist su Deezer</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cerca una playlist su Deezer (es. 90s rock)..."
              autoComplete="off"
            />
          </label>
          {searchQuery.length >= 2 && (
            <div className="catalog-results" aria-live="polite">
              {searching && <p className="catalog-no-results">Cerco playlist su Deezer...</p>}
              {!searching && searchError && (
                <p className="catalog-no-results" role="alert">
                  {searchError}
                </p>
              )}
              {!searching && !searchError && results && results.length === 0 && (
                <p className="catalog-no-results">
                  Nessuna playlist trovata per «{searchQuery}».
                </p>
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
                              {playlist.owner} · {playlist.tracks}{' '}
                              {playlist.tracks === 1 ? 'brano' : 'brani'}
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
              Scrivi almeno 2 lettere per cercare una playlist pubblica su Deezer.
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
              {loading.found > 0
                ? `Trovate ${loading.found} di ${loading.wanted} canzoni giocabili in «${loading.playlist}»...`
                : `Cerco testi e anteprime in «${loading.playlist}»...`}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
