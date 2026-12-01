import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../database.js'
import { createCaptureService } from '../reconstruction/service.js'
import { handleAPI } from '../src/api.js'

const origin = 'https://namma.example'
const owner = 'ab'.repeat(16)
const id = '12345678-1234-1234-1234-123456789abc'
const request = (path, { method = 'GET', json, bytes, source = origin } = {}) => new Request(origin + path, {
  method, body: bytes ?? (json === undefined ? undefined : JSON.stringify(json)),
  headers: {
    Origin: source, Cookie: 'namma_session=' + owner,
    ...(bytes && { 'Content-Length': String(bytes.length) }),
    ...(json !== undefined && { 'Content-Type': 'application/json' }),
  },
})

test('capture uploads check ownership, origin, size, signature and required files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'namma-captures-'))
  const connection = openDatabase(join(root, 'test.sqlite'))
  const service = createCaptureService({ root, db: connection.db, enabled: true })
  t.after(async () => { service.stop(); connection.close(); await rm(root, { recursive: true, force: true }) })
  const data = { name: 'Room', files: [{ name: 'phone.mov', size: 20 }] }
  const handle = (suffix, options, user = owner) => service.handle(request('/api/captures' + suffix, options), user)
  assert.equal((await handle('', { method: 'POST', json: data, source: 'https://elsewhere.example' })).status, 403)
  assert.equal((await handle('', { method: 'POST', json: { ...data, files: [{ name: 'clip.exe', size: 20 }] } })).status, 415)
  const created = await handle('', { method: 'POST', json: data })
  assert.equal(created.status, 201)
  const path = '/' + (await created.json()).id
  assert.equal((await handle(path, undefined, 'cd'.repeat(16))).status, 404)
  assert.equal((await handle(path + '/start', { method: 'POST' })).status, 409)
  assert.equal((await handle(path + '/files/0', { method: 'PUT', bytes: Buffer.alloc(21) })).status, 400)
  assert.equal((await handle(path + '/files/0', { method: 'PUT', bytes: Buffer.alloc(20) })).status, 415)
  const header = Buffer.alloc(20)
  header.write('ftyp', 4)
  assert.equal((await handle(path + '/files/0', { method: 'PUT', bytes: header })).status, 200)
  assert.equal((await handle(path, { method: 'DELETE' })).status, 200)
})

test('private calibrated captures use existing POI and route APIs in their own space', async t => {
  const root = await mkdtemp(join(tmpdir(), 'namma-layout-'))
  const connection = openDatabase(join(root, 'test.sqlite'))
  t.after(async () => { connection.close(); await rm(root, { recursive: true, force: true }) })
  await mkdir(join(root, id))
  await writeFile(join(root, id, 'job.json'), JSON.stringify({ id, owner, status: 'completed', name: 'Room', files: [] }))
  const service = createCaptureService({ root, db: connection.db })
  const input = {
    bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }, entrance: { x: -2, z: 0 },
    walls: [{ x: 0, z: 0, w: .2, d: 6 }],
    transform: { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: 1 },
  }
  const put = layout => service.handle(request(`/api/captures/${id}/layout`, { method: 'PUT', json: layout }), owner)
  assert.equal((await put({ ...input, entrance: { x: 0, z: 0 } })).status, 422)
  assert.equal((await put(input)).status, 200)
  const capture = await service.space(id, owner)
  assert.equal(await service.space(id, 'cd'.repeat(16)), null)
  const poiRequest = (x, name) => request(`/api/pois?capture=${id}`, {
    method: 'POST', json: { name, category: 'Other', floor: 'ground', x, z: 0 },
  })
  assert.equal((await handleAPI(poiRequest(-2, 'Entry'), connection.db)).status, 404)
  const points = await Promise.all([[-2, 'Entry'], [2, 'Exit']].map(async ([x, name]) => {
    const response = await handleAPI(poiRequest(x, name), connection.db, capture)
    assert.equal(response.status, 201)
    return (await response.json()).poi
  }))
  const route = await handleAPI(request(`/api/routes?capture=${id}`, {
    method: 'POST', json: { start: points[0].id, end: points[1].id },
  }), connection.db, capture)
  assert.ok((await route.json()).route.points.length > 2)
  const sample = await handleAPI(request('/api/pois'), connection.db)
  assert.equal((await sample.json()).pois.some(poi => poi.id === points[0].id), false)
})
