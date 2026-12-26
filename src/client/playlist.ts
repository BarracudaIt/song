import {
  buildPlaylistSong,
  parseVideoTitle,
  parseYouTubeDuration,
  primaryArtist,
  normalizeForMatch,
} from '../shared/playlist'
import type { PlaylistLyrics } from '../shared/playlist'
import type { DailySong, GameSettings } from '../shared/types'

const API_BASE = 'https://www.googleapis.com/youtube/v3'

export type PlaylistSummary = {
  id: string
  name: string
  owner: string
  tracks: number
  image?: string
}

/** Avanzamento del caricamento di una playlist, per la UI. */
export type PlaylistProgress = {
  stage: 'tracks' | 'search' | 'sync'
  total: number
  processed: number
  found: number
  synced: number
  current?: string
}

/**
 * Ripulisce la chiave incollata: toglie spazi, a capo, caratteri invisibili e apici.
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
    return new Error(
      "Chiave API YouTube non valida. Controllala in Admin → Generali → Chiave YouTube e salva.",
    )
  }
  if (
    reason === 'quotaExceeded' ||
    reason === 'dailyLimitExceeded' ||
    reason === 'rateLimitExceeded' ||
    lower.includes('quota')
  ) {
    return new Error(
      "Quota dell'API YouTube esaurita. La ricerca si azzera ogni giorno; per giocare subito puoi usare un'altra chiave nel pannello Admin.",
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
      'Google non ha ricevuto la chiave API. Controllala nel pannello Admin (Generali → Chiave YouTube): deve iniziare con AIza... Poi salva e riprova.',
    )
  }
  if (code === 401) {
    return new Error(
      'Google non accetta questa chiave per YouTube Data API v3. Usa una chiave creata in Google Cloud Console (inizia con AIza...).',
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

export type RawPlaylistItem = { id: string; title: string; channelTitle: string }

/** Legge tutti i video di una playlist pubblica, pagina per pagina. */
export async function fetchAllPlaylistItems(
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

/** Durata e possibilità di riproduzione incorporata dei video della playlist. */
async function fetchVideoDetails(
  key: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, { durationSec?: number; embeddable: boolean }>> {
  const details = new Map<string, { durationSec?: number; embeddable: boolean }>()
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50)
    try {
      const data = await youtubeGet<{
        items?: {
          id?: unknown
          contentDetails?: { duration?: unknown }
          status?: { embeddable?: unknown }
        }[]
      }>('videos', { part: 'contentDetails,status', id: batch.join(',') }, key, signal)
      for (const row of data.items ?? []) {
        if (typeof row.id !== 'string') continue
        const seconds =
          typeof row.contentDetails?.duration === 'string'
            ? parseYouTubeDuration(row.contentDetails.duration)
            : undefined
        details.set(row.id, { durationSec: seconds, embeddable: row.status?.embeddable !== false })
      }
    } catch (error) {
      if (signal?.aborted) throw error
      // Senza durate si prosegue lo stesso.
    }
  }
  return details
}

// LRCLIB limita le richieste per IP (circa 90 al minuto per un client che si
// identifica). Si distanziano gli inizi, si dice chi siamo con X-User-Agent e,
// dopo un 429, si rispetta Retry-After con un piccolo ritardo casuale in più.
const LRCLIB_CLIENT = 'LyricRush v1.0 (https://barracudait.github.io/song/)'
let apiQueue: Promise<void> = Promise.resolve()
let apiLastAt = 0
let apiCooldownUntil = 0
const API_GAP_MS = 700

function apiSlot(): Promise<void> {
  const next = apiQueue.then(async () => {
    const wait = Math.max(apiLastAt + API_GAP_MS, apiCooldownUntil) - Date.now()
    if (wait > 0) await new Promise<void>((resolve) => globalThis.setTimeout(resolve, wait))
    apiLastAt = Date.now()
  })
  apiQueue = next.catch(() => {})
  return next
}

function pauseApis(ms: number) {
  apiCooldownUntil = Math.max(apiCooldownUntil, Date.now() + ms)
}

