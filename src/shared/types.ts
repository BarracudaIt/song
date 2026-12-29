export type Theme = {
  id: string
  name: string
  tagline: string
  emoji: string
  enabled: boolean
}

export type Song = {
  id: string
  themeId: string
  title: string
  artist: string
  youtubeId: string
  /** Secondo del video YouTube di riferimento in cui parte l'ascolto. */
  start: number
  /** Durata del video YouTube in secondi (brani da playlist). */
  durationSec?: number
  /** Testo continuo sentito nei secondi di ascolto: finisce con l'ultima parola sentita. */
  lyric: string
  /** Secondi dall'inizio della riproduzione per ogni parola di lyric (evidenziazione sincronizzata). */
  lyricTimings?: number[]
  /** Strofa successiva da indovinare, con ___ al posto della parola mancante. */
  guessLyric: string
  answer: string
  accepted: string[]
  enabled: boolean
  /** Anteprima audio ufficiale (30 secondi), sorgente principale del quiz. */
  previewUrl?: string
  /** Secondo dell'anteprima audio in cui parte l'ascolto. */
  previewStart?: number
  /** Copertina dell'album mostrata nell'area di ascolto. */
  artwork?: string
}

export type DailySong = Song & { themeName: string }

export type DailyChallenge = {
  date: string
  createdAt: string
  source: 'auto' | 'admin'
  salt: string
  songs: DailySong[]
}

export type GameSettings = {
  siteName: string
  tagline: string
  listenSeconds: number
  guessSeconds: number
  quickRounds: number
  dailySongs: number
  answerMinChars: number
  answerMaxChars: number
  basePoints: number
  speedBonus: number
  streakBonus: number
  defaultVolume: number
  /** Testo mostrato nella schermata di caricamento di una playlist. */
  playlistLoadingText: string
}

export type ColorTokens = {
  bg: string
  bgSoft: string
  surface: string
  surface2: string
  border: string
  text: string
  muted: string
  primary: string
  primaryInk: string
  secondary: string
  accent: string
  success: string
  danger: string
  warning: string
  video: string
  videoInk: string
  focus: string
}

export type SiteConfig = {
  version: 2
  updatedAt: string
  settings: GameSettings
  colors: ColorTokens
  themes: Theme[]
  songs: Song[]
  dailyChallenges: Record<string, DailyChallenge>
  /** Chiave API di YouTube Data API v3, impostata dal pannello Admin. */
  youtubeApiKey?: string
}

export type ScoreBreakdown = {
  base: number
  time: number
  streak: number
  total: number
}

export type RoundResult = {
  song: DailySong | Song
  correct: boolean
  skipped?: boolean
  timedOut?: boolean
  rawAnswer: string
  points: number
  breakdown: ScoreBreakdown
  remainingMs: number
}

export type QuickBest = {
  score: number
  correct: number
  total: number
  at: string
}

export type PlayerStats = {
  quickBest: Record<string, QuickBest>
  dailyBest: Record<string, QuickBest>
}

export type GitHubConnection = {
  owner: string
  repo: string
  branch: string
  path: string
  token: string
}
