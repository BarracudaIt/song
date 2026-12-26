import { describe, expect, test } from 'bun:test'
import { DEFAULT_COLORS, DEFAULT_CONFIG } from '../src/shared/defaults'
import {
  answerLength,
  calculateScore,
  coerceConfig,
  coerceSettings,
  drawQuickSongs,
  extractYouTubeId,
  generateDailyChallenge,
  getActiveSongs,
  getDailyForDate,
  isCorrectAnswer,
  mergeDailyChallenges,
  normalizeAnswer,
  pickQuickSongs,
  splitLastWord,
  splitLyric,
  validateConfig,
  validateSong,
  wordsBeforeBlank,
} from '../src/shared/game'
import {
  GitHubError,
  isConnectionComplete,
  loadConfigFromGitHub,
  normalizeConnection,
  saveConfigToGitHub,
  testGitHubConnection,
} from '../src/shared/github'
import type { GitHubConnection, SiteConfig, Song } from '../src/shared/types'
import {
  buildPlaylistSong,
  normalizeForMatch,
  parseSyncedLyrics,
  parseVideoTitle,
  parseWordSync,
  parseYouTubeDuration,
  pickTimedRound,
  primaryArtist,
  tokenizeWords,
} from '../src/shared/playlist'

const connection: GitHubConnection = {
  owner: 'mario-rossi',
  repo: 'lyric-rush',
  branch: 'main',
  path: 'public/data/site.json',
  token: 'github_pat_test',
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): string {
  const binary = atob(value.replace(/\s/g, ''))
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
}

describe('risposte', () => {
  test('normalizza accenti, maiuscole e punteggiatura', () => {
    expect(normalizeAnswer('  Perché! ')).toBe('perche')
    expect(normalizeAnswer('GRAVITÀ')).toBe('gravita')
    expect(answerLength('L’amour')).toBe('lamour'.length)
  })

  test('accetta la risposta e le alternative', () => {
    const song = DEFAULT_CONFIG.songs.find((item) => item.id === '90-gli-spari-sopra')!
    expect(isCorrectAnswer('facile', song)).toBe(true)
    expect(isCorrectAnswer('FACILE', song)).toBe(true)
    expect(isCorrectAnswer('perla', song)).toBe(false)
    expect(isCorrectAnswer('a', song)).toBe(false)
  })

  test('divide il testo sul segnaposto', () => {
    expect(splitLyric('Never gonna ___ you up')).toEqual({
      before: 'Never gonna ',
      after: ' you up',
      hasBlank: true,
    })
    expect(splitLyric('Senza segnaposto').hasBlank).toBe(false)
  })

  test('isola l’ultima parola sentita, con la sua punteggiatura', () => {
    expect(splitLastWord('Never gonna let you down')).toEqual({
      before: 'Never gonna let you ',
      word: 'down',
      after: '',
    })
    expect(splitLastWord('E poi la luna esploderà!')).toEqual({
      before: 'E poi la luna ',
      word: 'esploderà',
      after: '!',
    })
    expect(splitLastWord('testo con a capo\nfinisce qui').word).toBe('qui')
    expect(splitLastWord('...').word).toBe('')
  })

  test('conta le parole prima del segnaposto', () => {
    expect(wordsBeforeBlank('Never gonna give you ___')).toBe(4)
    expect(wordsBeforeBlank('Yeah, I wanna dance with ___')).toBe(5)
    expect(wordsBeforeBlank('Ciao ___ mondo')).toBe(1)
    expect(wordsBeforeBlank('Nessun segnaposto')).toBe(0)
  })
})

describe('punteggio', () => {
  const settings = { basePoints: 100, speedBonus: 50, streakBonus: 10 }

  test('risposta errata vale zero', () => {
    expect(calculateScore({ correct: false, remainingMs: 5000, guessMs: 5000, streak: 4, settings })).toEqual({
      base: 0,
      time: 0,
      streak: 0,
      total: 0,
    })
  })

  test('somma base, bonus velocità proporzionale e serie', () => {
    expect(calculateScore({ correct: true, remainingMs: 5000, guessMs: 5000, streak: 2, settings })).toEqual({
      base: 100,
      time: 50,
      streak: 20,
      total: 170,
    })
    expect(calculateScore({ correct: true, remainingMs: 2500, guessMs: 5000, streak: 0, settings })).toEqual({
      base: 100,
      time: 25,
      streak: 0,
      total: 125,
    })
  })

  test('limita il bonus velocità tra 0 e 1', () => {
    expect(calculateScore({ correct: true, remainingMs: 99999, guessMs: 5000, streak: 0, settings }).time).toBe(50)
    expect(calculateScore({ correct: true, remainingMs: -10, guessMs: 5000, streak: 0, settings }).time).toBe(0)
    expect(calculateScore({ correct: true, remainingMs: 1000, guessMs: 0, streak: 0, settings }).time).toBe(0)
  })
})

