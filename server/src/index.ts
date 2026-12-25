import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildApp } from './app'
import { loadConfig } from './config'
import { openDb } from './db/client'
import { LogMailer, SmtpMailer, type Mailer } from './mailer'

const config = loadConfig()
const here = dirname(fileURLToPath(import.meta.url))
// dist/server.mjs → ../drizzle ; src/index.ts (dev) → ../drizzle
const migrations = process.env['MIGRATIONS_DIR'] ?? join(here, '..', 'drizzle')
const { db, close } = await openDb(config.DATABASE_URL, migrations)

let log: (msg: string) => void = (m) => console.warn(m)
const mailer: Mailer = config.SMTP_URL
  ? new SmtpMailer(config.SMTP_URL, config.MAIL_FROM)
  : new LogMailer((m) => log(m))
const app = await buildApp({ db, config, mailer, logger: { level: config.LOG_LEVEL } })
log = (m) => app.log.warn(m)
if (!config.SMTP_URL) app.log.warn('SMTP_URL kosong: email ditulis ke log (khusus pengembangan).')

const shutdown = async (): Promise<void> => {
  await app.close()
  await close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())

await app.listen({ port: config.PORT, host: config.HOST })