function retryAfterMs(response: Response): number {
  const header = response.headers.get('retry-after')
  const seconds = header ? Number(header) : NaN
  const base = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 2000
  return Math.round(base * (1 + Math.random() * 0.3))
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    if (signal?.aborted) return null
    await apiSlot()
    if (signal?.aborted) return null
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), 12000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'X-User-Agent': LRCLIB_CLIENT },
      })
      if (response.ok) {
        try {
          return (await response.json()) as T
        } catch {
          pauseApis(500 * 2 ** attempt)
        }
      } else if (response.status === 429 || response.status === 503) {
        // Limite di richieste: si aspetta quanto dice Retry-After (più jitter).
        pauseApis(retryAfterMs(response))
      } else if (response.status >= 500) {
        pauseApis(600 * 2 ** attempt)
      } else {
        return null
      }
    } catch {
      if (signal?.aborted) return null
      pauseApis(600 * 2 ** attempt)
    } finally {
      globalThis.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
  return null
}

const VERSION_HINT =
  /\b(remix|live|acoustic|instrumental|karaoke|cover|tribute|sped up|slowed|reverb|nightcore|demo)\b/i

/** Somiglianza del titolo: 60 se uguale, 25 se contiene quello giusto, 15 se è una sua parte. */
function titleMatchScore(candidate: string, target: string): number {
  if (!candidate || !target) return 0
  if (candidate === target) return 60
  if (
    candidate.startsWith(`${target} `) ||
    candidate.endsWith(` ${target}`) ||
    candidate.includes(` ${target} `)
  ) {
    return 25
  }
  if (target.startsWith(`${candidate} `) && candidate.length >= 4) return 20
  if (target.includes(` ${candidate} `) && candidate.length >= Math.max(4, Math.floor(target.length * 0.6))) {
    return 15
  }
  return 0
}

function artistMatch(candidate: string, target: string): boolean {
  if (!target) return true
  if (!candidate) return false
  return candidate === target || candidate.includes(target) || target.includes(candidate)
}

/**
 * Forme del titolo di un record LRCLIB da confrontare con quello del video:
 * intero, senza il suffisso dopo " - ", senza il nome dell'artista all'inizio
 * ("Artista - Titolo") e senza code come "Official Video" o "Remastered".
 */
function titleVariants(trackName: string, artistName: string): string[] {
  const plain = trackName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const variants = new Set<string>()
  if (plain) variants.add(plain)
  const stripped = normalizeForMatch(trackName)
  if (stripped) variants.add(stripped)
  for (const artist of [normalizeForMatch(artistName), normalizeForMatch(primaryArtist(artistName))]) {
    if (!artist) continue
    if (plain.startsWith(`${artist} `)) {
      const rest = plain.slice(artist.length).trim()
      if (rest) variants.add(rest)
    }
    if (stripped.startsWith(`${artist} `)) {
      const rest = stripped.slice(artist.length).trim()
      if (rest) variants.add(rest)
    }
  }
  for (const value of [...variants]) {
    const short = value
      .replace(/\s(?:official\s+(?:music\s+)?(?:video|audio)|(?:music|lyric|lyrics)\s+video|video|audio|hd|hq|4k|remaster(?:ed)?|radio\s+edit|edit|version)\b.*$/, '')
      .trim()
    if (short) variants.add(short)
  }
  return [...variants]
}

/**
 * Cerca su LRCLIB il testo con i tempi. Il record deve avere testo sincronizzato
 * e una durata vicina a quella del video: così i tempi del testo combaciano
 * con l'audio del video, che è la stessa incisione.
 */
