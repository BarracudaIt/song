import {
  buildPlaylistSong,
  buildPlaylistSyncedSong,
  parseVideoTitle,
  parseYouTubeDuration,
  primaryArtist,
  normalizeForMatch,
} from '../shared/playlist'
import type { PlaylistLyrics, WhisperWord } from '../shared/playlist'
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
  stage: 'tracks' | 'search' | 'model' | 'sync'
  total: number
  processed: number
  found: number
  synced: number
  modelProgress?: number
  current?: string
}

/** Trascrive l'anteprima e restituisce le parole con i tempi. Iniettabile per i test. */
export type PlaylistTranscriber = (
  previewUrl: string,
  signal?: AbortSignal,
  onModelProgress?: (ratio: number) => void,
) => Promise<WhisperWord[] | null>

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

/** Durata in secondi dei video della playlist (per scegliere l'anteprima giusta). */
async function fetchVideoDurations(
  key: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, number>> {
  const durations = new Map<string, number>()
  for (let start = 0; start < ids.length; start += 50) {
    const batch = ids.slice(start, start + 50)
    try {
      const data = await youtubeGet<{
        items?: { id?: unknown; contentDetails?: { duration?: unknown } }[]
      }>('videos', { part: 'contentDetails', id: batch.join(',') }, key, signal)
      for (const row of data.items ?? []) {
        if (typeof row.id !== 'string' || typeof row.contentDetails?.duration !== 'string') continue
        const seconds = parseYouTubeDuration(row.contentDetails.duration)
        if (seconds !== undefined) durations.set(row.id, seconds)
      }
    } catch (error) {
      if (signal?.aborted) throw error
      // Senza durate si prosegue lo stesso.
    }
  }
  return durations
}

// iTunes e LRCLIB hanno limiti di richieste: si distanziano gli inizi e, dopo un
// rifiuto (429/403), si aspetta un po' prima di riprovare.
let apiQueue: Promise<void> = Promise.resolve()
let apiLastAt = 0
let apiCooldownUntil = 0
const API_GAP_MS = 400

function apiSlot(): Promise<void> {
  const next = apiQueue.then(async () => {
    const wait = Math.max(apiLastAt + API_GAP_MS, apiCooldownUntil) - Date.now()
    if (wait > 0) await new Promise<void>((resolve) => globalThis.setTimeout(resolve, wait))
    apiLastAt = Date.now()
  })
  apiQueue = next.catch(() => {})
  return next
}

function slowDownApis(ms: number) {
  apiCooldownUntil = Math.max(apiCooldownUntil, Date.now() + ms)
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (signal?.aborted) return null
    await apiSlot()
    if (signal?.aborted) return null
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), 9000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let retry = false
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (response.ok) {
        try {
          return (await response.json()) as T
        } catch {
          retry = true
        }
      } else {
        // Rate limit o errore temporaneo del servizio: si riprova tra poco.
        retry = response.status === 429 || response.status === 403 || response.status >= 500
        if (!retry) return null
      }
    } catch {
      if (signal?.aborted) return null
      retry = true
    } finally {
      globalThis.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (!retry) return null
    slowDownApis(1000)
    await waitWithAbort(700 * 2 ** attempt, signal)
  }
  return null
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = globalThis.setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        globalThis.clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}

async function fetchAppleJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  for (let attempt = 0; attempt < 8; attempt++) {
    if (signal?.aborted) return null
    await apiSlot()
    if (signal?.aborted) return null
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), 9000)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let retryAfter = 0
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (response.ok) {
        try {
          return (await response.json()) as T
        } catch {
          // Risposta vuota o troncata (limite di richieste): si riprova più tardi.
          slowDownApis(2000)
          retryAfter = 2000 * 2 ** Math.min(attempt, 3)
        }
      } else if (response.status === 429 || response.status === 403 || response.status >= 500) {
        // Limite di richieste di iTunes: si aspetta e si rallenta il ritmo.
        slowDownApis(2000)
        retryAfter = 2000 * 2 ** Math.min(attempt, 3)
      } else {
        return null
      }
    } catch {
      if (signal?.aborted) return null
      retryAfter = 2000 * 2 ** Math.min(attempt, 3)
    } finally {
      globalThis.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (retryAfter > 0) await waitWithAbort(retryAfter, signal)
  }
  return null
}

