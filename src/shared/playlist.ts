import type { DailySong, GameSettings } from './types'

export type PlaylistLyrics = {
  syncedLyrics?: string | null
  lyricsfile?: string | null
  plainLyrics?: string | null
}

export type PlaylistTrack = {
  id: string
  title: string
  artist: string
  durationMs?: number
  cover?: string
}

/** Dati di un brano trovato su iTunes (anteprima audio e copertina). */
export type AppleTrackMatch = {
  previewUrl: string
  artwork?: string
  trackTimeMillis?: number
}

export type PlaylistVideo = {
  id: string
  title: string
  artist: string
  durationSec: number
  thumbnail?: string
}

/** Riga di testo con tempi in secondi dall'inizio della canzone. */
export type TimedLine = {
  start: number
  end: number
  text: string
  /** Tempo (secondi dall'inizio del brano) di ogni parola, se disponibile. */
  wordTimes?: number[]
}

const TOKEN_SOURCE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu
const WORD_SOURCE = /[\p{L}]+(?:['’][\p{L}]+)*/gu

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
  'vi', 'ne', 'al', 'col', 'perche', 'davvero', 'proprio', 'stare', 'stato', 'stata',
  'stati', 'state', 'fare', 'fatto', 'fatta', 'dire', 'detto', 'detta', 'andare', 'andato',
  'venire', 'venuto', 'vedere', 'visto', 'sentire', 'sentito',
  // spagnolo e francese
  'que', 'los', 'las', 'unos', 'unas', 'por', 'para', 'como', 'pero', 'mas',
  'sus', 'nada', 'todo', 'todos', 'toda', 'todas', 'esta', 'este', 'esto', 'estos',
  'estas', 'soy', 'eres', 'somos', 'tengo', 'tienes', 'tiene', 'hacer', 'querer',
  'les', 'des', 'une', 'dans', 'pour', 'pas', 'plus', 'qui', 'quoi', 'avec', 'sur',
  'mais', 'tout', 'tous', 'toute', 'toutes', 'comme', 'mon', 'ton', 'son', 'mes', 'tes',
  'ses', 'nous', 'vous', 'ils', 'elles', 'est', 'sont', 'suis', 'es', 'etre', 'avoir',
])

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Parole di un testo, con lo stesso schema usato dal player per l'evidenziazione. */
export function tokenizeWords(text: string): string[] {
  return text.match(new RegExp(TOKEN_SOURCE.source, 'gu')) ?? []
}

/** Forma compatta per confrontare titoli e artisti tra playlist, YouTube e LRCLIB. */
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
  const words = line.match(new RegExp(WORD_SOURCE.source, 'gu'))
  return Boolean(words && words.length >= 3)
}

/**
 * Ricava artista e titolo dal titolo di un video YouTube.
 * Esempi: "Radiohead - Creep (Official Video)" → artista Radiohead, titolo Creep.
 * Senza " - " usa il nome del canale come artista.
 */
export function parseVideoTitle(rawTitle: string, channel = ''): { artist: string; title: string } {
  const raw = rawTitle.replace(/\s+/g, ' ').trim()
  const cleanedChannel = channel
    .replace(/\s*-\s*Topic\s*$/i, '')
    .replace(/\s*VEVO\s*$/i, '')
    .replace(/\s*(?:Official|Officiel)\s*$/i, '')
    .replace(/^Official\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  const stripped = raw.replace(/\s*[([][^)\]]*[)\]]/g, ' ').replace(/\s+/g, ' ').trim()
  const parts = stripped.split(/\s+[-–—]\s+/)
  let artist = ''
  let title = ''
  if (parts.length >= 2 && parts[0]!.trim() && parts.slice(1).join(' ').trim()) {
    artist = parts[0]!.trim()
    title = parts.slice(1).join(' - ').trim()
  } else {
    // "Metallica: Nothing Else Matters" → artista e titolo.
    const colon = /^(.{2,60}?):\s+(.+)$/.exec(stripped)
    if (colon && cleanedChannel && normalizeForMatch(colon[1]!) === normalizeForMatch(cleanedChannel)) {
      artist = colon[1]!.trim()
      title = colon[2]!.trim()
    } else {
      artist = cleanedChannel
      title = stripped
      // "Lisa Loeb \"Stay\" Music Video": toglie l'artista all'inizio del titolo.
      if (artist && title.toLowerCase().startsWith(`${artist.toLowerCase()} `)) {
        title = title.slice(artist.length).trim()
      }
    }
  }
  title = title
    .replace(/["“”‘’]/g, ' ')
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, ' ')
    .replace(/\s*[|–—-]?\s*(?:official\s+)?(?:music\s+)?(?:lyric\s+)?(?:video|audio|lyrics)\s*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!title) title = stripped
  if (!artist) artist = cleanedChannel
  return { artist: artist.slice(0, 120), title: title.slice(0, 120) }
}

