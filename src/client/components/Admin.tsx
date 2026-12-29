import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentType,
  type FormEvent,
} from 'react'
import {
  COLOR_FIELDS,
  COLOR_PRESETS,
  DEFAULT_COLORS,
} from '../../shared/defaults'
import {
  cloneConfig,
  coerceConfig,
  mergeDailyChallenges,
  validateConfig,
} from '../../shared/game'
import {
  isConnectionComplete,
  loadConfigFromGitHub,
  normalizeConnection,
  saveConfigToGitHub,
  testGitHubConnection,
} from '../../shared/github'
import type {
  ColorTokens,
  GitHubConnection,
  SiteConfig,
  Theme,
} from '../../shared/types'
import {
  looksLikeGoogleApiKey,
  sanitizeYouTubeKey,
  verifyYouTubeKey,
} from '../playlist'
import { readAdminSession, writeAdminSession } from '../storage'
import { applyTheme } from '../theme'
import {
  IconArrowLeft,
  IconCalendar,
  IconCheck,
  IconDownload,
  IconExternal,
  IconEye,
  IconEyeOff,
  IconGithub,
  IconGrid,
  IconListMusic,
  IconLock,
  IconLogout,
  IconPalette,
  IconPlus,
  IconRefresh,
  IconSave,
  IconSettings,
  IconTrash,
  IconUpload,
  LogoMark,
} from '../ui'
import { DailyTab, SongsTab, type EditDraft } from './AdminSongs'

type TabId = 'generali' | 'temi' | 'brani' | 'daily' | 'colori' | 'github'

const TABS: { id: TabId; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'generali', label: 'Generali', icon: IconSettings },
  { id: 'temi', label: 'Temi', icon: IconGrid },
  { id: 'brani', label: 'Brani', icon: IconListMusic },
  { id: 'daily', label: 'Daily', icon: IconCalendar },
  { id: 'colori', label: 'Colori', icon: IconPalette },
  { id: 'github', label: 'GitHub & Token', icon: IconGithub },
]

type BannerState =
  | { kind: 'idle' }
  | { kind: 'saving'; title: string }
  | { kind: 'ok' | 'warn' | 'error'; title: string; lines?: string[]; link?: { href: string; label: string } }

const EMPTY_CONNECTION: GitHubConnection = {
  owner: '',
  repo: '',
  branch: 'main',
  path: 'public/data/site.json',
  token: '',
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'Si è verificato un errore imprevisto.'
}

function makeThemeId(existing: string[]): string {
  let id = ''
  do {
    id = `tema-${Math.random().toString(36).slice(2, 8)}`
  } while (existing.includes(id))
  return id
}

