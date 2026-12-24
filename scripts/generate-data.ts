import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEFAULT_CONFIG } from '../src/shared/defaults'
import { cloneConfig, generateDailyChallenge, getLocalDateKey } from '../src/shared/game'

// Writes the public config that Vite copies to dist/data/site.json.
// Existing admin-saved public/data/site.json is only overwritten when this script is run on purpose.
const config = cloneConfig(DEFAULT_CONFIG)
const today = getLocalDateKey()
config.dailyChallenges[today] = generateDailyChallenge(config, today, {
  salt: 'archivio-iniziale',
  source: 'admin',
  createdAt: `${today}T00:00:00.000Z`,
})
config.updatedAt = new Date().toISOString()

const target = join(process.cwd(), 'public', 'data', 'site.json')
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, JSON.stringify(config, null, 2) + '\n', 'utf8')
console.log(`Scritto ${target} con ${config.songs.length} brani e daily ${today}.`)
