import { readdir, readFile, mkdir, writeFile, copyFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' }
const assets = {}
async function collect(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = join(directory, entry.name)
    const key = `${prefix}/${entry.name}`
    if (entry.isDirectory()) await collect(name, key)
    else {
      const type = types[extname(name)]
      if (!type) throw new Error(`Provide a MIME type for ${name}`)
      assets[key] = { type: `${type}; charset=utf-8`, body: await readFile(name, 'utf8') }
    }
  }
}
await collect('dist/client')
await mkdir('dist/server', { recursive: true })
for (const name of ['api.js', 'space.js', 'navigation.js', 'search.js']) {
  await copyFile(`src/${name}`, `dist/server/${name}`)
}
await writeFile('dist/server/index.js', `import { handleAPI, assetResponse } from './api.js'
const assets = ${JSON.stringify(assets)}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (path.startsWith('/api/')) return handleAPI(request, env.DB)
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 })
    const asset = Object.hasOwn(assets, path) ? assets[path] : path === '/' ? assets['/index.html'] : null
    if (!asset) return new Response('Page not found.', { status: 404 })
    return assetResponse(path, request.method === 'HEAD' ? { ...asset, body: null } : asset)
  }
}
`)
