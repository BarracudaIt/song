import { coerceConfig, coerceDailyMap, normalizeAnswer } from '../shared/game'
import type {
  DailyChallenge,
  GitHubConnection,
  PlayerStats,
  QuickBest,
  SiteConfig,
} from '../shared/types'

const KEYS = {
  localConfig: 'lyricrush.config.local.v1',
  localDailies: 'lyricrush.dailies.v1',
  connection: 'lyricrush.github.v1',
  stats: 'lyricrush.stats.v1',
  volume: 'lyricrush.volume.v1',
  adminSession: 'lyricrush.admin.session.v1',
  quickBags: 'lyricrush.quick.bags.v1',
} as const

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode or full storage: the app keeps working in memory.
  }
}

export function readLocalConfig(): SiteConfig | null {
  const raw = readJson(KEYS.localConfig)
  return raw ? coerceConfig(raw) : null
}

export function writeLocalConfig(config: SiteConfig): void {
  writeJson(KEYS.localConfig, config)
}

export function readLocalDailies(): Record<string, DailyChallenge> {
  return coerceDailyMap(readJson(KEYS.localDailies))
}

export function writeLocalDailies(dailies: Record<string, DailyChallenge>): void {
  writeJson(KEYS.localDailies, dailies)
}

export function readConnection(): GitHubConnection | null {
  const raw = readJson(KEYS.connection)
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  if (typeof data.token !== 'string' || typeof data.owner !== 'string') return null
  return {
    owner: data.owner,
    repo: typeof data.repo === 'string' ? data.repo : '',
    branch: typeof data.branch === 'string' ? data.branch : 'main',
    path: typeof data.path === 'string' ? data.path : 'public/data/site.json',
    token: data.token,
  }
}

export function writeConnection(connection: GitHubConnection | null): void {
  if (!connection) {
    try {
      localStorage.removeItem(KEYS.connection)
    } catch {
      // ignore
    }
    return
  }
  writeJson(KEYS.connection, connection)
}

function coerceBest(raw: unknown): QuickBest | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const score = Number(data.score)
  const correct = Number(data.correct)
  const total = Number(data.total)
  if (![score, correct, total].every(Number.isFinite)) return null
  return {
    score: Math.max(0, Math.round(score)),
    correct: Math.max(0, Math.round(correct)),
    total: Math.max(0, Math.round(total)),
    at: typeof data.at === 'string' ? data.at : new Date().toISOString(),
  }
}

export function readStats(): PlayerStats {
  const raw = readJson(KEYS.stats)
  const stats: PlayerStats = { quickBest: {}, dailyBest: {} }
  if (!raw || typeof raw !== 'object') return stats
  const data = raw as { quickBest?: unknown; dailyBest?: unknown }
  for (const bucket of ['quickBest', 'dailyBest'] as const) {
    const source = data[bucket]
    if (!source || typeof source !== 'object') continue
    for (const [key, value] of Object.entries(source)) {
      const best = coerceBest(value)
      if (best) stats[bucket][key] = best
    }
  }
  return stats
}

export function writeStats(stats: PlayerStats): void {
  writeJson(KEYS.stats, stats)
}

export function readVolume(): number | null {
  try {
    const raw = localStorage.getItem(KEYS.volume)
    if (raw === null) return null
    const value = Number(raw)
    return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : null
  } catch {
    return null
  }
}

export function writeVolume(volume: number): void {
  try {
    localStorage.setItem(KEYS.volume, String(Math.max(0, Math.min(100, Math.round(volume)))))
  } catch {
    // ignore
  }
}

/** Bustine della sfida veloce: per ogni tema (o 'all') gli id ancora da pescare. */
export function readQuickBags(): Record<string, string[]> {
  const raw = readJson(KEYS.quickBags)
  const bags: Record<string, string[]> = {}
  if (!raw || typeof raw !== 'object') return bags
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const ids = value
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .slice(0, 500)
    if (ids.length > 0) bags[key] = ids
  }
  return bags
}

export function writeQuickBags(bags: Record<string, string[]>): void {
  writeJson(KEYS.quickBags, bags)
}

export function readAdminSession(): boolean {
  try {
    return sessionStorage.getItem(KEYS.adminSession) === 'ok'
  } catch {
    return false
  }
}

export function writeAdminSession(enabled: boolean): void {
  try {
    if (enabled) sessionStorage.setItem(KEYS.adminSession, 'ok')
    else sessionStorage.removeItem(KEYS.adminSession)
  } catch {
    // ignore
  }
}

/** Small consistency guard used when importing files. */
export function isAnswerUsable(answer: string): boolean {
  return normalizeAnswer(answer).length > 0
}