export function AdminPanel({
  config,
  connection,
  todayKey,
  onConfigChange,
  onConnectionChange,
  onExit,
}: {
  config: SiteConfig
  connection: GitHubConnection | null
  todayKey: string
  onConfigChange: (config: SiteConfig) => void
  onConnectionChange: (connection: GitHubConnection | null) => void
  onExit: () => void
}) {
  const [authed, setAuthed] = useState<boolean>(() => readAdminSession())
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState('')

  const [tab, setTab] = useState<TabId>('generali')
  const [draft, setDraft] = useState<SiteConfig>(() => cloneConfig(config))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [banner, setBanner] = useState<BannerState>({ kind: 'idle' })
  const baseColorsRef = useRef(config.colors)
  baseColorsRef.current = config.colors

  useEffect(() => {
    if (authed && !dirty) setDraft(cloneConfig(config))
  }, [authed, config, dirty])

  useEffect(() => {
    if (!authed) return
    applyTheme(draft.colors)
    return () => applyTheme(baseColorsRef.current)
  }, [authed, draft.colors])

  const editDraft = useCallback<EditDraft>((mutator) => {
    setDraft((previous) => {
      const next = cloneConfig(previous)
      mutator(next)
      return next
    })
    setDirty(true)
    setBanner((previous) =>
      previous.kind === 'ok' || previous.kind === 'warn' ? { kind: 'idle' } : previous,
    )
  }, [])

  function handleLogin(event: FormEvent) {
    event.preventDefault()
    if (username.trim() === 'admin' && password === 'admin') {
      writeAdminSession(true)
      setAuthed(true)
      setDraft(cloneConfig(config))
      setDirty(false)
      setLoginError('')
      setPassword('')
      setTab('generali')
      setBanner({ kind: 'idle' })
    } else {
      setLoginError('Credenziali non valide. Usa admin / admin.')
    }
  }

  function tryExit() {
    if (dirty && !window.confirm('Hai modifiche non salvate. Uscire senza salvare?')) return
    onExit()
  }

  function handleLogout() {
    if (dirty && !window.confirm('Hai modifiche non salvate. Uscire senza salvare?')) return
    writeAdminSession(false)
    setAuthed(false)
    setDirty(false)
    setPassword('')
    onExit()
  }

  function cancelDraft() {
    if (!dirty || window.confirm('Annullare tutte le modifiche non salvate?')) {
      setDraft(cloneConfig(config))
      setDirty(false)
      setBanner({ kind: 'idle' })
    }
  }

  async function handleSave() {
    if (saving) return
    const candidate: SiteConfig = { ...cloneConfig(draft), updatedAt: new Date().toISOString() }
    const errors = validateConfig(candidate)
    if (errors.length > 0) {
      setBanner({
        kind: 'error',
        title: 'Controlla questi punti prima di salvare',
        lines: errors.slice(0, 10),
      })
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    const normalized = coerceConfig(candidate)
    setSaving(true)
    setBanner({ kind: 'saving', title: 'Salvataggio in corso...' })
    try {
      if (isConnectionComplete(connection)) {
        const saved = await saveConfigToGitHub(connection, normalized)
        setDraft(cloneConfig(normalized))
        setDirty(false)
        onConfigChange(normalized)
        setBanner({
          kind: 'ok',
          title: 'Salvato su GitHub',
          lines: [
            `Commit ${saved.commitSha ? saved.commitSha.slice(0, 7) : 'creato'} su ${connection.owner}/${connection.repo} (branch ${connection.branch}). GitHub Pages ripubblicherà il sito dopo il deploy automatico.`,
          ],
          link: saved.commitUrl ? { href: saved.commitUrl, label: 'Apri il commit su GitHub' } : undefined,
        })
      } else {
        setDraft(cloneConfig(normalized))
        setDirty(false)
        onConfigChange(normalized)
        setBanner({
          kind: 'warn',
          title: 'Salvato solo in questo browser',
          lines: [
            'La configurazione non è ancora nel repository. Apri "GitHub & Token", inserisci il token e salva per pubblicare le modifiche a tutti.',
          ],
        })
      }
    } catch (error) {
      setBanner({ kind: 'error', title: 'Salvataggio non riuscito', lines: [errorText(error)] })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setSaving(false)
    }
  }

  function handleRemoteLoaded(remote: SiteConfig) {
    const merged = mergeDailyChallenges(remote, draft.dailyChallenges)
    onConfigChange(merged)
    setDraft(cloneConfig(merged))
    setDirty(false)
    setBanner({
      kind: 'ok',
      title: 'Configurazione caricata da GitHub',
      lines: ['Il sito e il pannello usano ora i dati del repository.'],
    })
  }

  function handleImported(imported: SiteConfig) {
    setDraft(cloneConfig(imported))
    setDirty(true)
    setBanner({
      kind: 'warn',
      title: 'File importato nel pannello',
      lines: ['Controlla i dati e premi "Salva modifiche" per applicarlo al sito.'],
    })
  }

  if (!authed) {
    return (
      <main className="admin-login-shell">
        <div className="admin-login-card">
          <button type="button" className="btn btn-ghost btn-small admin-login-back" onClick={onExit}>
            <IconArrowLeft size={16} /> Torna al sito
          </button>
          <span className="login-lock" aria-hidden="true">
            <IconLock size={28} />
          </span>
          <span className="eyebrow">Area riservata</span>
          <h1>Pannello Admin</h1>
          <p className="login-lead">
            Entra per modificare brani, temi, daily, colori e salvare la configurazione sul tuo
            repository GitHub con un token.
          </p>
          <form className="login-form" onSubmit={handleLogin}>
            <label className="field">
              <span>Nome utente</span>
              <input
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                autoFocus
                placeholder="admin"
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="admin"
              />
            </label>
            {loginError && (
              <p className="admin-alert admin-alert--error" role="alert">
                {loginError}
              </p>
            )}
            <button type="submit" className="btn btn-primary btn-block btn-large">
              Entra nel pannello
            </button>
          </form>
          <p className="login-hint">
            <IconLock size={14} /> Account iniziale: <code>admin</code> / <code>admin</code>
          </p>
          <p className="login-note">
            Sito statico: l'accesso è un controllo locale al browser. La protezione dei dati
            pubblicati è affidata al token GitHub, che non lascia mai questo dispositivo.
          </p>
        </div>
      </main>
    )
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="admin-topbar-inner">
          <div className="admin-brand">
            <LogoMark small />
            <div>
              <strong>Pannello Admin</strong>
              <span>{draft.settings.siteName}</span>
            </div>
            <span className="admin-badge">admin</span>
          </div>
          <div className="admin-actions">
            {dirty && <span className="dirty-dot">Modifiche non salvate</span>}
            {dirty && (
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={cancelDraft}
                disabled={saving}
              >
                Annulla
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              <IconSave size={17} /> {saving ? 'Salvo...' : 'Salva modifiche'}
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={tryExit}>
              Vedi sito
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={handleLogout}>
              <IconLogout size={16} /> Esci
            </button>
          </div>
        </div>
      </header>

      <div className="admin-layout">
        <nav className="admin-tabs" aria-label="Sezioni del pannello admin">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`admin-tab${tab === id ? ' is-active' : ''}`}
              onClick={() => setTab(id)}
              aria-current={tab === id ? 'page' : undefined}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>

        <main className="admin-main">
          {banner.kind !== 'idle' && (
            <div
              className={`admin-banner admin-banner--${banner.kind}`}
              role={banner.kind === 'error' ? 'alert' : 'status'}
            >
              <div>
                <strong>{banner.title}</strong>
                {banner.kind !== 'saving' && banner.lines && banner.lines.length > 0 && (
                  banner.lines.length === 1 ? (
                    <p>{banner.lines[0]}</p>
                  ) : (
                    <ul>
                      {banner.lines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )
                )}
                {banner.kind !== 'saving' && banner.link && (
                  <a href={banner.link.href} target="_blank" rel="noreferrer" className="text-link">
                    {banner.link.label} <IconExternal size={14} />
                  </a>
                )}
              </div>
              {dirty && banner.kind !== 'saving' && (
                <button type="button" className="btn btn-ghost btn-small" onClick={cancelDraft}>
                  Annulla modifiche
                </button>
              )}
            </div>
          )}

          {tab === 'generali' && <GeneralTab draft={draft} onEdit={editDraft} />}
          {tab === 'temi' && <ThemesTab draft={draft} />}
          {tab === 'brani' && <SongsTab draft={draft} />}
          {tab === 'daily' && <DailyTab draft={draft} onEdit={editDraft} todayKey={todayKey} />}
          {tab === 'colori' && <ColorsTab draft={draft} onEdit={editDraft} />}
          {tab === 'github' && (
            <GitHubTab
              connection={connection}
              draft={draft}
              dirty={dirty}
              onConnectionChange={onConnectionChange}
              onLoaded={handleRemoteLoaded}
              onImported={handleImported}
            />
          )}
        </main>
      </div>
    </div>
  )
}

function GeneralTab({ draft, onEdit }: { draft: SiteConfig; onEdit: EditDraft }) {
  const s = draft.settings
  const youtubeKey = draft.youtubeApiKey ?? ''
  const [keyCheck, setKeyCheck] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [checkingKey, setCheckingKey] = useState(false)

  async function handleCheckKey() {
    if (checkingKey) return
    const key = sanitizeYouTubeKey(youtubeKey)
    setKeyCheck(null)
    if (!key) {
      setKeyCheck({ kind: 'error', text: 'Inserisci la chiave API YouTube.' })
      return
    }
    if (key.startsWith('AQ.')) {
      setKeyCheck({
        kind: 'error',
        text: 'Questa è una chiave di Google AI Studio (AQ.). Usa una chiave di Google Cloud (AIza...).',
      })
      return
    }
    if (!looksLikeGoogleApiKey(key)) {
      setKeyCheck({ kind: 'error', text: 'La chiave deve iniziare con AIza... e avere almeno 34 caratteri.' })
      return
    }
    setCheckingKey(true)
    try {
      await verifyYouTubeKey(key)
      setKeyCheck({ kind: 'ok', text: 'Chiave valida: YouTube Data API v3 risponde.' })
    } catch (error) {
      setKeyCheck({ kind: 'error', text: errorText(error) })
    } finally {
      setCheckingKey(false)
    }
  }

  function setText(key: 'siteName' | 'tagline' | 'playlistLoadingText', value: string) {
    onEdit((next) => {
      next.settings[key] = value
    })
  }

  function setNumber(
    key:
      | 'listenSeconds'
      | 'guessSeconds'
      | 'quickRounds'
      | 'dailySongs'
      | 'answerMinChars'
      | 'answerMaxChars'
      | 'basePoints'
      | 'speedBonus'
      | 'streakBonus'
      | 'defaultVolume',
    raw: string,
  ) {
    const value = raw === '' ? 0 : Number(raw)
    onEdit((next) => {
      next.settings[key] = value
    })
  }

  const num = (
    key:
      | 'listenSeconds'
      | 'guessSeconds'
      | 'quickRounds'
      | 'dailySongs'
      | 'answerMinChars'
      | 'answerMaxChars'
      | 'basePoints'
      | 'speedBonus'
      | 'streakBonus'
      | 'defaultVolume',
    label: string,
    hint: string,
    min: number,
    max: number,
    suffix: string,
  ) => (
    <label className="field">
      <span>
        {label} <em className="field-unit">{suffix}</em>
      </span>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={s[key]}
        onChange={(event) => setNumber(key, event.target.value)}
      />
      <small>{hint}</small>
    </label>
  )

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Impostazioni generali</h2>
          <p>Testi, tempi di gioco, punteggi e comportamento delle sfide. Ogni valore è dinamico.</p>
        </div>
      </div>

      <section className="admin-card">
        <h3>Identità del sito</h3>
        <div className="field-grid field-grid--1">
          <label className="field">
            <span>Nome del sito</span>
            <input
              type="text"
              value={s.siteName}
              maxLength={40}
              onChange={(event) => setText('siteName', event.target.value)}
            />
            <small>Compare nell'header, nel footer e nel titolo della scheda.</small>
          </label>
          <label className="field">
            <span>Tagline</span>
            <input
              type="text"
              value={s.tagline}
              maxLength={160}
              onChange={(event) => setText('tagline', event.target.value)}
            />
            <small>Frase mostrata nella hero e nel footer.</small>
          </label>
          <label className="field">
            <span>Testo caricamento playlist</span>
            <input
              type="text"
              value={s.playlistLoadingText}
              maxLength={120}
              onChange={(event) => setText('playlistLoadingText', event.target.value)}
            />
            <small>Frase mostrata con l'animazione del caffè mentre si prepara una playlist.</small>
          </label>
        </div>
      </section>

      <section className="admin-card">
        <h3>Tempi e durata</h3>
        <div className="field-grid field-grid--3">
          {num('listenSeconds', 'Secondi di ascolto', "Durata dell'ascolto prima della fase di pensiero. Predefinito: 10.", 3, 30, 'secondi')}
          {num('guessSeconds', 'Secondi per indovinare', 'Secondi per pensare alla strofa: alla fine il testo si svela e scegli Giusta o Sbagliata. Predefinito: 10.', 2, 20, 'secondi')}
          {num('quickRounds', 'Round sfida veloce', 'Canzoni in una partita veloce.', 1, 20, 'brani')}
          {num('dailySongs', 'Canzoni della daily', 'Numero di brani nella sfida giornaliera. Predefinito: 10.', 1, 20, 'brani')}
          {num('answerMinChars', 'Minimo caratteri risposta', 'Minimo 3, massimo 10.', 3, 10, 'caratteri')}
          {num('answerMaxChars', 'Massimo caratteri risposta', 'Minimo 3, massimo 10. Valida le risposte del catalogo.', 3, 10, 'caratteri')}
          {num('defaultVolume', 'Volume predefinito', 'Volume del player per chi non ha ancora salvato una preferenza.', 0, 100, '%')}
        </div>
      </section>

      <section className="admin-card">
        <h3>Chiave YouTube</h3>
        <div className="field-grid field-grid--1">
          <label className="field">
            <span>Chiave API YouTube Data v3</span>
            <input
              type="text"
              value={youtubeKey}
              maxLength={200}
              placeholder="AIza..."
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                const value = sanitizeYouTubeKey(event.target.value)
                onEdit((next) => {
                  if (value) next.youtubeApiKey = value
                  else delete next.youtubeApiKey
                })
                setKeyCheck(null)
              }}
            />
            <small>
              Serve alla sezione Playlist per cercare e leggere le playlist su YouTube. Inizia con
              AIza... e si salva nella configurazione del sito (site.json): limitala a YouTube Data
              API v3 e ai siti web consentiti in Google Cloud.
            </small>
          </label>
        </div>
        <div className="admin-card-actions">
          <button
            type="button"
            className="btn btn-outline btn-small"
            onClick={() => void handleCheckKey()}
            disabled={checkingKey}
          >
            {checkingKey ? 'Verifico...' : 'Verifica chiave'}
          </button>
          {keyCheck && (
            <span
              className={`admin-alert admin-alert--${keyCheck.kind === 'ok' ? 'ok' : 'error'}`}
              role={keyCheck.kind === 'error' ? 'alert' : 'status'}
            >
              {keyCheck.text}
            </span>
          )}
        </div>
      </section>

      <section className="admin-card">
        <h3>Punteggio</h3>
        <div className="field-grid field-grid--3">
          {num('basePoints', 'Punti base', 'Punti per ogni risposta esatta.', 0, 1000, 'pt')}
          {num('speedBonus', 'Bonus velocità (non usato)', 'Il testo si svela dopo i secondi di pensiero: il bonus velocità non si applica.', 0, 1000, 'pt')}
          {num('streakBonus', 'Bonus serie', 'Punti extra per ogni risposta esatta consecutiva già in serie.', 0, 100, 'pt')}
        </div>
        <p className="admin-formula">
          Punteggio per una risposta esatta: <strong>{s.basePoints + s.streakBonus * 9}</strong>{' '}
          pt (con serie di 9 risposte precedenti). Risposta sbagliata: 0 pt.
        </p>
      </section>
    </div>
  )
}

