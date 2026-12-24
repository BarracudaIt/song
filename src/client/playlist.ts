import {
  buildPlaylistSong,
  normalizeForMatch,
  primaryArtist,
  type AppleTrackMatch,
  type PlaylistLyrics,
  type PlaylistTrack,
} from '../shared/playlist'
import type { DailySong, GameSettings } from '../shared/types'

const AUTH_KEY = 'lyricrush.spotify.auth.v1'
const CLIENT_KEY = 'lyricrush.spotify.client.v1'
const PKCE_KEY = 'lyricrush.spotify.pkce.v1'

/** Errore di autenticazione Spotify: bisogna accedere di nuovo. */
export class SpotifyAuthError extends Error {}

/** Errore HTTP restituito dall'API Spotify (con stato e messaggio originali). */
class SpotifyApiError extends Error {
  status: number
  detail: string
  reason: string
  constructor(status: number, detail: string, reason: string) {
    super(`Spotify ha risposto con un errore (HTTP ${status}${detail ? `: ${detail}` : ''}). Riprova tra poco.`)
    this.status = status
    this.detail = detail
    this.reason = reason
  }
}

async function readSpotifyError(response: Response): Promise<{ detail: string; reason: string }> {
  try {
    const data = (await response.json()) as {
      error?: { message?: unknown; reason?: unknown } | string
      error_description?: unknown
    }
    if (typeof data.error === 'string') return { detail: data.error, reason: '' }
    const err = data.error
    if (err && typeof err === 'object') {
      return {
        detail: typeof err.message === 'string' ? err.message : '',
        reason: typeof err.reason === 'string' ? err.reason : '',
      }
    }
    if (typeof data.error_description === 'string') return { detail: data.error_description, reason: '' }
  } catch {
    // Corpo non leggibile: resta solo lo stato HTTP.
  }
  return { detail: '', reason: '' }
}
export type SpotifyTokens = {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export type SpotifyPlaylist = {
  id: string
  name: string
  owner: string
  tracks: number
  image?: string
}

function readJson<T>(storage: 'local' | 'session', key: string): T | null {
  try {
    const store = storage === 'local' ? window.localStorage : window.sessionStorage
    const raw = store.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJson(storage: 'local' | 'session', key: string, value: unknown): void {
  try {
    const store = storage === 'local' ? window.localStorage : window.sessionStorage
    if (value === null) store.removeItem(key)
    else store.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode: l'app continua a funzionare in memoria.
  }
}

export function readSpotifyClientId(): string {
  try {
    return (window.localStorage.getItem(CLIENT_KEY) ?? '').trim()
  } catch {
    return ''
  }
}

export function writeSpotifyClientId(clientId: string): void {
  try {
    window.localStorage.setItem(CLIENT_KEY, clientId.trim())
  } catch {
    // ignore
  }
}

export function readSpotifyTokens(): SpotifyTokens | null {
  const raw = readJson<Partial<SpotifyTokens>>('local', AUTH_KEY)
  if (!raw || typeof raw.accessToken !== 'string' || !raw.accessToken) return null
  return {
    accessToken: raw.accessToken,
    refreshToken: typeof raw.refreshToken === 'string' ? raw.refreshToken : '',
    expiresAt: typeof raw.expiresAt === 'number' ? raw.expiresAt : 0,
  }
}

export function writeSpotifyTokens(tokens: SpotifyTokens | null): void {
  writeJson('local', AUTH_KEY, tokens)
}

export function clearSpotifyTokens(): void {
  writeJson('local', AUTH_KEY, null)
}

/** Indirizzo da incollare come Redirect URI nell'app Spotify. */
export function spotifyRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`
}

function base64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function randomToken(length: number): string {
  const bytes = new Uint8Array(length)
  window.crypto.getRandomValues(bytes)
  return base64Url(bytes).slice(0, length)
}

async function codeChallenge(verifier: string): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64Url(new Uint8Array(digest))
}

/** Avvia l'accesso Spotify (PKCE, senza segreti lato client). */
export async function beginSpotifyLogin(clientId: string): Promise<void> {
  const id = clientId.trim()
  if (!id) throw new Error('Inserisci il Client ID Spotify.')
  if (!window.crypto?.subtle || !window.crypto?.getRandomValues) {
    throw new Error("Questo browser non permette l'accesso a Spotify. Serve una pagina https.")
  }
  const verifier = randomToken(64)
  const state = randomToken(24)
  const challenge = await codeChallenge(verifier)
  writeJson('session', PKCE_KEY, { verifier, state })
  const params = new URLSearchParams({
    client_id: id,
    response_type: 'code',
    redirect_uri: spotifyRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
  })
  window.location.assign(`https://accounts.spotify.com/authorize?${params.toString()}`)
}

async function requestToken(body: Record<string, string>): Promise<SpotifyTokens> {
  let response: Response
  try {
    response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
    })
  } catch {
    throw new Error('Spotify non è raggiungibile. Controlla la connessione e riprova.')
  }
  if (!response.ok) {
    let code = ''
    try {
      const data = (await response.json()) as { error?: string }
      code = typeof data.error === 'string' ? data.error : ''
    } catch {
      // ignore
    }
    if (code === 'invalid_client') throw new Error('Client ID Spotify non valido. Controlla il valore e riprova.')
    if (code === 'invalid_grant') throw new Error("Codice di accesso scaduto. Premi Accedi con Spotify e riprova.")
    throw new Error('Accesso Spotify non riuscito. Riprova.')
  }
  const data = (await response.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
  }
  if (!data.access_token) throw new Error('Accesso Spotify non riuscito. Riprova.')
  const previous = readSpotifyTokens()
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || previous?.refreshToken || '',
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
  }
}