export async function fetchLyrics(
  artist: string,
  title: string,
  durationSec: number | undefined,
  signal?: AbortSignal,
): Promise<PlaylistLyrics | null> {
  const primary = primaryArtist(artist)
  const targetTitle = normalizeForMatch(title)
  const targetArtist = normalizeForMatch(primary)
  if (!targetTitle) return null
  const queries: URLSearchParams[] = []
  if (title && primary) queries.push(new URLSearchParams({ q: `${primary} ${title}` }))
  if (title) queries.push(new URLSearchParams({ q: title }))
  let best: { score: number; lyrics: PlaylistLyrics } | null = null
  for (const params of queries) {
    const data = await fetchJson<unknown>(`https://lrclib.net/api/search?${params.toString()}`, signal)
    if (signal?.aborted) return null
    if (!Array.isArray(data)) continue
    for (const entry of data) {
      if (!entry || typeof entry !== 'object') continue
      const r = entry as {
        trackName?: unknown
        artistName?: unknown
        syncedLyrics?: unknown
        plainLyrics?: unknown
        lyricsfile?: unknown
        hasWordSync?: unknown
        instrumental?: unknown
        duration?: unknown
      }
      if (r.instrumental === true) continue
      if (typeof r.trackName !== 'string' || typeof r.artistName !== 'string') continue
      const synced = typeof r.syncedLyrics === 'string' && r.syncedLyrics.trim() ? r.syncedLyrics : null
      const lyricsfile = typeof r.lyricsfile === 'string' && r.lyricsfile.trim() ? r.lyricsfile : null
      // Serve almeno un testo con i tempi: LRC oppure lyricsfile parola per parola.
      if (!synced && !lyricsfile) continue
      const plain = typeof r.plainLyrics === 'string' && r.plainLyrics.trim() ? r.plainLyrics : null
      const hasWordSync = r.hasWordSync === true && Boolean(lyricsfile)
      const by = normalizeForMatch(r.artistName)
      let titleScore = 0
      for (const name of titleVariants(r.trackName, r.artistName)) {
        titleScore = Math.max(titleScore, titleMatchScore(name, targetTitle))
      }
      if (titleScore === 0) continue
      const artistOk = artistMatch(by, targetArtist)
      if (!artistOk && titleScore < 60) continue
      let diff: number | undefined
      if (typeof r.duration === 'number' && durationSec && durationSec > 0) {
        diff = Math.abs(r.duration - durationSec)
        // I tempi valgono solo per la stessa incisione: la durata deve combaciare.
        if (diff > 3) continue
      }
      let score = titleScore + 8
      if (targetArtist && artistOk) score += 25
      if (!artistOk) score -= 15
      if (hasWordSync) score += 14
      if (diff !== undefined) {
        if (diff <= 1) score += 20
        else if (diff <= 2) score += 12
        else score += 4
      }
      if (VERSION_HINT.test(r.trackName) && !VERSION_HINT.test(title)) score -= 12
      if (score < 45) continue
      if (!best || score > best.score) {
        best = { score, lyrics: { syncedLyrics: synced, plainLyrics: plain, lyricsfile, hasWordSync } }
      }
    }
    // Con una corrispondenza buona la prima ricerca basta: meno richieste a LRCLIB.
    if (best && best.score >= 95) break
  }
  return best?.lyrics ?? null
}

// I testi trovati restano in localStorage: ricaricando una playlist non si
// richiede di nuovo tutto a LRCLIB.
const LYRICS_CACHE_KEY = 'lyric-rush:lyrics-cache:v1'
let lyricsCache: Record<string, PlaylistLyrics> | null = null

function getLyricsCache(): Record<string, PlaylistLyrics> {
  if (lyricsCache) return lyricsCache
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LYRICS_CACHE_KEY) : null
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    lyricsCache =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, PlaylistLyrics>)
        : {}
  } catch {
    lyricsCache = {}
  }
  return lyricsCache
}

function lyricsCacheKey(artist: string, title: string, durationSec?: number): string {
  return `${normalizeForMatch(artist)}|${normalizeForMatch(title)}|${durationSec ?? ''}`
}