function ThemesTab({ draft }: { draft: SiteConfig }) {
  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Temi di gioco</h2>
          <p>
            I temi organizzano i brani e compaiono in home. Sono in sola lettura: cambiano solo
            con una nuova versione del sito.
          </p>
        </div>
      </div>

      <div className="theme-edit-list">
        {draft.themes.map((theme) => {
          const songCount = draft.songs.filter((song) => song.themeId === theme.id).length
          return (
            <div key={theme.id} className={`theme-edit-row theme-view-row${theme.enabled ? '' : ' is-off'}`}>
              <span className="theme-view-emoji" aria-hidden="true">
                {theme.emoji}
              </span>
              <div className="theme-view-main">
                <strong>{theme.name}</strong>
                <span>{theme.tagline}</span>
              </div>
              <div className="theme-edit-meta">
                <span className="meta-chip">{songCount} brani</span>
                <span className="meta-chip meta-chip--muted">{theme.enabled ? 'Attivo' : 'Spento'}</span>
              </div>
            </div>
          )
        })}
      </div>
      <p className="admin-footnote">
        ID tema: {draft.themes.map((theme) => theme.id).join(' · ')}. I temi disattivati non
        compaiono in home e non entrano nelle selezioni casuali o daily.
      </p>
    </div>
  )
}