/** Completa l'accesso quando Spotify riporta l'utente sul sito con ?code=... */
export async function completeSpotifyLogin(
  clientId: string,
  code: string,
  state: string,
): Promise<SpotifyTokens> {
  const saved = readJson<{ verifier?: string; state?: string }>('session', PKCE_KEY)
  if (!saved?.verifier || !state || saved.state !== state) {
    throw new Error("Accesso Spotify non valido. Premi Accedi con Spotify e riprova.")
  }
  writeJson('session', PKCE_KEY, null)
  const tokens = await requestToken({
    grant_type: 'authorization_code',
    code,
    redirect_uri: spotifyRedirectUri(),
    client_id: clientId,
    code_verifier: saved.verifier,
  })
  writeSpotifyTokens(tokens)
  return tokens
}

async function accessToken(clientId: string): Promise<string> {
  const tokens = readSpotifyTokens()
  if (!tokens) throw new SpotifyAuthError('Accedi con Spotify per cercare le playlist.')
  if (Date.now() < tokens.expiresAt - 30000) return tokens.accessToken
  if (!tokens.refreshToken) throw new SpotifyAuthError('Sessione Spotify scaduta. Accedi di nuovo.')
  let refreshed: SpotifyTokens
  try {
    refreshed = await requestToken({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: clientId,
    })
  } catch {
    throw new SpotifyAuthError('Sessione Spotify scaduta. Accedi di nuovo.')
  }
  writeSpotifyTokens(refreshed)
  return refreshed.accessToken
}

async function spotifyGet<T>(
  clientId: string,
  path: string,
  params?: Record<string, string>,
  signal?: AbortSignal,
): Promise<T> {
  const url = new URL(`https://api.spotify.com/v1${path}`)
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value)
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await accessToken(clientId)
    let response: Response
    try {
      response = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      })
    } catch (error) {
      if (signal?.aborted) throw error
      throw new Error('Spotify non è raggiungibile. Controlla la connessione e riprova.')
    }
    if (response.status === 401 && attempt === 0) {
      const current = readSpotifyTokens()
      if (current) writeSpotifyTokens({ ...current, expiresAt: 0 })
      continue
    }
    if (response.status === 401) throw new SpotifyAuthError('Sessione Spotify scaduta. Accedi di nuovo.')
    if (!response.ok) {
      const { detail, reason } = await readSpotifyError(response)
      const suffix = detail ? ` (${detail})` : ''
      if (response.status === 429) {
        if (reason === 'QUOTA_EXCEEDED') {
          throw new Error(
            'Hai esaurito la quota dell\'app Spotify personale. Riprova più tardi o crea un\'altra app su developer.spotify.com/dashboard.',
          )
        }
        throw new Error('Spotify ha troppe richieste in corso. Aspetta qualche secondo e riprova.')
      }
      if (response.status === 403) {
        throw new Error(
          `Spotify ha rifiutato la richiesta (HTTP 403${suffix}). Controlla che l'account usato sia in User Management dell'app, che l'app sia in modalità Personal e che il proprietario dell'app abbia Spotify Premium.`,
        )
      }
      throw new SpotifyApiError(response.status, detail, reason)
    }
    return (await response.json()) as T
  }
  throw new SpotifyAuthError('Sessione Spotify scaduta. Accedi di nuovo.')
}

