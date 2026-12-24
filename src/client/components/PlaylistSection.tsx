import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DailySong, SiteConfig } from '../../shared/types'
import {
  loadPlaylistSongs,
  looksLikeGoogleApiKey,
  readYouTubeKey,
  sanitizeYouTubeKey,
  searchYouTubePlaylists,
  verifyYouTubeKey,
  writeYouTubeKey,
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
  const [apiKey, setApiKey] = useState(() => readYouTubeKey())
  const [keyDraft, setKeyDraft] = useState(apiKey)
  const [showSetup, setShowSetup] = useState(!apiKey)
  const [query, setQuery] = useState('')
  const searchQuery = query.trim()
  const [results, setResults] = useState<PlaylistSummary[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [loading, setLoading] = useState<{
    playlist: string
    found: number
    total: number
    processed: number
  } | null>(null)
  const [playError, setPlayError] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const verifyRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
      verifyRef.current?.abort()
    }
  }, [])

  // Ricerca playlist con attesa breve mentre si scrive.
  useEffect(() => {
    if (!apiKey || showSetup || searchQuery.length < 2) {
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
  }, [apiKey, searchQuery, showSetup])

  async function handleSaveKey(event: FormEvent) {
    event.preventDefault()
    if (verifying) return
    const next = sanitizeYouTubeKey(keyDraft)
    if (!next) {
      setSearchError('Inserisci la chiave API YouTube.')
      return
    }
    if (next.startsWith('AQ.')) {
      setSearchError(
        'Questa è una chiave di Google AI Studio (inizia con AQ.). Non funziona con YouTube Data API v3: crea una chiave in Google Cloud Console, inizia con AIza...',
      )
      return
    }
    if (!looksLikeGoogleApiKey(next)) {
      setSearchError(
        'Questa non sembra una chiave API di Google Cloud: deve iniziare con AIza... Copiala di nuovo da API e servizi → Credenziali.',
      )
      return
    }
    verifyRef.current?.abort()
    const controller = new AbortController()
    verifyRef.current = controller
    setVerifying(true)
    setSearchError(null)
    try {
      await verifyYouTubeKey(next, controller.signal)
      if (controller.signal.aborted) return
      writeYouTubeKey(next)
      setApiKey(next)
      setKeyDraft(next)
      setShowSetup(false)
      setSearchError(null)
    } catch (caught) {
      if (controller.signal.aborted) return
      setSearchError(errorMessage(caught))
    } finally {
      if (!controller.signal.aborted) setVerifying(false)
    }
  }

  async function handlePlay(playlist: PlaylistSummary) {
    if (!apiKey || loading) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setPlayError(null)
    setLoading({ playlist: playlist.name, found: 0, total: playlist.tracks, processed: 0 })
    try {
      const songs = await loadPlaylistSongs({
        key: apiKey,
        playlistId: playlist.id,
        playlistName: playlist.name,
        settings: config.settings,
        listenSeconds: config.settings.listenSeconds,
        signal: controller.signal,
        onProgress: (found, total, processed) =>
          setLoading((current) =>
            current
              ? {
                  ...current,
                  found,
                  total: total || current.total,
                  processed: processed ?? 0,
                }
              : { playlist: playlist.name, found, total, processed: processed ?? 0 },
          ),
      })
      if (controller.signal.aborted) return
      if (songs.length === 0) {
        setPlayError(
          `Nessuna canzone giocabile trovata in «${playlist.name}». Servono video incorporabili e testi sincronizzati su LRCLIB. Prova con un'altra playlist.`,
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
          canzoni disponibili della playlist, con il testo sincronizzato con la musica.
        </p>
      </div>

      <div className="playlist-panel">
        {!apiKey || showSetup ? (
          <>
            <p className="playlist-note">
              Per cercare le playlist su YouTube serve una chiave API gratuita di Google, da creare
              una volta sola. La salvo solo in questo browser.
            </p>
            <ol className="playlist-steps">
              <li>
                Apri{' '}
                <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">
                  console.cloud.google.com
                </a>{' '}
                e crea un progetto (o usa quello che hai già).
              </li>
              <li>
                In <strong>API e servizi → Libreria</strong> attiva <strong>YouTube Data API v3</strong>.
              </li>
              <li>
                In <strong>API e servizi → Credenziali</strong> crea una <strong>chiave API</strong>: inizia con <code>AIza...</code>. Non usare una chiave di Google AI Studio (inizia con <code>AQ.</code>).
                Consigliato: limita la chiave a YouTube Data API v3 e aggiungi tra i siti web
                consentiti <code>{`${window.location.origin}/*`}</code>.
              </li>
              <li>
                Copia la chiave e incollala qui sotto. La salvo solo in questo browser e la
                verifico subito con Google.
              </li>
            </ol>
            <form className="playlist-setup-form" onSubmit={handleSaveKey}>
              <label className="sr-only" htmlFor="youtube-api-key">
                Chiave API YouTube
              </label>
              <input
                id="youtube-api-key"
                type="text"
                value={keyDraft}
                onChange={(event) => setKeyDraft(event.target.value)}
                placeholder="Chiave API YouTube (AIza...)"
                autoComplete="off"
                spellCheck={false}
                disabled={verifying}
              />
              <button type="submit" className="btn btn-primary" disabled={verifying}>
                {verifying ? 'Verifico...' : 'Salva chiave'}
              </button>
              {apiKey && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={verifying}
                  onClick={() => {
                    verifyRef.current?.abort()
                    setVerifying(false)
                    setKeyDraft(apiKey)
                    setShowSetup(false)
                    setSearchError(null)
                  }}
                >
                  Annulla
                </button>
              )}
            </form>
            {searchError && (
              <p className="playlist-error" role="alert">
                {searchError}
              </p>
            )}
          </>
        ) : (
          <>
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
                  {loading.total > 0
                    ? `Analizzo «${loading.playlist}»: ${loading.processed} di ${loading.total} brani controllati, ${loading.found} giocabili...`
                    : `Leggo i brani di «${loading.playlist}»...`}
                </p>
              )}
            </div>
            <div className="playlist-session">
              <span>Chiave API YouTube salvata in questo browser</span>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  setKeyDraft(apiKey)
                  setShowSetup(true)
                }}
              >
                Cambia chiave
              </button>
              <button
                type="button"
                className="link-btn"
                onClick={() => {
                  writeYouTubeKey('')
                  setApiKey('')
                  setKeyDraft('')
                  setQuery('')
                  setResults(null)
                  setPlayError(null)
                  setSearchError(null)
                  setShowSetup(true)
                }}
              >
                Rimuovi chiave
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
