import { COLOR_FIELDS, DEFAULT_COLORS, DEFAULT_CONFIG } from './defaults'
import type {
  ColorTokens,
  DailyChallenge,
  DailySong,
  GameSettings,
  ScoreBreakdown,
  SiteConfig,
  Song,
  Theme,
} from './types'

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

export function normalizeAnswer(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

export function answerLength(answer: string): number {
  return normalizeAnswer(answer).length
}

export function isCorrectAnswer(input: string, song: Song): boolean {
  const guess = normalizeAnswer(input)
  if (guess.length < 2) return false
  return [song.answer, ...(song.accepted ?? [])].some(
    (variant) => normalizeAnswer(variant) === guess,
  )
}

export function splitLyric(lyric: string): { before: string; after: string; hasBlank: boolean } {
  const index = lyric.indexOf('___')
  if (index < 0) return { before: lyric, after: '', hasBlank: false }
  return {
    before: lyric.slice(0, index),
    after: lyric.slice(index + 3),
    hasBlank: true,
  }
}

/** Separa l'ultima parola (con la punteggiatura finale) dal resto del testo. */
export function splitLastWord(text: string): { before: string; word: string; after: string } {
  const match = /([\p{L}\p{N}][\p{L}\p{N}'’./-]*)([^\p{L}\p{N}]*)$/u.exec(text)
  if (!match || match.index === undefined) return { before: text, word: '', after: '' }
  return { before: text.slice(0, match.index), word: match[1]!, after: match[2]! }
}

/** Quante parole compaiono prima del segnaposto ___. */
export function wordsBeforeBlank(lyric: string): number {
  const { before, hasBlank } = splitLyric(lyric)
  if (!hasBlank) return 0
  const words = before.trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)
  return words ? words.length : 0
}

export function calculateScore(params: {
  correct: boolean
  remainingMs: number
  guessMs: number
  streak: number
  settings: Pick<GameSettings, 'basePoints' | 'speedBonus' | 'streakBonus'>
}): ScoreBreakdown {
  if (!params.correct) return { base: 0, time: 0, streak: 0, total: 0 }
  const fraction =
    params.guessMs > 0
      ? Math.max(0, Math.min(1, params.remainingMs / params.guessMs))
      : 0
  const base = Math.max(0, Math.round(params.settings.basePoints))
  const time = Math.round(Math.max(0, params.settings.speedBonus) * fraction)
  const streak =
    Math.max(0, Math.round(params.streak)) *
    Math.max(0, Math.round(params.settings.streakBonus))
  return { base, time, streak, total: base + time + streak }
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatDateIt(dateKey: string, options?: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  if (!y || !m || !d) return dateKey
  const date = new Date(y, m - 1, d)
  const text = new Intl.DateTimeFormat(
    'it-IT',
    options ?? { weekday: 'long', day: 'numeric', month: 'long' },
  ).format(date)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function extractYouTubeId(input: string): string | null {
  const value = input.trim()
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^www\./, '')
    let id = ''
    if (host === 'youtu.be') id = url.pathname.split('/')[1] ?? ''
    else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (url.pathname === '/watch') id = url.searchParams.get('v') ?? ''
      else {
        const parts = url.pathname.split('/').filter(Boolean)
        if (['embed', 'shorts', 'v', 'live'].includes(parts[0] ?? '')) id = parts[1] ?? ''
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}

export function youtubeWatchUrl(youtubeId: string, start = 0): string {
  return `https://www.youtube.com/watch?v=${youtubeId}${start > 0 ? `&t=${start}s` : ''}`
}

function hashSeed(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j]!, copy[i]!]
  }
  return copy
}

export function randomSalt(): string {
  const bytes = new Uint8Array(6)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function getActiveSongs(config: SiteConfig): DailySong[] {
  const themeNames = new Map(config.themes.filter((t) => t.enabled).map((t) => [t.id, t.name]))
  return config.songs
    .filter((song) => song.enabled && themeNames.has(song.themeId))
    .map((song) => ({ ...song, themeName: themeNames.get(song.themeId)! }))
}

/** Deterministic, theme-balanced daily challenge. Stored archives always win over this. */
export function generateDailyChallenge(
  config: SiteConfig,
  date: string,
  options: { salt?: string; source?: 'auto' | 'admin'; createdAt?: string } = {},
): DailyChallenge {
  const salt = options.salt ?? 'quotidiana'
  const pool = getActiveSongs(config)
  const wanted = Math.max(1, Math.round(config.settings.dailySongs))
  const count = Math.min(wanted, pool.length)
  const signature = `${date}|${salt}|${[...pool].map((s) => s.id).sort().join(',')}|${count}`
  const rng = mulberry32(hashSeed(signature))
  const groups = config.themes
    .filter((theme) => theme.enabled)
    .map((theme) => shuffle(pool.filter((song) => song.themeId === theme.id), rng))
  const picked: DailySong[] = []
  let progressed = true
  while (picked.length < count && progressed) {
    progressed = false
    for (const group of groups) {
      if (group.length > 0 && picked.length < count) {
        picked.push(group.shift()!)
        progressed = true
      }
    }
  }
  return {
    date,
    createdAt: options.createdAt ?? new Date().toISOString(),
    source: options.source ?? 'auto',
    salt,
    songs: shuffle(picked, rng),
  }
}

export function getDailyForDate(config: SiteConfig, date: string): DailyChallenge {
  return (
    config.dailyChallenges[date] ??
    generateDailyChallenge(config, date, {
      salt: 'quotidiana',
      source: 'auto',
      createdAt: `${date}T00:00:00.000Z`,
    })
  )
}

/**
 * Pesca `count` brani a caso dalla bustina indicata. La bustina contiene gli id non
 * ancora usciti: i brani non si ripetono finché il catalogo del tema non finisce.
 * Quando la bustina è vuota (o non basta) viene rimescolata, escludendo i brani
 * già pescati in questa giocata.
 */
export function drawQuickSongs(
  config: SiteConfig,
  themeId: string | 'all',
  count: number,
  bag: string[] = [],
  rng: () => number = Math.random,
): { songs: DailySong[]; bag: string[] } {
  const pool = getActiveSongs(config).filter(
    (song) => themeId === 'all' || song.themeId === themeId,
  )
  const wanted = Math.min(pool.length, Math.max(1, Math.round(count)))
  if (wanted === 0) return { songs: [], bag: [] }
  const byId = new Map(pool.map((song) => [song.id, song]))
  let deck = [...new Set(bag)].filter((id) => byId.has(id))
  const picked: DailySong[] = []
  const pickedIds = new Set<string>()
  while (picked.length < wanted) {
    if (deck.length === 0) {
      deck = shuffle(
        pool.map((song) => song.id).filter((id) => !pickedIds.has(id)),
        rng,
      )
    }
    const id = deck.shift()
    if (id === undefined) break
    const song = byId.get(id)
    if (!song || pickedIds.has(id)) continue
    picked.push(song)
    pickedIds.add(id)
  }
  return { songs: picked, bag: deck }
}

export function pickQuickSongs(
  config: SiteConfig,
  themeId: string | 'all',
  count: number,
  rng: () => number = Math.random,
): DailySong[] {
  return drawQuickSongs(config, themeId, count, [], rng).songs
}

export function getRoundThemeName(song: Song, config: SiteConfig): string {
  const daily = song as Partial<DailySong>
  if (daily.themeName) return daily.themeName
  return config.themes.find((theme) => theme.id === song.themeId)?.name ?? 'Tema'
}

export function cloneConfig<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function mergeDailyChallenges(
  config: SiteConfig,
  extra: Record<string, DailyChallenge>,
): SiteConfig {
  const merged = { ...config.dailyChallenges }
  for (const [date, challenge] of Object.entries(extra)) {
    if (!merged[date]) merged[date] = challenge
  }
  return { ...config, dailyChallenges: merged }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function coerceNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function coerceDecimal(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100))
}

function coerceUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!/^https?:\/\//i.test(trimmed)) return undefined
  return trimmed.slice(0, 500)
}

