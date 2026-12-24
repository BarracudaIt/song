import {
  buildPlaylistSong,
  normalizeForMatch,
  parseVideoTitle,
  parseYouTubeDuration,
  primaryArtist,
} from '../shared/playlist'
import type { DailySong, GameSettings } from '../shared/types'
import type { PlaylistLyrics, PlaylistVideo } from '../shared/playlist'

const KEY_STORAGE = 'lyricrush.youtube.key.v1'
const API_BASE = 'https://www.googleapis.com/youtube/v3'

export type PlaylistSummary = {
  id: string
  name: string
  owner: string
  tracks: number
  image?: string
}

/**
 * Ripulisce la chiave incollata: toglie spazi, a capo, caratteri invisibili e apici.
 * Una chiave copiata male (solo spazi) farebbe partire la richiesta senza chiave.
 */
export function sanitizeYouTubeKey(value: string): string {
  return value
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\s+/g, '')
    .replace(/^["']+|["']+$/g, '')
}

/** Una chiave di Google Cloud inizia con "AIza". Le chiavi di AI Studio iniziano con "AQ.". */
export function looksLikeGoogleApiKey(key: string): boolean {
  return /^AIza[0-9A-Za-z_-]{30,}$/.test(key)
}

export function readYouTubeKey(): string {
  try {
    return sanitizeYouTubeKey(window.localStorage.getItem(KEY_STORAGE) ?? '')
  } catch {
    return ''
  }
}

export function writeYouTubeKey(key: string): void {
  try {
    const value = sanitizeYouTubeKey(key)
    if (value) window.localStorage.setItem(KEY_STORAGE, value)
    else window.localStorage.removeItem(KEY_STORAGE)
  } catch {
    // Private mode: l'app continua a funzionare in memoria.
  }
}

async function youtubeGet<T>(
  path: string,
  params: Record<string, string>,
  key: string,
  signal?: AbortSignal,
): Promise<T> {
  const url = new URL(`${API_BASE}/${path}`)
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
  url.searchParams.set('key', key)
  let response: Response
  try {
    // La chiave viaggia sia nel parametro key sia nell'intestazione: se un filtro
    // del browser toglie il parametro, Google legge comunque l'intestazione.
    response = await fetch(url.toString(), { signal, headers: { 'x-goog-api-key': key } })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error('YouTube non è raggiungibile. Controlla la connessione e riprova.')
  }
  if (!response.ok) throw await youtubeError(response)
  return (await response.json()) as T
}

async function youtubeError(response: Response): Promise<Error> {
  let code = response.status
  let message = ''
  let reason = ''
  const detailReasons: string[] = []
  try {
    const data = (await response.json()) as {
      error?: {
        code?: number
        message?: string
        status?: string
        errors?: { reason?: string }[]
        details?: { reason?: string }[]
      }
    }
    const error = data.error
    if (error) {
      code = error.code ?? code
      message = error.message ?? ''
      reason = error.errors?.[0]?.reason ?? ''
      for (const detail of error.details ?? []) {
        if (typeof detail.reason === 'string') detailReasons.push(detail.reason)
      }
    }
  } catch {
    // Corpo non leggibile: resta lo stato HTTP.
  }
  const lower = message.toLowerCase()
  const hasDetail = (name: string) => detailReasons.includes(name)
  if (
    reason === 'keyInvalid' ||
    reason === 'keyExpired' ||
    hasDetail('API_KEY_INVALID') ||
    lower.includes('api key not valid')
  ) {
    return new Error('Chiave API YouTube non valida. Copiala di nuovo da Google Cloud e incollala qui.')
  }
  if (
    reason === 'quotaExceeded' ||
    reason === 'dailyLimitExceeded' ||
    reason === 'rateLimitExceeded' ||
    lower.includes('quota')
  ) {
    return new Error(
      "Quota dell'API YouTube esaurita. La ricerca si azzera ogni giorno; per giocare subito puoi usare un'altra chiave.",
    )
  }
  if (
    hasDetail('API_KEY_HTTP_REFERRER_BLOCKED') ||
    lower.includes('referrer') ||
    lower.includes('referer')
  ) {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://...'
    return new Error(
      `La chiave API è bloccata per questo sito. In Google Cloud, nelle restrizioni della chiave, aggiungi tra i siti web consentiti ${origin}/* e riprova.`,
    )
  }
  if (hasDetail('API_KEY_IP_ADDRESS_BLOCKED')) {
    return new Error(
      'La chiave API è limitata a indirizzi IP e non funziona da un sito web. In Google Cloud togli la restrizione sugli indirizzi IP (oppure crea una nuova chiave senza restrizioni di IP).',
    )
  }
  if (hasDetail('API_KEY_SERVICE_BLOCKED')) {
    return new Error(
      "La chiave API è limitata ad altre API. In Google Cloud, nelle restrizioni della chiave, seleziona anche 'YouTube Data API v3' e riprova.",
    )
  }
  if (
    reason === 'accessNotConfigured' ||
    hasDetail('SERVICE_DISABLED') ||
    lower.includes('has not been used in project') ||
    lower.includes('is disabled')
  ) {
    return new Error(
      'L\'API "YouTube Data API v3" non è attiva nel progetto Google Cloud della chiave. Attivala e riprova.',
    )
  }
  if (code === 403 && hasDetail('ACCESS_DENIED')) {
    return new Error(
      'Google non ha ricevuto la chiave API. Copia di nuovo la chiave da Google Cloud Console (inizia con AIza...), incollala nel campo e premi Salva chiave.',
    )
  }
  if (code === 401) {
    return new Error(
      'Google non accetta questa chiave per YouTube Data API v3. Usa la chiave creata in Google Cloud Console (inizia con AIza...).',
    )
  }
  if (code === 404) return new Error('Playlist non trovata o non pubblica.')
  return new Error(
    `YouTube ha risposto con un errore (HTTP ${code}${message ? `: ${message}` : ''}). Riprova tra poco.`,
  )
}

/**
 * Verifica subito la chiave con una chiamata di 1 unità (video noto e pubblico).
 * Se la chiave non va, lancia un errore con il motivo in italiano.
 */
export async function verifyYouTubeKey(key: string, signal?: AbortSignal): Promise<void> {
  await youtubeGet<{ items?: unknown[] }>(
    'videos',
    { part: 'contentDetails', id: 'dQw4w9WgXcQ' },
    key,
    signal,
  )
}

type SearchItem = {
  id?: { playlistId?: unknown }
  snippet?: {
    title?: unknown
    channelTitle?: unknown
    thumbnails?: { medium?: { url?: unknown }; high?: { url?: unknown } }
  }
}

/** Cerca playlist pubbliche su YouTube. */
export async function searchYouTubePlaylists(
  key: string,
  query: string,
  signal?: AbortSignal,
): Promise<PlaylistSummary[]> {
  const data = await youtubeGet<{ items?: SearchItem[] }>(
    'search',
    { part: 'snippet', type: 'playlist', q: query, maxResults: '10' },
    key,
    signal,
  )
  const items: PlaylistSummary[] = []
  for (const item of data.items ?? []) {
    const id = item.id?.playlistId
    const title = item.snippet?.title
    if (typeof id !== 'string' || !id || typeof title !== 'string' || !title.trim()) continue
    const image =
      typeof item.snippet?.thumbnails?.medium?.url === 'string'
        ? item.snippet.thumbnails.medium.url
        : typeof item.snippet?.thumbnails?.high?.url === 'string'
          ? item.snippet.thumbnails.high.url
          : undefined
    items.push({
      id,
      name: title,
      owner: typeof item.snippet?.channelTitle === 'string' ? item.snippet.channelTitle : 'YouTube',
      tracks: 0,
      image,
    })
  }
  // Conteggio brani (una sola richiesta per tutte le playlist trovate).
  if (items.length > 0) {
    try {
      const details = await youtubeGet<{
        items?: { id?: unknown; snippet?: { title?: unknown }; contentDetails?: { itemCount?: unknown } }[]
      }>(
        'playlists',
        { part: 'snippet,contentDetails', id: items.map((item) => item.id).join(',') },
        key,
        signal,
      )
      const counts = new Map<string, { count: number; title?: string }>()
      for (const row of details.items ?? []) {
        if (typeof row.id !== 'string') continue
        counts.set(row.id, {
          count: typeof row.contentDetails?.itemCount === 'number' ? row.contentDetails.itemCount : 0,
          title: typeof row.snippet?.title === 'string' ? row.snippet.title : undefined,
        })
      }
      for (const item of items) {
        const info = counts.get(item.id)
        if (info) {
          item.tracks = info.count
          if (info.title) item.name = info.title
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      // Senza conteggio la ricerca funziona lo stesso.
    }
  }
  return items
}

type RawPlaylistItem = { id: string; title: string; channelTitle: string }

/** Legge tutti i video di una playlist pubblica, pagina per pagina. */
async function fetchAllPlaylistItems(
  key: string,
  playlistId: string,
  signal?: AbortSignal,
): Promise<RawPlaylistItem[]> {
  const items: RawPlaylistItem[] = []
  const seen = new Set<string>()
  let pageToken: string | undefined
  for (let page = 0; page < 20; page++) {
    const params: Record<string, string> = {
      part: 'snippet,contentDetails',
      playlistId,
      maxResults: '50',
    }
    if (pageToken) params.pageToken = pageToken
    const data = await youtubeGet<{
      items?: {
        snippet?: {
          title?: unknown
          channelTitle?: unknown
          videoOwnerChannelTitle?: unknown
          resourceId?: { videoId?: unknown }
        }
        contentDetails?: { videoId?: unknown }
        status?: { privacyStatus?: unknown }
      }[]
      nextPageToken?: unknown
    }>('playlistItems', params, key, signal)
    for (const row of data.items ?? []) {
      const snippet = row.snippet
      const videoId =
        typeof row.contentDetails?.videoId === 'string'
          ? row.contentDetails.videoId
          : typeof snippet?.resourceId?.videoId === 'string'
            ? snippet.resourceId.videoId
            : ''
      const title = typeof snippet?.title === 'string' ? snippet.title.trim() : ''
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId) || !title) continue
      if (/^(deleted video|private video|video unavailable)$/i.test(title)) continue
      if (seen.has(videoId)) continue
      seen.add(videoId)
      const channelTitle =
        typeof snippet?.videoOwnerChannelTitle === 'string'
          ? snippet.videoOwnerChannelTitle
          : typeof snippet?.channelTitle === 'string'
            ? snippet.channelTitle
            : ''
      items.push({ id: videoId, title, channelTitle })
    }
    pageToken = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : undefined
    if (!pageToken) break
  }
  return items
}

type VideoInfo = { durationSec: number; embeddable: boolean }

/** Durata e possibilità di incorporamento dei video (una richiesta ogni 50 video). */
async function fetchVideoInfo(
  key: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, VideoInfo>> {
  const infos = new Map<string, VideoInfo>()
  for (let offset = 0; offset < ids.length; offset += 50) {
    const chunk = ids.slice(offset, offset + 50)
    const data = await youtubeGet<{
      items?: {
        id?: unknown
        contentDetails?: { duration?: unknown }
        status?: { embeddable?: unknown; privacyStatus?: unknown }
      }[]
    }>('videos', { part: 'contentDetails,status', id: chunk.join(',') }, key, signal)
    for (const row of data.items ?? []) {
      if (typeof row.id !== 'string') continue
      const durationSec = parseYouTubeDuration(
        typeof row.contentDetails?.duration === 'string' ? row.contentDetails.duration : '',
      )
      if (!durationSec) continue
      const privacy = row.status?.privacyStatus
      const embeddable = row.status?.embeddable !== false && (privacy === undefined || privacy === 'public' || privacy === 'unlisted')
      infos.set(row.id, { durationSec, embeddable })
    }
  }
  return infos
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

/**
 * Cerca il testo sincronizzato su LRCLIB. Accetta solo testi con tempi e con una
 * durata vicina a quella del video, così i tempi restano allineati all'audio.
 */
async function fetchLyrics(
  artist: string,
  title: string,
  durationSec: number,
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
      lyricsfile?: unknown
      instrumental?: unknown
      duration?: unknown
    }
    if (r.instrumental === true) continue
    if (typeof r.trackName !== 'string' || typeof r.artistName !== 'string') continue
    const synced = typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim() ? r.syncedLyrics : null
    const plain = typeof r.plainLyrics === 'string' && r.plainLyrics.trim() ? r.plainLyrics : null
    const lyricsfile = typeof r.lyricsfile === 'string' && r.lyricsfile.trim() ? r.lyricsfile : null
    if (!synced && !lyricsfile) continue
    if (typeof r.duration !== 'number' || Math.abs(r.duration - durationSec) > 6) continue
    const name = normalizeForMatch(r.trackName)
    const by = normalizeForMatch(r.artistName)
    let score = 0
    if (name === targetTitle) score += 40
    else if (name.includes(targetTitle) || targetTitle.includes(name)) score += 15
    else continue
    if (by.includes(targetArtist) || targetArtist.includes(by)) score += 20
    else continue
    score += Math.max(0, 12 - Math.abs(r.duration - durationSec))
    if (lyricsfile) score += 5
    if (VERSION_HINT.test(r.trackName) && !VERSION_HINT.test(title)) score -= 10
    if (!best || score > best.score) {
      best = { score, lyrics: { syncedLyrics: synced, lyricsfile, plainLyrics: plain } }
    }
  }
  return best?.lyrics ?? null
}

const CONCURRENCY = 5

/**
 * Prepara i round per tutti i brani giocabili di una playlist YouTube:
 * legge l'intera playlist, scarta i video non incorporabili o senza testo
 * sincronizzato, e restituisce le canzoni nell'ordine della playlist.
 */
export async function loadPlaylistSongs(params: {
  key: string
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  listenSeconds: number
  signal?: AbortSignal
  onProgress?: (found: number, total: number, processed?: number) => void
}): Promise<DailySong[]> {
  const { key, playlistId, playlistName, settings, listenSeconds, signal, onProgress } = params
  onProgress?.(0, 0)
  const items = await fetchAllPlaylistItems(key, playlistId, signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (items.length === 0) return []
  const infos = await fetchVideoInfo(key, items.map((item) => item.id), signal)
  const candidates = items
    .map((item) => ({ item, info: infos.get(item.id) }))
    .filter((entry): entry is { item: RawPlaylistItem; info: VideoInfo } =>
      Boolean(entry.info && entry.info.embeddable && entry.info.durationSec >= 45),
    )
  const total = candidates.length
  onProgress?.(0, total)
  if (total === 0) return []
  const results: (DailySong | null)[] = new Array(total).fill(null)
  let next = 0
  let found = 0
  let processed = 0
  const worker = async () => {
    while (!signal?.aborted) {
      const index = next++
      if (index >= total) return
      const { item, info } = candidates[index]!
      try {
        const { artist, title } = parseVideoTitle(item.title, item.channelTitle)
        if (artist && title) {
          const lyrics = await fetchLyrics(artist, title, info.durationSec, signal)
          if (lyrics && !signal?.aborted) {
            const video: PlaylistVideo = {
              id: item.id,
              title,
              artist,
              durationSec: info.durationSec,
            }
            const song = buildPlaylistSong({ video, lyrics, playlistId, playlistName, settings, listenSeconds })
            if (song) {
              results[index] = song
              found++
            }
          }
        }
      } catch {
        // Brano non utilizzabile: si passa al successivo.
      }
      processed++
      if (!signal?.aborted) onProgress?.(found, total, processed)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()))
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  return results.filter((song): song is DailySong => song !== null)
}