/** Durata ISO 8601 di YouTube ("PT3M58S") in secondi. */
export function parseYouTubeDuration(iso: string): number | undefined {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i.exec((iso ?? '').trim())
  if (!match) return undefined
  const days = Number(match[1] ?? 0)
  const hours = Number(match[2] ?? 0)
  const minutes = Number(match[3] ?? 0)
  const seconds = Number(match[4] ?? 0)
  const total = days * 86400 + hours * 3600 + minutes * 60 + seconds
  return total > 0 ? total : undefined
}

/** Timestamp LRC "[mm:ss.xx]" o "[mm:ss]" in secondi. */
function lrcTime(minutes: string, seconds: string, fraction?: string): number {
  return Number(minutes) * 60 + Number(seconds) + (fraction ? Number(`0.${fraction}`) : 0)
}

type TimedRaw = { time: number; text: string; order: number }

/** Converte il testo LRC di LRCLIB in righe con inizio e fine. */
export function parseSyncedLyrics(synced: string, durationSec?: number): TimedLine[] {
  const raw: TimedRaw[] = []
  let offsetSec = 0
  for (const rawLine of synced.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const off = /^\[offset:\s*([+-]?\d+)\]/i.exec(line)
    if (off) {
      offsetSec = Number(off[1]) / 1000
      continue
    }
    const stamps: number[] = []
    const re = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
    let consumed = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(line))) {
      if (match.index !== consumed) break
      stamps.push(lrcTime(match[1]!, match[2]!, match[3]))
      consumed = re.lastIndex
    }
    if (stamps.length === 0) continue
    const text = line.slice(consumed).trim()
    for (const stamp of stamps) {
      raw.push({ time: Math.max(0, stamp - offsetSec), text, order: raw.length })
    }
  }
  raw.sort((a, b) => a.time - b.time || a.order - b.order)
  const lines: TimedLine[] = []
  for (let index = 0; index < raw.length; index++) {
    const entry = raw[index]!
    let end = durationSec && durationSec > entry.time ? durationSec : entry.time + 5
    for (let next = index + 1; next < raw.length; next++) {
      if (raw[next]!.time > entry.time + 0.05) {
        end = raw[next]!.time
        break
      }
    }
    if (end <= entry.time) end = entry.time + 1
    if (!entry.text || !isUsableLyricLine(entry.text)) continue
    lines.push({ start: entry.time, end, text: entry.text.replace(/\s+/g, ' ') })
  }
  return lines
}

function yamlScalar(value: string): string {
  const text = value.trim()
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2) {
    return text.slice(1, -1).replace(/''/g, "'")
  }
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    try {
      return JSON.parse(text) as string
    } catch {
      return text.slice(1, -1)
    }
  }
  return text
}

/** Allinea i tempi delle parole ai token della riga; se non combaciano, interpola. */
function wordTimesForLine(text: string, start: number, end: number, words: { text: string; time: number }[]): number[] {
  const tokens = tokenizeWords(text)
  if (tokens.length === 0) return []
  if (words.length > 0) {
    const times: number[] = []
    for (const word of words) {
      for (let count = tokenizeWords(word.text).length; count > 0; count--) times.push(word.time)
    }
    if (times.length === tokens.length) return times
  }
  const span = Math.max(0.3, end - start)
  return tokens.map((_, index) => start + (span * index) / Math.max(1, tokens.length))
}

/**
 * Converte il lyricsfile YAML di LRCLIB (righe con start_ms, end_ms e, se presenti,
 * words con start_ms) in righe con tempi.
 */