function ColorRow({
  field,
  value,
  onChange,
}: {
  field: (typeof COLOR_FIELDS)[number]
  value: string
  onChange: (value: string) => void
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])

  return (
    <div className="color-row">
      <div className="color-row-info">
        <strong>{field.label}</strong>
        <span>{field.hint}</span>
        <code>var(--{field.key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)})</code>
      </div>
      <div className="color-row-inputs">
        <input
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-label={`Scegli il colore per ${field.label}`}
          className="color-swatch-input"
        />
        <input
          type="text"
          value={text}
          maxLength={7}
          spellCheck={false}
          onChange={(event) => {
            const next = event.target.value
            setText(next)
            if (/^#[0-9a-fA-F]{6}$/.test(next)) onChange(next.toLowerCase())
          }}
          onBlur={() => {
            if (!/^#[0-9a-fA-F]{6}$/.test(text)) setText(value)
          }}
          aria-label={`Codice esadecimale per ${field.label}`}
          className="color-hex-input"
        />
      </div>
    </div>
  )
}

function ColorsTab({ draft, onEdit }: { draft: SiteConfig; onEdit: EditDraft }) {
  function setColor(key: keyof ColorTokens, value: string) {
    onEdit((next) => {
      next.colors[key] = value
    })
  }

  function applyPreset(colors: ColorTokens) {
    onEdit((next) => {
      next.colors = { ...colors }
    })
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>Colori del sito</h2>
          <p>
            Tutti i colori dell'interfaccia derivano da questi {COLOR_FIELDS.length} token.
            Modificali qui: l'anteprima e il pannello si aggiornano in tempo reale.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => applyPreset(DEFAULT_COLORS)}
        >
          <IconRefresh size={16} /> Ripristina predefiniti
        </button>
      </div>

      <section className="admin-card">
        <h3>Palette pronte</h3>
        <div className="preset-row">
          {COLOR_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="preset-btn"
              onClick={() => applyPreset(preset.colors)}
            >
              <span className="preset-swatches" aria-hidden="true">
                <i style={{ background: preset.colors.bg }} />
                <i style={{ background: preset.colors.surface }} />
                <i style={{ background: preset.colors.primary }} />
                <i style={{ background: preset.colors.secondary }} />
                <i style={{ background: preset.colors.accent }} />
              </span>
              {preset.name}
            </button>
          ))}
        </div>
      </section>

      <div className="colors-layout">
        <section className="admin-card color-list" aria-label="Elenco colori modificabili">
          {COLOR_FIELDS.map((field) => (
            <ColorRow
              key={field.key}
              field={field}
              value={draft.colors[field.key]}
              onChange={(value) => setColor(field.key, value)}
            />
          ))}
        </section>

        <aside className="admin-card color-preview-card" aria-label="Anteprima colori">
          <h3>Anteprima dal vivo</h3>
          <div className="preview-video">
            <span className="preview-chip">Brano misterioso</span>
            <strong>Ascolta 10 secondi</strong>
            <div className="preview-eq" aria-hidden="true">
              {Array.from({ length: 11 }).map((_, index) => (
                <span key={index} />
              ))}
            </div>
          </div>
          <span className="preview-kicker">Tocca a te</span>
          <p className="preview-lyric preview-lyric--heard">
            E adesso balla questa notte con <span className="preview-last">me</span>
          </p>
          <p className="preview-lyric">
            <span className="preview-blank">_ ______ _____ ______ _____</span>
          </p>
          <div className="preview-actions">
            <button type="button" className="btn btn-primary btn-small" tabIndex={-1}>
              Giusta
            </button>
            <span className="preview-pill preview-pill--ok">
              <IconCheck size={13} /> Esatto
            </span>
            <span className="preview-pill preview-pill--no">Errore</span>
            <span className="preview-pill preview-pill--warn">Daily</span>
          </div>
          <div className="preview-card">
            <strong>Scheda di esempio</strong>
            <span>Testo secondario, bordi e superfici usano gli stessi token.</span>
            <div className="preview-progress">
              <span />
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

