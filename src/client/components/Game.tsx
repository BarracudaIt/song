import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import {
  calculateScore,
  getRoundThemeName,
  splitLyric,
} from '../../shared/game'
import type {
  DailySong,
  RoundResult,
  ScoreBreakdown,
  SiteConfig,
  Song,
} from '../../shared/types'
import {
  IconArrowLeft,
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconLock,
  IconMusic,
  IconMute,
  IconPause,
  IconPlay,
  IconReplay,
  IconSparkles,
  IconVolume,
  IconX,
} from '../ui'
import { createPortal } from 'react-dom'

export type GameSession = {
  mode: 'quick' | 'daily'
  themeId?: string
  date?: string
  label: string
  songs: (Song | DailySong)[]
  replayKey: string
}

type Phase = 'ready' | 'listening' | 'guessing' | 'choosing' | 'result'
type Engine = 'audio-loading' | 'audio' | 'yt-loading' | 'yt' | 'error'

type YTPlayer = {
  playVideo: () => void
  pauseVideo: () => void
  seekTo: (seconds: number, allowSeekAhead: boolean) => void
  cueVideoById: (options: { videoId: string; startSeconds?: number }) => void
  getCurrentTime: () => number
  getDuration: () => number
  unloadModule?: (name: string) => void
  setOption?: (module: string, option: string, value: unknown) => void
  setVolume: (volume: number) => void
  mute: () => void
  unMute: () => void
  destroy: () => void
}

type YTNamespace = {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId?: string
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: () => void
        onStateChange?: (event: { data: number }) => void
        onError?: (event: { data: number }) => void
        onAutoplayBlocked?: () => void
      }
    },
  ) => YTPlayer
}

let ytApiPromise: Promise<YTNamespace> | null = null

/** Carica una sola volta l'API del player YouTube. */
export function loadYouTubeApi(): Promise<YTNamespace> {
  const scope = window as unknown as { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void }
  if (scope.YT?.Player) return Promise.resolve(scope.YT)
  if (!ytApiPromise) {
    ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
      const previous = scope.onYouTubeIframeAPIReady
      scope.onYouTubeIframeAPIReady = () => {
        try {
          previous?.()
        } catch {
          // ignore
        }
        if (scope.YT?.Player) resolve(scope.YT)
        else {
          ytApiPromise = null
          reject(new Error('YouTube non è disponibile in questo momento.'))
        }
      }
      const script = document.createElement('script')
      script.src = 'https://www.youtube.com/iframe_api'
      script.async = true
      script.onerror = () => {
        ytApiPromise = null
        reject(new Error('YouTube non è raggiungibile. Controlla la connessione e riprova.'))
      }
      document.head.appendChild(script)
    })
  }
  return ytApiPromise
}
type Outcome = {
  correct: boolean
  points: number
  breakdown: ScoreBreakdown
}

const RING_RADIUS = 24
const RING_LENGTH = 2 * Math.PI * RING_RADIUS
const COVER_BARS = 20

type PreloadVideo = { videoId: string; start: number }

type YtPoolHandlers = {
  onReady: (videoId: string) => void
  onStateChange: (videoId: string, state: number) => void
  onError: (videoId: string) => void
  onAutoplayBlocked: (videoId: string) => void
}

type YtPoolEntry = {
  videoId: string
  start: number
  holder: HTMLDivElement
  player: YTPlayer | null
  started: boolean
  ready: boolean
  failed: boolean
  destroyed: boolean
  warmPlay: number
  warmStop: number
}

/**
 * Gestisce i player YouTube della partita. I video restano negli stessi iframe
 * per tutta la partita: quello della canzone corrente è visibile sopra il palco,
 * quelli delle canzoni successive restano nascosti, già pronti e con l'audio
 * caricato. Così il brano successivo parte subito, senza creare un nuovo player.
 */
class YtPool {
  private layer: HTMLElement | null = null
  private entries = new Map<string, YtPoolEntry>()
  private handlers: YtPoolHandlers | null = null
  private activeId: string | null = null
  private laterTimer = 0

  attachLayer(layer: HTMLElement | null): void {
    if (this.layer === layer) return
    this.layer = layer
    if (!layer) return
    for (const entry of this.entries.values()) layer.appendChild(entry.holder)
  }

  setHandlers(handlers: YtPoolHandlers): void {
    this.handlers = handlers
  }

  clearHandlers(handlers: YtPoolHandlers): void {
    if (this.handlers === handlers) this.handlers = null
  }

  isReady(videoId: string): boolean {
    const entry = this.entries.get(videoId)
    return Boolean(entry && entry.ready && !entry.failed)
  }

  getPlayer(videoId: string): YTPlayer | null {
    const entry = this.entries.get(videoId)
    return entry && entry.ready && !entry.failed ? entry.player : null
  }

  private makeEntry(videoId: string, start: number): YtPoolEntry {
    const holder = document.createElement('div')
    holder.className = 'yt-pool-item'
    holder.setAttribute('aria-hidden', 'true')
    this.layer?.appendChild(holder)
    return {
      videoId,
      start,
      holder,
      player: null,
      started: false,
      ready: false,
      failed: false,
      destroyed: false,
      warmPlay: 0,
      warmStop: 0,
    }
  }

  private clearWarm(entry: YtPoolEntry): void {
    if (entry.warmPlay) window.clearTimeout(entry.warmPlay)
    if (entry.warmStop) window.clearTimeout(entry.warmStop)
    entry.warmPlay = 0
    entry.warmStop = 0
  }

  private destroyEntry(entry: YtPoolEntry): void {
    entry.destroyed = true
    this.clearWarm(entry)
    try {
      entry.player?.destroy()
    } catch {
      // ignore
    }
    entry.holder.remove()
    if (this.entries.get(entry.videoId) === entry) this.entries.delete(entry.videoId)
  }

  private hideExtras(player: YTPlayer): void {
    try {
      if (typeof player.unloadModule === 'function') player.unloadModule('captions')
    } catch {
      // ignore
    }
    try {
      if (typeof player.setOption === 'function') player.setOption('captions', 'track', {})
    } catch {
      // ignore
    }
  }

  private create(entry: YtPoolEntry): void {
    if (entry.started || entry.destroyed) return
    entry.started = true
    void loadYouTubeApi()
      .then((YT) => {
        if (entry.destroyed || this.entries.get(entry.videoId) !== entry) return
        const mount = document.createElement('div')
        entry.holder.appendChild(mount)
        try {
          const player = new YT.Player(mount, {
            videoId: entry.videoId,
            playerVars: {
              controls: 0,
              disablekb: 1,
              fs: 0,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              iv_load_policy: 3,
              cc_load_policy: 0,
              autohide: 1,
              start: Math.max(0, Math.floor(entry.start)),
            },
            events: {
              onReady: () => this.handleReady(entry),
              onStateChange: (event) => {
                if (entry.destroyed || entry.videoId !== this.activeId) return
                this.handlers?.onStateChange(entry.videoId, event.data)
              },
              onError: () => this.handleError(entry),
              onAutoplayBlocked: () => {
                if (entry.destroyed || entry.videoId !== this.activeId) return
                this.handlers?.onAutoplayBlocked(entry.videoId)
              },
            },
          })
          entry.player = player
        } catch {
          entry.started = false
          this.handleError(entry)
        }
      })
      .catch(() => {
        if (entry.destroyed || this.entries.get(entry.videoId) !== entry) return
        entry.started = false
        this.handleError(entry)
      })
  }

