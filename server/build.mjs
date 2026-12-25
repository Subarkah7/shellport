// Bundle server → dist/server.mjs (satu file; hanya modul native & pg-native di luar bundle).
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  // src/shared (di luar folder server) memakai zod: cari di node_modules server.
  nodePaths: [fileURLToPath(new URL('./node_modules', import.meta.url))],
  external: ['argon2', 'pg-native'],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
  },
  logLevel: 'info'
})
