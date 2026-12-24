import {
  buildPlaylistSong,
  buildPlaylistWhisperSong,
  isUsableLyricLine,
  normalizeForMatch,
  parseVideoTitle,
  primaryArtist,
} from '../shared/playlist'
import type { TimedLine } from '../shared/playlist'
import type { DailySong, GameSettings } from '../shared/types'
import type { AppleTrackMatch, PlaylistLyrics, PlaylistTrack } from '../shared/playlist'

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
 * Cerca il brano su iTunes per avere l'anteprima audio ufficiale e la copertina.
 * È lo stesso metodo usato dai brani del catalogo.
 */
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

/**
 * Cerca il testo su LRCLIB. Accetta testi con tempi o in testo semplice, ma solo
 * con titolo, artista e durata vicini a quelli del brano.
 */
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
    if (VERSION_HINT.test(r.trackName) && !VERSION_HINT.test(title)) score -= 10
    if (!best || score > best.score) {
      best = { score, lyrics: { syncedLyrics: synced, plainLyrics: plain } }
    }
  }
  return best?.lyrics ?? null
}

// Modello Whisper piccolo e multilingua, scaricato al primo uso.
let transcriberPromise: Promise<any> | null = null
async function getTranscriber(): Promise<any> {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const { pipeline } = await import('@huggingface/transformers')
      // La revisione "output_attentions" serve per avere i tempi parola per parola.
      return pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
        revision: 'output_attentions',
      })
    })()
  }
  return transcriberPromise
}

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9']+/g, ' ')
    .trim()
}

function bestLyricMatch(text: string, candidates: string[]): string | null {
  const tokens = new Set(normalizeToken(text).split(/\s+/).filter(Boolean))
  if (tokens.size === 0) return null
  let best: { score: number; value: string } | null = null
  for (const candidate of candidates) {
    const candTokens = new Set(normalizeToken(candidate).split(/\s+/).filter(Boolean))
    if (candTokens.size === 0) continue
    let common = 0
    for (const token of tokens) if (candTokens.has(token)) common++
    const score = common / Math.max(tokens.size, candTokens.size)
    if (score >= 0.45 && (!best || score > best.score)) best = { score, value: candidate }
  }
  return best?.value ?? null
}

/**
 * Trascrive l'anteprima Apple con Whisper e restituisce righe con tempi
 * relativi all'anteprima. Corregge il testo con le righe LRCLIB quando possibile.
 */
export async function transcribePreview(
  previewUrl: string,
  lrclibLines: string[],
  signal?: AbortSignal,
): Promise<TimedLine[] | null> {
  if (!previewUrl) return null
  try {
    const response = await fetch(previewUrl, { signal })
    if (!response.ok) return null
    const blob = await response.blob()
    if (signal?.aborted) return null
    const transcriber = await getTranscriber()
    if (signal?.aborted) return null
    const output = await transcriber(blob, { return_timestamps: 'word', language: null })
    const chunks = Array.isArray(output?.chunks) ? output.chunks : []
    if (chunks.length === 0) return null

    // Raggruppa le parole in versi (pausa > 0.5s o troppo lungo).
    type Line = { text: string; start: number; end: number; wordTimes: number[] }
    const lines: Line[] = []
    let current: Line | null = null
    for (const chunk of chunks) {
      const word = String(chunk?.text ?? '').trim()
      if (!word) continue
      const timestamp = Array.isArray(chunk?.timestamp) ? chunk.timestamp : null
      if (!timestamp) continue
      const start = Number(timestamp[0])
      const end = Number(timestamp[1])
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue
      const tokens = word.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []
      if (tokens.length === 0) continue
      if (current && (start - current.end > 0.5 || current.wordTimes.length >= 12)) {
        lines.push(current)
        current = null
      }
      if (!current) current = { text: '', start, end, wordTimes: [] }
      current.text = (current.text + ' ' + word).trim()
      for (const _ of tokens) current.wordTimes.push(start)
      current.end = Math.max(current.end, end)
    }
    if (current) lines.push(current)

    const out: TimedLine[] = []
    for (const line of lines) {
      if (line.wordTimes.length === 0) continue
      let text = line.text.replace(/\s+/g, ' ').trim()
      if (!text) continue
      const corrected = bestLyricMatch(text, lrclibLines)
      if (corrected) text = corrected
      if (line.wordTimes.length !== (text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0)) {
        // Interpola i tempi se il conteggio parole non combacia.
        const tokenCount = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? line.wordTimes.length
        const span = Math.max(0.3, line.end - line.start)
        line.wordTimes = Array.from({ length: tokenCount }, (_, index) => line.start + (span * index) / Math.max(1, tokenCount))
      }
      if (!isUsableLyricLine(text)) continue
      out.push({ start: line.start, end: line.end, text, wordTimes: line.wordTimes })
    }
    return out.length >= 2 ? out : null
  } catch (error) {
    console.warn('Whisper non ha prodotto una trascrizione utilizzabile:', error)
    return null
  }
}