  private handleReady(entry: YtPoolEntry): void {
    if (entry.destroyed) return
    const player = entry.player
    if (!player) return
    entry.ready = true
    try {
      player.mute()
      player.setVolume(0)
      player.cueVideoById({ videoId: entry.videoId, startSeconds: entry.start })
      this.hideExtras(player)
    } catch {
      // ignore
    }
    if (entry.videoId === this.activeId) {
      this.handlers?.onReady(entry.videoId)
      return
    }
    // Canzone in attesa: riproduce un attimo in muto per caricare l'audio.
    entry.warmPlay = window.setTimeout(() => {
      entry.warmPlay = 0
      if (entry.destroyed || entry.videoId === this.activeId || !entry.player) return
      try {
        entry.player.mute()
        entry.player.playVideo()
      } catch {
        // ignore
      }
      entry.warmStop = window.setTimeout(() => {
        entry.warmStop = 0
        if (entry.destroyed || entry.videoId === this.activeId || !entry.player) return
        try {
          entry.player.pauseVideo()
          entry.player.seekTo(entry.start, true)
        } catch {
          // ignore
        }
      }, 1800)
    }, 400)
  }

  private handleError(entry: YtPoolEntry): void {
    if (entry.destroyed) return
    entry.failed = true
    entry.ready = false
    if (entry.videoId === this.activeId) this.handlers?.onError(entry.videoId)
  }

  ensure(videoId: string, start: number, immediate = false): void {
    let entry = this.entries.get(videoId)
    if (entry && entry.failed) {
      this.destroyEntry(entry)
      entry = undefined
    }
    if (!entry) {
      entry = this.makeEntry(videoId, start)
      this.entries.set(videoId, entry)
    }
    entry.start = start
    if (entry.started) return
    if (immediate || videoId === this.activeId) this.create(entry)
    else this.pumpLater()
  }

  activate(videoId: string, start: number): void {
    if (this.activeId && this.activeId !== videoId) {
      const previous = this.entries.get(this.activeId)
      if (previous) {
        this.clearWarm(previous)
        previous.holder.classList.remove('is-active')
      }
    }
    this.activeId = videoId
    let entry = this.entries.get(videoId)
    if (entry && entry.failed) {
      this.destroyEntry(entry)
      entry = undefined
    }
    if (!entry) {
      entry = this.makeEntry(videoId, start)
      this.entries.set(videoId, entry)
    }
    entry.start = start
    this.clearWarm(entry)
    entry.holder.classList.add('is-active')
    if (entry.ready && entry.player) {
      // Se il video stava scaldandosi in muto, si ferma subito.
      try {
        entry.player.pauseVideo()
      } catch {
        // ignore
      }
    }
    if (!entry.started) this.create(entry)
  }

  deactivate(videoId: string): void {
    if (this.activeId !== videoId) return
    this.activeId = null
    const entry = this.entries.get(videoId)
    if (entry) {
      this.clearWarm(entry)
      entry.holder.classList.remove('is-active')
    }
  }

  recreate(videoId: string, start: number): void {
    const old = this.entries.get(videoId)
    if (old) this.destroyEntry(old)
    this.activeId = null
    this.activate(videoId, start)
  }

  clearActive(): void {
    if (!this.activeId) return
    const previous = this.entries.get(this.activeId)
    if (previous) {
      this.clearWarm(previous)
      previous.holder.classList.remove('is-active')
    }
    this.activeId = null
  }

  syncTargets(targets: PreloadVideo[], activeVideoId: string | null): void {
    const wanted = new Map(targets.map((target) => [target.videoId, target]))
    for (const entry of [...this.entries.values()]) {
      if (wanted.has(entry.videoId)) continue
      if (entry.videoId === this.activeId || entry.videoId === activeVideoId) continue
      this.destroyEntry(entry)
    }
    for (const target of targets) {
      this.ensure(target.videoId, target.start, target.videoId === activeVideoId)
    }
  }

  private pumpLater(): void {
    if (this.laterTimer) return
    const active = this.activeId ? this.entries.get(this.activeId) : null
    const wait = active && !active.ready && !active.failed ? 800 : 200
    this.laterTimer = window.setTimeout(() => {
      this.laterTimer = 0
      if (!this.layer) return
      const next = [...this.entries.values()].find(
        (entry) => !entry.started && !entry.destroyed && entry.videoId !== this.activeId,
      )
      if (!next) return
      this.create(next)
      this.pumpLater()
    }, wait)
  }

  destroyAll(): void {
    if (this.laterTimer) window.clearTimeout(this.laterTimer)
    this.laterTimer = 0
    for (const entry of [...this.entries.values()]) this.destroyEntry(entry)
    this.entries.clear()
    this.handlers = null
    this.activeId = null
  }
}