function saveLyricsCache(key: string, lyrics: PlaylistLyrics) {
  const cache = getLyricsCache()
  cache[key] = lyrics
  try {
    if (typeof localStorage === 'undefined') return
    const keys = Object.keys(cache)
    if (keys.length > 200) {
      for (const old of keys.slice(0, keys.length - 160)) delete cache[old]
    }
    localStorage.setItem(LYRICS_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Spazio finito o localStorage non disponibile: si prosegue senza cache.
  }
}

const SEARCH_CONCURRENCY = 8

type PreparedTrack = {
  item: RawPlaylistItem
  artist: string
  title: string
  durationSec: number
  lyrics: PlaylistLyrics | null
}

/**
 * Prepara i round per tutti i brani di una playlist YouTube:
 * 1. legge l'elenco dei video da YouTube, con durata e possibilità di incorporamento;
 * 2. per ogni video trova su LRCLIB il testo con i tempi della stessa incisione
 *    (durata del video vicina a quella del record);
 * 3. costruisce il round: il player YouTube parte dal secondo del verso scelto e
 *    le parole del testo si accendono ai loro tempi. Nessun riconoscimento vocale.
 * Restituisce le canzoni giocabili nell'ordine della playlist.
 */
export async function loadPlaylistSongs(params: {
  key: string
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  listenSeconds?: number
  signal?: AbortSignal
  onProgress?: (progress: PlaylistProgress) => void
}): Promise<DailySong[]> {
  const { key, playlistId, playlistName, settings, listenSeconds, signal, onProgress } = params
  const listen = listenSeconds && listenSeconds > 0 ? listenSeconds : 10
  const notify = (progress: PlaylistProgress) => {
    if (!signal?.aborted) onProgress?.(progress)
  }
  notify({ stage: 'tracks', total: 0, processed: 0, found: 0, synced: 0 })
  const items = await fetchAllPlaylistItems(key, playlistId, signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (items.length === 0) return []
  const total = items.length
  notify({ stage: 'tracks', total, processed: 0, found: 0, synced: 0 })

  const details = await fetchVideoDetails(key, items.map((item) => item.id), signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  notify({ stage: 'search', total, processed: 0, found: 0, synced: 0 })

  const prepared: (PreparedTrack | null)[] = new Array(total).fill(null)
  const buildSong = (entry: PreparedTrack): DailySong | null => {
    if (!entry.lyrics) return null
    return buildPlaylistSong({
      video: {
        id: entry.item.id,
        title: entry.title,
        artist: entry.artist,
        durationSec: entry.durationSec,
        thumbnail: `https://i.ytimg.com/vi/${entry.item.id}/hqdefault.jpg`,
      },
      lyrics: entry.lyrics,
      playlistId,
      playlistName,
      settings,
      listenSeconds: listen,
    })
  }
  let nextIndex = 0
  let processedSearch = 0
  let readySearch = 0
  const searchWorker = async () => {
    while (!signal?.aborted) {
      const index = nextIndex++
      if (index >= total) return
      const item = items[index]!
      const info = details.get(item.id)
      try {
        if (info && info.embeddable && info.durationSec && info.durationSec >= 45) {
          const { artist, title } = parseVideoTitle(item.title, item.channelTitle)
          if (artist && title) {
            const cacheKey = lyricsCacheKey(artist, title, info.durationSec)
            let lyrics: PlaylistLyrics | null = getLyricsCache()[cacheKey] ?? null
            if (!lyrics) {
              lyrics = await fetchLyrics(artist, title, info.durationSec, signal)
              if (lyrics && !signal?.aborted) saveLyricsCache(cacheKey, lyrics)
            }
            if (!signal?.aborted) {
              const entry: PreparedTrack = { item, artist, title, durationSec: info.durationSec, lyrics }
              prepared[index] = entry
              if (lyrics && buildSong(entry)) readySearch++
            }
          }
        }
      } catch {
        // Brano non utilizzabile: si passa al successivo.
      }
      processedSearch++
      notify({
        stage: 'search',
        total,
        processed: processedSearch,
        found: readySearch,
        synced: readySearch,
        current: item.title,
      })
    }
  }
  await Promise.all(Array.from({ length: Math.min(SEARCH_CONCURRENCY, total) }, () => searchWorker()))
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  // Secondo tentativo per i testi non trovati (limite di richieste di LRCLIB):
  // un brano alla volta, con la pausa della coda.
  for (let index = 0; index < total; index++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const entry = prepared[index]
    if (!entry || entry.lyrics) continue
    const lyrics = await fetchLyrics(entry.artist, entry.title, entry.durationSec, signal)
    if (lyrics && !signal?.aborted) {
      entry.lyrics = lyrics
      saveLyricsCache(lyricsCacheKey(entry.artist, entry.title, entry.durationSec), lyrics)
    }
  }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

  const songs: DailySong[] = []
  notify({ stage: 'sync', total, processed: 0, found: 0, synced: 0 })
  for (let index = 0; index < total; index++) {
    const entry = prepared[index]
    if (!entry) continue
    const song = buildSong(entry)
    if (!song) continue
    songs.push(song)
    notify({
      stage: 'sync',
      total,
      processed: index + 1,
      found: songs.length,
      synced: songs.length,
      current: `${entry.artist} - ${entry.title}`,
    })
  }
  return songs
}