function GitHubTab({
  connection,
  draft,
  dirty,
  onConnectionChange,
  onLoaded,
  onImported,
}: {
  connection: GitHubConnection | null
  draft: SiteConfig
  dirty: boolean
  onConnectionChange: (connection: GitHubConnection | null) => void
  onLoaded: (config: SiteConfig) => void
  onImported: (config: SiteConfig) => void
}) {
  const [form, setForm] = useState<GitHubConnection>(() =>
    connection ? { ...connection } : { ...EMPTY_CONNECTION },
  )
  const [showToken, setShowToken] = useState(false)
  const [busy, setBusy] = useState<'test' | 'load' | null>(null)
  const [result, setResult] = useState<BannerState>({ kind: 'idle' })
  const fileInputRef = useRef<HTMLInputElement>(null)

  const savedConnectionReady = isConnectionComplete(connection)

  async function saveAndTest() {
    const normalized = normalizeConnection(form)
    if (!normalized.owner || !normalized.repo || !normalized.token) {
      setResult({
        kind: 'error',
        title: 'Dati mancanti',
        lines: ['Compila owner, repository e token GitHub.'],
      })
      return
    }
    if (/[\s/]/.test(normalized.owner) || /[\s/]/.test(normalized.repo)) {
      setResult({
        kind: 'error',
        title: 'Dati non validi',
        lines: ['Owner e repository non possono contenere spazi o barre.'],
      })
      return
    }
    setForm(normalized)
    onConnectionChange(normalized)
    setBusy('test')
    setResult({ kind: 'saving', title: 'Verifico la connessione a GitHub...' })
    try {
      const tested = await testGitHubConnection(normalized)
      const lines = [
        `Repository: ${tested.repo.fullName} (${tested.repo.private ? 'privato' : 'pubblico'}).`,
        `Branch: ${normalized.branch} · File: ${
          tested.fileExists
            ? `presente (${tested.sha?.slice(0, 7) ?? 'sha sconosciuto'})`
            : 'non ancora creato, verrà creato al primo salvataggio'
        }.`,
      ]
      if (!tested.repo.canPush)
        lines.push('Attenzione: il token non risulta avere il permesso di scrittura. Serve Contents: Read and write.')
      setResult({
        kind: 'ok',
        title: 'Connessione verificata e salvata in questo browser',
        lines,
        link: tested.htmlUrl ? { href: tested.htmlUrl, label: 'Apri il file su GitHub' } : undefined,
      })
    } catch (error) {
      setResult({ kind: 'error', title: 'Connessione non riuscita', lines: [errorText(error)] })
    } finally {
      setBusy(null)
    }
  }

  async function loadFromGithub() {
    if (!savedConnectionReady) {
      setResult({
        kind: 'error',
        title: 'Connessione non salvata',
        lines: ['Prima compila i campi e premi "Salva e verifica connessione".'],
      })
      return
    }
    if (
      dirty &&
      !window.confirm(
        'Ci sono modifiche non salvate nel pannello. Caricare da GitHub le sostituirà. Continuare?',
      )
    )
      return
    setBusy('load')
    setResult({ kind: 'saving', title: 'Carico la configurazione da GitHub...' })
    try {
      const loaded = await loadConfigFromGitHub(connection)
      if (!loaded.exists) {
        setResult({
          kind: 'warn',
          title: 'Nessun file di configurazione sul repository',
          lines: [
            `Il file ${connection.path} non esiste ancora sul branch ${connection.branch}. Salva le modifiche per crearlo.`,
          ],
        })
      } else {
        onLoaded(loaded.config)
        setResult({
          kind: 'ok',
          title: 'Configurazione caricata da GitHub',
          lines: [
            `File aggiornato il ${new Date(loaded.config.updatedAt).toLocaleString('it-IT')}.`,
          ],
          link: loaded.htmlUrl ? { href: loaded.htmlUrl, label: 'Apri il file su GitHub' } : undefined,
        })
      }
    } catch (error) {
      setResult({ kind: 'error', title: 'Caricamento non riuscito', lines: [errorText(error)] })
    } finally {
      setBusy(null)
    }
  }

  function clearConnection() {
    if (!window.confirm('Scollegare GitHub e rimuovere il token da questo browser?')) return
    onConnectionChange(null)
    setForm({ ...EMPTY_CONNECTION })
    setShowToken(false)
    setResult({
      kind: 'warn',
      title: 'Token rimosso da questo browser',
      lines: ['Il sito continua a usare la configurazione salvata localmente o pubblicata.'],
    })
  }

  function exportConfig() {
    const payload = JSON.stringify({ ...draft, updatedAt: new Date().toISOString() }, null, 2) + '\n'
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'site.json'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const raw: unknown = JSON.parse(text)
      const imported = coerceConfig(raw)
      const errors = validateConfig(imported)
      if (errors.length > 0) {
        setResult({
          kind: 'error',
          title: 'File non valido',
          lines: errors.slice(0, 5),
        })
        return
      }
      onImported(imported)
      setResult({
        kind: 'ok',
        title: 'File importato',
        lines: [`${file.name} è stato caricato nel pannello. Premi "Salva modifiche" per applicarlo.`],
      })
    } catch {
      setResult({
        kind: 'error',
        title: 'Importazione non riuscita',
        lines: ['Il file selezionato non è un JSON valido.'],
      })
    }
  }

  return (
    <div className="admin-section">
      <div className="admin-section-head">
        <div>
          <h2>GitHub &amp; Token</h2>
          <p>
            Le impostazioni vengono lette e salvate nel repository tramite l'API di GitHub, usando
            un token personale. Senza token il pannello salva solo in questo browser.
          </p>
        </div>
      </div>

      {result.kind !== 'idle' && (
        <div
          className={`admin-banner admin-banner--${result.kind}`}
          role={result.kind === 'error' ? 'alert' : 'status'}
        >
          <div>
            <strong>{result.title}</strong>
            {result.kind !== 'saving' && result.lines && (
              <ul>
                {result.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {result.kind !== 'saving' && result.link && (
              <a href={result.link.href} target="_blank" rel="noreferrer" className="text-link">
                {result.link.label} <IconExternal size={14} />
              </a>
            )}
          </div>
        </div>
      )}

      <div className="github-layout">
        <section className="admin-card">
          <div className="card-head-row">
            <div>
              <h3>Connessione repository</h3>
              <p className="admin-card-lead">
                {savedConnectionReady
                  ? `Connesso a ${connection?.owner}/${connection?.repo} · branch ${connection?.branch}`
                  : 'Nessuna connessione salvata: il salvataggio resta locale.'}
              </p>
            </div>
            <span
              className={`status-pill ${savedConnectionReady ? 'status-pill--ok' : 'status-pill--off'}`}
            >
              {savedConnectionReady ? 'GitHub collegato' : 'Solo locale'}
            </span>
          </div>

          <div className="field-grid field-grid--2">
            <label className="field">
              <span>Owner GitHub</span>
              <input
                type="text"
                value={form.owner}
                onChange={(event) => setForm({ ...form, owner: event.target.value })}
                placeholder="es. mario-rossi"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Nome repository</span>
              <input
                type="text"
                value={form.repo}
                onChange={(event) => setForm({ ...form, repo: event.target.value })}
                placeholder="es. lyric-rush"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Branch</span>
              <input
                type="text"
                value={form.branch}
                onChange={(event) => setForm({ ...form, branch: event.target.value })}
                placeholder="main"
                autoComplete="off"
                spellCheck={false}
              />
              <small>Di solito <code>main</code>.</small>
            </label>
            <label className="field">
              <span>Percorso del file JSON</span>
              <input
                type="text"
                value={form.path}
                onChange={(event) => setForm({ ...form, path: event.target.value })}
                placeholder="public/data/site.json"
                autoComplete="off"
                spellCheck={false}
              />
              <small>
                Tieni <code>public/data/site.json</code>: Vite lo copia in <code>dist/data/site.json</code>{' '}
                per GitHub Pages.
              </small>
            </label>
          </div>

          <label className="field">
            <span>Token personale GitHub (fine-grained)</span>
            <div className="token-field">
              <input
                type={showToken ? 'text' : 'password'}
                value={form.token}
                onChange={(event) => setForm({ ...form, token: event.target.value })}
                placeholder="github_pat_..."
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="icon-btn icon-btn--soft"
                onClick={() => setShowToken((value) => !value)}
                aria-label={showToken ? 'Nascondi token' : 'Mostra token'}
                title={showToken ? 'Nascondi token' : 'Mostra token'}
              >
                {showToken ? <IconEyeOff size={18} /> : <IconEye size={18} />}
              </button>
            </div>
            <small>
              Il token viene salvato solo nel <code>localStorage</code> di questo browser e inviato
              esclusivamente a <code>api.github.com</code>. Non viene mai scritto in site.json.
            </small>
          </label>

          <div className="editor-actions editor-actions--wrap">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void saveAndTest()}
              disabled={busy !== null}
            >
              <IconCheck size={17} /> {busy === 'test' ? 'Verifico...' : 'Salva e verifica connessione'}
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => void loadFromGithub()}
              disabled={busy !== null || !savedConnectionReady}
            >
              <IconDownload size={17} /> {busy === 'load' ? 'Carico...' : 'Carica da GitHub'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-danger-text"
              onClick={clearConnection}
              disabled={!connection || busy !== null}
            >
              <IconTrash size={16} /> Scollega e rimuovi token
            </button>
          </div>
        </section>

        <aside className="github-side">
          <section className="admin-card">
            <h3>Come creare il token</h3>
            <ol className="github-steps">
              <li>
                Su GitHub apri <strong>Settings → Developer settings → Personal access tokens →
                Fine-grained tokens</strong> e crea un nuovo token.
              </li>
              <li>
                In <strong>Repository access</strong> scegli solo il repository del sito.
              </li>
              <li>
                In <strong>Permissions → Repository permissions</strong> imposta{' '}
                <strong>Contents: Read and write</strong>. È l'unico permesso necessario.
              </li>
              <li>
                Incolla qui owner, repository, branch, percorso e token, poi premi{' '}
                <strong>Salva e verifica connessione</strong>.
              </li>
              <li>
                Premi <strong>Salva modifiche</strong>: il file viene aggiornato con un commit e
                GitHub Pages ripubblica il sito.
              </li>
            </ol>
            <p className="admin-footnote">
              Usa un token limitato a questo repository. L'account <code>admin</code> /{' '}
              <code>admin</code> è un controllo locale richiesto dal progetto, non
              un'autenticazione server-side: non condividere il dispositivo con il token salvato.
            </p>
          </section>

          <section className="admin-card">
            <h3>Backup e importazione</h3>
            <p className="admin-card-lead">
              Scarica la configurazione attuale (comprese le modifiche non ancora salvate) o
              caricane una da un file <code>site.json</code>.
            </p>
            <div className="editor-actions editor-actions--wrap">
              <button type="button" className="btn btn-outline btn-small" onClick={exportConfig}>
                <IconDownload size={16} /> Esporta site.json
              </button>
              <button
                type="button"
                className="btn btn-outline btn-small"
                onClick={() => fileInputRef.current?.click()}
              >
                <IconUpload size={16} /> Importa site.json
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(event) => void importFile(event)}
                hidden
              />
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