/** Livello sopra il palco che mostra il player attivo; gli altri restano pronti. */
function YtPoolLayer({ anchor, pool }: { anchor: HTMLDivElement | null; pool: YtPool }) {
  const layerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    pool.attachLayer(layerRef.current)
    return () => pool.attachLayer(null)
  }, [pool])

  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    let frame = 0
    let last = ''
    const hide = () => {
      if (last === 'hidden') return
      last = 'hidden'
      layer.style.opacity = '0'
    }
    const update = () => {
      frame = window.requestAnimationFrame(update)
      if (!anchor) {
        hide()
        return
      }
      const rect = anchor.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) {
        hide()
        return
      }
      const viewport = anchor.closest('.stage-viewport')
      const radius = viewport ? window.getComputedStyle(viewport).borderRadius : '0px'
      const key = `${rect.left.toFixed(1)}|${rect.top.toFixed(1)}|${rect.width.toFixed(1)}|${rect.height.toFixed(1)}|${radius}`
      if (key === last) return
      last = key
      layer.style.opacity = '1'
      layer.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`
      layer.style.width = `${rect.width}px`
      layer.style.height = `${rect.height}px`
      layer.style.borderRadius = radius
    }
    update()
    return () => window.cancelAnimationFrame(frame)
  }, [anchor])

  return createPortal(<div ref={layerRef} className="yt-pool-layer" aria-hidden="true" />, document.body)
}

export function GameScreen({
  config,
  session,
  volume,
  onVolumeChange,
  onExit,
  onFinish,
}: {
  config: SiteConfig
  session: GameSession
  volume: number
  onVolumeChange: (volume: number) => void
  onExit: () => void
  onFinish: (results: RoundResult[]) => void
}) {
  const [roundIndex, setRoundIndex] = useState(0)
  const [results, setResults] = useState<RoundResult[]>([])
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [ytAnchor, setYtAnchor] = useState<HTMLDivElement | null>(null)
  const ytPool = useMemo(() => new YtPool(), [])
  const resultsRef = useRef<RoundResult[]>([])
  const scoreRef = useRef(0)
  const streakRef = useRef(0)
  void bestStreak

  const total = session.songs.length
  const current = session.songs[roundIndex]!
  const themeName = getRoundThemeName(current, config)
  // Canzone corrente e prossime due: i loro video restano pronti nel pool.
  const preloadTargets = useMemo<PreloadVideo[]>(() => {
    const list: PreloadVideo[] = []
    for (const song of session.songs.slice(roundIndex, roundIndex + 3)) {
      if (song.previewUrl || !song.youtubeId) continue
      if (!song.themeId?.startsWith('playlist:')) continue
      if (list.some((item) => item.videoId === song.youtubeId)) continue
      list.push({ videoId: song.youtubeId, start: Math.max(0, song.start ?? 0) })
    }
    return list
  }, [roundIndex, session.songs])
  const currentVideoId =
    !current.previewUrl && current.youtubeId && current.themeId?.startsWith('playlist:')
      ? current.youtubeId
      : null

  useEffect(() => {
    ytPool.syncTargets(preloadTargets, currentVideoId)
  }, [currentVideoId, preloadTargets, ytPool])

  useEffect(() => {
    return () => ytPool.destroyAll()
  }, [ytPool])

  const handleResolved = useCallback((result: RoundResult) => {
    resultsRef.current = [...resultsRef.current, result]
    setResults(resultsRef.current)
    scoreRef.current += result.points
    setScore(scoreRef.current)
    if (result.correct) {
      streakRef.current += 1
      setStreak(streakRef.current)
      setBestStreak((value) => Math.max(value, streakRef.current))
    } else {
      streakRef.current = 0
      setStreak(0)
    }
  }, [])

  const handleNext = useCallback(() => {
    if (roundIndex + 1 >= total) {
      onFinish(resultsRef.current)
      return
    }
    setRoundIndex((index) => index + 1)
  }, [onFinish, roundIndex, total])

  const handleSkip = useCallback(() => {
    handleResolved({
      song: current,
      correct: false,
      skipped: true,
      rawAnswer: '',
      points: 0,
      breakdown: { base: 0, time: 0, streak: 0, total: 0 },
      remainingMs: 0,
    })
    if (roundIndex + 1 >= total) onFinish(resultsRef.current)
    else {
      setRoundIndex((index) => index + 1)
    }
  }, [current, handleResolved, onFinish, roundIndex, total])

  return (
    <main className="game-shell">
      <div className="game-hud">
        <div className="hud-left">
          <button
            type="button"
            className="icon-btn hud-back"
            onClick={onExit}
            aria-label="Esci dalla sfida e torna alla home"
          >
            <IconArrowLeft />
          </button>
          <div className="hud-title">
            <span className="hud-mode">{session.label}</span>
            <span className="hud-sub">
              Canzone {roundIndex + 1} di {total} <i>·</i> {themeName}
            </span>
          </div>
        </div>
        {session.songs.length <= 40 ? (
          <div className="hud-dots" aria-hidden="true">
            {session.songs.map((song, index) => {
              const done = results[index]
              return (
                <span
                  key={`${song.id}-${index}`}
                  className={`hud-dot${done ? (done.correct ? ' is-ok' : ' is-no') : index === roundIndex ? ' is-current' : ''}`}
                />
              )
            })}
          </div>
        ) : (
          <div className="hud-dots hud-dots--count" aria-hidden="true">
            <span className="hud-dot-count">
              {Math.min(results.length + (results.length >= session.songs.length ? 0 : 1), session.songs.length)}
              {' / '}
              {session.songs.length}
            </span>
          </div>
        )}
        <div className="hud-right">
          {streak >= 2 && (
            <span className="hud-streak">
              <IconBolt size={14} /> Serie ×{streak}
            </span>
          )}
          <span className="hud-score">
            {score.toLocaleString('it-IT')}
            <small>punti</small>
          </span>
        </div>
      </div>

      <RoundPlayer
        key={`${session.replayKey}-${roundIndex}`}
        song={current}
        config={config}
        themeName={themeName}
        streakBefore={streakRef.current}
        volume={volume}
        onVolumeChange={onVolumeChange}
        onResolved={handleResolved}
        onNext={handleNext}
        onSkip={handleSkip}
        ytPool={ytPool}
        onYtAnchor={setYtAnchor}
        isLastRound={roundIndex + 1 >= total}
      />
      <YtPoolLayer pool={ytPool} anchor={ytAnchor} />
    </main>
  )
}

function RoundPlayer({
  song,
  config,
  themeName,
  streakBefore,
  volume,
  onVolumeChange,
  onResolved,
  onNext,
  onSkip,
  ytPool,
  onYtAnchor,
  isLastRound,
}: {
  song: Song | DailySong
  config: SiteConfig
  themeName: string
  streakBefore: number
  volume: number
  onVolumeChange: (volume: number) => void
  onResolved: (result: RoundResult) => void
  onNext: () => void
  onSkip: () => void
  ytPool: YtPool
  onYtAnchor: (element: HTMLDivElement | null) => void
  isLastRound: boolean
}) {
  const settings = config.settings
  const listenMs = settings.listenSeconds * 1000
  const guessMs = settings.guessSeconds * 1000
  const hasPreview = Boolean(song.previewUrl)
  const usesYouTube =
    !hasPreview && Boolean(song.youtubeId) && Boolean(song.themeId?.startsWith('playlist:'))
  const previewStartAt = usesYouTube
    ? Math.max(0, song.start ?? 0)
    : Math.max(0, song.previewStart ?? 0)
  const initialEngine: Engine = hasPreview ? 'audio-loading' : usesYouTube ? 'yt-loading' : 'error'

  const [phase, setPhase] = useState<Phase>('ready')
  const phaseRef = useRef<Phase>('ready')
  const [engine, setEngine] = useState<Engine>(initialEngine)
  const engineRef = useRef<Engine>(initialEngine)
  const [audioReady, setAudioReady] = useState(false)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const audioPlayingRef = useRef(false)
  const [ytPlaying, setYtPlaying] = useState(false)
  const ytPlayingRef = useRef(false)
  const [userPaused, setUserPaused] = useState(false)
  const userPausedRef = useRef(false)
  const [playerError, setPlayerError] = useState<string | null>(
    hasPreview || usesYouTube ? null : "Questo brano non ha un'anteprima audio.",
  )
  const [retryKey, setRetryKey] = useState(0)
  const ytPlayerRef = useRef<YTPlayer | null>(null)
  const ytStateRef = useRef<number>(-1)
  const ytSeekTriesRef = useRef(0)
  const ytLastSeekAtRef = useRef(0)
  const ytStartCheckRef = useRef(false)
  const ytOffContentRef = useRef(false)
  const resultStartAtRef = useRef(0)
  const resultPlayingRef = useRef(false)
  const resultTimerRef = useRef(0)

  const [listenRemaining, setListenRemaining] = useState(listenMs)
  const listenRemainingRef = useRef(listenMs)
  const [guessRemaining, setGuessRemaining] = useState(guessMs)
  const guessDeadlineRef = useRef(0)
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  const audioRef = useRef<HTMLAudioElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const lyricBoxRef = useRef<HTMLParagraphElement>(null)
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const listenMsRef = useRef(listenMs)
  listenMsRef.current = listenMs
  const guessMsRef = useRef(guessMs)
  guessMsRef.current = guessMs
  const previewStartRef = useRef(previewStartAt)
  previewStartRef.current = previewStartAt
  const lastAudibleVolumeRef = useRef(volume > 0 ? volume : settings.defaultVolume || 70)
  if (volume > 0) lastAudibleVolumeRef.current = volume

  const changeEngine = useCallback((next: Engine) => {
    engineRef.current = next
    setEngine(next)
  }, [])

  const failAudio = useCallback(
    (message?: string) => {
      changeEngine('error')
      setPlayerError(
        message ??
          "L'audio non è riproducibile in questo momento. Riprova o salta il brano.",
      )
      try {
        audioRef.current?.pause()
      } catch {
        // ignore
      }
      try {
        ytPlayerRef.current?.pauseVideo()
      } catch {
        // ignore
      }
      audioPlayingRef.current = false
      setAudioPlaying(false)
      ytPlayingRef.current = false
      setYtPlaying(false)
    },
    [changeEngine],
  )

  const finishListening = useCallback(() => {
    if (phaseRef.current !== 'listening') return
    // Posizione da cui ripartire nella fase di risultato (ascolto di 5 secondi).
    resultStartAtRef.current = currentPlaybackTime()
    phaseRef.current = 'guessing'
    setPhase('guessing')
    userPausedRef.current = false
    setUserPaused(false)
    try {
      audioRef.current?.pause()
    } catch {
      // ignore
    }
    try {
      ytPlayerRef.current?.pauseVideo()
    } catch {
      // ignore
    }
    ytPlayingRef.current = false
    setYtPlaying(false)
    guessDeadlineRef.current = performance.now() + guessMsRef.current
    setGuessRemaining(guessMsRef.current)
  }, [])

  const revealStanza = useCallback(() => {
    if (phaseRef.current !== 'guessing') return
    phaseRef.current = 'choosing'
    setPhase('choosing')
    guessDeadlineRef.current = performance.now()
    setGuessRemaining(0)
    // Passati i secondi per rispondere, la canzone va avanti subito per 5 secondi.
    startResultPlayback()
  }, [])

  const submitGuess = useCallback(
    (declaredCorrect: boolean) => {
      if (phaseRef.current !== 'choosing') return
      phaseRef.current = 'result'
      const breakdown = calculateScore({
        correct: declaredCorrect,
        remainingMs: 0,
        guessMs,
        streak: streakBefore,
        settings,
      })
      const result: Outcome = {
        correct: declaredCorrect,
        points: breakdown.total,
        breakdown,
      }
      setOutcome(result)
      setPhase('result')
      onResolved({
        song,
        correct: declaredCorrect,
        timedOut: false,
        rawAnswer: '',
        points: result.points,
        breakdown,
        remainingMs: 0,
      })
    },
    [guessMs, onResolved, settings, song, streakBefore],
  )

  // Alla chiusura del round si ferma la riproduzione dei 5 secondi.
  useEffect(() => {
    return () => {
      if (resultTimerRef.current) window.clearTimeout(resultTimerRef.current)
      resultTimerRef.current = 0
      resultPlayingRef.current = false
    }
  }, [])

  // ---------- Anteprima audio (Apple Preview, sorgente principale) ----------

  useEffect(() => {
    if (engineRef.current !== 'audio-loading') return
    const audio = audioRef.current
    if (!audio) return
    if (audio.error) {
      failAudio()
      return
    }
    let cancelled = false
    const prepare = () => {
      if (cancelled) return
      audio.volume = Math.min(1, Math.max(0, volumeRef.current / 100))
      try {
        audio.currentTime = previewStartRef.current
      } catch {
        // metadata may not allow seeking yet; canplay will still fire
      }
      setAudioReady(true)
      changeEngine('audio')
    }
    if (audio.readyState >= 1) prepare()
    else audio.addEventListener('loadedmetadata', prepare, { once: true })
    return () => {
      cancelled = true
      audio.removeEventListener('loadedmetadata', prepare)
    }
  }, [changeEngine, engine, failAudio, retryKey])

  function currentPlaybackTime(): number {
    if (engineRef.current === 'yt') {
      try {
        return ytPlayerRef.current?.getCurrentTime() ?? previewStartRef.current
      } catch {
        return previewStartRef.current
      }
    }
    return audioRef.current?.currentTime ?? previewStartRef.current
  }

  /** Al termine dei secondi per rispondere fa ripartire la canzone per 5 secondi. */
  function startResultPlayback() {
    if (resultTimerRef.current) {
      window.clearTimeout(resultTimerRef.current)
      resultTimerRef.current = 0
    }
    const at = resultStartAtRef.current
    if (!(at > 0)) return
    const stopAfter = () => {
      resultTimerRef.current = window.setTimeout(() => {
        resultTimerRef.current = 0
        stopResultPlayback()
      }, 5000)
    }
    if (engineRef.current === 'yt') {
      const player = ytPlayerRef.current
      if (!player) return
      try {
        const duration = player.getDuration()
        if (duration > 0 && at >= duration - 0.4) return
        player.seekTo(at, true)
        resultPlayingRef.current = true
        player.playVideo()
        ytHideExtras(player)
        stopAfter()
      } catch {
        resultPlayingRef.current = false
      }
      return
    }
    if (engineRef.current !== 'audio') return
    const audio = audioRef.current
    if (!audio) return
    try {
      const duration = audio.duration
      if (Number.isFinite(duration) && at >= duration - 0.4) return
      audio.volume = Math.min(1, Math.max(0, volumeRef.current / 100))
      audio.currentTime = at
      resultPlayingRef.current = true
      const started = audio.play()
      stopAfter()
      if (started && typeof started.catch === 'function') {
        started.catch(() => {
          resultPlayingRef.current = false
        })
      }
    } catch {
      resultPlayingRef.current = false
    }
  }

  function stopResultPlayback() {
    if (resultTimerRef.current) {
      window.clearTimeout(resultTimerRef.current)
      resultTimerRef.current = 0
    }
    if (!resultPlayingRef.current) return
    resultPlayingRef.current = false
    try {
      if (engineRef.current === 'yt') ytPlayerRef.current?.pauseVideo()
      else audioRef.current?.pause()
    } catch {
      // ignore
    }
    ytPlayingRef.current = false
    setYtPlaying(false)
    audioPlayingRef.current = false
    setAudioPlaying(false)
  }

  /** Vero quando il player YouTube riproduce la canzone e non una pubblicità. */
  function ytOnContent(): boolean {
    const player = ytPlayerRef.current
    if (!player || !song.durationSec) return true
    try {
      const duration = player.getDuration()
      // Durata 0: il video sta ancora caricando i dati, non si blocca il timer.
      if (!(duration > 0)) return true
      // Una pubblicità ha una durata diversa da quella della canzone.
      return Math.abs(duration - song.durationSec) <= 6
    } catch {
      return true
    }
  }

  /** Spegne sottotitoli e altre funzioni extra del player YouTube. */
  function ytHideExtras(player: YTPlayer | null): void {
    if (!player) return
    try {
      if (typeof player.unloadModule === 'function') player.unloadModule('captions')
    } catch {
      // ignore
    }
    try {
      if (typeof player.setOption === 'function') player.setOption('captions', 'track', {})
    } catch {
      // ignore
    }
  }

  // ---------- Player YouTube (brani da playlist: audio completo, testo sincronizzato) ----------

  useEffect(() => {
    if (!usesYouTube) {
      ytPool.clearActive()
      return
    }
    if (engineRef.current !== 'yt-loading') return
    const videoId = song.youtubeId
    if (!videoId) {
      failAudio('Video non disponibile.')
      return
    }
    let cancelled = false
    let readyHandled = false
    const start = Math.max(0, previewStartRef.current)

    const handleReady = () => {
      if (cancelled || readyHandled) return
      const player = ytPool.getPlayer(videoId)
      if (!player) return
      readyHandled = true
      ytPlayerRef.current = player
      const nextVolume = Math.min(100, Math.max(0, Math.round(volumeRef.current)))
      try {
        if (nextVolume === 0) player.mute()
        else {
          player.unMute()
          player.setVolume(nextVolume)
        }
        // Mette il video in coda al secondo del verso, senza avviarlo:
        // la riproduzione parte solo quando l'utente tocca "Avvia ascolto".
        player.cueVideoById({
          videoId,
          startSeconds: previewStartRef.current,
        })
      } catch {
        // ignore
      }
      ytHideExtras(player)
      setAudioReady(true)
      changeEngine('yt')
    }

    const handlers: YtPoolHandlers = {
      onReady: (id) => {
        if (id !== videoId) return
        handleReady()
      },
      onStateChange: (id, state) => {
        if (cancelled || id !== videoId) return
        ytStateRef.current = state
        if (state === 1) {
          const inResultPlayback =
            (phaseRef.current === 'choosing' || phaseRef.current === 'result') &&
            resultPlayingRef.current
          if (phaseRef.current !== 'listening' && !inResultPlayback) {
            // Fuori dall'ascolto il video non deve mai andare: si ferma subito.
            try {
              ytPlayerRef.current?.pauseVideo()
            } catch {
              // ignore
            }
            ytPlayingRef.current = false
            setYtPlaying(false)
            return
          }
          ytPlayingRef.current = true
          setYtPlaying(true)
          ytHideExtras(ytPlayerRef.current)
        } else if (state === 2) {
          ytPlayingRef.current = false
          setYtPlaying(false)
        } else if (state === 0) {
          ytPlayingRef.current = false
          setYtPlaying(false)
          if (phaseRef.current === 'listening') finishListening()
        } else {
          ytPlayingRef.current = false
          setYtPlaying(false)
        }
      },
      onError: (id) => {
        if (cancelled || id !== videoId) return
        failAudio(
          'Questo video non permette la riproduzione incorporata. Salta il brano o riprova.',
        )
      },
      onAutoplayBlocked: (id) => {
        if (cancelled || id !== videoId) return
        // Il browser ha fermato la riproduzione automatica: si torna a
        // "Pronto?" così un nuovo clic avvia il video.
        if (phaseRef.current !== 'listening') return
        phaseRef.current = 'ready'
        setPhase('ready')
        listenRemainingRef.current = listenMsRef.current
        setListenRemaining(listenMsRef.current)
        userPausedRef.current = false
        setUserPaused(false)
        ytPlayingRef.current = false
        setYtPlaying(false)
      },
    }

    ytPool.setHandlers(handlers)
    if (retryKey > 0) ytPool.recreate(videoId, start)
    else ytPool.activate(videoId, start)
    void loadYouTubeApi()
      .then(() => {
        if (cancelled) return
        ytPool.ensure(videoId, start, true)
        if (ytPool.isReady(videoId)) handleReady()
      })
      .catch((error) => {
        if (cancelled) return
        failAudio(error instanceof Error ? error.message : 'Video non disponibile.')
      })

    return () => {
      cancelled = true
      readyHandled = true
      ytPool.clearHandlers(handlers)
      try {
        ytPlayerRef.current?.pauseVideo()
      } catch {
        // ignore
      }
      ytPool.deactivate(videoId)
      if (ytPlayerRef.current === ytPool.getPlayer(videoId)) ytPlayerRef.current = null
      ytSeekTriesRef.current = 0
      ytLastSeekAtRef.current = 0
      ytStartCheckRef.current = false
      ytOffContentRef.current = false
      ytPlayingRef.current = false
      setYtPlaying(false)
    }
    // Il player si collega al video della canzone o dopo "Riprova".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryKey])

  function playAudioFromStart() {
    if (engineRef.current === 'yt') {
      const player = ytPlayerRef.current
      if (!player) {
        failAudio()
        return
      }
      try {
        // Si parte sempre dal secondo del verso. Se il video è già in coda
        // proprio lì (cueVideoById) si avvia senza seek: un seek troppo presto
        // può annullare il punto di partenza del cue. Qui siamo dentro il clic
        // dell'utente, quindi il video non parte da solo.
        const start = previewStartRef.current
        let now = Number.NaN
        try {
          now = player.getCurrentTime()
        } catch {
          // ignore
        }
        const nearStart = Number.isFinite(now) && Math.abs(now - start) <= 0.75
        if (!nearStart) player.seekTo(start, true)
        player.playVideo()
        ytSeekTriesRef.current = 0
        ytLastSeekAtRef.current = nearStart ? 0 : performance.now()
        ytStartCheckRef.current = true
        ytOffContentRef.current = false
        ytHideExtras(player)
      } catch {
        failAudio()
      }
      return
    }
    const audio = audioRef.current
    if (!audio) {
      failAudio()
      return
    }
    audio.volume = Math.min(1, Math.max(0, volumeRef.current / 100))
    try {
      audio.currentTime = previewStartRef.current
    } catch {
      // ignore
    }
    const started = audio.play()
    if (started && typeof started.catch === 'function') {
      started.catch((error: unknown) => {
        if (phaseRef.current !== 'listening' || engineRef.current !== 'audio') return
        const name = error instanceof Error ? error.name : ''
        if (name === 'NotAllowedError') {
          // Il browser chiede un nuovo clic: torna allo stato pronto senza errore.
          phaseRef.current = 'ready'
          setPhase('ready')
          listenRemainingRef.current = listenMsRef.current
          setListenRemaining(listenMsRef.current)
          return
        }
        failAudio()
      })
    }
  }

  function handleAudioPlay() {
    audioPlayingRef.current = true
    setAudioPlaying(true)
  }

  function handleAudioPause() {
    audioPlayingRef.current = false
    setAudioPlaying(false)
    if (
      phaseRef.current === 'listening' &&
      engineRef.current === 'audio' &&
      !userPausedRef.current
    ) {
      userPausedRef.current = true
      setUserPaused(true)
    }
  }

  function handleAudioEnded() {
    audioPlayingRef.current = false
    setAudioPlaying(false)
    if (phaseRef.current === 'listening') finishListening()
  }

  function handleAudioError() {
    if (engineRef.current === 'audio' || engineRef.current === 'audio-loading') failAudio()
  }

  // ---------- Volume ----------

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.volume = Math.min(1, Math.max(0, volume / 100))
    const player = ytPlayerRef.current
    if (player) {
      const nextVolume = Math.min(100, Math.max(0, Math.round(volume)))
      try {
        if (nextVolume === 0) player.mute()
        else {
          player.unMute()
          player.setVolume(nextVolume)
        }
      } catch {
        // ignore
      }
    }
  }, [volume, engine, retryKey])

  // ---------- Avvio, pausa, timer ----------

  const isPlaying = (engine === 'audio' && audioPlaying) || (engine === 'yt' && ytPlaying)
  const canStart = (engine === 'audio' || engine === 'yt') && audioReady && !playerError

  const beginListening = useCallback(() => {
    if (phaseRef.current !== 'ready' || !canStart) return
    phaseRef.current = 'listening'
    listenRemainingRef.current = listenMsRef.current
    setListenRemaining(listenMsRef.current)
    userPausedRef.current = false
    setUserPaused(false)
    setPhase('listening')
    playAudioFromStart()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canStart])

  useEffect(() => {
    if (phase !== 'listening' || userPaused || playerError) return
    const engineNow = engineRef.current
    // Audio Apple: deve avanzare entro 8 secondi. YouTube: possono esserci la
    // pubblicità o il buffering; si controlla che il player stia caricando o
    // riproducendo, e solo dopo 90 secondi senza avanzamento si segnala l'errore.
    const firstCheck = window.setTimeout(() => {
      if (phaseRef.current !== 'listening' || userPausedRef.current) return
      if (engineNow === 'yt') {
        // Ammessi: in riproduzione, in pausa (pubblicità) o in buffering.
        const state = ytStateRef.current
        if (state !== 1 && state !== 2 && state !== 3) failAudio()
      } else if (!(currentPlaybackTime() - previewStartRef.current > 0.35)) {
        failAudio()
      }
    }, engineNow === 'yt' ? 25000 : 8000)
    const stuckCheck =
      engineNow === 'yt'
        ? window.setTimeout(() => {
            if (phaseRef.current !== 'listening' || userPausedRef.current) return
            const now = currentPlaybackTime()
            if (now > previewStartRef.current + 0.35) return
            // La canzone sta andando ma il player è partito prima del verso:
            // si aspetta che arrivi al secondo giusto invece di dare errore.
            if (ytOnContent() && ytStateRef.current === 1 && now > 1) return
            failAudio()
          }, 90000)
        : 0
    return () => {
      window.clearTimeout(firstCheck)
      if (stuckCheck) window.clearTimeout(stuckCheck)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, failAudio, phase, playerError, retryKey, userPaused])

  useEffect(() => {
    if (phase !== 'listening' && phase !== 'guessing') return
    const interval = window.setInterval(() => {
      if (phaseRef.current === 'listening') {
        // Su YouTube si conta solo la canzone: durante una pubblicità il tempo
        // resta fermo e riparte quando comincia il video.
        const onContent = engineRef.current !== 'yt' || ytOnContent()
        if (engineRef.current === 'yt' && !onContent) ytOffContentRef.current = true
        const playing =
          engineRef.current === 'yt' ? ytPlayingRef.current : audioPlayingRef.current
        if (playing && !userPausedRef.current) {
          if (engineRef.current === 'yt' && onContent && ytStateRef.current === 1) {
            // Controllo di avvio: il video deve partire dal secondo del verso.
            // Se è già più avanti (per esempio dopo una pubblicità) si torna
            // indietro; se sta andando prima del verso si salta al verso.
            const start = previewStartRef.current
            const now = currentPlaybackTime()
            if (ytOffContentRef.current) {
              // È appena finita una pubblicità: si ricontrolla l'avvio.
              ytOffContentRef.current = false
              ytStartCheckRef.current = true
              ytSeekTriesRef.current = 0
              ytLastSeekAtRef.current = 0
            }
            const canSeek =
              ytSeekTriesRef.current < 8 &&
              performance.now() - ytLastSeekAtRef.current > 900
            const seekToStart = () => {
              ytSeekTriesRef.current += 1
              ytLastSeekAtRef.current = performance.now()
              try {
                ytPlayerRef.current?.seekTo(start, true)
              } catch {
                // ignore
              }
            }
            if (ytStartCheckRef.current) {
              if (now > start + 1.25) {
                if (canSeek) seekToStart()
              } else if (now >= start - 0.6) {
                ytStartCheckRef.current = false
                ytSeekTriesRef.current = 0
              }
            }
            if (now > 0.25 && now < start - 0.6 && canSeek) seekToStart()
          }
          if (onContent) {
            const elapsedMs = Math.max(0, (currentPlaybackTime() - previewStartRef.current) * 1000)
            const next = Math.max(0, listenMsRef.current - elapsedMs)
            listenRemainingRef.current = next
            setListenRemaining(next)
            if (next <= 0) {
              finishListening()
              return
            }
          }
        }
      } else if (phaseRef.current === 'guessing') {
        const next = Math.max(0, guessDeadlineRef.current - performance.now())
        setGuessRemaining(next)
        if (next <= 0) revealStanza()
      }
    }, 50)
    return () => window.clearInterval(interval)
  }, [finishListening, phase, revealStanza])

  useEffect(() => {
    if (phase === 'guessing' || phase === 'choosing') {
      panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
    if (phase === 'result') {
      const timer = window.setTimeout(() => nextRef.current?.focus(), 90)
      return () => window.clearTimeout(timer)
    }
  }, [phase])

  function togglePlayPause() {
    if (playerError) return
    if (phaseRef.current === 'ready') {
      beginListening()
      return
    }
    if (
      phaseRef.current !== 'listening' ||
      (engineRef.current !== 'audio' && engineRef.current !== 'yt')
    )
      return
    if (userPausedRef.current) {
      userPausedRef.current = false
      setUserPaused(false)
      if (engineRef.current === 'yt') {
        try {
          ytPlayerRef.current?.playVideo()
        } catch {
          // ignore
        }
        return
      }
      const audio = audioRef.current
      if (audio) {
        const started = audio.play()
        if (started && typeof started.catch === 'function') {
          started.catch(() => {
            if (engineRef.current === 'audio' && phaseRef.current === 'listening') {
              userPausedRef.current = true
              setUserPaused(true)
            }
          })
        }
      }
      return
    }
    const playingNow = engineRef.current === 'yt' ? ytPlayingRef.current : audioPlayingRef.current
    if (playingNow) {
      userPausedRef.current = true
      setUserPaused(true)
      try {
        if (engineRef.current === 'yt') ytPlayerRef.current?.pauseVideo()
        else audioRef.current?.pause()
      } catch {
        // ignore
      }
    } else if (engineRef.current === 'yt') {
      // Il video è fermo (per esempio in pausa per una pubblicità): si prova a
      // farlo ripartire senza toccare il timer.
      try {
        ytPlayerRef.current?.playVideo()
      } catch {
        // ignore
      }
    }
  }

  function retryPlayer() {
    setPlayerError(null)
    setAudioReady(false)
    audioPlayingRef.current = false
    setAudioPlaying(false)
    phaseRef.current = 'ready'
    setPhase('ready')
    listenRemainingRef.current = listenMsRef.current
    setListenRemaining(listenMsRef.current)
    userPausedRef.current = false
    setUserPaused(false)
    ytPlayingRef.current = false
    setYtPlaying(false)
    ytStateRef.current = -1
    ytSeekTriesRef.current = 0
    ytLastSeekAtRef.current = 0
    ytStartCheckRef.current = false
    ytOffContentRef.current = false
    if (resultTimerRef.current) window.clearTimeout(resultTimerRef.current)
    resultTimerRef.current = 0
    resultStartAtRef.current = 0
    resultPlayingRef.current = false
    try {
      ytPlayerRef.current?.pauseVideo()
    } catch {
      // ignore
    }
    if (!hasPreview && !usesYouTube) {
      changeEngine('error')
      setPlayerError("Questo brano non ha un'anteprima audio.")
      return
    }
    changeEngine(hasPreview ? 'audio-loading' : 'yt-loading')
    setRetryKey((key) => key + 1)
  }

  function replayAudio() {
    if (playerError || !canStart) return
    if (phaseRef.current === 'ready') {
      beginListening()
      return
    }
    if (
      phaseRef.current !== 'listening' ||
      (engineRef.current !== 'audio' && engineRef.current !== 'yt')
    )
      return
    listenRemainingRef.current = listenMsRef.current
    setListenRemaining(listenMsRef.current)
    userPausedRef.current = false
    setUserPaused(false)
    playAudioFromStart()
  }

  const canReplay =
    canStart && !playerError && (phase === 'ready' || phase === 'listening')

  const overlayMode: 'error' | 'ready' | 'paused' | 'loading' | 'none' = playerError
    ? 'error'
    : phase === 'ready'
      ? 'ready'
      : phase === 'listening'
        ? userPaused
          ? 'paused'
          : isPlaying
            ? 'none'
            : 'loading'
        : 'none'

  const guess = useMemo(() => splitLyric(song.guessLyric), [song.guessLyric])
  const lyricTiming = useMemo(() => {
    const parts: { text: string; word: number | null }[] = []
    const token = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu
    let last = 0
    let word = 0
    let match: RegExpExecArray | null
    while ((match = token.exec(song.lyric))) {
      if (match.index > last) parts.push({ text: song.lyric.slice(last, match.index), word: null })
      parts.push({ text: match[0], word: word++ })
      last = match.index + match[0].length
    }
    if (last < song.lyric.length) parts.push({ text: song.lyric.slice(last), word: null })
    const timings = song.lyricTimings
    return {
      parts,
      timings: timings && timings.length === word ? timings : null,
    }
  }, [song.lyric, song.lyricTimings])
  const syncedListen = lyricTiming.timings !== null
  const elapsedSeconds = Math.min(listenMs, listenMs - listenRemaining) / 1000
  let activeWord = -1
  if (lyricTiming.timings && phase === 'listening') {
    for (let index = 0; index < lyricTiming.timings.length; index++) {
      if (lyricTiming.timings[index]! <= elapsedSeconds + 0.15) activeWord = index
      else break
    }
  }
  useEffect(() => {
    if (phase !== 'listening' || activeWord < 0) return
    const box = lyricBoxRef.current
    if (!box) return
    const active = box.querySelector<HTMLElement>('.lyric-last')
    if (!active) return
    const boxRect = box.getBoundingClientRect()
    const activeRect = active.getBoundingClientRect()
    if (activeRect.bottom > boxRect.bottom - 4) {
      box.scrollTop += activeRect.bottom - boxRect.bottom + 10
    } else if (activeRect.top < boxRect.top + 4) {
      box.scrollTop -= boxRect.top - activeRect.top + 10
    }
  }, [activeWord, phase])
  const progressPct =
    phase === 'ready'
      ? 0
      : phase === 'listening'
        ? Math.min(100, (elapsedSeconds / settings.listenSeconds) * 100)
        : 100

  const ringFraction =
    phase === 'guessing'
      ? Math.max(0, Math.min(1, guessRemaining / guessMs))
      : phase === 'listening'
        ? Math.max(0, Math.min(1, listenRemaining / listenMs))
        : phase === 'choosing'
          ? 0
          : 1
  const urgent = phase === 'guessing' && guessRemaining <= 2000
  const timerText =
    phase === 'ready'
      ? String(settings.listenSeconds)
      : phase === 'listening'
        ? (listenRemaining / 1000).toFixed(1)
        : phase === 'guessing'
          ? (guessRemaining / 1000).toFixed(1)
          : phase === 'choosing'
            ? '0.0'
            : null
  const panelKicker =
    phase === 'ready'
      ? 'Pronto?'
      : phase === 'listening'
        ? userPaused
          ? 'In pausa'
          : isPlaying
            ? 'In ascolto'
            : 'Caricamento'
        : phase === 'guessing'
          ? 'Pensa alla frase'
          : phase === 'choosing'
            ? 'Scegli la risposta'
            : outcome?.correct
              ? 'Risposta esatta'
              : 'Risposta sbagliata'

  const controlDisabled =
    !canStart ||
    playerError !== null ||
    !(phase === 'ready' || phase === 'listening') ||
    (phase === 'listening' && !isPlaying && !userPaused)
  const controlLabel =
    phase === 'ready'
      ? 'Avvia ascolto'
      : phase === 'listening' && (userPaused || !isPlaying)
        ? 'Riprendi riproduzione'
        : 'Metti in pausa'

  // Nella fase di pensiero tutte le parole della strofa sono nascoste.
  const maskedStanza = song.guessLyric.replace(/[\p{L}\p{N}'’]/gu, '_')
  const coverLive = phase === 'listening' && isPlaying && !userPaused

  return (
    <div className="play-grid">
      <section className="stage-card" aria-label="Area di ascolto del quiz">
        <div className={`stage-viewport${usesYouTube ? ' stage-viewport--yt' : ''}`}>
          {usesYouTube ? (
            <div className="yt-stage">
              <div ref={onYtAnchor} className="yt-host" />
              <div className="yt-caption">
                <span className="cover-kicker">
                  {phase === 'result' ? 'Brano svelato' : coverLive ? 'In ascolto' : 'Video'}
                </span>
                <strong className="cover-title">{song.title}</strong>
                <span className="cover-artist">{song.artist}</span>
                <span className="cover-theme">{themeName}</span>
              </div>
            </div>
          ) : (
          <div className="cover-stage">
            {song.artwork && (
              <div
                className="cover-backdrop"
                style={{ backgroundImage: `url("${song.artwork}")` }}
                aria-hidden="true"
              />
            )}
            <div className="cover-main">
              <div className="cover-art">
                {song.artwork ? (
                  <img src={song.artwork} alt={`Copertina di ${song.title} di ${song.artist}`} />
                ) : (
                  <span className="cover-art-fallback">
                    <IconMusic size={34} />
                  </span>
                )}
              </div>
              <div className="cover-meta">
                <span className="cover-kicker">
                  {phase === 'result' ? 'Brano svelato' : coverLive ? 'In ascolto' : 'Copertina'}
                </span>
                <strong className="cover-title">{song.title}</strong>
                <span className="cover-artist">{song.artist}</span>
                <span className="cover-theme">{themeName}</span>
              </div>
            </div>
            <div className={`cover-eq${coverLive ? ' is-live' : ''}`} aria-hidden="true">
              {Array.from({ length: COVER_BARS }).map((_, index) => (
                <span key={index} />
              ))}
            </div>
          </div>
          )}
          {hasPreview && (
            <audio
              key={retryKey}
              ref={audioRef}
              src={song.previewUrl}
              preload="auto"
              className="stage-audio"
              onPlay={handleAudioPlay}
              onPause={handleAudioPause}
              onEnded={handleAudioEnded}
              onError={handleAudioError}
            />
          )}
          <div className="stage-vignette" aria-hidden="true" />
          {usesYouTube && (phase === 'guessing' || phase === 'choosing' || phase === 'result') && (
            <div className="yt-heard" aria-label="Testo ascoltato prima">
              <span className="yt-heard-label">Prima</span>
              <p className="yt-heard-text">{song.lyric}</p>
            </div>
          )}

          {overlayMode === 'ready' && (
            <div className="stage-overlay overlay-poster">
              <div className="poster-glow poster-glow--one" aria-hidden="true" />
              <div className="poster-glow poster-glow--two" aria-hidden="true" />
              <span className="overlay-chip">
                <IconLock size={14} /> Brano misterioso
              </span>
              <button
                type="button"
                className="overlay-play-btn"
                onClick={beginListening}
                disabled={!canStart}
                aria-label={
                  canStart
                    ? `Avvia l'ascolto di ${settings.listenSeconds} secondi`
                    : 'Caricamento in corso'
                }
              >
                {canStart ? <IconPlay size={30} /> : <span className="spinner" />}
              </button>
              <h2 className="overlay-title">
                {canStart
                  ? `Ascolta ${settings.listenSeconds} secondi`
                  : "Sto preparando l'audio"}
              </h2>
              <p className="overlay-text">
                Poi avrai {settings.guessSeconds} secondi per pensare alla strofa successiva,
                tutta nascosta. Alla fine del tempo il testo si svela e scegli Giusta o
                Sbagliata.
              </p>
              <div className="poster-eq" aria-hidden="true">
                {Array.from({ length: 16 }).map((_, index) => (
                  <span key={index} />
                ))}
              </div>
            </div>
          )}

          {overlayMode === 'loading' && (
            <div className="stage-overlay overlay-loading">
              <span className="spinner spinner--large" />
              <strong>Sto caricando l'audio...</strong>
              <span>Il timer parte quando parte la musica.</span>
            </div>
          )}

          {overlayMode === 'paused' && (
            <div className="stage-overlay overlay-paused">
              <button
                type="button"
                className="overlay-play-btn"
                onClick={togglePlayPause}
                aria-label="Riprendi la riproduzione"
              >
                <IconPlay size={30} />
              </button>
              <h2 className="overlay-title">In pausa</h2>
              <p className="overlay-text">
                Premi play per riprendere. Il tempo di ascolto è fermo.
              </p>
            </div>
          )}

          {overlayMode === 'error' && (
            <div className="stage-overlay overlay-error" role="alert">
              <span className="overlay-icon overlay-icon--error">
                <IconX size={26} />
              </span>
              <h2 className="overlay-title">Audio non disponibile</h2>
              <p className="overlay-text">{playerError}</p>
              <div className="overlay-actions">
                <button type="button" className="btn btn-light" onClick={retryPlayer}>
                  Riprova
                </button>
                <button type="button" className="btn btn-ghost-light" onClick={onSkip}>
                  Salta brano <IconArrowRight size={16} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="stage-controls">
          <button
            type="button"
            className="icon-btn control-play"
            onClick={togglePlayPause}
            disabled={controlDisabled}
            aria-label={controlLabel}
            title={controlLabel}
          >
            {phase === 'listening' && isPlaying && !userPaused ? <IconPause /> : <IconPlay />}
          </button>
          <button
            type="button"
            className="replay-btn"
            onClick={replayAudio}
            disabled={!canReplay}
            aria-label="Riascolta dall'inizio"
            title="Riascolta dall'inizio"
          >
            <IconReplay size={16} />
            <span>Riascolta</span>
          </button>
          <div className="time-track" aria-hidden="true">
            <span className={`time-fill phase-${phase}`} style={{ width: `${progressPct}%` }} />
          </div>
          <span className="time-label">
            {phase === 'guessing'
              ? `Pensa · ${(guessRemaining / 1000).toFixed(1)}s`
              : phase === 'choosing'
                ? 'Scegli la risposta'
                : phase === 'result'
                  ? 'Brano svelato'
                  : `${elapsedSeconds.toFixed(1)}s / ${settings.listenSeconds}s`}
          </span>
          <div className="volume-control">
            <button
              type="button"
              className="icon-btn volume-btn"
              onClick={() =>
                onVolumeChange(volume === 0 ? lastAudibleVolumeRef.current : 0)
              }
              aria-label={volume === 0 ? 'Riattiva il volume' : 'Silenzia'}
              title={volume === 0 ? 'Riattiva il volume' : 'Silenzia'}
            >
              {volume === 0 ? <IconMute /> : <IconVolume />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={volume}
              onChange={(event) => onVolumeChange(Number(event.target.value))}
              aria-label="Volume"
              className="volume-slider"
              style={{ '--vol': `${volume}%` } as CSSProperties}
            />
          </div>
        </div>
      </section>

      <aside className="quiz-panel" ref={panelRef}>
        <div className="quiz-head">
          <div className="quiz-heading">
            <span className="panel-kicker">{panelKicker}</span>
            <span className="panel-theme">
              {themeName} <i>·</i>{' '}
              {phase === 'guessing'
                ? `${settings.guessSeconds} secondi per pensare`
                : phase === 'choosing'
                  ? 'Testo svelato'
                  : phase === 'result'
                    ? 'Svelato'
                    : `${settings.listenSeconds}s + ${settings.guessSeconds}s`}
            </span>
          </div>
          <div
            className={`timer-ring${urgent ? ' is-urgent' : ''}${phase === 'result' ? (outcome?.correct ? ' is-ok' : ' is-no') : ''}`}
            aria-hidden="true"
          >
            <svg viewBox="0 0 56 56">
              <circle className="ring-bg" cx="28" cy="28" r={RING_RADIUS} />
              <circle
                className="ring-fg"
                cx="28"
                cy="28"
                r={RING_RADIUS}
                strokeDasharray={RING_LENGTH}
                strokeDashoffset={RING_LENGTH * (1 - ringFraction)}
              />
            </svg>
            {phase === 'result' ? (
              <span className="timer-icon">
                {outcome?.correct ? <IconCheck size={22} /> : <IconX size={22} />}
              </span>
            ) : (
              <span className="timer-value">
                {timerText}
                <small>s</small>
              </span>
            )}
          </div>
        </div>

        <div className="lyric-box">
          {phase === 'ready' && (
            <>
              <span className="lyric-label">Testo in ascolto</span>
              <p className="lyric-line lyric-line--ghost">
                {syncedListen
                  ? "Il testo della canzone comparirà qui appena parte l'ascolto."
                  : 'Il testo del brano comparirà qui durante l\'ascolto.'}
              </p>
            </>
          )}
          {phase === 'listening' && (
            <>
              <span className="lyric-label">
                {syncedListen ? 'Testo in ascolto · sincronizzato con la musica' : 'Ascolta il brano'}
              </span>
              {syncedListen ? (
                <p className="lyric-line lyric-line--listen" ref={lyricBoxRef}>
                  {lyricTiming.parts.map((part, index) => {
                    if (part.word === null) return <span key={index}>{part.text}</span>
                    if (part.word === activeWord)
                      return (
                        <mark key={index} className="lyric-last">
                          {part.text}
                        </mark>
                      )
                    return (
                      <span
                        key={index}
                        className={
                          activeWord >= 0 && part.word < activeWord
                            ? 'lyric-sung'
                            : 'lyric-upcoming'
                        }
                      >
                        {part.text}
                      </span>
                    )
                  })}
                </p>
              ) : (
                <p className="lyric-line lyric-line--listen">{song.lyric}</p>
              )}
            </>
          )}
          {(phase === 'guessing' || phase === 'choosing' || phase === 'result') && (
            <>
              <span className="lyric-label">
                {phase === 'guessing'
                  ? 'Strofa successiva · tutte le parole nascoste'
                  : phase === 'choosing'
                    ? 'Testo svelato · scegli Giusta o Sbagliata'
                    : 'Testo completo'}
              </span>
              <p className="lyric-heard">{song.lyric}</p>
              {phase === 'guessing' ? (
                <p
                  className="lyric-line lyric-line--guess lyric-line--masked"
                  aria-label="strofa successiva con tutte le parole nascoste"
                >
                  {maskedStanza}
                </p>
              ) : phase === 'choosing' ? (
                <p className="lyric-line lyric-line--reveal">
                  {guess.before}
                  <mark className="is-open">{song.answer}</mark>
                  {guess.after}
                </p>
              ) : outcome ? (
                <p className="lyric-line lyric-line--reveal">
                  {guess.before}
                  <mark className={outcome.correct ? 'is-ok' : 'is-no'}>{song.answer}</mark>
                  {guess.after}
                </p>
              ) : null}
            </>
          )}
        </div>

        {phase === 'ready' && (
          <div className="panel-steps">
            <div className="mini-step">
              <span>1</span>
              <p>
                <strong>Ascolta {settings.listenSeconds} secondi</strong>:{' '}
                {syncedListen
                  ? 'vedi la copertina con artista e titolo, e nel testo le parole si accendono una alla volta, sincronizzate con la voce.'
                  : "vedi la copertina con artista e titolo. Il testo compare durante l'ascolto."}
              </p>
            </div>
            <div className="mini-step">
              <span>2</span>
              <p>
                <strong>Pensa alla strofa successiva</strong>: tutte le parole sono nascoste,
                con un trattino per ogni lettera. Hai {settings.guessSeconds} secondi per
                ricordare come continua.
              </p>
            </div>
            <div className="mini-step">
              <span>3</span>
              <p>
                <strong>Scegli Giusta o Sbagliata</strong>: alla fine del tempo il testo si
                svela per intero e dichiari se la tua risposta era giusta.
              </p>
            </div>
          </div>
        )}

        {phase === 'listening' && (
          <div className="panel-note">
            <IconSparkles size={18} />
            <p>
              {userPaused
                ? "Riprendi l'ascolto: il tempo riparte da dove lo hai fermato."
                : syncedListen
                  ? 'Segui il testo: le parole si accendono una alla volta, sincronizzate con la voce. Alla fine dei secondi si apre la strofa successiva.'
                  : 'Ascolta il brano: alla fine dei secondi compare il testo con la strofa da completare.'}
            </p>
            {streakBefore > 0 && (
              <span className="streak-note">
                <IconBolt size={14} /> Serie attiva: ×{streakBefore} · bonus +
                {streakBefore * settings.streakBonus} pt
              </span>
            )}
          </div>
        )}

        {phase === 'guessing' && (
          <div className="panel-note">
            <IconSparkles size={18} />
            <p>
              Pensa a come continua la canzone: tra{' '}
              {Math.max(0, Math.ceil(guessRemaining / 1000))} secondi il testo si svela e
              scegli Giusta o Sbagliata.
            </p>
            {streakBefore > 0 && (
              <span className="streak-note">
                <IconBolt size={14} /> Serie attiva: ×{streakBefore} · bonus +
                {streakBefore * settings.streakBonus} pt
              </span>
            )}
          </div>
        )}

        {phase === 'choosing' && (
          <div className="guess-form">
            <div className="judge-buttons">
              <button
                type="button"
                className="btn btn-primary btn-block"
                onClick={() => submitGuess(true)}
              >
                <IconCheck size={18} /> Risposta giusta
              </button>
              <button
                type="button"
                className="btn btn-outline btn-block"
                onClick={() => submitGuess(false)}
              >
                <IconX size={18} /> Risposta sbagliata
              </button>
            </div>
            <p id="guess-hint" className="form-hint">
              Tempo scaduto: la canzone va avanti per 5 secondi. Ascolta la voce, poi premi il
              bottone che dice se la tua risposta era giusta o sbagliata.
            </p>
          </div>
        )}

        {phase === 'result' && outcome && (
          <div className="result-box">
            <span className="sr-only" role="status">
              {outcome.correct
                ? `Risposta esatta. ${outcome.points} punti.`
                : `Risposta sbagliata. La risposta era ${song.answer}.`}
            </span>
            <div className={`verdict ${outcome.correct ? 'is-ok' : 'is-no'}`}>
              <span className="verdict-icon">
                {outcome.correct ? <IconCheck size={18} /> : <IconX size={18} />}
              </span>
              <div>
                <strong>{outcome.correct ? 'Risposta giusta' : 'Risposta sbagliata'}</strong>
                <span>La parola era «{song.answer}».</span>
              </div>
              <span className="verdict-points">
                {outcome.correct ? `+${outcome.points}` : '+0'}
                <small>pt</small>
              </span>
            </div>
            {outcome.correct && (
              <div className="score-parts">
                <span>
                  Base <strong>+{outcome.breakdown.base}</strong>
                </span>
                {outcome.breakdown.streak > 0 && (
                  <span>
                    Serie <strong>+{outcome.breakdown.streak}</strong>
                  </span>
                )}
              </div>
            )}
            <p className="form-hint">
              La canzone è andata avanti per 5 secondi dopo il tempo di risposta.
            </p>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={onNext}
              ref={nextRef}
            >
              {isLastRound ? 'Vedi il risultato' : 'Prossima canzone'}
              <IconArrowRight size={18} />
            </button>
          </div>
        )}
      </aside>
    </div>
  )
}