export function parseWordSync(lyricsfile: string, durationSec?: number): TimedLine[] {
  type Entry = {
    text: string
    startMs?: number
    endMs?: number
    words: { text: string; startMs?: number }[]
  }
  const entries: Entry[] = []
  let current: Entry | null = null
  let inWords = false
  let inLines = false
  for (const rawLine of lyricsfile.split(/\r?\n/)) {
    if (/^lines:\s*$/.test(rawLine)) {
      inLines = true
      continue
    }
    if (!inLines) continue
    const topEntry = /^-\s+text:\s*(.*)$/.exec(rawLine)
    if (topEntry) {
      current = { text: yamlScalar(topEntry[1] ?? ''), words: [] }
      entries.push(current)
      inWords = false
      continue
    }
    if (!current) continue
    if (/^\s+words:\s*$/.test(rawLine)) {
      inWords = true
      continue
    }
    const wordEntry = /^\s+-\s+text:\s*(.*)$/.exec(rawLine)
    if (wordEntry) {
      current.words.push({ text: yamlScalar(wordEntry[1] ?? '') })
      inWords = true
      continue
    }
    const start = /^(\s+)start_ms:\s*(\d+)/.exec(rawLine)
    if (start) {
      const indent = start[1]!.length
      const value = Number(start[2])
      if (indent <= 2 || current.words.length === 0) {
        current.startMs = value
        inWords = false
      } else {
        current.words[current.words.length - 1]!.startMs = value
      }
      continue
    }
    const end = /^\s+end_ms:\s*(\d+)/.exec(rawLine)
    if (end) {
      current.endMs = Number(end[1])
      inWords = false
    }
  }
  const out: TimedLine[] = []
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!
    const text = entry.text.replace(/\s+/g, ' ').trim()
    if (entry.startMs === undefined || !text || !isUsableLyricLine(text)) continue
    const start = entry.startMs / 1000
    let end = entry.endMs !== undefined ? entry.endMs / 1000 : undefined
    if (end === undefined || end <= start) {
      const nextStart = entries.slice(index + 1).find((item) => item.startMs !== undefined)?.startMs
      end = nextStart !== undefined && nextStart / 1000 > start ? nextStart / 1000 : durationSec && durationSec > start ? durationSec : start + 3
    }
    const words = entry.words
      .filter((word) => word.startMs !== undefined && word.text.trim())
      .map((word) => ({ text: word.text, time: word.startMs! / 1000 }))
    out.push({ start, end, text, wordTimes: wordTimesForLine(text, start, end, words) })
  }
  out.sort((a, b) => a.start - b.start)
  return out
}

type Blanked = { guessLyric: string; answer: string }