function coerceText(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : fallback
}

export function coerceColors(raw: unknown): ColorTokens {
  const colors = { ...DEFAULT_COLORS }
  if (!isRecord(raw)) return colors
  for (const { key } of COLOR_FIELDS) {
    const value = raw[key]
    if (typeof value === 'string' && HEX_COLOR.test(value)) colors[key] = value.toLowerCase()
  }
  return colors
}

export function coerceSettings(raw: unknown): GameSettings {
  const base = DEFAULT_CONFIG.settings
  if (!isRecord(raw)) return { ...base }
  const answerMin = coerceNumber(raw.answerMinChars, base.answerMinChars, 3, 10)
  const answerMax = Math.max(answerMin, coerceNumber(raw.answerMaxChars, base.answerMaxChars, 3, 10))
  return {
    siteName: coerceText(raw.siteName, base.siteName, 40),
    tagline: coerceText(raw.tagline, base.tagline, 160),
    listenSeconds: coerceNumber(raw.listenSeconds, base.listenSeconds, 3, 30),
    guessSeconds: coerceNumber(raw.guessSeconds, base.guessSeconds, 2, 20),
    quickRounds: coerceNumber(raw.quickRounds, base.quickRounds, 1, 20),
    dailySongs: coerceNumber(raw.dailySongs, base.dailySongs, 1, 20),
    answerMinChars: answerMin,
    answerMaxChars: answerMax,
    basePoints: coerceNumber(raw.basePoints, base.basePoints, 0, 1000),
    speedBonus: coerceNumber(raw.speedBonus, base.speedBonus, 0, 1000),
    streakBonus: coerceNumber(raw.streakBonus, base.streakBonus, 0, 100),
    defaultVolume: coerceNumber(raw.defaultVolume, base.defaultVolume, 0, 100),
    playlistLoadingText: coerceText(raw.playlistLoadingText, base.playlistLoadingText, 120),
  }
}