// Le corrispondenze iTunes restano in localStorage: ricaricando una playlist
// (o riprovando dopo un limite di iTunes) non si richiede di nuovo tutto.
const APPLE_CACHE_KEY = 'lyric-rush:apple-cache:v1'
type AppleMatch = { previewUrl: string; artwork?: string; trackTimeMillis?: number }
let appleCache: Record<string, AppleMatch> | null = null

function getAppleCache(): Record<string, AppleMatch> {
  if (appleCache) return appleCache
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(APPLE_CACHE_KEY) : null
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    appleCache =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, AppleMatch>)
        : {}
  } catch {
    appleCache = {}
  }
  return appleCache
}

function appleCacheKey(artist: string, title: string, durationSec?: number): string {
  return `${normalizeForMatch(artist)}|${normalizeForMatch(title)}|${durationSec ?? ''}`
}

function saveAppleMatch(key: string, match: AppleMatch) {
  const cache = getAppleCache()
  cache[key] = match
  try {
    if (typeof localStorage === 'undefined') return
    const keys = Object.keys(cache)
    if (keys.length > 600) {
      for (const old of keys.slice(0, keys.length - 500)) delete cache[old]
    }
    localStorage.setItem(APPLE_CACHE_KEY, JSON.stringify(cache))
  } catch {
    // Spazio finito o localStorage non disponibile: si prosegue senza cache.
  }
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
 * Cerca il brano su iTunes per avere l'anteprima audio ufficiale e la copertina.
 * È lo stesso metodo usato dai brani del catalogo. Prova più ricerche e usa la
 * durata del video per scegliere il risultato giusto.
 */
export async function fetchAppleTrack(
  artist: string,
  title: string,
  durationSec: number | undefined,
  signal?: AbortSignal,
): Promise<{ previewUrl: string; artwork?: string; trackTimeMillis?: number } | null> {
  const primary = primaryArtist(artist)
  const targetTitle = normalizeForMatch(title)
  const targetArtist = normalizeForMatch(primary)
  if (!targetTitle) return null
  const queries: string[] = []
  if (primary && title) queries.push(`${primary} ${title}`)
  if (title) queries.push(title)
  let best: {
    score: number
    match: { previewUrl: string; artwork?: string; trackTimeMillis?: number }
  } | null = null
  for (const query of queries) {
    const data = await fetchAppleJson<{ results?: unknown[] }>(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=25&media=music`,
      signal,
    )
    if (!data || !Array.isArray(data.results)) continue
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
      const titleScore = titleMatchScore(name, targetTitle)
      if (titleScore === 0) continue
      const artistOk = artistMatch(by, targetArtist)
      const durationMs = typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : undefined
      let diff: number | undefined
      if (durationMs && durationSec && durationSec > 0) diff = Math.abs(durationMs / 1000 - durationSec)
      if (!artistOk) {
        // Artista diverso: accettiamo solo titolo identico e durata compatibile.
        if (titleScore < 60) continue
        if (diff !== undefined && diff > 12) continue
      }
      let score = titleScore
      if (targetArtist && artistOk) score += 30
      if (!artistOk) score -= 15
      if (r.trackName !== title && VERSION_HINT.test(r.trackName) && !VERSION_HINT.test(title)) score -= 20
      if (diff !== undefined) {
        if (diff <= 3) score += 20
        else if (diff <= 10) score += 12
        else if (diff <= 25) score += 4
        else if (diff > 60) score -= 15
      }
      if (score < 45) continue
      if (!best || score > best.score) {
        const artwork =
          typeof r.artworkUrl100 === 'string'
            ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.')
            : undefined
        best = {
          score,
          match: { previewUrl: r.previewUrl, artwork, trackTimeMillis: durationMs },
        }
      }
    }
    if (best && best.score >= 60) break
  }
  return best?.match ?? null
}

/**
 * Cerca il testo su LRCLIB. Accetta testi con tempi o in testo semplice, ma solo
 * con titolo, artista e durata vicini a quelli del brano. Prova più ricerche.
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
  if (title && primary) queries.push(new URLSearchParams({ track_name: title, artist_name: primary }))
  if (title && primary) queries.push(new URLSearchParams({ q: `${primary} ${title}` }))
  if (title) queries.push(new URLSearchParams({ q: title }))
  let best: { score: number; lyrics: PlaylistLyrics } | null = null
  for (const params of queries) {
    const data = await fetchJson<unknown>(`https://lrclib.net/api/search?${params.toString()}`, signal)
    if (!Array.isArray(data)) continue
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
      const titleScore = titleMatchScore(name, targetTitle)
      if (titleScore === 0) continue
      const artistOk = artistMatch(by, targetArtist)
      let diff: number | undefined
      if (typeof r.duration === 'number' && durationSec && durationSec > 0) {
        diff = Math.abs(r.duration - durationSec)
      }
      if (!artistOk) {
        if (titleScore < 60) continue
        if (diff !== undefined && diff > 12) continue
      }
      let score = titleScore
      if (targetArtist && artistOk) score += 25
      if (!artistOk) score -= 10
      if (synced) score += 10
      if (diff !== undefined) {
        if (diff <= 3) score += 15
        else if (diff <= 10) score += 8
        else if (diff > 40) score -= 10
      }
      if (VERSION_HINT.test(r.trackName) && !VERSION_HINT.test(title)) score -= 10
      if (score < 45) continue
      if (!best || score > best.score) {
        best = { score, lyrics: { syncedLyrics: synced, plainLyrics: plain } }
      }
    }
    if (best && best.score >= 60) break
  }
  return best?.lyrics ?? null
}

// ---------- Anteprima: decodifica audio nel browser e Whisper in un worker ----------

type WorkerProgress = { type: 'progress'; file?: unknown; loaded?: unknown; total?: unknown }
type WorkerReady = { type: 'ready' }
type WorkerResult = { type: 'result'; id?: unknown; words?: unknown; error?: unknown }

let whisperWorker: Worker | null = null
let whisperWorkerFailed = false
let whisperRequestId = 1
const whisperPending = new Map<number, (words: WhisperWord[] | null) => void>()
const modelFileProgress = new Map<string, { loaded: number; total: number }>()
let modelProgressListener: ((ratio: number) => void) | null = null

function reportModelProgress() {
  if (!modelProgressListener) return
  let loaded = 0
  let total = 0
  for (const file of modelFileProgress.values()) {
    loaded += Math.min(file.loaded, file.total)
    total += file.total
  }
  if (total > 0) modelProgressListener(Math.min(1, loaded / total))
}

function handleWorkerMessage(message: WorkerProgress | WorkerReady | WorkerResult) {
  if (!message || typeof message !== 'object') return
  if (message.type === 'progress') {
    if (typeof message.loaded === 'number' && typeof message.total === 'number' && message.total > 0) {
      modelFileProgress.set(typeof message.file === 'string' ? message.file : 'model', {
        loaded: message.loaded,
        total: message.total,
      })
      reportModelProgress()
    }
    return
  }
  if (message.type === 'ready') {
    modelProgressListener?.(1)
    return
  }
  if (message.type === 'result' && typeof message.id === 'number') {
    const resolve = whisperPending.get(message.id)
    whisperPending.delete(message.id)
    if (!resolve) return
    if (typeof message.error === 'string') {
      console.warn('Whisper non ha prodotto una trascrizione utilizzabile:', message.error)
      resolve(null)
      return
    }
    resolve(Array.isArray(message.words) ? (message.words as WhisperWord[]) : null)
  }
}

function getWhisperWorker(): Worker | null {
  if (whisperWorker) return whisperWorker
  if (whisperWorkerFailed || typeof Worker === 'undefined') return null
  try {
    const worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' })
    worker.addEventListener('message', (event: MessageEvent) => handleWorkerMessage(event.data))
    worker.addEventListener('error', () => {
      whisperWorkerFailed = true
      whisperWorker = null
      for (const resolve of whisperPending.values()) resolve(null)
      whisperPending.clear()
    })
    whisperWorker = worker
  } catch {
    whisperWorkerFailed = true
    whisperWorker = null
  }
  return whisperWorker
}

function transcribeAudio(
  audio: Float32Array,
  signal: AbortSignal | undefined,
  onModelProgress: ((ratio: number) => void) | undefined,
): Promise<WhisperWord[] | null> {
  if (signal?.aborted) return Promise.resolve(null)
  const worker = getWhisperWorker()
  if (!worker) return Promise.resolve(null)
  if (onModelProgress) modelProgressListener = onModelProgress
  return new Promise((resolve) => {
    const id = whisperRequestId++
    const finish = (words: WhisperWord[] | null) => {
      whisperPending.delete(id)
      signal?.removeEventListener('abort', onAbort)
      resolve(words)
    }
    const onAbort = () => finish(null)
    whisperPending.set(id, finish)
    signal?.addEventListener('abort', onAbort, { once: true })
    worker.postMessage({ type: 'transcribe', id, audio }, [audio.buffer])
  })
}

/** Decodifica l'anteprima (m4a) in un segnale mono a 16 kHz per Whisper. */
export async function decodePreviewAudio(
  previewUrl: string,
  signal?: AbortSignal,
): Promise<Float32Array | null> {
  try {
    const response = await fetch(previewUrl, { signal })
    if (!response.ok) return null
    const data = await response.arrayBuffer()
    if (signal?.aborted) return null
    const scope = window as unknown as {
      AudioContext?: typeof AudioContext
      webkitAudioContext?: typeof AudioContext
    }
    const Ctx = scope.AudioContext ?? scope.webkitAudioContext
    if (!Ctx) return null
    let context: AudioContext
    try {
      context = new Ctx({ sampleRate: 16000 })
    } catch {
      context = new Ctx()
    }
    try {
      const buffer = await context.decodeAudioData(data)
      return mixTo16k(buffer)
    } finally {
      try {
        void context.close()
      } catch {
        // ignore
      }
    }
  } catch {
    return null
  }
}

function mixTo16k(buffer: AudioBuffer): Float32Array {
  const rate = buffer.sampleRate
  const length = buffer.length
  const channels = Math.min(2, buffer.numberOfChannels)
  const mono = new Float32Array(length)
  for (let channel = 0; channel < channels; channel++) {
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < length; index++) mono[index] += data[index]! / channels
  }
  const maxSamples = Math.min(length, Math.floor(rate * 30))
  if (rate === 16000) return mono.slice(0, maxSamples)
  const ratio = rate / 16000
  const outLength = Math.max(1, Math.floor(maxSamples / ratio))
  const out = new Float32Array(outLength)
  for (let index = 0; index < outLength; index++) {
    const position = index * ratio
    const a = Math.floor(position)
    const b = Math.min(maxSamples - 1, a + 1)
    const fraction = position - a
    out[index] = mono[a]! * (1 - fraction) + mono[b]! * fraction
  }
  return out
}