function blankLine(line: string, settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>): Blanked | null {
  const tokens: { text: string; index: number; length: number }[] = []
  const re = new RegExp(TOKEN_SOURCE.source, 'gu')
  let match: RegExpExecArray | null
  while ((match = re.exec(line))) {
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

type TimedRound = {
  lyric: string
  guessLyric: string
  answer: string
  start: number
  timings: number[]
}

/**
 * Divide le righe con tempi in strofe. Usa le righe vuote di plainLyrics
 * (versi e ritornelli separati) e allinea i testi a quelli con tempi;
 * se non coincidono, ripiega sugli intervalli di silenzio.
 */
function groupStanzas(lines: TimedLine[], plainLyrics?: string | null): TimedLine[][] {
  if (plainLyrics && plainLyrics.trim()) {
    const plainTexts: string[] = []
    const plainIds: number[] = []
    let stanzaId = -1
    let open = false
    for (const rawLine of plainLyrics.split(/\r?\n/)) {
      const text = rawLine.trim()
      if (!text || /^\[.*\]$/.test(text)) {
        open = false
        continue
      }
      if (!isUsableLyricLine(text)) continue
      if (!open) {
        stanzaId++
        open = true
      }
      plainTexts.push(normalizeForMatch(text))
      plainIds.push(stanzaId)
    }
    const timedKeys = lines.map((line) => normalizeForMatch(line.text))
    if (plainTexts.length > 0 && timedKeys.length === plainTexts.length && timedKeys.every((key, index) => key === plainTexts[index])) {
      const groups: TimedLine[][] = []
      let currentId = -1
      let group: TimedLine[] = []
      lines.forEach((line, index) => {
        if (plainIds[index] !== currentId) {
          if (group.length > 0) groups.push(group)
          group = []
          currentId = plainIds[index]!
        }
        group.push(line)
      })
      if (group.length > 0) groups.push(group)
      return groups
    }
    // Allineamento parziale: ogni riga con tempi va alla strofa della riga uguale più vicina.
    const byStanza = new Map<number, TimedLine[]>()
    let pointer = 0
    for (let index = 0; index < timedKeys.length; index++) {
      const key = timedKeys[index]!
      let found = -1
      for (let scan = pointer; scan < Math.min(plainTexts.length, pointer + 6); scan++) {
        if (plainTexts[scan] === key) {
          found = scan
          break
        }
      }
      if (found < 0) continue
      pointer = found + 1
      const id = plainIds[found]!
      const list = byStanza.get(id)
      if (list) list.push(lines[index]!)
      else byStanza.set(id, [lines[index]!])
    }
    if (byStanza.size > 0) return [...byStanza.values()]
  }
  const stanzas: TimedLine[][] = []
  let current: TimedLine[] = []
  let previousEnd = -Infinity
  for (const line of lines) {
    if (current.length > 0 && line.start - previousEnd > 12) {
      stanzas.push(current)
      current = []
    }
    current.push(line)
    previousEnd = Math.max(previousEnd, line.end)
  }
  if (current.length > 0) stanzas.push(current)
  return stanzas
}

function timingsFor(heard: TimedLine[], listenStart: number): number[] | null {
  const times: number[] = []
  for (const line of heard) {
    const tokens = tokenizeWords(line.text)
    if (tokens.length === 0) continue
    const local =
      line.wordTimes && line.wordTimes.length === tokens.length
        ? line.wordTimes
        : tokens.map((_, index) => {
            const span = Math.max(0.3, line.end - line.start)
            return line.start + (span * index) / Math.max(1, tokens.length)
          })
    for (const time of local) times.push(Math.max(0, time - listenStart))
  }
  if (times.length === 0) return null
  for (let index = 1; index < times.length; index++) {
    if (times[index]! < times[index - 1]! + 0.04) times[index] = times[index - 1]! + 0.04
  }
  return times
}

/**
 * Sceglie un ritornello (o la strofa più ripetuta) e prepara i versi da ascoltare
 * con i tempi parola per parola, più il verso successivo da indovinare.
 */
export function pickTimedRound(
  lines: TimedLine[],
  listenSeconds: number,
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>,
  plainLyrics?: string | null,
): TimedRound | null {
  if (lines.length < 2) return null
  const stanzas = groupStanzas([...lines].sort((a, b) => a.start - b.start), plainLyrics)
  const counts = new Map<string, number>()
  const keyed = stanzas.map((stanza) => {
    const key = stanza.map((line) => normalizeForMatch(line.text)).join(' | ')
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return { stanza, key }
  })
  keyed.sort((a, b) => {
    const diff = (counts.get(b.key) ?? 0) - (counts.get(a.key) ?? 0)
    if (diff !== 0) return diff
    const aOk = a.stanza.length >= 2 && a.stanza.length <= 8 ? 1 : 0
    const bOk = b.stanza.length >= 2 && b.stanza.length <= 8 ? 1 : 0
    return bOk - aOk
  })
  for (const { stanza } of keyed) {
    if (stanza.length < 2) continue
    for (let first = 0; first + 1 < stanza.length; first++) {
      let last = first
      while (
        last + 1 < stanza.length &&
        last + 1 - first < 4 &&
        stanza[last + 1]!.end - stanza[first]!.start <= listenSeconds + 1.5
      ) {
        last++
      }
      const guessIndex = last + 1
      if (guessIndex >= stanza.length) continue
      const heard = stanza.slice(first, last + 1)
      const heardText = heard.map((line) => line.text).join(' ')
      if (heardText.length > 480) continue
      const blanked = blankLine(stanza[guessIndex]!.text, settings)
      if (!blanked) continue
      const listenStart = Math.max(0, Math.round((stanza[first]!.start - 0.25) * 100) / 100)
      const timings = timingsFor(heard, listenStart)
      if (!timings) continue
      return {
        lyric: heardText,
        guessLyric: blanked.guessLyric.slice(0, 240),
        answer: blanked.answer.slice(0, 30),
        start: listenStart,
        timings,
      }
    }
  }
  return null
}

/** Sceglie le righe con tempi: preferisce il lyricsfile (parola per parola), poi l'LRC. */
export function timedLinesFor(lyrics: PlaylistLyrics, durationSec?: number): TimedLine[] {
  const wordLines = lyrics.lyricsfile?.trim() ? parseWordSync(lyrics.lyricsfile, durationSec) : []
  if (wordLines.length >= 2) return wordLines
  const lrcLines = lyrics.syncedLyrics?.trim() ? parseSyncedLyrics(lyrics.syncedLyrics, durationSec) : []
  return lrcLines.length >= 2 ? lrcLines : []
}

type RoundText = { lyric: string; guessLyric: string; answer: string }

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

function roundFromStanzas(
  stanzas: string[][],
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>,
): RoundText | null {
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
): RoundText | null {
  if (lyrics.syncedLyrics?.trim()) {
    const round = roundFromStanzas(parseSyncedStanzas(lyrics.syncedLyrics), settings)
    if (round) return round
  }
  if (lyrics.plainLyrics?.trim()) {
    return roundFromStanzas(parsePlainStanzas(lyrics.plainLyrics), settings)
  }
  return null
}

/**
 * Costruisce un brano da playlist: audio dall'anteprima Apple, copertina e
 * testo da LRCLIB. Il video YouTube resta solo come riferimento.
 */
export function buildPlaylistSong(params: {
  track: PlaylistTrack
  apple: AppleTrackMatch
  lyrics: PlaylistLyrics
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
}): DailySong | null {
  const { track, apple, lyrics, playlistId, playlistName, settings } = params
  if (!/^[A-Za-z0-9_-]{11}$/.test(track.id)) return null
  if (!apple.previewUrl || !/^https?:\/\//i.test(apple.previewUrl)) return null
  const title = track.title.trim().slice(0, 120)
  const artist = track.artist.trim().slice(0, 120)
  if (!title || !artist) return null
  const round = pickPlaylistRound(lyrics, settings)
  if (!round) return null
  const artwork = apple.artwork ?? track.cover
  const song: DailySong = {
    id: `pl-${playlistId}-${track.id}`.slice(0, 80),
    themeId: `playlist:${playlistId}`,
    title,
    artist,
    youtubeId: track.id,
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

export function buildPlaylistTimedSong(params: {
  video: PlaylistVideo
  lyrics: PlaylistLyrics
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  listenSeconds: number
}): DailySong | null {
  const { video, lyrics, playlistId, playlistName, settings, listenSeconds } = params
  if (!/^[A-Za-z0-9_-]{11}$/.test(video.id)) return null
  const title = video.title.trim().slice(0, 120)
  const artist = video.artist.trim().slice(0, 120)
  if (!title || !artist) return null
  const lines = timedLinesFor(lyrics, video.durationSec)
  const round = pickTimedRound(lines, listenSeconds, settings, lyrics.plainLyrics)
  if (!round) return null
  const artwork = video.thumbnail ?? `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
  const song: DailySong = {
    id: `pl-${playlistId}-${video.id}`.slice(0, 80),
    themeId: `playlist:${playlistId}`,
    title,
    artist,
    youtubeId: video.id,
    start: round.start,
    lyric: round.lyric.slice(0, 480),
    lyricTimings: round.timings,
    guessLyric: round.guessLyric,
    answer: round.answer,
    accepted: [],
    enabled: true,
    previewStart: 0,
    themeName: playlistName.slice(0, 50),
  }
  if (/^https?:\/\//i.test(artwork)) song.artwork = artwork
  return song
}

// ---------- Sincronia parola per parola sull'anteprima (stesso metodo del catalogo) ----------

/** Parola riconosciuta da Whisper, con i tempi in secondi dall'inizio dell'anteprima. */
export type WhisperWord = {
  text: string
  start: number
  end: number
}

/** Riga di testo con tempi parola per parola e indice nella lista delle righe. */
export type AlignedTimedLine = TimedLine & {
  lineIndex: number
  matched: number
  total: number
}

export type PreviewRound = {
  lyric: string
  guessLyric: string
  answer: string
  previewStart: number
  timings: number[]
}

/**
 * Insiemi di righe utilizzabili del testo LRCLIB: prima il testo semplice, poi
 * (se diverso) quello con i tempi. Servono perché a volte il testo semplice
 * non corrisponde all'incisione dell'anteprima, mentre quello con i tempi sì.
 */
export function lyricLineSets(lyrics?: PlaylistLyrics | null): string[][] {
  if (!lyrics) return []
  const clean = (value: string) =>
    value
      .replace(/^(?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+\s*/, '')
      .replace(/^\[[^\]]*\]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim()
  const toLines = (value?: string | null) =>
    (value ?? '').split(/\r?\n/).map(clean).filter((line) => isUsableLyricLine(line))
  const plain = toLines(lyrics.plainLyrics)
  const synced = toLines(lyrics.syncedLyrics)
  const sets: string[][] = []
  if (plain.length > 0) sets.push(plain)
  if (synced.length > 0 && synced.join('\n') !== plain.join('\n')) sets.push(synced)
  return sets
}

/** Righe utilizzabili del testo LRCLIB, in ordine. Preferisce il testo semplice. */
export function lyricTextLines(lyrics?: PlaylistLyrics | null): string[] {
  return lyricLineSets(lyrics)[0] ?? []
}

/** Estrae le parole con i tempi dall'output di Whisper (return_timestamps: 'word'). */
export function whisperWordsFromOutput(output: unknown): WhisperWord[] {
  const chunks = Array.isArray((output as { chunks?: unknown } | null)?.chunks)
    ? (output as { chunks: unknown[] }).chunks
    : []
  const words: WhisperWord[] = []
  for (const raw of chunks) {
    if (!raw || typeof raw !== 'object') continue
    const chunk = raw as { text?: unknown; timestamp?: unknown }
    const text = typeof chunk.text === 'string' ? chunk.text : ''
    const stamp = Array.isArray(chunk.timestamp) ? chunk.timestamp : []
    const start = Number(stamp[0])
    const rawEnd = Number(stamp[1])
    if (!text.trim() || !Number.isFinite(start) || start < 0) continue
    const tokens = tokenizeWords(text)
    if (tokens.length === 0) continue
    const end = Number.isFinite(rawEnd) && rawEnd > start ? rawEnd : start + 0.15 * tokens.length
    tokens.forEach((token, index) => {
      const from = start + ((end - start) * index) / tokens.length
      const to = start + ((end - start) * (index + 1)) / tokens.length
      words.push({
        text: token,
        start: Math.round(from * 100) / 100,
        end: Math.round(Math.max(to, from + 0.02) * 100) / 100,
      })
    })
  }
  words.sort((a, b) => a.start - b.start)
  // Whisper a volte ripete all'infinito l'ultima parola con lo stesso tempo:
  // si tengono solo le ripetizioni ravvicinate plausibili.
  const cleaned: WhisperWord[] = []
  for (const word of words) {
    const previous = cleaned[cleaned.length - 1]
    if (
      previous &&
      previous.text.toLowerCase() === word.text.toLowerCase() &&
      word.start - previous.start < 0.2
    ) {
      continue
    }
    cleaned.push(word)
  }
  return cleaned
}

function comparisonKey(value: string): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function levenshtein(a: string, b: string): number {
  const n = a.length
  const m = b.length
  if (n === 0) return m
  if (m === 0) return n
  let prev = Array.from({ length: m + 1 }, (_, index) => index)
  let cur = new Array<number>(m + 1)
  for (let i = 1; i <= n; i++) {
    cur[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= m; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
    }
    const swap = prev
    prev = cur
    cur = swap
  }
  return prev[m]!
}

function wordScore(a: string, b: string): number {
  if (!a || !b) return -2
  if (a === b) return 3
  if (a.length < 3 || b.length < 3) return -2
  const similarity = 1 - levenshtein(a, b) / Math.max(a.length, b.length)
  if (similarity >= 0.65) return 2
  if (similarity >= 0.5) return 1
  return -2
}

/**
 * Allinea le parole riconosciute da Whisper alle righe del testo (LRCLIB) e
 * restituisce le righe cantate nell'anteprima con i tempi parola per parola.
 * Le parole mancanti vengono interpolate; le righe poco riconosciute si scartano.
 */
export function alignWhisperWords(words: WhisperWord[], lines: string[]): AlignedTimedLine[] {
  const lineTokens = lines.map((line) => tokenizeWords(line).map(comparisonKey))
  const lyricTokens: { key: string; line: number; pos: number }[] = []
  lineTokens.forEach((tokens, line) =>
    tokens.forEach((key, pos) => lyricTokens.push({ key, line, pos })),
  )
  const wordTokens: (WhisperWord & { key: string })[] = []
  for (const word of words) {
    const key = comparisonKey(word.text)
    if (key) wordTokens.push({ ...word, key })
  }
  const m = lyricTokens.length
  const n = wordTokens.length
  if (m === 0 || n === 0 || m > 2500) return []
  const width = m + 1
  const score = new Int32Array((n + 1) * width)
  const direction = new Uint8Array((n + 1) * width)
  let best = 0
  let bestI = 0
  let bestJ = 0
  for (let i = 1; i <= n; i++) {
    const word = wordTokens[i - 1]!
    for (let j = 1; j <= m; j++) {
      const token = lyricTokens[j - 1]!
      const diagonal = score[(i - 1) * width + (j - 1)]! + wordScore(word.key, token.key)
      const up = score[(i - 1) * width + j]! - 2
      const left = score[i * width + (j - 1)]! - 2
      let value = 0
      let dir = 0
      if (diagonal > value) {
        value = diagonal
        dir = 1
      }
      if (up > value) {
        value = up
        dir = 2
      }
      if (left > value) {
        value = left
        dir = 3
      }
      score[i * width + j] = value
      direction[i * width + j] = dir
      if (value > best) {
        best = value
        bestI = i
        bestJ = j
      }
    }
  }
  const matches = new Map<number, Map<number, WhisperWord>>()
  let i = bestI
  let j = bestJ
  while (i > 0 && j > 0) {
    const dir = direction[i * width + j]!
    if (dir === 0) break
    if (dir === 1) {
      const word = wordTokens[i - 1]!
      const token = lyricTokens[j - 1]!
      if (wordScore(word.key, token.key) > 0) {
        const byLine = matches.get(token.line) ?? new Map<number, WhisperWord>()
        if (!byLine.has(token.pos)) byLine.set(token.pos, { text: word.text, start: word.start, end: word.end })
        matches.set(token.line, byLine)
      }
      i--
      j--
    } else if (dir === 2) {
      i--
    } else {
      j--
    }
  }
  const out: AlignedTimedLine[] = []
  for (let line = 0; line < lines.length; line++) {
    const lineMatch = matches.get(line)
    const tokens = lineTokens[line]!
    if (!lineMatch || lineMatch.size === 0 || tokens.length === 0) continue
    const text = lines[line]!.replace(/\s+/g, ' ').trim()
    if (!isUsableLyricLine(text)) continue
    if (lineMatch.size < 2 && tokens.length >= 4) continue
    if (lineMatch.size / tokens.length < 0.4) continue
    const positions = [...lineMatch.keys()].sort((a, b) => a - b)
    const times = new Array<number>(tokens.length).fill(0)
    for (const pos of positions) times[pos] = lineMatch.get(pos)!.start
    const first = positions[0]!
    const last = positions[positions.length - 1]!
    for (let pos = first - 1; pos >= 0; pos--) times[pos] = Math.max(0, times[pos + 1]! - 0.28)
    for (let pos = last + 1; pos < tokens.length; pos++) times[pos] = times[pos - 1]! + 0.3
    for (let index = 0; index + 1 < positions.length; index++) {
      const a = positions[index]!
      const b = positions[index + 1]!
      if (b - a <= 1) continue
      const from = times[a]!
      const to = times[b]!
      for (let pos = a + 1; pos < b; pos++) times[pos] = from + ((to - from) * (pos - a)) / (b - a)
    }
    for (let pos = 1; pos < times.length; pos++) {
      if (times[pos]! < times[pos - 1]! + 0.05) times[pos] = times[pos - 1]! + 0.05
    }
    for (let pos = 0; pos < times.length; pos++) times[pos] = Math.round(times[pos]! * 100) / 100
    const lastWord = lineMatch.get(last)!
    out.push({
      lineIndex: line,
      text,
      start: times[0]!,
      end: Math.max(lastWord.end, times[times.length - 1]! + 0.3),
      wordTimes: times,
      matched: lineMatch.size,
      total: tokens.length,
    })
  }
  return out
}

/** Righe ricavate direttamente dalle parole di Whisper (usate se manca LRCLIB). */
export function groupWhisperLines(words: WhisperWord[]): { lines: string[]; aligned: AlignedTimedLine[] } {
  const groups: WhisperWord[][] = []
  let current: WhisperWord[] = []
  for (const word of words) {
    const previous = current[current.length - 1]
    if (previous && (word.start - previous.end > 0.55 || current.length >= 8)) {
      groups.push(current)
      current = []
    }
    current.push(word)
  }
  if (current.length > 0) groups.push(current)
  const lines: string[] = []
  const aligned: AlignedTimedLine[] = []
  for (const group of groups) {
    const raw = group.map((word) => word.text).join(' ')
    const text = raw.charAt(0).toUpperCase() + raw.slice(1)
    if (!isUsableLyricLine(text) || text.length > 160) continue
    const wordTimes = group.map((word) => Math.round(word.start * 100) / 100)
    for (let index = 1; index < wordTimes.length; index++) {
      if (wordTimes[index]! < wordTimes[index - 1]! + 0.05) {
        wordTimes[index] = Math.round((wordTimes[index - 1]! + 0.05) * 100) / 100
      }
    }
    aligned.push({
      lineIndex: lines.length,
      text,
      start: wordTimes[0]!,
      end: Math.round(group[group.length - 1]!.end * 100) / 100,
      wordTimes,
      matched: group.length,
      total: group.length,
    })
    lines.push(text)
  }
  return { lines, aligned }
}

/**
 * Sceglie le righe cantate nell'anteprima che stanno nei secondi di ascolto e
 * prepara la riga successiva (non ancora sentita) da indovinare.
 */
export function pickPreviewRound(
  aligned: AlignedTimedLine[],
  lines: string[],
  listenSeconds: number,
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>,
): PreviewRound | null {
  if (aligned.length === 0 || listenSeconds <= 0) return null
  const keys = lines.map((line) => normalizeForMatch(line))
  let best: { round: PreviewRound; score: number } | null = null
  for (let startIndex = 0; startIndex < aligned.length; startIndex++) {
    const first = aligned[startIndex]!
    const previewStart = Math.max(0, Math.round((first.start - 0.25) * 100) / 100)
    const windowEnd = previewStart + listenSeconds - 0.3
    const firstWord = first.wordTimes?.[0] ?? first.start
    if (firstWord > windowEnd) continue
    const firstLast = first.wordTimes?.[first.wordTimes.length - 1] ?? first.end
    if (firstLast > windowEnd) continue
    const block: AlignedTimedLine[] = [first]
    // Prova il blocco così com'è e poi aggiunge le righe successive che
    // cadono dentro l'ascolto: ogni pezzo è un round valido con la sua riga da indovinare.
    const build = (): { round: PreviewRound; score: number } | null => {
      const lastLine = block[block.length - 1]!
      const guessText = lines[lastLine.lineIndex + 1]
      if (!guessText) return null
      const blanked = blankLine(guessText, settings)
      if (!blanked) return null
      const lyric = block.map((line) => line.text).join('\n')
      if (lyric.length > 480) return null
      const timings: number[] = []
      for (const line of block) {
        for (const time of line.wordTimes ?? []) {
          timings.push(Math.max(0, Math.round((time - previewStart) * 100) / 100))
        }
      }
      if (timings.length === 0 || timings.length !== tokenizeWords(lyric).length) return null
      for (let index = 1; index < timings.length; index++) {
        if (timings[index]! < timings[index - 1]! + 0.04) {
          timings[index] = Math.round((timings[index - 1]! + 0.04) * 100) / 100
        }
      }
      if (timings[0]! > 1.5) return null
      const guessKey = keys[lastLine.lineIndex + 1]
      const repeated = guessKey ? keys.filter((key) => key === guessKey).length > 1 : false
      let matchSum = 0
      for (const line of block) matchSum += line.total > 0 ? line.matched / line.total : 0
      return {
        score: (repeated ? 100 : 0) + block.length * 30 + Math.round((matchSum / block.length) * 20),
        round: {
          lyric,
          guessLyric: blanked.guessLyric.slice(0, 240),
          answer: blanked.answer.slice(0, 30),
          previewStart,
          timings,
        },
      }
    }
    const keep = (candidate: { round: PreviewRound; score: number } | null) => {
      if (candidate && (!best || candidate.score > best.score)) best = candidate
    }
    keep(build())
    for (let next = startIndex + 1; next < aligned.length; next++) {
      const line = aligned[next]!
      const previous = block[block.length - 1]!
      if (line.lineIndex !== previous.lineIndex + 1) break
      const lineFirst = line.wordTimes?.[0] ?? line.start
      if (lineFirst > windowEnd) break
      const lineLast = line.wordTimes?.[line.wordTimes.length - 1] ?? line.end
      // La riga inizierebbe dentro l'ascolto ma non finirebbe: si tiene il blocco attuale.
      if (lineLast > windowEnd) break
      if (block.length >= 4) break
      block.push(line)
      keep(build())
    }
  }
  return best ? (best as { round: PreviewRound; score: number }).round : null
}

/**
 * Costruisce un brano da playlist con la sincronia parola per parola ricavata
 * da Whisper sull'anteprima Apple e dal testo LRCLIB (stesso metodo del catalogo).
 */
export function buildPlaylistSyncedSong(params: {
  track: PlaylistTrack
  apple: AppleTrackMatch
  words: WhisperWord[]
  lyrics?: PlaylistLyrics | null
  playlistId: string
  playlistName: string
  settings: Pick<GameSettings, 'answerMinChars' | 'answerMaxChars'>
  listenSeconds: number
}): DailySong | null {
  const { track, apple, words, lyrics, playlistId, playlistName, settings, listenSeconds } = params
  if (!/^[A-Za-z0-9_-]{11}$/.test(track.id)) return null
  if (!apple.previewUrl || !/^https?:\/\//i.test(apple.previewUrl)) return null
  const title = track.title.trim().slice(0, 120)
  const artist = track.artist.trim().slice(0, 120)
  if (!title || !artist) return null
  let round: PreviewRound | null = null
  const lineSets = lyricLineSets(lyrics)
  for (const lines of lineSets) {
    round = pickPreviewRound(alignWhisperWords(words, lines), lines, listenSeconds, settings)
    if (round) break
  }
  // Senza un testo LRCLIB utilizzabile si ripiega sulle parole sentite da Whisper.
  if (!round && lineSets.length === 0 && words.length > 0) {
    const grouped = groupWhisperLines(words)
    round = pickPreviewRound(grouped.aligned, grouped.lines, listenSeconds, settings)
  }
  if (!round) return null
  const artwork = apple.artwork ?? track.cover
  const song: DailySong = {
    id: `pl-${playlistId}-${track.id}`.slice(0, 80),
    themeId: `playlist:${playlistId}`,
    title,
    artist,
    youtubeId: track.id,
    start: 0,
    lyric: round.lyric.slice(0, 480),
    lyricTimings: round.timings,
    guessLyric: round.guessLyric.slice(0, 240),
    answer: round.answer.slice(0, 30),
    accepted: [],
    enabled: true,
    previewUrl: apple.previewUrl,
    previewStart: round.previewStart,
    themeName: playlistName.slice(0, 50),
  }
  if (artwork && /^https?:\/\//i.test(artwork)) song.artwork = artwork
  return song
}
