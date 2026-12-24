import type { DailySong, GameSettings } from './types'

export type PlaylistTrack = {
  id: string
  title: string
  artist: string
  durationMs?: number
  cover?: string
}

export type AppleTrackMatch = {
  previewUrl: string
  artwork?: string
  trackTimeMillis?: number
}

export type PlaylistLyrics = {
  syncedLyrics?: string | null
  plainLyrics?: string | null
}

const TOKEN_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu
const WORD_RE = /[\p{L}]+(?:['’][\p{L}]+)*/gu

const STOPWORDS = new Set([
  // inglese
  'the', 'and', 'you', 'your', 'yours', 'that', 'this', 'these', 'those', 'with', 'from',
  'have', 'has', 'had', 'was', 'were', 'are', 'is', 'been', 'being', 'will', 'would',
  'could', 'should', 'can', 'cant', 'dont', 'didnt', 'doesnt', 'wont', 'im', 'ive', 'ill',
  'id', 'youre', 'youve', 'youll', 'youd', 'they', 'them', 'their', 'theirs', 'she',
  'her', 'hers', 'him', 'his', 'its', 'our', 'ours', 'for', 'not', 'but', 'all', 'any',
  'out', 'too', 'very', 'just', 'like', 'what', 'when', 'where', 'who', 'why', 'how',
  'there', 'here', 'then', 'than', 'now', 'one', 'two', 'gonna', 'wanna', 'gotta',
  'yeah', 'ooh', 'oh', 'ah', 'hey', 'la', 'na', 'ayy', 'ay', 'uh', 'mm', 'whoa',
  'about', 'into', 'over', 'under', 'again', 'more', 'most', 'some', 'such', 'only',
  'also', 'back', 'still', 'ever', 'never', 'every', 'make', 'made', 'let', 'get', 'got',
  'say', 'said', 'see', 'saw', 'know', 'knew', 'think', 'thought', 'want', 'wanted',
  'come', 'came', 'going', 'go', 'went', 'take', 'took', 'give', 'gave', 'mine', 'yours',
  // italiano
  'che', 'chi', 'cui', 'non', 'per', 'con', 'una', 'uno', 'gli', 'del', 'della', 'dello',
  'dei', 'degli', 'delle', 'nel', 'nella', 'sul', 'sulla', 'sono', 'sei', 'siamo', 'siete',
  'era', 'erano', 'essere', 'avere', 'ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno',
  'mio', 'mia', 'tuo', 'tua', 'suo', 'sua', 'nostro', 'nostra', 'questo', 'questa',
  'quello', 'quella', 'questi', 'queste', 'quelli', 'quelle', 'cosa', 'come', 'dove',
  'quando', 'perche', 'piu', 'poi', 'gia', 'ancora', 'tutto', 'tutta', 'tutti', 'tutte',
  'solo', 'sola', 'anche', 'senza', 'dopo', 'prima', 'ogni', 'altro', 'altra', 'altri',
  'altre', 'molto', 'poco', 'tanto', 'quanto', 'cosi', 'bene', 'male', 'ora', 'adesso',
  'mai', 'sempre', 'qui', 'qua', 'li', 'la', 'le', 'lo', 'il', 'un', 'di', 'da', 'in',
  'su', 'tra', 'fra', 'ed', 'ma', 'se', 'noi', 'voi', 'loro', 'me', 'te', 'si', 'ci',
  'vi', 'ne', 'al', 'del', 'col', 'sul', 'perche', 'davvero', 'proprio', 'essere',
  'stare', 'stato', 'stata', 'stati', 'state', 'fare', 'fatto', 'fatta', 'dire', 'detto',
  'detta', 'andare', 'andato', 'venire', 'venuto', 'vedere', 'visto', 'sentire', 'sentito',
  // spagnolo e francese
  'que', 'los', 'las', 'una', 'unos', 'unas', 'por', 'para', 'como', 'pero', 'mas',
  'sus', 'nada', 'todo', 'todos', 'toda', 'todas', 'esta', 'este', 'esto', 'estos',
  'estas', 'soy', 'eres', 'somos', 'tengo', 'tienes', 'tiene', 'hacer', 'querer',
  'les', 'des', 'une', 'dans', 'pour', 'pas', 'plus', 'qui', 'quoi', 'avec', 'sur',
  'mais', 'tout', 'tous', 'toute', 'toutes', 'comme', 'mon', 'ton', 'son', 'mes', 'tes',
  'ses', 'nous', 'vous', 'ils', 'elles', 'est', 'sont', 'suis', 'es', 'etre', 'avoir',
])

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Forma compatta per confrontare titoli e artisti tra playlist, Apple e LRCLIB. */
export function normalizeForMatch(value: string): string {
  return stripAccents(value)
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s[-–—]\s.*$/, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Primo artista di una lista ("Lady Gaga & Bruno Mars" → "Lady Gaga"). */
export function primaryArtist(value: string): string {
  const first = value.split(/\s*(?:&|,|;|\/|\b(?:feat|ft|with|x)\b\.?)\s*/i)[0]?.trim()
  return first || value.trim()
}

export function isUsableLyricLine(text: string): boolean {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length < 8 || line.length > 160) return false
  if (/[*_\[\]{}<>|^~♪♫🎵🎶]/.test(line)) return false
  if (/instrumental|strumentale/i.test(line)) return false
  if (/^(?:(?:la|na|oh|ooh|ah|eh|yeah|hey|mm+|uh+|ay+|woah|whoa|pa|da|ra|ta|doo|ooh)\b[\s,.!?\-]*)+$/i.test(line))
    return false
  const words = line.match(WORD_RE)
  return Boolean(words && words.length >= 3)
}

function parseSyncedStanzas(synced: string): string[][] {
  const stanzas: string[][] = []
  let current: string[] = []
  let lastTime = -Infinity
  for (const rawLine of synced.split(/\r?\n/)) {
    const match = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]\s*(.*)$/.exec(rawLine.trim())
    if (!match) continue
    const time = Number(match[1]) * 60 + Number(match[2]!.replace(':', '.'))
    const text = match[3]!.trim()
    if (!isUsableLyricLine(text)) continue
    if (current.length > 0 && time - lastTime > 12) {
      stanzas.push(current)
      current = []
    }
    current.push(text)
    lastTime = time
  }
  if (current.length > 0) stanzas.push(current)
  return stanzas
}

function parsePlainStanzas(plain: string): string[][] {
  const stanzas: string[][] = []
  let current: string[] = []
  for (const rawLine of plain.split(/\r?\n/)) {
    const text = rawLine.trim()
    if (!text || /^\[.*\]$/.test(text)) {
      if (current.length > 0) {
        stanzas.push(current)
        current = []
      }
      continue
    }
    if (!isUsableLyricLine(text)) continue
    current.push(text)
  }
  if (current.length > 0) stanzas.push(current)
  return stanzas
}

type Blanked = { guessLyric: string; answer: string }

function blankLine(line: string, settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>): Blanked | null {
  const tokens: { text: string; index: number; length: number }[] = []
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(line))) {
    tokens.push({ text: match[0], index: match.index, length: match[0].length })
  }
  if (tokens.length < 4) return null
  const minLen = Math.max(3, Math.round(settings.answerMinChars))
  const maxLen = Math.min(10, Math.round(settings.answerMaxChars))
  const counts = new Map<string, number>()
  for (const token of tokens) {
    const key = stripAccents(token.text).replace(/[^a-z0-9]/g, '')
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  let best: { score: number; token: (typeof tokens)[number] } | null = null
  for (let index = 3; index < tokens.length; index++) {
    const token = tokens[index]!
    if (!/^[\p{L}]+(?:['’][\p{L}]+)*$/u.test(token.text)) continue
    const norm = stripAccents(token.text).replace(/[^a-z0-9]/g, '')
    if (norm.length < minLen || norm.length > maxLen) continue
    if ((counts.get(norm) ?? 0) > 1) continue
    if (STOPWORDS.has(norm)) continue
    let score = 100 - Math.abs(norm.length - 6) * 6
    if (index === tokens.length - 1) score -= 5
    if (!best || score > best.score) best = { score, token }
  }
  if (!best) return null
  const { token } = best
  const guessLyric = (line.slice(0, token.index) + '___' + line.slice(token.index + token.length)).trim()
  return { guessLyric, answer: token.text.toLowerCase() }
}

function roundFromStanzas(
  stanzas: string[][],
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>,
): { lyric: string; guessLyric: string; answer: string } | null {
  if (stanzas.length === 0) return null
  const counts = new Map<string, number>()
  const keyed = stanzas.map((lines) => {
    const key = lines.map((line) => normalizeForMatch(line)).join(' | ')
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return { lines, key }
  })
  const ordered = [...keyed].sort((a, b) => {
    const diff = (counts.get(b.key) ?? 0) - (counts.get(a.key) ?? 0)
    if (diff !== 0) return diff
    const aHasRange = a.lines.length >= 2 && a.lines.length <= 8 ? 1 : 0
    const bHasRange = b.lines.length >= 2 && b.lines.length <= 8 ? 1 : 0
    return bHasRange - aHasRange
  })
  for (const { lines } of ordered) {
    for (let index = 0; index + 1 < lines.length; index++) {
      const heard = lines[index]!
      const next = lines[index + 1]!
      if (heard.length > 180) continue
      const blanked = blankLine(next, settings)
      if (!blanked) continue
      return { lyric: heard, guessLyric: blanked.guessLyric, answer: blanked.answer }
    }
  }
  return null
}

/** Sceglie due versi consecutivi (ritornello se possibile) e prepara la strofa da indovinare. */
export function pickPlaylistRound(
  lyrics: PlaylistLyrics,
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>,
): { lyric: string; guessLyric: string; answer: string } | null {
  if (lyrics.syncedLyrics?.trim()) {
    const round = roundFromStanzas(parseSyncedStanzas(lyrics.syncedLyrics), settings)
    if (round) return round
  }
  if (lyrics.plainLyrics?.trim()) {
    return roundFromStanzas(parsePlainStanzas(lyrics.plainLyrics), settings)
  }
  return null
}

export function buildPlaylistSong(params: {
  track: PlaylistTrack
  apple: AppleTrackMatch
  lyrics: PlaylistLyrics
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
}): DailySong | null {
  const { track, apple, lyrics, playlistId, playlistName, settings } = params
  if (!apple.previewUrl || !/^https?:\/\//i.test(apple.previewUrl)) return null
  const title = track.title.trim().slice(0, 120)
  const artist = track.artist.trim().slice(0, 120)
  if (!title || !artist) return null
  const round = pickPlaylistRound(lyrics, settings)
  if (!round) return null
  const youtubeSeed = track.id.replace(/[^A-Za-z0-9_-]/g, '')
  if (!youtubeSeed) return null
  const youtubeId = `${youtubeSeed}___________`.slice(0, 11)
  const artwork = apple.artwork ?? track.cover
  const song: DailySong = {
    id: `pl-${playlistId}-${track.id}`.slice(0, 80),
    themeId: `playlist:${playlistId}`,
    title,
    artist,
    youtubeId,
    start: 0,
    lyric: round.lyric.slice(0, 480),
    guessLyric: round.guessLyric.slice(0, 240),
    answer: round.answer.slice(0, 30),
    accepted: [],
    enabled: true,
    previewUrl: apple.previewUrl,
    previewStart: 0,
    themeName: playlistName.slice(0, 50),
  }
  if (artwork && /^https?:\/\//i.test(artwork)) song.artwork = artwork
  return song
}