/** Trascrive l'anteprima Apple con Whisper (nel browser) e restituisce le parole con i tempi. */
async function browserTranscribe(
  previewUrl: string,
  signal?: AbortSignal,
  onModelProgress?: (ratio: number) => void,
): Promise<WhisperWord[] | null> {
  const audio = await decodePreviewAudio(previewUrl, signal)
  if (!audio || audio.length < 16000) return null
  return transcribeAudio(audio, signal, onModelProgress)
}

const SEARCH_CONCURRENCY = 4

type PreparedTrack = {
  item: RawPlaylistItem
  artist: string
  title: string
  apple: { previewUrl: string; artwork?: string; trackTimeMillis?: number }
  lyrics: PlaylistLyrics | null
}

/**
 * Prepara i round per tutti i brani di una playlist YouTube:
 * 1. legge l'elenco dei video da YouTube (solo questo da YouTube);
 * 2. per ogni video trova anteprima audio/copertina su iTunes e il testo su LRCLIB;
 * 3. trascrive l'anteprima con Whisper e allinea il testo LRCLIB parola per parola,
 *    come nel catalogo predefinito.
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
  transcribe?: PlaylistTranscriber
}): Promise<DailySong[]> {
  const {
    key,
    playlistId,
    playlistName,
    settings,
    listenSeconds,
    signal,
    onProgress,
    transcribe = browserTranscribe,
  } = params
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

  const durations = await fetchVideoDurations(key, items.map((item) => item.id), signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  notify({ stage: 'search', total, processed: 0, found: 0, synced: 0 })

  // Fase 1: anteprima Apple e testo LRCLIB per ogni brano (in parallelo).
  const prepared: (PreparedTrack | null)[] = new Array(total).fill(null)
  let nextIndex = 0
  let processedSearch = 0
  let foundSearch = 0
  const searchWorker = async () => {
    while (!signal?.aborted) {
      const index = nextIndex++
      if (index >= total) return
      const item = items[index]!
      try {
        const { artist, title } = parseVideoTitle(item.title, item.channelTitle)
        const durationSec = durations.get(item.id)
        if (artist && title) {
          const cacheKey = appleCacheKey(artist, title, durationSec)
          let apple: AppleMatch | null = getAppleCache()[cacheKey] ?? null
          if (!apple) {
            apple = await fetchAppleTrack(artist, title, durationSec, signal)
            if (apple) saveAppleMatch(cacheKey, apple)
          }
          if (apple && !signal?.aborted) {
            const lyrics = await fetchLyrics(artist, title, apple.trackTimeMillis ? apple.trackTimeMillis / 1000 : durationSec, signal)
            if (!signal?.aborted) {
              prepared[index] = { item, artist, title, apple, lyrics }
              foundSearch++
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
        found: foundSearch,
        synced: 0,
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
    const lyrics = await fetchLyrics(
      entry.artist,
      entry.title,
      entry.apple.trackTimeMillis ? entry.apple.trackTimeMillis / 1000 : durations.get(entry.item.id),
      signal,
    )
    if (lyrics && !signal?.aborted) entry.lyrics = lyrics
  }

  // Fase 2: sincronia parola per parola con Whisper, un brano alla volta.
  const results: (DailySong | null)[] = new Array(total).fill(null)
  let processedSync = 0
  let foundSync = 0
  let syncedCount = 0
  let modelProgress: number | undefined
  const reportSync = (current?: string) =>
    notify({
      stage: 'sync',
      total,
      processed: processedSync,
      found: foundSync,
      synced: syncedCount,
      modelProgress,
      current,
    })
  reportSync()
  for (let index = 0; index < total; index++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const entry = prepared[index]
    if (!entry) {
      processedSync++
      reportSync()
      continue
    }
    const track = {
      id: entry.item.id,
      title: entry.title,
      artist: entry.artist,
      durationMs: entry.apple.trackTimeMillis,
      cover: entry.apple.artwork,
    }
    let words: WhisperWord[] | null = null
    try {
      words = await transcribe(entry.apple.previewUrl, signal, (ratio) => {
        modelProgress = ratio
        if (ratio < 1) {
          notify({
            stage: 'model',
            total,
            processed: processedSync,
            found: foundSync,
            synced: syncedCount,
            modelProgress: ratio,
          })
        } else {
          reportSync(`${entry.artist} - ${entry.title}`)
        }
      })
    } catch {
      words = null
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    let song: DailySong | null = null
    if (words && words.length > 0) {
      song = buildPlaylistSyncedSong({
        track,
        apple: entry.apple,
        words,
        lyrics: entry.lyrics,
        playlistId,
        playlistName,
        settings,
        listenSeconds: listen,
      })
      if (song?.lyricTimings && song.lyricTimings.length > 0) syncedCount++
    }
    // Ripiego: testo LRCLIB senza tempi (il testo compare comunque durante l'ascolto).
    if (!song && entry.lyrics) {
      song = buildPlaylistSong({
        track,
        apple: entry.apple,
        lyrics: entry.lyrics,
        playlistId,
        playlistName,
        settings,
      })
    }
    if (song) {
      results[index] = song
      foundSync++
    }
    processedSync++
    reportSync(`${entry.artist} - ${entry.title}`)
  }
  return results.filter((song): song is DailySong => song !== null)
}