export async function searchSpotifyPlaylists(
  clientId: string,
  query: string,
  signal?: AbortSignal,
): Promise<SpotifyPlaylist[]> {
  const data = await spotifyGet<{ playlists?: { items?: unknown[] } }>(
    clientId,
    '/search',
    { q: query, type: 'playlist', limit: '10' },
    signal,
  )
  const playlists: SpotifyPlaylist[] = []
  for (const entry of data.playlists?.items ?? []) {
    if (!entry || typeof entry !== 'object') continue
    const p = entry as {
      id?: unknown
      name?: unknown
      owner?: { display_name?: unknown }
      images?: { url?: unknown }[]
      items?: { total?: unknown }
      tracks?: { total?: unknown }
    }
    if (typeof p.id !== 'string' || typeof p.name !== 'string') continue
    const image = Array.isArray(p.images)
      ? p.images.map((item) => item?.url).find((url): url is string => typeof url === 'string')
      : undefined
    const total = p.items?.total ?? p.tracks?.total
    playlists.push({
      id: p.id,
      name: p.name,
      owner: typeof p.owner?.display_name === 'string' ? p.owner.display_name : 'Spotify',
      tracks: typeof total === 'number' ? total : 0,
      image,
    })
  }
  return playlists
}

type RawTrack = {
  id?: unknown
  name?: unknown
  duration_ms?: unknown
  artists?: { name?: unknown }[]
  album?: { images?: { url?: unknown }[] }
}

export async function getSpotifyPlaylistTracks(
  clientId: string,
  playlistId: string,
  signal?: AbortSignal,
): Promise<PlaylistTrack[]> {
  const encoded = encodeURIComponent(playlistId)
  const editorialMessage =
    'Spotify non permette di leggere questa playlist con un\'app personale (di solito sono quelle ufficiali di Spotify). Scegli una playlist creata da un utente.'
  let data: { items?: unknown[] }
  try {
    data = await spotifyGet<{ items?: unknown[] }>(clientId, `/playlists/${encoded}/items`, { limit: '60' }, signal)
  } catch (error) {
    if (error instanceof SpotifyAuthError || signal?.aborted) throw error
    if (error instanceof SpotifyApiError && error.status === 404) throw new Error(editorialMessage)
    try {
      data = await spotifyGet<{ items?: unknown[] }>(clientId, `/playlists/${encoded}/tracks`, { limit: '60' }, signal)
    } catch (fallback) {
      if (fallback instanceof SpotifyApiError && fallback.status === 404) throw new Error(editorialMessage)
      if (error instanceof Error) throw error
      throw fallback
    }
  }
  const tracks: PlaylistTrack[] = []
  const seen = new Set<string>()
  for (const entry of data.items ?? []) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as { track?: RawTrack | null; item?: RawTrack | null }
    const track = row.item ?? row.track ?? null
    if (!track || typeof track !== 'object') continue
    if (typeof track.id !== 'string' || typeof track.name !== 'string' || !track.name.trim()) continue
    if (seen.has(track.id)) continue
    const artist = Array.isArray(track.artists)
      ? track.artists
          .map((item) => (typeof item?.name === 'string' ? item.name : ''))
          .filter(Boolean)
          .join(', ')
      : ''
    if (!artist) continue
    const images = Array.isArray(track.album?.images) ? track.album!.images : []
    const cover = images.map((item) => item?.url).find((url): url is string => typeof url === 'string')
    seen.add(track.id)
    tracks.push({
      id: track.id,
      title: track.name,
      artist,
      durationMs: typeof track.duration_ms === 'number' ? track.duration_ms : undefined,
      cover,
    })
  }
  return tracks
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 9000)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return null
    return (await response.json()) as T
  } catch {
    return null
  } finally {
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

const VERSION_HINT =
  /\b(remix|live|acoustic|instrumental|karaoke|cover|tribute|sped up|slowed|reverb|nightcore|edit|demo|version|remaster(ed)?)\b/i

async function fetchAppleTrack(
  artist: string,
  title: string,
  durationMs: number | undefined,
  signal?: AbortSignal,
): Promise<AppleTrackMatch | null> {
  const query = `${primaryArtist(artist)} ${title}`
  const data = await fetchJson<{ results?: unknown[] }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=10&media=music`,
    signal,
  )
  if (!data || !Array.isArray(data.results)) return null
  const targetTitle = normalizeForMatch(title)
  const targetArtist = normalizeForMatch(primaryArtist(artist))
  let best: { score: number; match: AppleTrackMatch } | null = null
  for (const entry of data.results) {
    if (!entry || typeof entry !== 'object') continue
    const r = entry as {
      trackName?: unknown
      artistName?: unknown
      previewUrl?: unknown
      artworkUrl100?: unknown
      trackTimeMillis?: unknown
    }
    if (typeof r.previewUrl !== 'string' || !/^https?:\/\//i.test(r.previewUrl)) continue
    if (typeof r.trackName !== 'string' || typeof r.artistName !== 'string') continue
    const name = normalizeForMatch(r.trackName)
    const by = normalizeForMatch(r.artistName)
    let score = 0
    if (name === targetTitle) score += 50
    else if (name.includes(targetTitle) || targetTitle.includes(name)) score += 20
    else continue
    if (by.includes(targetArtist) || targetArtist.includes(by)) score += 25
    else continue
    if (r.trackName !== title && VERSION_HINT.test(r.trackName)) score -= 20
    if (typeof r.trackTimeMillis === 'number' && durationMs && durationMs > 0) {
      const diff = Math.abs(r.trackTimeMillis - durationMs) / 1000
      if (diff <= 4) score += 10
      else if (diff > 25) score -= 10
    }
    if (!best || score > best.score) {
      const artwork =
        typeof r.artworkUrl100 === 'string'
          ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.')
          : undefined
      best = {
        score,
        match: {
          previewUrl: r.previewUrl,
          artwork,
          trackTimeMillis: typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : undefined,
        },
      }
    }
  }
  return best?.match ?? null
}

async function fetchLyrics(
  artist: string,
  title: string,
  durationMs: number | undefined,
  signal?: AbortSignal,
): Promise<PlaylistLyrics | null> {
  const params = new URLSearchParams({ track_name: title, artist_name: primaryArtist(artist) })
  const data = await fetchJson<unknown>(`https://lrclib.net/api/search?${params.toString()}`, signal)
  if (!Array.isArray(data)) return null
  const targetTitle = normalizeForMatch(title)
  const targetArtist = normalizeForMatch(primaryArtist(artist))
  let best: { score: number; lyrics: PlaylistLyrics } | null = null
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue
    const r = entry as {
      trackName?: unknown
      artistName?: unknown
      syncedLyrics?: unknown
      plainLyrics?: unknown
      instrumental?: unknown
      duration?: unknown
    }
    if (r.instrumental === true) continue
    if (typeof r.trackName !== 'string' || typeof r.artistName !== 'string') continue
    const synced = typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim() ? r.syncedLyrics : null
    const plain = typeof r.plainLyrics === 'string' && r.plainLyrics.trim() ? r.plainLyrics : null
    if (!synced && !plain) continue
    const name = normalizeForMatch(r.trackName)
    const by = normalizeForMatch(r.artistName)
    let score = 0
    if (name === targetTitle) score += 40
    else if (name.includes(targetTitle) || targetTitle.includes(name)) score += 15
    else continue
    if (by.includes(targetArtist) || targetArtist.includes(by)) score += 20
    else continue
    if (synced) score += 10
    if (typeof r.duration === 'number' && durationMs) {
      const diff = Math.abs(r.duration - durationMs / 1000)
      if (diff <= 5) score += 10
      else if (diff > 25) score -= 10
    }
    if (!best || score > best.score) best = { score, lyrics: { syncedLyrics: synced, plainLyrics: plain } }
  }
  return best?.lyrics ?? null
}