const CONCURRENCY = 5

/**
 * Prepara i round per tutti i brani di una playlist YouTube:
 * legge l'elenco dei video da YouTube e, per ognuno, cerca l'anteprima audio e
 * la copertina su iTunes e il testo su LRCLIB (come faceva prima la categoria).
 * Restituisce solo i brani giocabili, nell'ordine della playlist.
 */
export async function loadPlaylistSongs(params: {
  key: string
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  listenSeconds?: number
  signal?: AbortSignal
  onProgress?: (found: number, total: number, processed?: number) => void
}): Promise<DailySong[]> {
  const { key, playlistId, playlistName, settings, listenSeconds, signal, onProgress } = params
  const listen = listenSeconds && listenSeconds > 0 ? listenSeconds : 10
  onProgress?.(0, 0)
  const items = await fetchAllPlaylistItems(key, playlistId, signal)
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (items.length === 0) return []
  const total = items.length
  onProgress?.(0, total)
  const results: (DailySong | null)[] = new Array(total).fill(null)
  let next = 0
  let found = 0
  let processed = 0
  const worker = async () => {
    while (!signal?.aborted) {
      const index = next++
      if (index >= total) return
      const item = items[index]!
      try {
        const { artist, title } = parseVideoTitle(item.title, item.channelTitle)
        if (artist && title) {
          const apple = await fetchAppleTrack(artist, title, undefined, signal)
          if (apple && !signal?.aborted) {
            const lyrics = await fetchLyrics(artist, title, apple.trackTimeMillis, signal)
            if (!signal?.aborted) {
              const track: PlaylistTrack = {
                id: item.id,
                title,
                artist,
                durationMs: apple.trackTimeMillis,
              }
              let song: DailySong | null = null
              // Prova la sincronia parola per parola con Whisper sull'anteprima Apple.
              const lrclibLines: string[] = []
              if (lyrics?.syncedLyrics) {
                for (const rawLine of lyrics.syncedLyrics.split(/\r?\n/)) {
                  const text = rawLine.replace(/^\[[^\]]*\]/, '').trim()
                  if (text) lrclibLines.push(text)
                }
              }
              if (lyrics?.plainLyrics) {
                for (const rawLine of lyrics.plainLyrics.split(/\r?\n/)) {
                  const text = rawLine.trim()
                  if (text) lrclibLines.push(text)
                }
              }
              const whisperLines = await transcribePreview(apple.previewUrl, lrclibLines, signal)
              if (whisperLines && whisperLines.length >= 2 && !signal?.aborted) {
                song = buildPlaylistWhisperSong({
                  track,
                  apple,
                  lines: whisperLines,
                  playlistId,
                  playlistName,
                  settings,
                  listenSeconds: listen,
                })
              }
              // Ripiego sul testo LRCLIB senza tempi parola per parola.
              if (!song && lyrics) {
                song = buildPlaylistSong({ track, apple, lyrics, playlistId, playlistName, settings })
              }
              if (song) {
                results[index] = song
                found++
              }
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
