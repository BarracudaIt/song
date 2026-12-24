import { coerceConfig, validateConfig } from './game'
import type { GitHubConnection, SiteConfig } from './types'

const API = 'https://api.github.com'

export class GitHubError extends Error {
  status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'GitHubError'
    this.status = status
  }
}

export function normalizeConnection(conn: GitHubConnection): GitHubConnection {
  return {
    owner: conn.owner.trim(),
    repo: conn.repo.trim(),
    branch: conn.branch.trim() || 'main',
    path: conn.path.trim().replace(/^\/+|\/+$/g, '') || 'public/data/site.json',
    token: conn.token.trim(),
  }
}

export function isConnectionComplete(conn: GitHubConnection | null | undefined): conn is GitHubConnection {
  if (!conn) return false
  const c = normalizeConnection(conn)
  return Boolean(c.owner && c.repo && c.branch && c.path && c.token)
}

function assertConnection(conn: GitHubConnection): GitHubConnection {
  const c = normalizeConnection(conn)
  if (!c.owner || !c.repo || !c.token)
    throw new GitHubError('Compila owner, repository e token GitHub.', 0)
  if (/[\s/]/.test(c.owner) || /[\s/]/.test(c.repo))
    throw new GitHubError('Owner e repository non possono contenere spazi o barre.', 0)
  return c
}

function headers(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk)
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s/g, ''))
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

async function ghFetch(url: string, token: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { ...headers(token), ...(init?.headers ?? {}) },
    })
  } catch {
    throw new GitHubError('Impossibile raggiungere GitHub. Controlla la connessione e riprova.', 0)
  }
  return response
}

async function githubMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: string }
    return body.message ? ` (${body.message})` : ''
  } catch {
    return ''
  }
}

async function fail(response: Response): Promise<never> {
  const detail = await githubMessage(response)
  if (response.status === 401)
    throw new GitHubError('Token GitHub non valido o scaduto.', 401)
  if (response.status === 403)
    throw new GitHubError(
      'Accesso negato da GitHub: al token serve il permesso Contents (Read and write) sul repository, oppure hai raggiunto il limite di richieste.',
      403,
    )
  if (response.status === 404)
    throw new GitHubError('Repository, branch o file non trovato. Controlla i dati della connessione.', 404)
  if (response.status === 409)
    throw new GitHubError('Il file è cambiato sul repository. Ricarica la configurazione e riprova.', 409)
  throw new GitHubError(`GitHub ha risposto con un errore (${response.status})${detail}.`, response.status)
}

function contentsUrl(c: GitHubConnection): string {
  const path = c.path.split('/').map(encodeURIComponent).join('/')
  return `${API}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}/contents/${path}`
}

function repoUrl(c: GitHubConnection): string {
  return `${API}/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`
}

type RepoInfo = { fullName: string; defaultBranch: string; private: boolean; canPush: boolean }

async function getRepo(c: GitHubConnection): Promise<RepoInfo> {
  const response = await ghFetch(repoUrl(c), c.token)
  if (!response.ok) await fail(response)
  const data = (await response.json()) as {
    full_name?: string
    default_branch?: string
    private?: boolean
    permissions?: { push?: boolean }
  }
  return {
    fullName: data.full_name ?? `${c.owner}/${c.repo}`,
    defaultBranch: data.default_branch ?? 'main',
    private: Boolean(data.private),
    canPush: Boolean(data.permissions?.push),
  }
}

type FileData = { exists: boolean; sha: string | null; htmlUrl: string | null; raw: string | null }

async function getFile(c: GitHubConnection): Promise<FileData> {
  const url = `${contentsUrl(c)}?ref=${encodeURIComponent(c.branch)}&t=${Date.now()}`
  const response = await ghFetch(url, c.token, { cache: 'no-store' })
  if (response.status === 404) {
    // Distinguish a missing file from a missing repository.
    const repo = await getRepo(c)
    void repo
    return { exists: false, sha: null, htmlUrl: null, raw: null }
  }
  if (!response.ok) await fail(response)
  const data = (await response.json()) as
    | { type?: string; sha?: string; html_url?: string; content?: string; encoding?: string }
    | unknown[]
  if (Array.isArray(data))
    throw new GitHubError('Il path indicato è una cartella: specifica un file JSON.', 0)
  if (data.type && data.type !== 'file')
    throw new GitHubError('Il path indicato non è un file.', 0)
  if (typeof data.content !== 'string' || !data.sha)
    throw new GitHubError('GitHub non ha restituito il contenuto del file.', 0)
  return {
    exists: true,
    sha: data.sha,
    htmlUrl: data.html_url ?? null,
    raw: data.encoding === 'base64' ? decodeBase64Utf8(data.content) : data.content,
  }
}

function parseConfig(raw: string): SiteConfig {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new GitHubError('Il file di configurazione remoto non è un JSON valido.', 0)
  }
  return coerceConfig(parsed)
}

export type GitHubTestResult = {
  repo: RepoInfo
  fileExists: boolean
  sha: string | null
  config: SiteConfig | null
  htmlUrl: string | null
}

export async function testGitHubConnection(conn: GitHubConnection): Promise<GitHubTestResult> {
  const c = assertConnection(conn)
  const repo = await getRepo(c)
  const file = await getFile(c)
  let config: SiteConfig | null = null
  if (file.raw) {
    config = parseConfig(file.raw)
    const errors = validateConfig(config)
    if (errors.length > 0)
      throw new GitHubError(
        `Il file remoto esiste ma la configurazione non è valida: ${errors[0]}`,
        0,
      )
  }
  return {
    repo,
    fileExists: file.exists,
    sha: file.sha,
    config,
    htmlUrl: file.htmlUrl,
  }
}

export type GitHubLoadResult =
  | { exists: false; sha: null; config: null; htmlUrl: null }
  | { exists: true; sha: string; config: SiteConfig; htmlUrl: string | null }

export async function loadConfigFromGitHub(conn: GitHubConnection): Promise<GitHubLoadResult> {
  const c = assertConnection(conn)
  const file = await getFile(c)
  if (!file.exists || !file.raw)
    return { exists: false, sha: null, config: null, htmlUrl: null }
  const config = parseConfig(file.raw)
  const errors = validateConfig(config)
  if (errors.length > 0)
    throw new GitHubError(
      `La configurazione remota non è valida: ${errors[0]}`,
      0,
    )
  return { exists: true, sha: file.sha!, config, htmlUrl: file.htmlUrl }
}

export type GitHubSaveResult = {
  sha: string | null
  htmlUrl: string | null
  commitSha: string | null
  commitUrl: string | null
}

export async function saveConfigToGitHub(
  conn: GitHubConnection,
  config: SiteConfig,
): Promise<GitHubSaveResult> {
  const c = assertConnection(conn)
  const errors = validateConfig(config)
  if (errors.length > 0) throw new GitHubError(errors[0]!, 0)
  const file = await getFile(c)
  const payload = {
    message: `chore(config): aggiorna impostazioni Lyric Rush`,
    content: encodeBase64Utf8(JSON.stringify(config, null, 2) + '\n'),
    branch: c.branch,
    ...(file.sha ? { sha: file.sha } : {}),
  }
  const response = await ghFetch(contentsUrl(c), c.token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!response.ok) await fail(response)
  const data = (await response.json()) as {
    content?: { sha?: string; html_url?: string }
    commit?: { sha?: string; html_url?: string }
  }
  return {
    sha: data.content?.sha ?? null,
    htmlUrl: data.content?.html_url ?? null,
    commitSha: data.commit?.sha ?? null,
    commitUrl: data.commit?.html_url ?? null,
  }
}
