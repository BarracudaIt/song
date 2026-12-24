import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_CONFIG } from '../shared/defaults'
import {
  cloneConfig,
  coerceConfig,
  getActiveSongs,
  getDailyForDate,
  getLocalDateKey,
  mergeDailyChallenges,
  drawQuickSongs,
} from '../shared/game'
import type {
  DailyChallenge,
  DailySong,
  GitHubConnection,
  PlayerStats,
  RoundResult,
  SiteConfig,
} from '../shared/types'
import { AdminPanel } from './components/Admin'
import { GameScreen, type GameSession } from './components/Game'
import { Home } from './components/Home'
import { SummaryScreen, type SummaryData } from './components/Summary'
import {
  readConnection,
  readLocalConfig,
  readLocalDailies,
  readQuickBags,
  readStats,
  readVolume,
  writeConnection,
  writeLocalConfig,
  writeLocalDailies,
  writeQuickBags,
  writeStats,
  writeVolume,
} from './storage'
import { applyTheme } from './theme'
import { LogoMark } from './ui'

type View =
  | { name: 'home' }
  | { name: 'game'; session: GameSession }
  | { name: 'summary'; summary: SummaryData }
  | { name: 'admin' }

async function fetchBundledConfig(): Promise<SiteConfig | null> {
  try {
    const url = new URL(`${import.meta.env.BASE_URL}data/site.json`, window.location.href).toString()
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) return null
    const raw: unknown = await response.json()
    return coerceConfig(raw)
  } catch {
    return null
  }
}

function newestConfig(bundled: SiteConfig | null, local: SiteConfig | null): SiteConfig {
  if (bundled && local) {
    const bundledTime = Date.parse(bundled.updatedAt)
    const localTime = Date.parse(local.updatedAt)
    return localTime > bundledTime ? local : bundled
  }
  return bundled ?? local ?? cloneConfig(DEFAULT_CONFIG)
}

function summarizeResults(results: RoundResult[]) {
  let score = 0
  let correct = 0
  let currentStreak = 0
  let bestStreak = 0
  for (const result of results) {
    score += result.points
    if (result.correct) {
      correct += 1
      currentStreak += 1
      bestStreak = Math.max(bestStreak, currentStreak)
    } else {
      currentStreak = 0
    }
  }
  const total = results.length
  return {
    score,
    correct,
    total,
    bestStreak,
    accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
  }
}