function coerceTheme(raw: unknown): Theme | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 60) : ''
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 50) : ''
  if (!id || !name) return null
  return {
    id,
    name,
    tagline: typeof raw.tagline === 'string' ? raw.tagline.trim().slice(0, 140) : '',
    emoji: typeof raw.emoji === 'string' && raw.emoji.trim() ? raw.emoji.trim().slice(0, 8) : '🎵',
    enabled: raw.enabled !== false,
  }
}

function coerceSong(raw: unknown): Song | null {
  if (!isRecord(raw)) return null
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : ''
  const themeId = typeof raw.themeId === 'string' ? raw.themeId.trim() : ''
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : ''
  const artist = typeof raw.artist === 'string' ? raw.artist.trim().slice(0, 120) : ''
  const youtubeId = typeof raw.youtubeId === 'string' ? raw.youtubeId.trim() : ''
  const lyric = typeof raw.lyric === 'string' ? raw.lyric.trim().slice(0, 480) : ''
  const guessLyric = typeof raw.guessLyric === 'string' ? raw.guessLyric.trim().slice(0, 240) : ''
  const answer = typeof raw.answer === 'string' ? raw.answer.trim().slice(0, 30) : ''
  if (!id || !themeId || !title || !artist || !answer) return null
  if (!lyric || lyric.includes('___') || !guessLyric.includes('___')) return null
  if (!/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) return null
  const song: Song = {
    id,
    themeId,
    title,
    artist,
    youtubeId,
    start: coerceDecimal(raw.start, 0, 0, 3600),
    lyric,
    guessLyric,
    answer,
    accepted: Array.isArray(raw.accepted)
      ? raw.accepted
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 30))
      : [],
    enabled: raw.enabled !== false,
  }
  if (Array.isArray(raw.lyricTimings)) {
    const timings = raw.lyricTimings
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
      .map((value) => Math.max(0, Math.min(30, Math.round(value * 100) / 100)))
    if (timings.length > 0) song.lyricTimings = timings
  }
  const previewUrl = coerceUrl(raw.previewUrl)
  if (previewUrl) {
    song.previewUrl = previewUrl
    song.previewStart = coerceDecimal(raw.previewStart, 0, 0, 60)
    const artwork = coerceUrl(raw.artwork)
    if (artwork) song.artwork = artwork
  }
  return song
}

function coerceDaily(raw: unknown): DailyChallenge | null {
  if (!isRecord(raw) || typeof raw.date !== 'string' || !DATE_KEY.test(raw.date)) return null
  const songs: DailySong[] = []
  if (Array.isArray(raw.songs)) {
    for (const item of raw.songs) {
      const song = coerceSong(item)
      if (song) {
        const themeName =
          isRecord(item) && typeof item.themeName === 'string' && item.themeName.trim()
            ? item.themeName.trim().slice(0, 50)
            : 'Tema'
        songs.push({ ...song, themeName })
      }
    }
  }
  if (songs.length === 0) return null
  return {
    date: raw.date,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : `${raw.date}T00:00:00.000Z`,
    source: raw.source === 'admin' ? 'admin' : 'auto',
    salt: typeof raw.salt === 'string' && raw.salt ? raw.salt : 'quotidiana',
    songs,
  }
}

