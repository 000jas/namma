import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Storage } from '@google-cloud/storage'
import { GoogleAuth } from 'google-auth-library'
import { openDatabase } from '../database.js'
import { handleAPI, visitor } from '../src/api.js'
import { captureLayout } from '../src/capture-layout.js'
import { signature, uploadFiles } from '../reconstruction/service.js'

const env = process.env
const template = env.COLAB_RUNTIME_TEMPLATE
const parent = template?.match(/^(projects\/[\w-]+\/locations\/([\w-]+))\/notebookRuntimeTemplates\/[\w-]+$/)
const commit = env.NAMMA_SOURCE_COMMIT || env.VERCEL_GIT_COMMIT_SHA
const credentials = env.GOOGLE_SERVICE_ACCOUNT_JSON ? JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON) : undefined
const auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
const bucket = env.NAMMA_GCS_BUCKET ? new Storage({ credentials }).bucket(env.NAMMA_GCS_BUCKET) : undefined
const enabled = Boolean(bucket && parent && env.COLAB_SERVICE_ACCOUNT && /^[a-f0-9]{40}$/.test(commit || '') && env.NAMMA_RECONSTRUCTION === '1')
const cloud = parent && `https://${parent[2]}-aiplatform.googleapis.com/v1/${parent[1]}/notebookExecutionJobs`
const failure = (status, message) => Object.assign(new Error(message), { status })
const isConflict = error => [409, 412].includes(Number(error.code))
const write = (file, data, generation = 0) => file.save(JSON.stringify(data), {
  resumable: false, contentType: 'application/json', preconditionOpts: { ifGenerationMatch: generation },
})
async function read(file) {
  const [metadata] = await file.getMetadata()
  const [bytes] = await bucket.file(file.name, { generation: metadata.generation }).download()
  return { data: JSON.parse(bytes), generation: metadata.generation }
}
const jobInfo = job => ({
  id: job.id, name: job.name, status: job.status, created: job.created, phase: job.phase,
  error: job.error, hasPlan: job.files.some(file => file.plan), calibrated: !!job.layout,
})

async function status(job, prefix) {
  if (!['queued', 'processing', 'reconstruction'].includes(job.status)) return job
  const result = await auth.request({ url: cloud + '/namma-' + job.id })
  const state = result.data.jobState
  if (state === 'JOB_STATE_SUCCEEDED') return { ...job, status: 'completed', phase: 'Ready to open' }
  if (['JOB_STATE_FAILED', 'JOB_STATE_CANCELLED', 'JOB_STATE_EXPIRED'].includes(state)) {
    return { ...job, status: 'failed', error: 'Training ended before a model was produced. Check the notebook execution logs.' }
  }
  if (state === 'JOB_STATE_RUNNING') {
    const [training] = await bucket.file(prefix + '/phase').exists()
    return { ...job, status: training ? 'reconstruction' : 'processing' }
  }
  return job
}
async function submit(job, prefix) {
  const submission = bucket.file(prefix + '/submission.json')
  if (!(await submission.exists())[0]) {
    const files = []
    for (const [index, file] of job.files.entries()) {
      const blob = bucket.file(`${prefix}/inputs/${index}.${file.ext}`)
      const [meta] = await blob.getMetadata()
      if (Number(meta.size) !== file.size) throw failure(422, 'An uploaded file has the wrong size.')
      const [head] = await bucket.file(blob.name, { generation: meta.generation }).download({ start: 0, end: 11, validation: false })
      if (!signature(file.ext, head)) throw failure(415, 'An uploaded file has the wrong format.')
      files.push({ ...file, generation: meta.generation })
    }
    try { await write(submission, { files }) } catch (error) { if (!isConflict(error)) throw error }
  }
  const day = new Date().toISOString().slice(0, 10)
  const slot = bucket.file('quota/' + day)
  try { await write(slot, job.id) } catch (error) {
    if (!isConflict(error)) throw error
    if ((await read(slot)).data !== job.id) throw failure(429, 'The daily GPU job has been used. Resume this upload tomorrow (UTC).')
  }
  const script = await readFile(new URL('../hosting/execute.py', import.meta.url), 'utf8')
  const args = [bucket.name, prefix, commit].map(value => JSON.stringify(value)).join(', ')
  const notebook = { nbformat: 4, nbformat_minor: 4, metadata: { kernelspec: { name: 'python3', display_name: 'Python 3' } },
    cells: [{ cell_type: 'code', metadata: {}, execution_count: null, outputs: [], source: [script + '\nexecute(' + args + ')'] }] }
  try {
    await auth.request({ method: 'POST', url: cloud, params: { notebookExecutionJobId: 'namma-' + job.id }, data: {
      displayName: 'Namma Space capture', executionTimeout: '3600s', serviceAccount: env.COLAB_SERVICE_ACCOUNT,
      notebookRuntimeTemplateResourceName: template, gcsOutputUri: `gs://${bucket.name}/${prefix}/execution/`,
      directNotebookSource: { content: Buffer.from(JSON.stringify(notebook)).toString('base64') },
    } })
  } catch (error) { if (Number(error.response?.status) !== 409) throw error }
}

