import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { captureLayout } from '../src/capture-layout.js'

const MB = 1024 ** 2
const idPattern = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const endpoint = new RegExp(`^/api/captures(?:/(${idPattern})(?:/(start|layout|scene\\.splat|cameras\\.json|floor-plan|files/(\\d{1,3})))?)?$`)
const media = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', mov: 'video/quicktime' }
const worker = fileURLToPath(new URL('./run.py', import.meta.url))
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const json = (value, status = 200) => Response.json(value, { status, headers })
const reject = (status, message) => Object.assign(new Error(message), { status })
const safeJob = ({ id, name, status, phase, error, layout, files, created }) =>
  ({ id, name, status, phase, error, calibrated: !!layout, hasPlan: files.some(file => file.plan && file.received), created })

async function jsonBody(request, limit) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) throw reject(415, 'Send JSON.')
  const chunks = []
  let length = 0
  for await (const chunk of request.body ?? []) {
    length += chunk.length
    if (length > limit) throw reject(413, 'The request is too large.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw reject(400, 'Invalid JSON.') }
}

export function uploadFiles(input) {
  if (!Array.isArray(input) || !input.length || input.length > 121) throw reject(400, 'Select up to 120 media files and one optional floor plan.')
  let total = 0
  let plans = 0
  let videos = 0
  const files = input.map(file => {
    const ext = typeof file?.name === 'string' ? file.name.toLowerCase().split('.').at(-1) : ''
    const plan = file?.plan === true
    const type = Object.hasOwn(media, ext) ? media[ext] : ''
    const video = type.startsWith('video')
    if (!type || (plan && video)) throw reject(415, 'Use JPG, JPEG, or PNG images and MP4 or MOV videos. Floor plans must be images.')
    const size = file.size
    if (!Number.isSafeInteger(size) || size < 12 || size > (video ? 350 : plan ? 15 : 25) * MB) {
      throw reject(413, 'File limits are 25 MB per photo, 350 MB per video, and 15 MB per floor plan.')
    }
    total += size
    plans += Number(plan)
    videos += Number(video)
    return { ext, plan, size, received: false }
  })
  if (plans > 1 || videos > 4 || files.length - plans > 120 || total > 750 * MB) throw reject(413, 'Use one floor plan and up to 120 media files, including up to four videos, within 750 MB total.')
  if (!videos && files.length - plans < 8) throw reject(400, 'Add at least eight overlapping photos or a walkthrough video.')
  return files
}

export function signature(ext, buffer) {
  if (ext === 'png') return buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  if (ext === 'jpg' || ext === 'jpeg') return buffer.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
  return buffer.subarray(4, 8).toString('ascii') === 'ftyp'
}

export function createCaptureService({ db, root = 'data/captures', enabled = false, python = 'python3', maxJobs = 20 }) {
  root = resolve(root)
  const jobs = new Map()
  const locks = new Set()
  let active
  let stopping = false
  const directory = id => join(root, id)
  const save = async job => {
    const path = join(directory(job.id), 'job.json')
    await writeFile(path + '.tmp', JSON.stringify(job), { mode: 0o600 })
    await rename(path + '.tmp', path)
    jobs.set(job.id, job)
    return job
  }
  const ready = (async () => {
    await mkdir(root, { recursive: true, mode: 0o700 })
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !new RegExp(`^${idPattern}$`).test(entry.name)) continue
      try {
        const job = JSON.parse(await readFile(join(directory(entry.name), 'job.json'), 'utf8'))
        if (job.id !== entry.name) continue
        if (['processing', 'reconstruction'].includes(job.status)) {
          await save({ ...job, status: 'failed', error: 'The worker stopped before reconstruction finished. Start a new capture.' })
        } else jobs.set(job.id, job)
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('Capture recovery:', error.message)
      }
    }
  })()

  async function drain() {
    if (active || stopping || !enabled) return
    const job = [...jobs.values()].find(job => job.status === 'queued')
    if (!job) return
    const running = {}
    active = running
    try {
      await save({ ...job, status: 'processing', phase: 'Preparing images and extracting video frames' })
      if (stopping) return
      const child = spawn(python, [worker, directory(job.id)], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      running.child = child
      const stop = signal => { try { if (child.pid) process.kill(-child.pid, signal) } catch {} }
      running.stop = stop
      let details = ''
      let phases = Promise.resolve()
      child.stderr.on('data', chunk => { details = (details + chunk).slice(-12000) })
      createInterface({ input: child.stdout }).on('line', line => {
        if (line === 'NAMMA_PHASE reconstruction') phases = phases.then(() => save({
          ...job, status: 'reconstruction', phase: 'Estimating COLMAP poses and training Gaussian splats',
        }))
      })
      const timer = setTimeout(() => stop('SIGKILL'), 3 * 60 * 60 * 1000)
      try {
        const code = await new Promise((ok, fail) => {
          child.once('error', fail)
          child.once('close', ok)
        })
        await phases
        if (code !== 0) throw new Error(details || 'Reconstruction worker stopped.')
      } finally { clearTimeout(timer) }
      const model = await stat(join(directory(job.id), 'viewer', 'scene.splat'))
      const cameras = JSON.parse(await readFile(join(directory(job.id), 'viewer', 'cameras.json'), 'utf8'))
      if (model.size < 32 || model.size % 32 || model.size > 160 * MB || !cameras.cameras?.length) throw new Error('Invalid reconstruction output.')
      await save({ ...job, status: 'completed', phase: 'Ready to open' })
    } catch (error) {
      console.error(`Capture ${job.id} failed:`, error.message)
      const phase = jobs.get(job.id)?.status
      await save({ ...job, status: 'failed', error: phase === 'reconstruction'
        ? '3D reconstruction failed. Check for overlapping, well-lit views or contact the worker operator.'
        : 'Media preparation failed. Check that files decode, videos are under three minutes, and the worker is configured.' })
    } finally {
      active = null
      kick()
    }
  }
  function kick() { void drain().catch(error => console.error('Capture queue:', error.message)) }
  void ready.then(kick).catch(error => console.error('Capture storage:', error.message))

  function owned(id, owner) {
    const job = jobs.get(id)
    if (!job || !owner || job.owner !== owner) throw reject(404, 'Capture not found.')
    return job
  }

  async function upload(request, job, index) {
    const file = job.files[index]
    if (!file || job.status !== 'uploading') throw reject(409, 'This upload slot is unavailable.')
    if (file.received) return json({ received: true })
    if (Number(request.headers.get('Content-Length')) !== file.size || !request.body) throw reject(400, 'The file size does not match the upload.')
    const dest = join(directory(job.id), 'inputs', `${index}.${file.ext}`)
    let head = Buffer.alloc(0)
    let size = 0
    const check = new Transform({
      transform(chunk, encoding, callback) {
        size += chunk.length
        if (size > file.size) return callback(reject(413, 'The file exceeds its declared size.'))
        if (head.length < 12) head = Buffer.concat([head, chunk.subarray(0, 12 - head.length)])
        if (head.length >= 12 && !signature(file.ext, head)) return callback(reject(415, 'File content does not match its format.'))
        callback(null, chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(request.body), check, createWriteStream(dest + '.part', { mode: 0o600 }))
      if (size !== file.size) throw reject(400, 'The upload ended early.')
      await rename(dest + '.part', dest)
      const files = job.files.map((entry, slot) => slot === index ? { ...entry, received: true } : entry)
      await save({ ...job, files })
      return json({ received: true })
    } finally { await rm(dest + '.part', { force: true }) }
  }

  let creating = 0
  async function handle(request, owner) {
    try {
      await ready
      const url = new URL(request.url)
      const match = endpoint.exec(url.pathname)
      if (!match || !owner) throw reject(404, 'Capture not found.')
      const [, id, action, index] = match
      const method = request.method
      if (method !== 'GET' && request.headers.get('Origin') !== url.origin) throw reject(403, 'Invalid request origin.')
      if (!id && method === 'GET') return json({ enabled, jobs: [...jobs.values()].filter(job => job.owner === owner).map(safeJob).sort((a, b) => b.created.localeCompare(a.created)) })
      if (!id && method === 'POST') {
        if (!enabled) throw reject(503, 'Reconstruction is unavailable on this server.')
        const input = await jsonBody(request, 48000)
        const files = uploadFiles(input?.files)
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 70) throw reject(400, 'Enter a capture name of up to 70 characters.')
        if (jobs.size + creating >= maxJobs) throw reject(409, 'Capture storage is full. Remove an old capture or contact the operator.')
        creating++
        const job = { id: crypto.randomUUID(), owner, name: input.name.trim(), files, status: 'uploading', created: new Date().toISOString() }
        try {
          await mkdir(join(directory(job.id), 'inputs'), { recursive: true, mode: 0o700 })
          return json(safeJob(await save(job)), 201)
        } finally { creating-- }
      }
      const job = owned(id, owner)
      if (method === 'GET') {
        if (!action) return json({ job: safeJob(job) })
        let path
        let type
        if (action === 'floor-plan') {
          const index = job.files.findIndex(file => file.plan && file.received)
          if (index < 0) throw reject(404, 'Floor plan not found.')
          const { ext } = job.files[index]
          path = join(directory(id), 'inputs', `${index}.${ext}`)
          type = media[ext]
        } else if (job.status === 'completed' && ['scene.splat', 'cameras.json'].includes(action)) {
          path = join(directory(id), 'viewer', action)
          type = action.endsWith('.json') ? 'application/json' : 'application/octet-stream'
        } else throw reject(404, 'The requested file is unavailable.')
        const { size } = await stat(path)
        return new Response(Readable.toWeb(createReadStream(path)), { headers: { ...headers, 'Content-Type': type, 'Content-Length': size } })
      }
      if (locks.has(id)) throw reject(409, 'Another request is updating this capture.')
      locks.add(id)
      try {
        if (method === 'PUT' && index !== undefined) return await upload(request, job, Number(index))
        if (method === 'POST' && action === 'start') {
          if (!enabled) throw reject(503, 'Reconstruction is unavailable on this server.')
          if (job.status !== 'uploading' || job.files.some(file => !file.received)) throw reject(409, 'Finish uploading the files before starting reconstruction.')
          const queued = await save({ ...job, status: 'queued', phase: 'Waiting for the reconstruction worker' })
          kick()
          return json(safeJob(queued), 202)
        }
        if (method === 'PUT' && action === 'layout' && job.status === 'completed') {
          if (job.layout) throw reject(409, 'This capture already has a calibrated layout.')
          const input = await jsonBody(request, 240000)
          let layout
          try { layout = captureLayout(input, id, job.name) }
          catch (error) { throw reject(422, error.message) }
          // Canonical layout is in the private job. SQLite holds its POIs.
          await db.prepare('INSERT OR IGNORE INTO spaces (id, layout) VALUES (?, ?)').bind(id, JSON.stringify(layout)).run()
          return json(safeJob(await save({ ...job, layout })))
        }
        if (method === 'DELETE' && !action && ['uploading', 'failed', 'completed'].includes(job.status)) {
          await db.batch([db.prepare('DELETE FROM pois WHERE space_id = ?').bind(id), db.prepare('DELETE FROM spaces WHERE id = ?').bind(id)])
          await rm(directory(id), { recursive: true, force: true })
          jobs.delete(id)
          return json({ removed: true })
        }
        throw reject(405, 'Action unavailable for this capture.')
      } finally { locks.delete(id) }
    } catch (error) {
      if (!error.status) console.error('Capture API:', error.message)
      return json({ error: error.status ? error.message : 'Capture storage is temporarily unavailable.' }, error.status ?? 500)
    }
  }

  return {
    handle,
    async space(id, owner) {
      await ready
      try { return owned(id, owner).layout ?? null } catch { return null }
    },
    stop() { stopping = true; active?.stop?.('SIGTERM') },
  }
}