export function coerceDailyMap(raw: unknown): Record<string, DailyChallenge> {
  const dailyChallenges: Record<string, DailyChallenge> = {}
  if (isRecord(raw)) {
    for (const value of Object.values(raw)) {
      const challenge = coerceDaily(value)
      if (challenge) dailyChallenges[challenge.date] = challenge
    }
  }
  return dailyChallenges
}

/** Lenient parser for boot/imports: never throws, fills gaps with defaults. */
export function coerceConfig(raw: unknown): SiteConfig {
  if (!isRecord(raw)) return cloneConfig(DEFAULT_CONFIG)
  const rawThemes = Array.isArray(raw.themes) ? raw.themes : null
  const rawSongs = Array.isArray(raw.songs) ? raw.songs : null
  const themes = rawThemes
    ? rawThemes.map(coerceTheme).filter((t): t is Theme => Boolean(t))
    : cloneConfig(DEFAULT_CONFIG.themes)
  const songs = rawSongs
    ? rawSongs.map(coerceSong).filter((s): s is Song => Boolean(s))
    : cloneConfig(DEFAULT_CONFIG.songs)
  const dailyChallenges = coerceDailyMap(raw.dailyChallenges)
  const youtubeApiKey =
    typeof raw.youtubeApiKey === 'string'
      ? raw.youtubeApiKey.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, '').slice(0, 200)
      : ''
  return {
    version: 2,
    updatedAt:
      typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
        ? raw.updatedAt
        : DEFAULT_CONFIG.updatedAt,
    settings: coerceSettings(raw.settings),
    colors: coerceColors(raw.colors),
    themes: themes.length > 0 ? themes : cloneConfig(DEFAULT_CONFIG.themes),
    songs: songs.length > 0 ? songs : cloneConfig(DEFAULT_CONFIG.songs),
    dailyChallenges,
    ...(youtubeApiKey ? { youtubeApiKey } : {}),
  }
}

