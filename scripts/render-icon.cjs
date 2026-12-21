// Render build/icon.svg ke PNG memakai Electron (tanpa dependensi tambahan).
//   npx electron scripts/render-icon.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const root = join(__dirname, '..')
const svg = readFileSync(join(root, 'build/icon.svg'), 'utf8')
// Ukuran lain dibuat dari PNG 1024 (mis. `sips -z 512 512 build/icon.png --out resources/icon.png`).
const outputs = [[join(root, 'build/icon.png'), 1024]]

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  for (const [file, size] of outputs) {
    const win = new BrowserWindow({
      width: size,
      height: size,
      show: false,
      transparent: true,
      frame: false,
      webPreferences: { offscreen: true }
    })
    const html = `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    await new Promise((r) => setTimeout(r, 300))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
    writeFileSync(file, img.resize({ width: size, height: size }).toPNG())
    console.log('wrote', file, size)
    win.destroy()
  }
  app.quit()
})