/**
 * Prepara i round per una playlist: scarica i brani da Spotify e, per ognuno,
 * cerca l'anteprima Apple e il testo su LRCLIB. Restituisce solo i brani giocabili.
 */
export async function loadPlaylistSongs(params: {
  clientId: string
  playlistId: string
  playlistName: string
  count: number
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  signal?: AbortSignal
  onProgress?: (found: number, wanted: number) => void
}): Promise<DailySong[]> {
  const { clientId, playlistId, playlistName, count, settings, signal, onProgress } = params
  const wanted = Math.max(1, Math.min(10, Math.round(count)))
  onProgress?.(0, wanted)
  const tracks = await getSpotifyPlaylistTracks(clientId, playlistId, signal)
  if (tracks.length === 0) return []
  const candidates = tracks.slice(0, Math.min(tracks.length, wanted * 5 + 5))
  const songs: DailySong[] = []
  for (const track of candidates) {
    if (signal?.aborted || songs.length >= wanted) break
    const [apple, lyrics] = await Promise.all([
      fetchAppleTrack(track.artist, track.title, track.durationMs, signal),
      fetchLyrics(track.artist, track.title, track.durationMs, signal),
    ])
    if (signal?.aborted) break
    if (!apple || !lyrics) continue
    const song = buildPlaylistSong({ track, apple, lyrics, playlistId, playlistName, settings })
    if (!song || songs.some((item) => item.id === song.id)) continue
    songs.push(song)
    onProgress?.(songs.length, wanted)
  }
  return songs
}
