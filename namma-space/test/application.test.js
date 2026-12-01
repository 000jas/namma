import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../database.js'
import { handleAPI } from '../src/api.js'
import { createNavigation } from '../src/navigation.js'
import { doorwaysOf, samplePOIs, sampleSpace } from '../src/space.js'

test('A* uses open segments between exact endpoints and respects a sealed room', () => {
  const { path, walkable, openSegment } = createNavigation(sampleSpace)
  const start = samplePOIs[0]
  for (const end of samplePOIs.slice(1, -1)) {
    const points = path(start, end)
    assert.ok(points, end.name)
    assert.deepEqual(points[0], start)
    assert.deepEqual(points.at(-1), end)
    for (let i = 1; i < points.length; i++) assert.equal(openSegment(points[i - 1], points[i]), true)
  }
  const pantry = samplePOIs.find(poi => poi.id === 'pantry')
  assert.equal(openSegment(start, pantry), false)
  assert.ok(path(start, pantry).length > 2)
  const archive = samplePOIs.at(-1)
  assert.equal(walkable(archive), true)
  assert.equal(path(start, archive), null)
})

test('door frames align with traversable openings and routes detour around furniture', () => {
  const navigation = createNavigation(sampleSpace)
  const doors = doorwaysOf(sampleSpace)
  assert.equal(doors.length, 6)
  assert.equal(doors.some(door => door.room?.id === 'archive'), false)
  for (const { x, z } of doors) {
    assert.ok(navigation.openSegment({ x, z: z - .6 }, { x, z: z + .6 }))
  }

  // The boardroom table intersects the direct east-west segment. Start clear of its edge.
  const start = { x: -6.7, z: -6.5 }
  const end = { x: -13.4, z: -6.5 }
  assert.equal(navigation.openSegment(start, end), false)
  const points = navigation.path(start, end)
  assert.ok(points.length > 2)
  const obstacles = [...sampleSpace.walls, ...sampleSpace.furniture]
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]
    const b = points[index]
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .025)
    for (let step = 0; step <= steps; step++) {
      const x = a.x + (b.x - a.x) * step / steps
      const z = a.z + (b.z - a.z) * step / steps
      for (const obstacle of obstacles) {
        assert.ok(Math.abs(x - obstacle.x) > obstacle.w / 2 || Math.abs(z - obstacle.z) > obstacle.d / 2)
      }
    }
  }
})

test('the spatial API seeds the sample, searches, persists private markers, and routes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'namma-test-'))
  const filename = join(directory, 'space.sqlite')
  let connection = openDatabase(filename)
  t.after(() => { connection.close(); rmSync(directory, { recursive: true, force: true }) })
  let session
  const request = async (path, body, owner = session) => {
    const headers = owner ? { Cookie: owner } : {}
    const response = await handleAPI(new Request(`https://namma.example/api/${path}`, {
      headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    }), connection.db)
    return { response, data: await response.json() }
  }
  assert.equal((await request('health')).response.status, 200)
  const seed = await request('space')
  assert.equal(seed.data.space.id, sampleSpace.id)
  assert.equal(seed.data.space.elevation, 0)
  assert.match(seed.response.headers.get('Set-Cookie'), /HttpOnly; SameSite=Lax; Max-Age=31536000; Secure/)
  session = seed.response.headers.get('Set-Cookie').split(';')[0]
  assert.equal((await request('pois')).data.pois.length, samplePOIs.length)
  for (const [query, result] of [['somewhere to grab a coffee', 'pantry'], ['Meeting room', 'boardroom'], ['Focus Studio', 'focus-studio'], ['Ground floor', 'reception-desk'], ['quiet study desk', 'focus-studio']]) {
    const reply = await request(`pois?q=${encodeURIComponent(query)}`)
    assert.equal(reply.data.pois[0]?.id, result, query)
  }
  assert.equal((await request('pois?q=ground&category=Workspace')).data.pois.length, 2)
  assert.deepEqual((await request('pois?q=xyzzy')).data.pois, [])

  const marker = { name: 'Tour checkpoint', category: 'Other', description: 'Visitor test marker', floor: 'ground', x: 0, z: 0 }
  const saved = await request('pois', marker)
  assert.equal(saved.response.status, 201)
  assert.equal(saved.data.poi.y, 0)
  assert.equal(saved.data.poi.roomName, 'Main Corridor')
  assert.equal((await request('pois', { ...marker, y: 2.1 })).response.status, 400)
  const id = saved.data.poi.id
  connection.close()
  connection = openDatabase(filename)
  assert.equal((await request('pois?q=Tour%20checkpoint')).data.pois[0]?.id, id)
  assert.equal((await request('pois?q=Main%20Corridor')).data.pois[0]?.id, id)
  assert.equal((await request('pois?q=Tour%20checkpoint', undefined, '')).data.pois.some(poi => poi.id === id), false)
  const invalid = await request('pois', { ...marker, x: 5, z: -6 })
  assert.equal(invalid.response.status, 422)
  const route = await request('routes', { start: id, end: 'pantry' })
  assert.equal(route.response.status, 200)
  assert.deepEqual(route.data.route.points[0], { x: marker.x, z: marker.z })
  assert.ok(route.data.route.meters > 0)
  assert.ok(route.data.route.steps.length > 0)
  assert.equal((await request('routes', { start: id, end: 'archive' })).response.status, 422)
  assert.equal((await request('routes', { start: id, end: id })).response.status, 400)
  assert.equal((await request('routes', { start: 'unrecognized', end: 'pantry' })).response.status, 400)
})
