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

export type GameSession = {
  mode: 'quick' | 'daily'
  themeId?: string
  date?: string
  label: string
  songs: (Song | DailySong)[]
  replayKey: string
}

type Phase = 'ready' | 'listening' | 'guessing' | 'choosing' | 'result'
type Engine = 'audio-loading' | 'audio' | 'error'
type Outcome = {
  correct: boolean
  points: number
  breakdown: ScoreBreakdown
}

const RING_RADIUS = 24
const RING_LENGTH = 2 * Math.PI * RING_RADIUS
const COVER_BARS = 20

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
  const resultsRef = useRef<RoundResult[]>([])
  const scoreRef = useRef(0)
  const streakRef = useRef(0)
  void bestStreak

  const total = session.songs.length
  const current = session.songs[roundIndex]!
  const themeName = getRoundThemeName(current, config)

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
    else setRoundIndex((index) => index + 1)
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
        isLastRound={roundIndex + 1 >= total}
      />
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
  isLastRound: boolean
}) {
  const settings = config.settings
  const listenMs = settings.listenSeconds * 1000
  const guessMs = settings.guessSeconds * 1000
  const hasPreview = Boolean(song.previewUrl)
  const previewStartAt = Math.max(0, song.previewStart ?? 0)

  const [phase, setPhase] = useState<Phase>('ready')
  const phaseRef = useRef<Phase>('ready')
  const [engine, setEngine] = useState<Engine>(hasPreview ? 'audio-loading' : 'error')
  const engineRef = useRef<Engine>(hasPreview ? 'audio-loading' : 'error')
  const [audioReady, setAudioReady] = useState(false)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const audioPlayingRef = useRef(false)
  const [userPaused, setUserPaused] = useState(false)
  const userPausedRef = useRef(false)
  const [playerError, setPlayerError] = useState<string | null>(
    hasPreview ? null : "Questo brano non ha un'anteprima audio.",
  )
  const [retryKey, setRetryKey] = useState(0)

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
          "L'anteprima audio non è riproducibile in questo momento. Riprova o salta il brano.",
      )
      try {
        audioRef.current?.pause()
      } catch {
        // ignore
      }
    },
    [changeEngine],
  )

  const finishListening = useCallback(() => {
    if (phaseRef.current !== 'listening') return
    phaseRef.current = 'guessing'
    setPhase('guessing')
    userPausedRef.current = false
    setUserPaused(false)
    try {
      audioRef.current?.pause()
    } catch {
      // ignore
    }
    guessDeadlineRef.current = performance.now() + guessMsRef.current
    setGuessRemaining(guessMsRef.current)
  }, [])

  const revealStanza = useCallback(() => {
    if (phaseRef.current !== 'guessing') return
    phaseRef.current = 'choosing'
    setPhase('choosing')
    guessDeadlineRef.current = performance.now()
    setGuessRemaining(0)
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

  function playAudioFromStart() {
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
  }, [volume, engine, retryKey])

  // ---------- Avvio, pausa, timer ----------

  const isPlaying = engine === 'audio' && audioPlaying
  const canStart = engine === 'audio' && audioReady && !playerError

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
    const timer = window.setTimeout(() => {
      if (phaseRef.current !== 'listening' || userPausedRef.current) return
      const audio = audioRef.current
      const progressed =
        (audio?.currentTime ?? previewStartRef.current) - previewStartRef.current > 0.35
      if (!progressed) failAudio()
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [engine, failAudio, phase, playerError, retryKey, userPaused])

  useEffect(() => {
    if (phase !== 'listening' && phase !== 'guessing') return
    const interval = window.setInterval(() => {
      if (phaseRef.current === 'listening') {
        const audio = audioRef.current
        if (audio && audioPlayingRef.current && !userPausedRef.current) {
          const elapsedMs = Math.max(0, (audio.currentTime - previewStartRef.current) * 1000)
          const next = Math.max(0, listenMsRef.current - elapsedMs)
          listenRemainingRef.current = next
          setListenRemaining(next)
          if (next <= 0) {
            finishListening()
            return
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
    if (phaseRef.current !== 'listening' || engineRef.current !== 'audio') return
    if (userPausedRef.current) {
      userPausedRef.current = false
      setUserPaused(false)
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
    if (audioPlayingRef.current) {
      userPausedRef.current = true
      setUserPaused(true)
      try {
        audioRef.current?.pause()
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
    if (!hasPreview) {
      changeEngine('error')
      setPlayerError("Questo brano non ha un'anteprima audio.")
      return
    }
    changeEngine('audio-loading')
    setRetryKey((key) => key + 1)
  }

  function replayAudio() {
    if (playerError || !canStart) return
    if (phaseRef.current === 'ready') {
      beginListening()
      return
    }
    if (phaseRef.current !== 'listening' || engineRef.current !== 'audio') return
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
        <div className="stage-viewport">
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
                  : "Sto preparando l'anteprima audio"}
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
              <strong>Sto caricando l'anteprima audio...</strong>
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
                  : 'In questo brano il testo compare alla fine dei secondi di ascolto.'}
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
                <p className="lyric-line lyric-line--ghost">
                  Il testo di questo brano non è sincronizzato con l'anteprima: lo vedrai alla fine
                  dell'ascolto.
                </p>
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
                  : "vedi la copertina con artista e titolo. Il testo della strofa compare alla fine dell'ascolto."}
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
              Hai letto il testo svelato: premi il bottone che dice se la tua risposta era
              giusta o sbagliata.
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