export function App() {
  const [config, setConfig] = useState<SiteConfig>(() => cloneConfig(DEFAULT_CONFIG))
  const [connection, setConnection] = useState<GitHubConnection | null>(() => readConnection())
  const [stats, setStats] = useState<PlayerStats>(() => readStats())
  const [volume, setVolume] = useState<number>(() => readVolume() ?? DEFAULT_CONFIG.settings.defaultVolume)
  const [booted, setBooted] = useState(false)
  const [view, setView] = useState<View>({ name: 'home' })
  const statsRef = useRef(stats)
  statsRef.current = stats
  const configRef = useRef(config)
  configRef.current = config
  const lastPlaylistRef = useRef<{ id: string; name: string; songs: DailySong[] } | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const bundled = await fetchBundledConfig()
      if (cancelled) return
      const local = readLocalConfig()
      const base = newestConfig(bundled, local)
      let next = mergeDailyChallenges(base, readLocalDailies())
      const today = getLocalDateKey()
      if (!next.dailyChallenges[today]) {
        const challenge = getDailyForDate(next, today)
        if (challenge.songs.length > 0) {
          next = {
            ...next,
            dailyChallenges: { ...next.dailyChallenges, [today]: challenge },
          }
        }
      }
      setConfig(next)
      writeLocalConfig(next)
      writeLocalDailies(next.dailyChallenges)
      const storedVolume = readVolume()
      if (storedVolume === null) setVolume(next.settings.defaultVolume)
      setBooted(true)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    applyTheme(config.colors)
  }, [config.colors])

  useEffect(() => {
    document.title = `${config.settings.siteName} — Indovina la lyrics`
  }, [config.settings.siteName])

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [view.name])

  const todayKey = getLocalDateKey()

  const handleConfigChange = useCallback((next: SiteConfig) => {
    setConfig(next)
    writeLocalConfig(next)
    writeLocalDailies(next.dailyChallenges)
  }, [])

  const handleConnectionChange = useCallback((next: GitHubConnection | null) => {
    setConnection(next)
    writeConnection(next)
  }, [])

  const handleVolumeChange = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(next)))
    setVolume(clamped)
    writeVolume(clamped)
  }, [])

  const startQuick = useCallback((themeId: string | 'all') => {
    const current = configRef.current
    const bags = readQuickBags()
    const { songs, bag } = drawQuickSongs(
      current,
      themeId,
      current.settings.quickRounds,
      bags[themeId] ?? [],
    )
    if (songs.length === 0) return
    writeQuickBags({ ...bags, [themeId]: bag })
    const theme = themeId === 'all' ? null : current.themes.find((item) => item.id === themeId)
    const label = theme ? `Sfida veloce · ${theme.name}` : 'Sfida veloce · Mix di temi'
    setView({
      name: 'game',
      session: {
        mode: 'quick',
        themeId: theme ? theme.id : undefined,
        label,
        songs,
        replayKey: `quick-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      },
    })
  }, [])

  const startQuickSong = useCallback((songId: string) => {
    const current = configRef.current
    const song = getActiveSongs(current).find((item) => item.id === songId)
    if (!song) return
    setView({
      name: 'game',
      session: {
        mode: 'quick',
        themeId: song.themeId,
        label: `Sfida veloce · ${song.title}`,
        songs: [song],
        replayKey: `quick-song-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      },
    })
  }, [])

  const startPlaylist = useCallback(
    (playlistId: string, playlistName: string, songs: DailySong[]) => {
      if (songs.length === 0) return
      lastPlaylistRef.current = { id: playlistId, name: playlistName, songs }
      setView({
        name: 'game',
        session: {
          mode: 'quick',
          themeId: `playlist:${playlistId}`,
          label: `Playlist · ${playlistName}`,
          songs,
          replayKey: `playlist-${playlistId}-${Date.now()}`,
        },
      })
    },
    [],
  )

  const startDaily = useCallback((dateKey?: string) => {
    const current = configRef.current
    const date = dateKey ?? getLocalDateKey()
    let challenge: DailyChallenge | undefined = current.dailyChallenges[date]
    if (!challenge) {
      challenge = getDailyForDate(current, date)
      if (challenge.songs.length > 0) {
        const next = {
          ...current,
          dailyChallenges: { ...current.dailyChallenges, [date]: challenge },
        }
        setConfig(next)
        writeLocalConfig(next)
        writeLocalDailies(next.dailyChallenges)
      }
    }
    if (!challenge || challenge.songs.length === 0) return
    setView({
      name: 'game',
      session: {
        mode: 'daily',
        date,
        label: 'Daily challenge',
        songs: challenge.songs,
        replayKey: `daily-${date}-${Date.now()}`,
      },
    })
  }, [])

  const handleFinish = useCallback((results: RoundResult[]) => {
    const currentView = view
    if (currentView.name !== 'game') return
    const session = currentView.session
    const aggregate = summarizeResults(results)
    const previous = statsRef.current
    const key = session.mode === 'daily' ? (session.date ?? getLocalDateKey()) : (session.themeId ?? 'all')
    const bucket = session.mode === 'daily' ? 'dailyBest' : 'quickBest'
    const previousBest = previous[bucket][key]
    const shouldStore = !previousBest || aggregate.score > previousBest.score
    const isNewBest = aggregate.score > 0 && (!previousBest || aggregate.score > previousBest.score)
    const nextBestScore = shouldStore ? aggregate.score : (previousBest?.score ?? 0)

    if (shouldStore) {
      const nextStats: PlayerStats = {
        quickBest: { ...previous.quickBest },
        dailyBest: { ...previous.dailyBest },
      }
      nextStats[bucket][key] = {
        score: aggregate.score,
        correct: aggregate.correct,
        total: aggregate.total,
        at: new Date().toISOString(),
      }
      setStats(nextStats)
      writeStats(nextStats)
    }

    const summary: SummaryData = {
      mode: session.mode,
      label: session.label,
      themeId: session.themeId,
      date: session.date,
      results,
      ...aggregate,
      bestScore: nextBestScore,
      isNewBest,
    }
    setView({ name: 'summary', summary })
  }, [view])

  const goHome = useCallback(() => setView({ name: 'home' }), [])

  const goThemes = useCallback(() => {
    setView({ name: 'home' })
    window.setTimeout(() => {
      document.getElementById('temi')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
  }, [])

  const todayChallenge = useMemo(() => getDailyForDate(config, todayKey), [config, todayKey])
  const activeCount = useMemo(() => getActiveSongs(config).length, [config])

  if (!booted) {
    return (
      <div className="boot-screen" role="status" aria-live="polite">
        <LogoMark />
        <p>Carico il palco...</p>
      </div>
    )
  }

  if (view.name === 'admin') {
    return (
      <AdminPanel
        config={config}
        connection={connection}
        todayKey={todayKey}
        onConfigChange={handleConfigChange}
        onConnectionChange={handleConnectionChange}
        onExit={goHome}
      />
    )
  }

  if (view.name === 'game') {
    return (
      <GameScreen
        key={view.session.replayKey}
        config={config}
        session={view.session}
        volume={volume}
        onVolumeChange={handleVolumeChange}
        onExit={goHome}
        onFinish={handleFinish}
      />
    )
  }

  if (view.name === 'summary') {
    const { summary } = view
    return (
      <SummaryScreen
        config={config}
        summary={summary}
        onReplay={() => {
          if (summary.mode === 'daily') startDaily(summary.date)
          else if (summary.themeId?.startsWith('playlist:')) {
            const last = lastPlaylistRef.current
            if (last && `playlist:${last.id}` === summary.themeId) {
              startPlaylist(last.id, last.name, last.songs)
            } else {
              startQuick('all')
            }
          } else startQuick(summary.themeId ?? 'all')
        }}
        onHome={goHome}
        onThemes={goThemes}
      />
    )
  }

  return (
    <Home
      config={config}
      stats={stats}
      todayKey={todayKey}
      todayChallenge={todayChallenge}
            onQuick={startQuick}
      onQuickSong={startQuickSong}
      onPlayPlaylist={startPlaylist}
      onDaily={() => startDaily()} 
      onAdmin={() => setView({ name: 'admin' })}
    />
  )
}
