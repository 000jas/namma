import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { existsSync } from 'node:fs'
import { openDatabase } from './database.js'
import { createCaptureService } from './reconstruction/service.js'

if (!existsSync(new URL('./dist/server/index.js', import.meta.url))) {
  throw new Error('Build the application with npm run build before starting it.')
}
const worker = (await import('./dist/server/index.js')).default
const { handleAPI, visitor } = await import('./dist/server/api.js')
const { db, close } = openDatabase(process.env.DATABASE_PATH || 'data/namma.sqlite')

const captures = createCaptureService({
  db, root: process.env.NAMMA_CAPTURE_PATH,
  enabled: process.env.NAMMA_RECONSTRUCTION === '1',
  python: process.env.NAMMA_RECONSTRUCTION_PYTHON,
})

const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null
const port = Number(process.env.PORT || 8080)
const host = process.env.HOST || '0.0.0.0'
const server = createServer(async (incoming, outgoing) => {
  try {
    if (!incoming.url?.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(400).end()
      return
    }
    // The configured public origin also controls cookie security behind reverse proxies.
    const origin = publicOrigin || `http://${incoming.headers.host || 'localhost'}`
    const method = incoming.method
    const body = method === 'GET' || method === 'HEAD' ? undefined : Readable.toWeb(incoming)
    const request = new Request(origin + incoming.url, { method, headers: incoming.headers, body, duplex: 'half' })
    const url = new URL(request.url)
    const capture = url.searchParams.get('capture')
    const response = url.pathname.startsWith('/api/captures')
      ? await captures.handle(request, visitor(request))
      : capture && url.pathname.startsWith('/api/')
        ? await handleAPI(request, db, await captures.space(capture, visitor(request)))
        : await worker.fetch(request, { DB: db })
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) {
      const stream = Readable.fromWeb(response.body)
      outgoing.on('close', () => stream.destroy())
      stream.on('error', error => outgoing.destroy(error))
      stream.pipe(outgoing)
    } else outgoing.end()
    if (!incoming.complete && response.status >= 400) incoming.resume()
  } catch (error) {
    console.error(error)
    if (!outgoing.headersSent) outgoing.writeHead(500)
    outgoing.end()
  }
})
server.listen(port, host, () => console.log(`Namma Space listening on http://localhost:${port}`))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { captures.stop(); server.close(close) })