async function spatial(req, ownerPath, space, res) {
  // Each browser has a small SQLite snapshot. Generation checks prevent lost writes.
  const capture = new URL(req.url).searchParams.get('capture') || 'studio'
  const object = bucket?.file(`${ownerPath}/spatial/${capture}.sqlite`)
  const dir = await mkdtemp(join(tmpdir(), 'namma-'))
  const filename = join(dir, 'space.sqlite')
  try {
    let generation = 0
    if (object) {
      try {
        const [meta] = await object.getMetadata()
        generation = meta.generation
        await bucket.file(object.name, { generation }).download({ destination: filename })
      } catch (error) { if (Number(error.code) !== 404) throw error }
    }
    const saving = req.method === 'POST' && new URL(req.url).pathname === '/api/pois'
    if (saving && !object) throw failure(503, 'Persistent location storage is awaiting configuration.')
    const connection = openDatabase(filename)
    let reply
    try {
      if (space) connection.db.prepare('INSERT OR IGNORE INTO spaces (id, layout) VALUES (?, ?)').bind(space.id, JSON.stringify(space)).run()
      reply = await handleAPI(req, connection.db, space)
    } finally { connection.close() }
    if (saving && reply.ok) await object.save(await readFile(filename), { resumable: false, preconditionOpts: { ifGenerationMatch: generation } })
    for (const [name, value] of reply.headers) res.setHeader(name, value)
    return res.status(reply.status).end(await reply.text())
  } finally { await rm(dir, { recursive: true, force: true }) }
}

