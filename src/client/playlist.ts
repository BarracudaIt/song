import {
  buildPlaylistSong,
  normalizeForMatch,
  primaryArtist,
  type AppleTrackMatch,
  type PlaylistLyrics,
  type PlaylistTrack,
} from '../shared/playlist'
import type { DailySong, GameSettings } from '../shared/types'

export type PlaylistSummary = {
  id: string
  name: string
  owner: string
  tracks: number
  image?: string
}

const DEEZER_API = 'https://api.deezer.com'

let jsonpCounter = 0

type DeezerError = { error?: { type?: unknown; message?: unknown; code?: unknown } }

/**
 * Deezer non permette chiamate fetch dal browser (manca l'header CORS),
 * ma risponde in JSONP: carichiamo la risposta come script con un callback.
 */
function jsonpGet<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const url = new URL(`${DEEZER_API}${path}`)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    const name = `__lyricRushJsonp${Date.now().toString(36)}${jsonpCounter++}`
    url.searchParams.set('output', 'jsonp')
    url.searchParams.set('callback', name)

    const script = document.createElement('script')
    const scope = window as unknown as Record<string, unknown>
    let settled = false

    const cleanup = () => {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      script.remove()
      try {
        delete scope[name]
      } catch {
        scope[name] = undefined
      }
    }
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      cleanup()
      action()
    }
    const onAbort = () => finish(() => reject(new DOMException('Aborted', 'AbortError')))
    const timer = window.setTimeout(
      () => finish(() => reject(new Error('Deezer non risponde. Controlla la connessione e riprova.'))),
      9000,
    )
    signal?.addEventListener('abort', onAbort, { once: true })
    scope[name] = (data: T) => finish(() => resolve(data))
    script.onerror = () =>
      finish(() => reject(new Error('Deezer non è raggiungibile. Controlla la connessione e riprova.')))
    script.src = url.toString()
    document.head.appendChild(script)
  })
}

function deezerErrorText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const err = (payload as DeezerError).error
  return err && typeof err === 'object' && typeof err.message === 'string' ? err.message : ''
}

/** Cerca playlist pubbliche su Deezer. Non serve alcun account o chiave. */
export async function searchDeezerPlaylists(
  query: string,
  signal?: AbortSignal,
): Promise<PlaylistSummary[]> {
  const data = await jsonpGet<{ data?: unknown[] } & DeezerError>(
    '/search/playlist',
    { q: query, limit: '20' },
    signal,
  )
  if (data?.error) {
    throw new Error('Ricerca Deezer non disponibile in questo momento. Riprova tra poco.')
  }
  const playlists: PlaylistSummary[] = []
  for (const entry of data?.data ?? []) {
    if (!entry || typeof entry !== 'object') continue
    const p = entry as {
      id?: unknown
      title?: unknown
      user?: { name?: unknown }
      nb_tracks?: unknown
      picture_medium?: unknown
      picture_big?: unknown
    }
    if (typeof p.id !== 'number' && typeof p.id !== 'string') continue
    if (typeof p.title !== 'string' || !p.title.trim()) continue
    const image =
      typeof p.picture_medium === 'string'
        ? p.picture_medium
        : typeof p.picture_big === 'string'
          ? p.picture_big
          : undefined
    playlists.push({
      id: String(p.id),
      name: p.title,
      owner: typeof p.user?.name === 'string' ? p.user.name : 'Deezer',
      tracks: typeof p.nb_tracks === 'number' ? p.nb_tracks : 0,
      image,
    })
  }
  return playlists
}

type RawTrack = {
  id?: unknown
  title?: unknown
  duration?: unknown
  artist?: { name?: unknown }
  album?: { cover_medium?: unknown; cover_big?: unknown }
}

/** Legge i brani di una playlist pubblica Deezer (max 100). */
export async function getDeezerPlaylistTracks(
  playlistId: string,
  signal?: AbortSignal,
): Promise<PlaylistTrack[]> {
  const data = await jsonpGet<{ data?: unknown[] } & DeezerError>(
    `/playlist/${encodeURIComponent(playlistId)}/tracks`,
    { limit: '100' },
    signal,
  )
  if (data?.error) {
    const detail = deezerErrorText(data)
    if (/no data/i.test(detail)) return []
    throw new Error('Deezer non permette di leggere questa playlist. Prova con un\'altra playlist.')
  }
  const tracks: PlaylistTrack[] = []
  const seen = new Set<string>()
  for (const entry of data?.data ?? []) {
    if (!entry || typeof entry !== 'object') continue
    const t = entry as RawTrack
    if (typeof t.id !== 'number' && typeof t.id !== 'string') continue
    const id = String(t.id)
    if (typeof t.title !== 'string' || !t.title.trim()) continue
    if (seen.has(id)) continue
    const artist =
      typeof t.artist?.name === 'string' && t.artist.name.trim() ? t.artist.name : ''
    if (!artist) continue
    const cover =
      typeof t.album?.cover_medium === 'string'
        ? t.album.cover_medium
        : typeof t.album?.cover_big === 'string'
          ? t.album.cover_big
          : undefined
    seen.add(id)
    tracks.push({
      id,
      title: t.title,
      artist,
      durationMs: typeof t.duration === 'number' ? t.duration * 1000 : undefined,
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
 * Prepara i round per una playlist: legge i brani da Deezer e, per ognuno,
 * cerca l'anteprima Apple e il testo su LRCLIB. Restituisce solo i brani giocabili.
 */
export async function loadPlaylistSongs(params: {
  playlistId: string
  playlistName: string
  count: number
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  signal?: AbortSignal
  onProgress?: (found: number, wanted: number) => void
}): Promise<DailySong[]> {
  const { playlistId, playlistName, count, settings, signal, onProgress } = params
  const wanted = Math.max(1, Math.min(10, Math.round(count)))
  onProgress?.(0, wanted)
  const tracks = await getDeezerPlaylistTracks(playlistId, signal)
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
