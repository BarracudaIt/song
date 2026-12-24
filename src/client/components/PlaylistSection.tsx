import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DailySong, SiteConfig } from '../../shared/types'
import {
  SpotifyAuthError,
  beginSpotifyLogin,
  clearSpotifyTokens,
  completeSpotifyLogin,
  loadPlaylistSongs,
  readSpotifyClientId,
  readSpotifyTokens,
  searchSpotifyPlaylists,
  spotifyRedirectUri,
  writeSpotifyClientId,
  type SpotifyPlaylist,
  type SpotifyTokens,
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
  const [clientId, setClientId] = useState(() => readSpotifyClientId())
  const [clientDraft, setClientDraft] = useState(clientId)
  const [showSetup, setShowSetup] = useState(!clientId)
  const [tokens, setTokens] = useState<SpotifyTokens | null>(() => readSpotifyTokens())
  const [authError, setAuthError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const searchQuery = query.trim()
  const [results, setResults] = useState<SpotifyPlaylist[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [loading, setLoading] = useState<{ playlist: string; found: number; wanted: number } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const callbackHandled = useRef(false)

  // Ritorno da Spotify: ?code=...&state=...
  useEffect(() => {
    if (callbackHandled.current) return
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const error = url.searchParams.get('error')
    if (!code && !error) return
    callbackHandled.current = true
    url.searchParams.delete('code')
    url.searchParams.delete('state')
    url.searchParams.delete('error')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    if (error) {
      setAuthError('Accesso Spotify annullato. Premi Accedi con Spotify per riprovare.')
      return
    }
    const savedClient = readSpotifyClientId()
    if (!savedClient) {
      setAuthError('Client ID Spotify mancante. Inseriscilo qui sotto e riprova.')
      setShowSetup(true)
      return
    }
    void (async () => {
      try {
        const next = await completeSpotifyLogin(savedClient, code ?? '', state ?? '')
        setTokens(next)
        setShowSetup(false)
        setAuthError(null)
      } catch (caught) {
        setAuthError(errorMessage(caught))
      }
    })()
  }, [])

  useEffect(() => {
    return () => abortRef.current?.abort()
  }, [])

  // Ricerca playlist con attesa breve mentre si scrive.
  useEffect(() => {
    if (!tokens || !clientId || searchQuery.length < 2) {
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
          const items = await searchSpotifyPlaylists(clientId, searchQuery, controller.signal)
          if (cancelled) return
          setResults(items)
        } catch (caught) {
          if (cancelled) return
          if (caught instanceof SpotifyAuthError) {
            clearSpotifyTokens()
            setTokens(null)
            setAuthError(caught.message)
            setResults(null)
          } else {
            setSearchError(errorMessage(caught))
            setResults([])
          }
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
  }, [clientId, searchQuery, tokens])

  function handleSaveClient(event: FormEvent) {
    event.preventDefault()
    const next = clientDraft.trim()
    if (!next) {
      setAuthError('Inserisci il Client ID Spotify.')
      return
    }
    writeSpotifyClientId(next)
    setClientId(next)
    setShowSetup(false)
    setAuthError(null)
  }

  async function handleLogin() {
    setAuthError(null)
    try {
      await beginSpotifyLogin(clientId)
    } catch (caught) {
      setAuthError(errorMessage(caught))
    }
  }

  function handleLogout() {
    clearSpotifyTokens()
    setTokens(null)
    setResults(null)
    setQuery('')
    setPlayError(null)
    setAuthError(null)
  }

  async function handlePlay(playlist: SpotifyPlaylist) {
    if (!clientId || loading) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPlayError(null)
    const wanted = Math.max(1, Math.min(10, config.settings.quickRounds))
    setLoading({ playlist: playlist.name, found: 0, wanted })
    try {
      const songs = await loadPlaylistSongs({
        clientId,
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
      if (caught instanceof SpotifyAuthError) {
        clearSpotifyTokens()
        setTokens(null)
        setAuthError(caught.message)
      } else {
        setPlayError(errorMessage(caught))
      }
    } finally {
      if (!controller.signal.aborted) setLoading(null)
    }
  }

  const hasClient = Boolean(clientId)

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
          Cerca una playlist pubblica su Spotify e scegli un risultato: il gioco usa le canzoni che
          contiene, con testi e anteprime audio preparati al momento.
        </p>
      </div>

      <div className="playlist-panel">
        {!hasClient || showSetup ? (
          <>
            <p className="playlist-note">
              Per cercare playlist su Spotify serve un Client ID gratuito, da creare una volta sola.
              Lo salvo solo in questo browser.
            </p>
            <ol className="playlist-steps">
              <li>
                Apri{' '}
                <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noreferrer">
                  developer.spotify.com/dashboard
                </a>{' '}
                e crea un'app (basta un nome qualsiasi).
              </li>
              <li>
                Nell'app aggiungi come <strong>Redirect URI</strong> questo indirizzo:
                <br />
                <code>{spotifyRedirectUri()}</code>
              </li>
              <li>
                In <strong>User Management</strong> aggiungi il tuo nome e l'email del tuo account
                Spotify.
              </li>
              <li>
                Copia il <strong>Client ID</strong> e incollalo qui sotto.
              </li>
            </ol>
            <form className="playlist-setup-form" onSubmit={handleSaveClient}>
              <label className="sr-only" htmlFor="spotify-client-id">
                Client ID Spotify
              </label>
              <input
                id="spotify-client-id"
                type="text"
                value={clientDraft}
                onChange={(event) => setClientDraft(event.target.value)}
                placeholder="Client ID Spotify"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" className="btn btn-primary">
                Salva Client ID
              </button>
              {hasClient && (
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setClientDraft(clientId)
                    setShowSetup(false)
                    setAuthError(null)
                  }}
                >
                  Annulla
                </button>
              )}
            </form>
            {authError && (
              <p className="playlist-error" role="alert">
                {authError}
              </p>
            )}
          </>
        ) : !tokens ? (
          <>
            <p className="playlist-note">
              Client ID salvato. Ora accedi con il tuo account Spotify per cercare le playlist
              pubbliche e leggere i brani.
            </p>
            <div className="playlist-actions">
              <button type="button" className="btn btn-primary" onClick={() => void handleLogin()}>
                Accedi con Spotify
              </button>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setClientDraft(clientId)
                  setShowSetup(true)
                }}
              >
                Cambia Client ID
              </button>
            </div>
            {authError && (
              <p className="playlist-error" role="alert">
                {authError}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="catalog-search playlist-search">
              <label className="catalog-search-box">
                <span className="sr-only">Cerca una playlist su Spotify</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Cerca una playlist su Spotify (es. 90s rock)..."
                  autoComplete="off"
                />
              </label>
              {searchQuery.length >= 2 && (
                <div className="catalog-results" aria-live="polite">
                  {searching && <p className="catalog-no-results">Cerco playlist su Spotify...</p>}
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
                  Scrivi almeno 2 lettere per cercare una playlist pubblica su Spotify.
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
            <div className="playlist-session">
              <span>Connesso a Spotify</span>
              <button type="button" className="link-btn" onClick={handleLogout}>
                Esci
              </button>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setClientDraft(clientId)
                  setShowSetup(true)
                }}
              >
                Cambia Client ID
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