export default async function handler(incoming, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  try {
    const origin = 'https://' + incoming.headers.host
    const url = new URL(incoming.url, origin)
    const path = '/api/' + (incoming.query?.route ?? url.searchParams.get('route') ?? url.pathname.slice(5))
    url.pathname = path
    url.searchParams.delete('route')
    const method = incoming.method
    if (method !== 'GET' && incoming.headers.origin !== origin) throw failure(403, 'Invalid origin.')
    const body = incoming.body
    const req = new Request(url, { method, headers: incoming.headers, ...(body && method !== 'GET' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) })
    let owner = visitor(req)
    if (!owner) {
      owner = randomUUID().replaceAll('-', '')
      res.setHeader('Set-Cookie', `namma_session=${owner}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000`)
      req.headers.set('cookie', 'namma_session=' + owner)
    }
    const ownerPath = 'users/' + createHash('sha256').update(owner).digest('hex')
    const captures = ownerPath + '/captures/'
    const match = /^\/api\/captures(?:\/([0-9a-f-]{36})(?:\/(files\/(\d{1,3})|start|layout|floor-plan|scene\.splat|cameras\.json))?)?$/.exec(path)
    if (!match) {
      const id = url.searchParams.get('capture')
      if (id && (!bucket || !/^[a-f0-9-]{36}$/.test(id))) throw failure(404, 'Capture not found.')
      const space = id ? (await read(bucket.file(captures + id + '/job.json'))).data.layout : undefined
      return await spatial(req, ownerPath, space, res)
    }
    const [, id, action, index] = match
    if (!id && method === 'GET') {
      const jobs = []
      if (bucket) {
        const [objects] = await bucket.getFiles({ prefix: captures, matchGlob: '**/job.json' })
        for (const file of objects) jobs.push(jobInfo(await status((await read(file)).data, file.name.slice(0, -9))))
      }
      return res.json({ enabled, jobs: jobs.sort((a, b) => b.created.localeCompare(a.created)) })
    }
    if (!bucket) throw failure(503, 'Capture storage is awaiting configuration.')
    if (!id && method === 'POST' && enabled) {
      const files = uploadFiles(body?.files)
      if (!body?.name?.trim || body.name.length > 70 || !body.name.trim()) throw failure(400, 'Enter a name of up to 70 characters.')
      const job = { id: randomUUID(), name: body.name.trim(), files, created: new Date().toISOString(), status: 'uploading' }
      await write(bucket.file(captures + job.id + '/job.json'), job)
      return res.status(201).json({ ...jobInfo(job), direct: true })
    }
    if (!id) throw failure(503, 'Reconstruction is awaiting configuration.')
    const prefix = captures + id
    const record = bucket.file(prefix + '/job.json')
    const { data, generation } = await read(record)
    const job = await status(data, prefix)
    if (!action && method === 'GET') return res.json({ job: jobInfo(job) })
    if (index !== undefined && method === 'POST' && enabled && job.status === 'uploading') {
      const file = job.files[Number(index)]
      if (!file) throw failure(404, 'Upload slot not found.')
      const [policy] = await bucket.file(`${prefix}/inputs/${Number(index)}.${file.ext}`).generateSignedPostPolicyV4({
        expires: Date.now() + 20 * 60000, conditions: [['content-length-range', file.size, file.size]],
      })
      return res.json(policy)
    }
    if (action === 'start' && method === 'POST' && enabled) {
      if (job.status === 'uploading') {
        await submit(job, prefix)
        await write(record, { ...job, status: 'queued' }, generation)
      }
      return res.status(202).json({ id })
    }
    if (job.status === 'completed' && action === 'layout' && method === 'PUT' && !job.layout) {
      let layout
      try { layout = captureLayout(body, id, job.name) } catch (error) { throw failure(422, error.message) }
      await write(record, { ...job, layout }, generation)
      return res.json({ calibrated: true })
    }
    if (job.status === 'completed' && method === 'GET' && ['floor-plan', 'scene.splat', 'cameras.json'].includes(action)) {
      const slot = job.files.findIndex(file => file.plan)
      if (action === 'floor-plan' && slot < 0) throw failure(404, 'Floor plan not found.')
      const name = action === 'floor-plan' ? `inputs/${slot}.${job.files[slot].ext}` : 'viewer/' + action
      const [signed] = await bucket.file(prefix + '/' + name).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + 15 * 60000 })
      return res.redirect(302, signed)
    }
    if (!action && method === 'DELETE' && ['uploading', 'completed', 'failed'].includes(job.status)) {
      await record.delete({ ifGenerationMatch: generation })
      await bucket.deleteFiles({ prefix: prefix + '/' })
      await bucket.file(`${ownerPath}/spatial/${id}.sqlite`).delete({ ignoreNotFound: true })
      return res.json({ removed: true })
    }
    throw failure(409, 'Action unavailable for this capture.')
  } catch (error) {
    const code = error.status || (isConflict(error) ? 409 : Number(error.code) === 404 ? 404 : 503)
    return res.status(code).json({ error: error.status ? error.message : code === 404 ? 'Capture or file not found.' : code === 409 ? 'Concurrent update. Retry the request.' : 'Cloud service unavailable. Check deployment configuration.' })
  }
}
