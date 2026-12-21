// Cegah installer rusak: pastikan modul native untuk OS/arsitektur target ikut ter-package.
// argon2 tidak punya prebuild darwin-x64 → build macOS Intel harus di mesin Intel (dikompilasi
// dari source saat `npm ci`). Lihat .github/workflows/build.yml.
const { existsSync, readdirSync } = require('node:fs')
const { join } = require('node:path')

const ARCH = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

exports.default = async function afterPack(context) {
  const platform = context.electronPlatformName // darwin | win32 | linux
  const arch = ARCH[context.arch]
  const resources =
    platform === 'darwin'
      ? join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources'
        )
      : join(context.appOutDir, 'resources')
  const modules = join(resources, 'app.asar.unpacked', 'node_modules')
  const sameAsHost = platform === process.platform && arch === process.arch

  const missing = []

  // better-sqlite3: prebuilds/<platform>-<arch>.node (N-API, berlaku untuk Electron).
  const sqlite = join(modules, 'better-sqlite3')
  const sqlitePrebuild = join(sqlite, 'prebuilds', `${platform}-${arch}.node`)
  const sqliteLocal = join(sqlite, 'build', 'Release', 'better_sqlite3.node')
  if (!existsSync(sqlitePrebuild) && !(sameAsHost && existsSync(sqliteLocal))) {
    missing.push(`better-sqlite3 (${platform}-${arch})`)
  }

  // argon2: prebuilds/<platform>-<arch>/*.node, atau build/Release bila dikompilasi di mesin ini.
  const argon = join(modules, 'argon2')
  const argonDir = join(argon, 'prebuilds', `${platform}-${arch}`)
  const argonPrebuild =
    existsSync(argonDir) && readdirSync(argonDir).some((f) => f.endsWith('.node'))
  const argonLocal = join(argon, 'build', 'Release', 'argon2.node')
  if (!argonPrebuild && !(sameAsHost && existsSync(argonLocal))) {
    missing.push(`argon2 (${platform}-${arch})`)
  }

  if (missing.length > 0) {
    throw new Error(
      `Modul native tidak tersedia untuk ${platform}-${arch}: ${missing.join(', ')}. ` +
        `Build target ini di mesin ${platform}-${arch} (lihat .github/workflows/build.yml).`
    )
  }
  console.log(`  • afterPack: modul native OK untuk ${platform}-${arch}`)
}