describe('YouTube', () => {
  test('estrae l’ID da link e ID nudi', () => {
    expect(extractYouTubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://youtu.be/dQw4w9WgXcQ?si=abc')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(extractYouTubeId('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(extractYouTubeId('troppo-corto')).toBeNull()
  })
})

describe('catalogo e validazione', () => {
  test('la configurazione predefinita è valida', () => {
    expect(validateConfig(DEFAULT_CONFIG)).toEqual([])
    expect(DEFAULT_CONFIG.songs).toHaveLength(83)
    expect(DEFAULT_CONFIG.themes).toHaveLength(8)
  })

  test('ogni brano ha risposta tra 3 e 10 caratteri e video unico', () => {
    const ids = new Set<string>()
    for (const song of DEFAULT_CONFIG.songs) {
      const length = answerLength(song.answer)
      expect(length).toBeGreaterThanOrEqual(3)
      expect(length).toBeLessThanOrEqual(10)
      expect(song.lyric.length).toBeGreaterThan(0)
      expect(song.lyric).not.toContain('___')
      expect(song.guessLyric).toContain('___')
      expect(wordsBeforeBlank(song.guessLyric)).toBeGreaterThanOrEqual(3)
      expect(song.start).toBeGreaterThanOrEqual(0)
      expect(song.previewUrl).toMatch(/^https:\/\//)
      expect(song.previewStart).toBeGreaterThanOrEqual(0)
      expect(song.previewStart).toBeLessThanOrEqual(20)
      expect(song.artwork).toMatch(/^https:\/\//)
      expect(ids.has(song.youtubeId)).toBe(false)
      ids.add(song.youtubeId)
    }
  })

  test('rifiuta brani non validi', () => {
    const base: Song = {
      id: 'test',
      themeId: 'hit-inglesi',
      title: 'Test',
      artist: 'Artista',
      youtubeId: 'abcdefghijk',
      start: 10,
      lyric: 'Ciao bella mia gente',
      guessLyric: 'Ciao bella mia ___ mondo',
      answer: 'ab',
      accepted: [],
      enabled: true,
    }
    const errors = validateSong(base, DEFAULT_CONFIG)
    expect(errors.some((error) => error.includes('tra 3 e 10'))).toBe(true)
    expect(validateSong({ ...base, answer: 'abc' }, DEFAULT_CONFIG)).toEqual([])
    expect(
      validateSong({ ...base, answer: 'abc', lyric: 'Ciao ___ mondo' }, DEFAULT_CONFIG).some((e) => e.includes('___')),
    ).toBe(true)
    expect(
      validateSong({ ...base, answer: 'abc', guessLyric: 'Ciao bella mia mondo' }, DEFAULT_CONFIG).some((e) =>
        e.includes('___'),
      ),
    ).toBe(true)
    expect(
      validateSong({ ...base, answer: 'abc', guessLyric: 'Ciao ___ mia gente' }, DEFAULT_CONFIG).some((e) =>
        e.includes('3 parole'),
      ),
    ).toBe(true)
    expect(
      validateSong({ ...base, answer: 'abc', guessLyric: 'Ciao bella ___ gente' }, DEFAULT_CONFIG).some((e) =>
        e.includes('3 parole'),
      ),
    ).toBe(true)
    expect(
      validateSong({ ...base, answer: 'abc', previewUrl: 'ftp://esempio.test/a.m4a' }, DEFAULT_CONFIG).some((e) =>
        e.includes('anteprima'),
      ),
    ).toBe(true)
    expect(
      validateSong(
        {
          ...base,
          answer: 'abc',
          previewUrl: 'https://audio.example/preview.m4a',
          previewStart: 12.5,
          artwork: 'https://image.example/cover.jpg',
        },
        DEFAULT_CONFIG,
      ),
    ).toEqual([])
    expect(
      validateSong({ ...base, answer: 'abc', youtubeId: DEFAULT_CONFIG.songs[0]!.youtubeId }, DEFAULT_CONFIG).some((e) =>
        e.includes('già usato'),
      ),
    ).toBe(true)
  })

  test('coerceConfig tollera dati sporchi', () => {
    const coerced = coerceConfig({
      settings: { listenSeconds: 999, guessSeconds: -4, answerMinChars: 8, answerMaxChars: 4 },
      colors: { bg: 'non-un-colore', primary: '#ABCDEF' },
      themes: [],
      songs: [],
    })
    expect(coerced.settings.listenSeconds).toBe(30)
    expect(coerced.settings.guessSeconds).toBe(2)
    expect(coerced.settings.answerMinChars).toBe(8)
    expect(coerced.settings.answerMaxChars).toBe(8)
    expect(coerced.colors.primary).toBe('#abcdef')
    expect(coerced.colors.bg).toBe(DEFAULT_COLORS.bg)
    expect(coerced.themes.length).toBeGreaterThan(0)
    expect(coerced.songs.length).toBeGreaterThan(0)
  })

  test('coerceConfig scarta i brani del vecchio formato e tiene i nuovi campi', () => {
    const legacy = {
      id: 'vecchio',
      themeId: 'hit-inglesi',
      title: 'Vecchio',
      artist: 'Artista',
      youtubeId: 'abcdefghijk',
      start: 10,
      lyric: 'Ciao ___ mondo',
      answer: 'mondo',
      accepted: [],
      enabled: true,
    }
    const dropped = coerceConfig({ version: 1, songs: [legacy] })
    expect(dropped.version).toBe(2)
    expect(dropped.songs).toEqual(DEFAULT_CONFIG.songs)

    const current = coerceConfig({
      version: 2,
      songs: [
        {
          ...legacy,
          id: 'nuovo',
          lyric: 'Ciao bella mia gente',
          guessLyric: 'Ciao bella mia ___ mondo',
          answer: 'gente',
          start: 12.346,
          previewUrl: 'https://audio.example/preview.m4a',
          previewStart: 3.456,
          artwork: 'https://image.example/cover.jpg',
        },
      ],
    })
    expect(current.version).toBe(2)
    expect(current.songs).toHaveLength(1)
    expect(current.songs[0]).toEqual({
      id: 'nuovo',
      themeId: 'hit-inglesi',
      title: 'Vecchio',
      artist: 'Artista',
      youtubeId: 'abcdefghijk',
      start: 12.35,
      lyric: 'Ciao bella mia gente',
      guessLyric: 'Ciao bella mia ___ mondo',
      answer: 'gente',
      accepted: [],
      enabled: true,
      previewUrl: 'https://audio.example/preview.m4a',
      previewStart: 3.46,
      artwork: 'https://image.example/cover.jpg',
    })
  })

  test('coerceSettings mantiene i limiti', () => {
    const settings = coerceSettings({ dailySongs: 99, quickRounds: 0, basePoints: -5, defaultVolume: 150 })
    expect(settings.dailySongs).toBe(20)
    expect(settings.quickRounds).toBe(1)
    expect(settings.basePoints).toBe(0)
    expect(settings.defaultVolume).toBe(100)
  })
})

describe('daily challenge', () => {
  test('è deterministica senza sale', () => {
    const a = generateDailyChallenge(DEFAULT_CONFIG, '2026-12-23')
    const b = generateDailyChallenge(DEFAULT_CONFIG, '2026-12-23')
    expect(a.songs.map((song) => song.id)).toEqual(b.songs.map((song) => song.id))
    expect(a.salt).toBe('quotidiana')
    expect(a.songs).toHaveLength(10)
  })

  test('è bilanciata tra i temi e senza duplicati', () => {
    const daily = generateDailyChallenge(DEFAULT_CONFIG, '2026-12-23')
    const counts = new Map<string, number>()
    for (const song of daily.songs) counts.set(song.themeId, (counts.get(song.themeId) ?? 0) + 1)
    // 10 brani su 8 temi: il round-robin distribuisce 2, 2, 1, 1, 1, 1, 1, 1.
    const perTheme = [...counts.values()].sort((a, b) => a - b)
    expect(perTheme).toEqual([1, 1, 1, 1, 1, 1, 2, 2])
    for (const theme of DEFAULT_CONFIG.themes) {
      const count = counts.get(theme.id) ?? 0
      expect(count).toBeGreaterThanOrEqual(1)
      expect(count).toBeLessThanOrEqual(2)
    }
    expect(new Set(daily.songs.map((song) => song.id)).size).toBe(daily.songs.length)
    for (const song of daily.songs) expect(song.themeName).toBeTruthy()
  })

  test('rispetta il numero di brani richiesto e i limiti del catalogo', () => {
    const config: SiteConfig = {
      ...DEFAULT_CONFIG,
      settings: { ...DEFAULT_CONFIG.settings, dailySongs: 4 },
    }
    const daily = generateDailyChallenge(config, '2026-12-23')
    expect(daily.songs).toHaveLength(4)
    const tiny: SiteConfig = {
      ...DEFAULT_CONFIG,
      themes: [{ ...DEFAULT_CONFIG.themes[0]!, enabled: true }],
      songs: DEFAULT_CONFIG.songs.filter((song) => song.themeId === 'hit-inglesi').slice(0, 2),
    }
    expect(generateDailyChallenge(tiny, '2026-12-23').songs).toHaveLength(2)
  })

  test('l’archivio vince sulla generazione automatica', () => {
    const archived: SiteConfig = {
      ...DEFAULT_CONFIG,
      dailyChallenges: {
        '2026-12-23': {
          date: '2026-12-23',
          createdAt: '2026-12-23T08:00:00.000Z',
          source: 'admin',
          salt: 'abc123',
          songs: [{ ...DEFAULT_CONFIG.songs[3]!, themeName: 'Hit Inglesi' }],
        },
      },
    }
    const daily = getDailyForDate(archived, '2026-12-23')
    expect(daily.source).toBe('admin')
    expect(daily.songs.map((song) => song.id)).toEqual([DEFAULT_CONFIG.songs[3]!.id])
  })

  test('la generazione admin con sale diverso cambia la composizione', () => {
    const a = generateDailyChallenge(DEFAULT_CONFIG, '2026-12-23', { salt: 'aaaa', source: 'admin' })
    const b = generateDailyChallenge(DEFAULT_CONFIG, '2026-12-23', { salt: 'bbbb', source: 'admin' })
    expect(a.songs.map((song) => song.id)).not.toEqual(b.songs.map((song) => song.id))
  })

  test('unisce le daily locali senza sovrascrivere quelle pubblicate', () => {
    const date = '2026-12-22'
    const local = generateDailyChallenge(DEFAULT_CONFIG, date, { salt: 'locale' })
    const merged = mergeDailyChallenges(DEFAULT_CONFIG, { [date]: local })
    expect(merged.dailyChallenges[date]?.salt).toBe('locale')
    expect(getActiveSongs(merged)).toHaveLength(83)
  })

  test('pickQuickSongs filtra per tema e rispetta il numero', () => {
    const songs = pickQuickSongs(DEFAULT_CONFIG, 'hit-italiane', 5)
    expect(songs).toHaveLength(5)
    expect(songs.every((song) => song.themeId === 'hit-italiane')).toBe(true)
    expect(pickQuickSongs(DEFAULT_CONFIG, 'inesistente', 5)).toHaveLength(0)
  })

  test('drawQuickSongs non ripete i brani finché la bustina non finisce', () => {
    const total = getActiveSongs(DEFAULT_CONFIG).length
    let bag: string[] = []
    const seen = new Set<string>()
    for (let i = 0; i < total; i++) {
      const draw = drawQuickSongs(DEFAULT_CONFIG, 'all', 1, bag)
      expect(draw.songs).toHaveLength(1)
      const song = draw.songs[0]!
      expect(seen.has(song.id)).toBe(false)
      seen.add(song.id)
      bag = draw.bag
    }
    expect(seen.size).toBe(total)
    expect(bag).toHaveLength(0)

    const next = drawQuickSongs(DEFAULT_CONFIG, 'all', 1, bag)
    expect(next.songs).toHaveLength(1)
    expect(next.bag).toHaveLength(total - 1)
  })

  test('drawQuickSongs ignora id non più validi e rispetta il tema', () => {
    const draw = drawQuickSongs(DEFAULT_CONFIG, 'hit-italiane', 5, [
      'brano-eliminato',
      'brano-eliminato',
    ])
    expect(draw.songs).toHaveLength(5)
    expect(draw.songs.every((song) => song.themeId === 'hit-italiane')).toBe(true)
    expect(new Set(draw.songs.map((song) => song.id)).size).toBe(5)
  })
})

describe('GitHub Contents API', () => {
  test('normalizza e verifica la connessione', () => {
    const normalized = normalizeConnection({
      owner: ' mario ',
      repo: ' repo ',
      branch: ' ',
      path: '/public/data/site.json/',
      token: ' tok ',
    })
    expect(normalized).toEqual({
      owner: 'mario',
      repo: 'repo',
      branch: 'main',
      path: 'public/data/site.json',
      token: 'tok',
    })
    expect(isConnectionComplete(normalized)).toBe(true)
    expect(isConnectionComplete({ ...normalized, token: '' })).toBe(false)
    expect(isConnectionComplete(null)).toBe(false)
  })

  test('testGitHubConnection legge repo e file', async () => {
    const config = { ...DEFAULT_CONFIG, updatedAt: '2026-12-23T09:00:00.000Z' }
    const calls: { url: string; method: string; auth?: string }[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({ url, method, auth: headers.Authorization })
      if (url.endsWith('/repos/mario-rossi/lyric-rush')) {
        return Response.json({ full_name: 'mario-rossi/lyric-rush', default_branch: 'main', private: false, permissions: { push: true } })
      }
      if (url.includes('/contents/public/data/site.json')) {
        return Response.json({
          type: 'file',
          sha: 'abc1234',
          html_url: 'https://github.com/mario-rossi/lyric-rush/blob/main/public/data/site.json',
          encoding: 'base64',
          content: toBase64(JSON.stringify(config)),
        })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch
    try {
      const result = await testGitHubConnection(connection)
      expect(result.repo.fullName).toBe('mario-rossi/lyric-rush')
      expect(result.repo.canPush).toBe(true)
      expect(result.fileExists).toBe(true)
      expect(result.sha).toBe('abc1234')
      expect(result.config?.settings.siteName).toBe('Lyric Rush')
      expect(calls.every((call) => call.auth === 'Bearer github_pat_test')).toBe(true)
      expect(calls.some((call) => call.url.includes('ref=main'))).toBe(true)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('saveConfigToGitHub crea un commit con sha esistente e contenuto UTF-8', async () => {
    const config = { ...DEFAULT_CONFIG, updatedAt: '2026-12-23T10:00:00.000Z' }
    const captured: { body: Record<string, unknown> | null } = { body: null }
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if ((init?.method ?? 'GET') === 'GET' && url.includes('/contents/')) {
        return Response.json({ type: 'file', sha: 'oldsha', encoding: 'base64', content: toBase64(JSON.stringify(config)) })
      }
      if (init?.method === 'PUT' && url.includes('/contents/')) {
        captured.body = JSON.parse(String(init.body)) as Record<string, unknown>
        return Response.json({
          content: { sha: 'newsha', html_url: 'https://github.com/file' },
          commit: { sha: 'commit1234567', html_url: 'https://github.com/commit' },
        })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch
    try {
      const result = await saveConfigToGitHub(connection, config)
      expect(result.sha).toBe('newsha')
      expect(result.commitSha).toBe('commit1234567')
      const body = captured.body
      expect(body?.sha).toBe('oldsha')
      expect(body?.branch).toBe('main')
      expect(String(body?.message)).toContain('Lyric Rush')
      const saved = JSON.parse(fromBase64(String(body?.content))) as SiteConfig
      expect(saved.updatedAt).toBe(config.updatedAt)
      expect(saved.songs).toHaveLength(DEFAULT_CONFIG.songs.length)
      expect(saved.settings.tagline).toBe(config.settings.tagline)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('loadConfigFromGitHub segnala file assente e configurazione non valida', async () => {
    const originalFetch = globalThis.fetch
    let mode: 'missing' | 'invalid' = 'missing'
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/repos/mario-rossi/lyric-rush')) {
        return Response.json({ full_name: 'mario-rossi/lyric-rush', default_branch: 'main' })
      }
      if (mode === 'missing') return new Response('missing', { status: 404 })
      return Response.json({
        type: 'file',
        sha: 'sha1',
        encoding: 'base64',
        content: toBase64(JSON.stringify({ ...DEFAULT_CONFIG, themes: [{ id: 'x', name: 'X' }], songs: [] })),
      })
    }) as typeof fetch
    try {
      const missing = await loadConfigFromGitHub(connection)
      expect(missing.exists).toBe(false)
      mode = 'invalid'
      await expect(loadConfigFromGitHub(connection)).rejects.toBeInstanceOf(GitHubError)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('mappa gli errori GitHub in messaggi italiani', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })) as unknown as typeof fetch
    try {
      await expect(testGitHubConnection(connection)).rejects.toThrow('Token GitHub non valido o scaduto.')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('playlist', () => {
  const plainLyrics = [
    'Cammino piano lungo la strada',
    'Guardo le luci della citta',
    '',
    'E camminiamo insieme verso il mare',
    'E il vento soffia forte sulla pelle',
    '',
    'Cammino piano lungo la strada',
    'Guardo le luci della citta',
    '',
    'E camminiamo insieme verso il mare',
    'E il vento soffia forte sulla pelle',
    '',
    'E camminiamo insieme verso il mare',
    'E il vento soffia forte sulla pelle',
  ].join('\n')
  const syncedLyrics = [
    '[00:05.00] Cammino piano lungo la strada',
    '[00:07.50] Guardo le luci della citta',
    '[00:25.00] E camminiamo insieme verso il mare',
    '[00:28.00] E il vento soffia forte sulla pelle',
    '[00:45.00] Cammino piano lungo la strada',
    '[00:47.50] Guardo le luci della citta',
    '[01:05.00] E camminiamo insieme verso il mare',
    '[01:08.00] E il vento soffia forte sulla pelle',
    '[01:25.00] E camminiamo insieme verso il mare',
    '[01:28.00] E il vento soffia forte sulla pelle',
  ].join('\n')

  test('normalizza titoli e artisti per il confronto', () => {
    expect(normalizeForMatch("L'Amour Toujours (Remastered)")).toBe('l amour toujours')
    expect(primaryArtist('Lady Gaga & Bruno Mars')).toBe('Lady Gaga')
    expect(primaryArtist('Dua Lipa feat. DaBaby')).toBe('Dua Lipa')
  })

  test('ricava artista e titolo dal titolo del video YouTube', () => {
    expect(parseVideoTitle('Radiohead - Creep (Official Video)', 'RadioheadVEVO')).toEqual({
      artist: 'Radiohead',
      title: 'Creep',
    })
    expect(parseVideoTitle('Estate (Lyrics)', 'Artista - Topic')).toEqual({
      artist: 'Artista',
      title: 'Estate',
    })
    expect(parseVideoTitle('Blink-182 - All The Small Things', '')).toEqual({
      artist: 'Blink-182',
      title: 'All The Small Things',
    })
  })

  test('converte le durate ISO di YouTube in secondi', () => {
    expect(parseYouTubeDuration('PT3M58S')).toBe(238)
    expect(parseYouTubeDuration('PT1H2M3S')).toBe(3723)
    expect(parseYouTubeDuration('PT45S')).toBe(45)
    expect(parseYouTubeDuration('P1DT2H')).toBe(93600)
    expect(parseYouTubeDuration('')).toBeUndefined()
  })

  test('legge i tempi LRC e sceglie il ritornello con i tempi parola per parola', () => {
    const lines = parseSyncedLyrics(syncedLyrics, 120)
    expect(lines.length).toBe(10)
    expect(lines[0]!.start).toBe(5)
    expect(lines[0]!.end).toBe(7.5)
    const round = pickTimedRound(lines, 10, { answerMinChars: 3, answerMaxChars: 10 }, plainLyrics)
    expect(round).not.toBeNull()
    expect(round!.lyric).toBe('E camminiamo insieme verso il mare')
    expect(round!.guessLyric).toBe('E il vento ___ forte sulla pelle')
    expect(wordsBeforeBlank(round!.guessLyric)).toBeGreaterThanOrEqual(3)
    expect(round!.answer).toBe('soffia')
    expect(round!.start).toBe(24.75)
    const words = tokenizeWords(round!.lyric)
    expect(round!.timings.length).toBe(words.length)
    expect(round!.timings[0]!).toBeCloseTo(0.25, 5)
    for (let index = 1; index < round!.timings.length; index++) {
      expect(round!.timings[index]!).toBeGreaterThan(round!.timings[index - 1]!)
    }
  })

  test('usa i tempi parola per parola del lyricsfile YAML', () => {
    const yaml = [
      "version: '1.0'",
      'lines:',
      '- text: Prima riga di prova',
      '  start_ms: 10000',
      '  end_ms: 12000',
      '  words:',
      "  - text: 'Prima '",
      '    start_ms: 10000',
      "  - text: 'riga '",
      '    start_ms: 10600',
      "  - text: 'di '",
      '    start_ms: 11000',
      '  - text: prova',
      '    start_ms: 11400',
      '- text: Seconda riga importante',
      '  start_ms: 13000',
      '  end_ms: 15000',
      '  words: []',
    ].join('\n')
    const lines = parseWordSync(yaml, 60)
    expect(lines.length).toBe(2)
    expect(lines[0]!.start).toBe(10)
    expect(lines[0]!.end).toBe(12)
    expect(lines[0]!.wordTimes).toEqual([10, 10.6, 11, 11.4])
    expect(lines[1]!.wordTimes!.length).toBe(3)
    expect(lines[1]!.wordTimes![0]!).toBeCloseTo(13, 5)
    expect(lines[1]!.wordTimes![2]!).toBeCloseTo(13 + 4 / 3, 5)
  })

  test('costruisce il brano da playlist dal video YouTube e dal testo con i tempi', () => {
    const base = {
      video: { id: 'dQw4w9WgXcQ', title: 'Estate', artist: 'Artista', durationSec: 120 },
      lyrics: { syncedLyrics, plainLyrics },
      playlistId: 'pl1',
      playlistName: 'Playlist test',
      settings: { answerMinChars: 3, answerMaxChars: 10 },
      listenSeconds: 10,
    }
    const song = buildPlaylistSong(base)
    expect(song).not.toBeNull()
    expect(song!.themeId).toBe('playlist:pl1')
    expect(song!.themeName).toBe('Playlist test')
    expect(song!.youtubeId).toBe('dQw4w9WgXcQ')
    expect(song!.previewUrl).toBeUndefined()
    expect(song!.previewStart).toBe(0)
    expect(song!.start).toBe(24.75)
    expect(song!.artwork).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
    expect(song!.lyricTimings).toBeDefined()
    expect(song!.lyricTimings!.length).toBe(tokenizeWords(song!.lyric).length)
    expect(song!.lyricTimings![0]!).toBeCloseTo(0.25, 5)
    expect(song!.lyric).toBe('E camminiamo insieme verso il mare')
    expect(song!.guessLyric).toBe('E il vento ___ forte sulla pelle')
    expect(song!.answer).toBe('soffia')
    expect(buildPlaylistSong({ ...base, video: { ...base.video, id: 'corto' } })).toBeNull()
    expect(buildPlaylistSong({ ...base, lyrics: {} })).toBeNull()
    // Senza testo con i tempi il brano non è giocabile.
    expect(buildPlaylistSong({ ...base, lyrics: { plainLyrics } })).toBeNull()
    // Il lyricsfile con tempi parola per parola ha la precedenza sull'LRC.
    const lyricsfile = [
      "version: '1.0'",
      'lines:',
      '- text: E camminiamo insieme verso il mare',
      '  start_ms: 25000',
      '  end_ms: 27800',
      '  words:',
      "  - text: 'E '",
      '    start_ms: 25000',
      "  - text: 'camminiamo '",
      '    start_ms: 25400',
      "  - text: 'insieme '",
      '    start_ms: 26000',
      "  - text: 'verso '",
      '    start_ms: 26600',
      "  - text: 'il '",
      '    start_ms: 26800',
      '  - text: mare',
      '    start_ms: 27100',
      '- text: E il vento soffia forte sulla pelle',
      '  start_ms: 36000',
      '  end_ms: 39000',
    ].join('\n')
    const withWords = buildPlaylistSong({
      ...base,
      lyrics: { syncedLyrics, plainLyrics, lyricsfile, hasWordSync: true },
    })
    expect(withWords).not.toBeNull()
    expect(withWords!.start).toBe(24.75)
    expect(withWords!.lyric).toBe('E camminiamo insieme verso il mare')
    expect(withWords!.lyricTimings!.slice(0, 6)).toEqual([0.25, 0.65, 1.25, 1.85, 2.05, 2.35])
    expect(withWords!.guessLyric).toBe('E il vento ___ forte sulla pelle')
    expect(withWords!.answer).toBe('soffia')
  })

  test('la chiave YouTube nella configurazione viene ripulita e validata', () => {
    const key = ` AIza${'A'.repeat(35)} `
    const cfg = coerceConfig({ ...DEFAULT_CONFIG, youtubeApiKey: key })
    expect(cfg.youtubeApiKey).toBe(key.trim())
    expect(validateConfig(cfg)).toEqual([])
    const bad = coerceConfig({ ...DEFAULT_CONFIG, youtubeApiKey: 'AQ.test' })
    expect(validateConfig(bad).some((error) => error.includes('AIza'))).toBe(true)
  })

  test('ricava artista e titolo anche con i due punti o feat. nel titolo', () => {
    expect(parseVideoTitle('Metallica: Nothing Else Matters (Official Music Video)', 'Metallica')).toEqual({
      artist: 'Metallica',
      title: 'Nothing Else Matters',
    })
    expect(parseVideoTitle('Artista - Canzone feat. Tizio', 'ArtistaVEVO')).toEqual({
      artist: 'Artista',
      title: 'Canzone',
    })
    expect(parseVideoTitle('Artista – Canzone (Official Video)', 'ArtistaVEVO')).toEqual({
      artist: 'Artista',
      title: 'Canzone',
    })
    expect(parseVideoTitle('Lisa Loeb "Stay (I Missed You)" Music Video', 'Lisa Loeb Official')).toEqual({
      artist: 'Lisa Loeb',
      title: 'Stay',
    })
    expect(parseVideoTitle('Push', 'Matchbox Twenty - Topic')).toEqual({
      artist: 'Matchbox Twenty',
      title: 'Push',
    })
  })

  test('sceglie il blocco sentito dentro i secondi di ascolto e la riga non ancora cantata', () => {
    const plain = [
      'Never gonna let you down',
      'Never gonna run around and desert you',
      'Never gonna make you cry',
      'Never gonna say goodbye',
      'Never gonna tell a lie and hurt you',
    ].join('\n')
    const yaml = [
      "version: '1.0'",
      'lines:',
      '- text: Never gonna let you down',
      '  start_ms: 10000',
      '  end_ms: 12000',
      '  words:',
      "  - text: 'Never '",
      '    start_ms: 10000',
      "  - text: 'gonna '",
      '    start_ms: 10400',
      "  - text: 'let '",
      '    start_ms: 10800',
      "  - text: 'you '",
      '    start_ms: 11000',
      '  - text: down',
      '    start_ms: 11200',
      '- text: Never gonna run around and desert you',
      '  start_ms: 12000',
      '  end_ms: 16000',
      '  words:',
      "  - text: 'Never '",
      '    start_ms: 12000',
      "  - text: 'gonna '",
      '    start_ms: 12400',
      "  - text: 'run '",
      '    start_ms: 12800',
      "  - text: 'around '",
      '    start_ms: 13200',
      "  - text: 'and '",
      '    start_ms: 13600',
      "  - text: 'desert '",
      '    start_ms: 14000',
      '  - text: you',
      '    start_ms: 14400',
      '- text: Never gonna make you cry',
      '  start_ms: 16000',
      '  end_ms: 18500',
      '- text: Never gonna say goodbye',
      '  start_ms: 21000',
      '  end_ms: 23500',
    ].join('\n')
    const lines = parseWordSync(yaml, 60)
    expect(lines.length).toBe(4)
    const settings = { answerMinChars: 3, answerMaxChars: 10 }
    const round = pickTimedRound(lines, 10, settings, plain)
    expect(round).not.toBeNull()
    expect(round!.start).toBe(9.75)
    expect(round!.lyric).toBe(
      'Never gonna let you down\nNever gonna run around and desert you\nNever gonna make you cry',
    )
    expect(round!.guessLyric).toBe('Never gonna say ___')
    expect(round!.answer).toBe('goodbye')
    expect(round!.timings.length).toBe(tokenizeWords(round!.lyric).length)
    expect(round!.timings[0]!).toBeCloseTo(0.25, 5)
    expect(round!.timings[1]!).toBeCloseTo(0.65, 5)
    expect(round!.timings[5]!).toBeCloseTo(2.25, 5)
    // La riga da indovinare parte a 21s, dopo i 10s di ascolto: non si sente.
    expect(round!.timings[round!.timings.length - 1]!).toBeLessThan(10)
  })
})