export function validateSong(song: Song, config: SiteConfig, ignoreSongId?: string): string[] {
  const errors: string[] = []
  const name = song.title.trim() || 'Brano senza titolo'
  if (!song.id.trim()) errors.push('ID brano mancante.')
  if (!config.themes.some((theme) => theme.id === song.themeId))
    errors.push(`${name}: scegli un tema valido.`)
  if (!song.title.trim()) errors.push('Il titolo del brano è obbligatorio.')
  if (!song.artist.trim()) errors.push(`${name}: l'artista è obbligatorio.`)
  if (!/^[A-Za-z0-9_-]{11}$/.test(song.youtubeId))
    errors.push(`${name}: inserisci un ID o link YouTube valido.`)
  if (!Number.isFinite(song.start) || song.start < 0 || song.start > 3600)
    errors.push(`${name}: l'inizio clip deve essere tra 0 e 3600 secondi.`)
  if (!song.lyric.trim()) errors.push(`${name}: il testo sentito durante l'ascolto è obbligatorio.`)
  else if (song.lyric.includes('___'))
    errors.push(`${name}: nel testo sentito non va il segnaposto ___.`)
  const { hasBlank } = splitLyric(song.guessLyric)
  if (!hasBlank) errors.push(`${name}: la strofa da indovinare deve contenere il segnaposto ___ .`)
  else if (wordsBeforeBlank(song.guessLyric) < 3)
    errors.push(`${name}: servono almeno 3 parole prima del segnaposto ___ .`)
  if (song.previewUrl) {
    if (!/^https?:\/\//i.test(song.previewUrl))
      errors.push(`${name}: l'anteprima audio deve essere un link valido.`)
    if (
      song.previewStart !== undefined &&
      (!Number.isFinite(song.previewStart) || song.previewStart < 0 || song.previewStart > 60)
    )
      errors.push(`${name}: l'inizio dell'anteprima audio deve essere tra 0 e 60 secondi.`)
  }
  const length = answerLength(song.answer)
  if (length < config.settings.answerMinChars || length > config.settings.answerMaxChars)
    errors.push(
      `${name}: la risposta deve avere tra ${config.settings.answerMinChars} e ${config.settings.answerMaxChars} caratteri (ora ${length}).`,
    )
  if (config.songs.some((other) => other.id !== song.id && other.id !== ignoreSongId && other.youtubeId === song.youtubeId))
    errors.push(`${name}: questo video YouTube è già usato da un altro brano.`)
  return errors
}

export function validateConfig(config: SiteConfig): string[] {
  const errors: string[] = []
  const s = config.settings
  if (!s.siteName.trim()) errors.push('Il nome del sito è obbligatorio.')
  if (!s.tagline.trim()) errors.push('La tagline è obbligatoria.')
  if (s.listenSeconds < 3 || s.listenSeconds > 30)
    errors.push("I secondi di ascolto devono essere tra 3 e 30.")
  if (s.guessSeconds < 2 || s.guessSeconds > 20)
    errors.push('I secondi per rispondere devono essere tra 2 e 15.')
  if (s.quickRounds < 1 || s.quickRounds > 20)
    errors.push('I round della sfida veloce devono essere tra 1 e 20.')
  if (s.dailySongs < 1 || s.dailySongs > 20)
    errors.push('Le canzoni della daily devono essere tra 1 e 20.')
  if (s.answerMinChars < 3 || s.answerMinChars > 10 || s.answerMaxChars < 3 || s.answerMaxChars > 10 || s.answerMinChars > s.answerMaxChars)
    errors.push('La lunghezza risposta deve essere tra 3 e 10 caratteri, con minimo ≤ massimo.')
  if (s.basePoints < 0 || s.basePoints > 1000) errors.push('I punti base devono essere tra 0 e 1000.')
  if (s.speedBonus < 0 || s.speedBonus > 1000) errors.push('Il bonus velocità deve essere tra 0 e 1000.')
  if (s.streakBonus < 0 || s.streakBonus > 100) errors.push('Il bonus serie deve essere tra 0 e 100.')
  if (s.defaultVolume < 0 || s.defaultVolume > 100) errors.push('Il volume predefinito deve essere tra 0 e 100.')
  if (!s.playlistLoadingText.trim()) errors.push('Il testo del caricamento playlist è obbligatorio.')
  const ytKey = config.youtubeApiKey?.trim() ?? ''
  if (ytKey) {
    if (ytKey.startsWith('AQ.'))
      errors.push(
        'La chiave YouTube è di Google AI Studio (AQ.). Usa una chiave di Google Cloud che inizia con AIza...',
      )
    else if (!/^AIza[0-9A-Za-z_-]{30,}$/.test(ytKey))
      errors.push('La chiave API YouTube deve iniziare con AIza... e avere almeno 34 caratteri.')
  }

  if (config.themes.length === 0) errors.push('Aggiungi almeno un tema.')
  const themeIds = new Set<string>()
  for (const theme of config.themes) {
    if (!theme.id.trim() || !theme.name.trim()) errors.push('Ogni tema deve avere nome e ID.')
    if (themeIds.has(theme.id)) errors.push(`ID tema duplicato: ${theme.id}.`)
    themeIds.add(theme.id)
  }

  if (config.songs.length === 0) errors.push('Aggiungi almeno un brano.')
  const songIds = new Set<string>()
  for (const song of config.songs) {
    if (songIds.has(song.id)) errors.push(`ID brano duplicato: ${song.id}.`)
    songIds.add(song.id)
    errors.push(...validateSong(song, config))
  }

  const activeThemes = new Set(config.themes.filter((t) => t.enabled).map((t) => t.id))
  if (config.themes.length > 0 && activeThemes.size === 0)
    errors.push('Attiva almeno un tema.')
  const activeSongs = config.songs.filter((song) => song.enabled && activeThemes.has(song.themeId))
  if (config.songs.length > 0 && activeSongs.length === 0)
    errors.push('Attiva almeno un brano in un tema attivo.')

  for (const [key, daily] of Object.entries(config.dailyChallenges)) {
    if (!DATE_KEY.test(key) || daily.date !== key)
      errors.push(`Archivio daily non valido per la data ${key}.`)
    if (!Array.isArray(daily.songs) || daily.songs.length === 0)
      errors.push(`La daily ${key} non contiene brani.`)
    else {
      for (const song of daily.songs) {
        if (
          !song.title ||
          !song.artist ||
          !song.lyric ||
          song.lyric.includes('___') ||
          !song.guessLyric.includes('___') ||
          !song.answer
        )
          errors.push(`La daily ${key} contiene un brano non valido.`)
      }
    }
  }
  return errors
}
