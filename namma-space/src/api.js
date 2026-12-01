import { categories, roomAt, samplePOIs, sampleSpace } from './space.js'
import { createNavigation, describeRoute } from './navigation.js'
import { searchPOIs } from './search.js'

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
}
const json = (body, status = 200, extra) => Response.json(body, {
  status, headers: { ...headers, 'Cache-Control': 'no-store', ...extra },
})
const fail = (message, status) => json({ error: message }, status)
const columns = 'id, name, category, description, floor, x, z'
const selectPOIs = `SELECT ${columns} FROM pois WHERE space_id = ? AND (owner = '' OR owner = ?) ORDER BY rowid`
const insert = 'INSERT OR IGNORE INTO pois (id, space_id, owner, name, category, description, floor, x, z) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
let spaceCache
const navigationCache = new WeakMap()

export function visitor(request) {
  return request.headers.get('Cookie')?.match(/(?:^|;\s*)namma_session=([a-f0-9]{32})(?:;|$)/)?.[1] ?? ''
}
function cookie(request, id) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `namma_session=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure}`
}
function values(poi, owner, spaceId = sampleSpace.id) {
  return [poi.id, spaceId, owner, poi.name, poi.category, poi.description, poi.floor, poi.x, poi.z]
}
function enrich(space, poi) {
  const room = roomAt(space, poi)
  return { ...poi, y: space.elevation ?? 0, room: room?.id ?? '', roomName: room?.name ?? '', floorName: space.floorName }
}
async function loadSpace(db) {
  let row = await db.prepare('SELECT layout FROM spaces WHERE id = ?').bind(sampleSpace.id).first()
  if (!row) {
    await db.batch([
      db.prepare('INSERT OR IGNORE INTO spaces (id, layout) VALUES (?, ?)').bind(sampleSpace.id, JSON.stringify(sampleSpace)),
      ...samplePOIs.map(poi => db.prepare(insert).bind(...values(poi, ''))),
    ])
    row = await db.prepare('SELECT layout FROM spaces WHERE id = ?').bind(sampleSpace.id).first()
  }
  if (row.layout !== spaceCache?.raw) spaceCache = { raw: row.layout, space: JSON.parse(row.layout) }
  return spaceCache.space
}

async function readBody(request) {
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return null
  const reader = request.body?.getReader()
  if (!reader) return null
  let length = 0
  let data = ''
  const decoder = new TextDecoder()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 4096) { await reader.cancel(); return null }
      data += decoder.decode(value, { stream: true })
    }
    return JSON.parse(data + decoder.decode())
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export async function handleAPI(request, db, captureSpace) {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method
  try {
    if (path === '/api/health' && method === 'GET') {
      await db.prepare('SELECT id FROM spaces LIMIT 1').first()
      return json({ status: 'ok' })
    }
    if (!['/api/space', '/api/pois', '/api/routes'].includes(path)) return fail('Endpoint not found.', 404)
    if (method !== 'GET' && method !== 'POST') return fail('Method not allowed.', 405)
    if ((method === 'GET' && path === '/api/routes') || (method === 'POST' && path === '/api/space')) return fail('Method not allowed.', 405)
    if (method === 'POST' && request.headers.get('Origin') && request.headers.get('Origin') !== url.origin) return fail('Invalid request origin.', 403)

    if (url.searchParams.has('capture') && !captureSpace) return fail('A calibrated capture is required.', 404)
    const space = captureSpace ?? await loadSpace(db)
    let owner = visitor(request)
    const newVisitor = !owner
    if (newVisitor) owner = crypto.randomUUID().replaceAll('-', '')
    const session = newVisitor ? { 'Set-Cookie': cookie(request, owner) } : {}
    const elevation = space.elevation ?? 0
    if (path === '/api/space') return json({ space: { ...space, elevation }, categories }, 200, session)

    if (path === '/api/pois' && method === 'GET') {
      const { results } = await db.prepare(selectPOIs).bind(space.id, owner).all()
      const query = (url.searchParams.get('q') ?? '').slice(0, 120)
      const category = url.searchParams.get('category') || ''
      return json({ pois: searchPOIs(results.map(poi => enrich(space, poi)), query, category) }, 200, session)
    }

    const body = await readBody(request)
    if (!body || typeof body !== 'object') return fail('Send a valid JSON request under 4 KB.', 400)
    let navigation = navigationCache.get(space)
    if (!navigation) {
      navigation = createNavigation(space)
      navigationCache.set(space, navigation)
    }
    if (path === '/api/pois') {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      const description = typeof body.description === 'string' ? body.description.trim() : ''
      const { category, floor, x, y = elevation, z } = body
      if (!name || name.length > 70 || description.length > 350 || typeof category !== 'string' || !Object.hasOwn(categories, category)
        || !Number.isFinite(x) || !Number.isFinite(z) || floor !== space.floor || y !== elevation) return fail('Enter a name, category, valid floor and coordinates on that floor.', 400)
      if (!navigation.walkable({ x, z })) return fail('Place the marker on open floor, clear of walls and furniture.', 422)
      const poi = { id: crypto.randomUUID(), name, category, description, floor, x, z }
      const result = await db.prepare(`
        INSERT INTO pois (id, space_id, owner, name, category, description, floor, x, z)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM pois WHERE space_id = ? AND owner = ?) < 100
      `).bind(...values(poi, owner, space.id), space.id, owner).run()
      if (!result.meta.changes) return fail('This browser has reached its 100-location limit.', 409)
      return json({ poi: enrich(space, poi) }, 201, session)
    }

    const resolve = async endpoint => {
      if (typeof endpoint === 'string' && endpoint.length <= 80) {
        return db.prepare(`SELECT ${columns} FROM pois WHERE space_id = ? AND id = ? AND (owner = '' OR owner = ?)`).bind(space.id, endpoint, owner).first()
      }
      if (endpoint?.floor === space.floor && Number.isFinite(endpoint.x) && Number.isFinite(endpoint.z)
        && (endpoint.y === undefined || endpoint.y === elevation)) {
        return { name: 'Map position', floor: endpoint.floor, x: endpoint.x, z: endpoint.z }
      }
      return null
    }
    const [start, end] = await Promise.all([resolve(body.start), resolve(body.end)])
    if (!start || !end) return fail('Choose a valid starting point and destination.', 400)
    if (start.x === end.x && start.z === end.z) return fail('Choose a destination at a different position from the starting point.', 400)
    if (!navigation.walkable(start) || !navigation.walkable(end)) return fail('Both endpoints must be on open floor, clear of walls and furniture.', 422)
    const points = navigation.path({ x: start.x, z: start.z }, { x: end.x, z: end.z })
    if (!points) return fail('No walkable route connects these locations.', 422)
    return json({ route: { ...describeRoute(points), floor: space.floor, elevation, start: start.name, end: end.name } }, 200, session)
  } catch (error) {
    console.error('Namma Space API:', error)
    return fail('The spatial service is temporarily unavailable. Try again shortly.', 500)
  }
}

export function assetResponse(path, asset) {
  return new Response(asset.body, { headers: {
    ...headers,
    'Content-Type': asset.type,
    'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  } })
}
