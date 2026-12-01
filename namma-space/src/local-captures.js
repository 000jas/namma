import { captureLayout } from './capture-layout.js'
import { categories, roomAt } from './space.js'
import { createNavigation, describeRoute } from './navigation.js'
import { searchPOIs } from './search.js'

const local = id => id?.startsWith('local-')
export { local as isLocalCapture }
let connection
function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('namma-captures', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('jobs', { keyPath: 'id' })
      request.result.createObjectStore('assets')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new Error('Browser storage is unavailable. Allow site storage and retry.'))
  })
  return connection
}
async function transaction(stores, mode, operation) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result
    tx.oncomplete = () => resolve(result)
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('Could not save capture. Check available browser storage.'))
    operation(tx, value => { result = value })
  })
}
function read(store, key) {
  return transaction([store], 'readonly', (tx, done) => {
    const request = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key)
    request.onsuccess = () => done(request.result)
  })
}
export const localJobs = () => read('jobs')
async function job(id) {
  const value = await read('jobs', id)
  if (!value) throw new Error('Capture is missing from this browser. Import the downloaded model again.')
  return value
}
async function update(id, change) {
  let failure
  const result = await transaction(['jobs'], 'readwrite', (tx, done) => {
    const store = tx.objectStore('jobs')
    const request = store.get(id)
    request.onsuccess = () => {
      try {
        if (!request.result) throw new Error('Capture is missing from this browser.')
        const value = request.result
        done(change(value))
        store.put(value)
      } catch (error) { failure = error }
    }
  })
  if (failure) throw failure
  return result
}
export async function importCapture(name, scene, poses, plan) {
  if (!name.trim() || name.length > 70) throw new Error('Enter a space name up to 70 characters.')
  if (!scene || !/\.splat$/i.test(scene.name) || scene.size < 32 || scene.size > 160 * 1024 ** 2 || scene.size % 32) throw new Error('Choose a valid scene.splat under 160 MB.')
  if (!poses || poses.size > 4 * 1024 ** 2) throw new Error('Choose cameras.json under 4 MB.')
  const cameras = JSON.parse(await poses.text())
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  if (!Array.isArray(cameras.cameras) || !cameras.cameras.length || !cameras.cameras.every(p => vector(p.pos) && vector(p.forward) && Math.hypot(...p.forward) > 0)) throw new Error('Camera coordinates are invalid.')
  const bytes = new DataView(await scene.arrayBuffer())
  let visible = false
  for (let i = 0; i < bytes.byteLength; i += 32) {
    for (let j = 0; j < 24; j += 4) {
      const value = bytes.getFloat32(i + j, true)
      if (!Number.isFinite(value) || (j >= 12 && value <= 0)) throw new Error('The model contains invalid Gaussian coordinates or sizes.')
    }
    visible ||= bytes.getUint8(i + 27) > 0
  }
  if (!visible) throw new Error('The model has no visible Gaussians.')
  if (plan && (!/\.(png|jpe?g)$/i.test(plan.name) || plan.size > 15 * 1024 ** 2)) throw new Error('Choose a JPG or PNG floor plan under 15 MB.')
  const id = 'local-' + crypto.randomUUID()
  const value = { id, name: name.trim(), status: 'completed', phase: 'Saved in this browser', created: new Date().toISOString(), calibrated: false, hasPlan: !!plan, pois: [] }
  await transaction(['jobs', 'assets'], 'readwrite', (tx) => {
    tx.objectStore('jobs').add(value)
    tx.objectStore('assets').add({ scene, poses, plan }, id)
  })
  return id
}
const urls = new Map()
export async function localAssets(id) {
  if (!urls.has(id)) {
    const assets = await read('assets', id)
    if (!assets) throw new Error('Saved model is missing. Import the downloaded model again.')
    urls.set(id, { scene: URL.createObjectURL(assets.scene), cameras: URL.createObjectURL(assets.poses), plan: assets.plan ? URL.createObjectURL(assets.plan) : undefined })
  }
  return urls.get(id)
}
addEventListener('pagehide', event => {
  if (event.persisted) return
  for (const assets of urls.values()) for (const url of Object.values(assets)) if (url) URL.revokeObjectURL(url)
  urls.clear()
})
export async function localCaptureAPI(id, action, options = {}) {
  if (options.method === 'DELETE') {
    await transaction(['jobs', 'assets'], 'readwrite', tx => {
      tx.objectStore('jobs').delete(id)
      tx.objectStore('assets').delete(id)
    })
    return { removed: true }
  }
  if (action === 'layout' && options.method === 'PUT') {
    return update(id, value => {
      if (value.calibrated) throw new Error('A navigation layout has already been applied.')
      value.layout = captureLayout(JSON.parse(options.body), id, value.name)
      value.calibrated = true
      return { calibrated: true }
    })
  }
  return { job: await job(id) }
}
export async function localSpatialAPI(id, path, options = {}) {
  const url = new URL(path, 'https://local/')
  const current = await job(id)
  const space = current.layout
  if (!space) throw new Error('Import a measured navigation layout first.')
  const enrich = poi => ({ ...poi, y: 0, floorName: space.floorName, room: roomAt(space, poi)?.id ?? '', roomName: roomAt(space, poi)?.name ?? '' })
  if (url.pathname === '/space') return { space, categories }
  if (url.pathname === '/pois' && options.method !== 'POST') return { pois: searchPOIs(current.pois.map(enrich), url.searchParams.get('q') || '', url.searchParams.get('category') || '') }
  const body = JSON.parse(options.body)
  const navigation = createNavigation(space)
  if (url.pathname === '/pois') {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    if (!name || name.length > 70 || description.length > 350 || !Object.hasOwn(categories, body.category) || body.floor !== space.floor || !Number.isFinite(body.x) || !Number.isFinite(body.z) || (body.y !== undefined && body.y !== 0)) throw new Error('Enter a valid name, category and floor coordinates.')
    if (!navigation.walkable(body)) throw new Error('Place the marker on open floor, clear of walls and furniture.')
    const poi = { id: crypto.randomUUID(), name, description, category: body.category, floor: space.floor, x: body.x, z: body.z }
    return update(id, value => {
      if (value.pois.length >= 100) throw new Error('This capture has reached its 100-location limit.')
      value.pois.push(poi)
      return { poi: enrich(poi) }
    })
  }
  const resolve = endpoint => typeof endpoint === 'string' ? current.pois.find(poi => poi.id === endpoint) : endpoint
  const start = resolve(body.start)
  const end = resolve(body.end)
  for (const point of [start, end]) {
    if (!point || point.floor !== space.floor || !Number.isFinite(point.x) || !Number.isFinite(point.z) || (point.y !== undefined && point.y !== 0) || !navigation.walkable(point)) throw new Error('Choose valid endpoints on open floor.')
  }
  if (start.x === end.x && start.z === end.z) throw new Error('Choose a destination at a different position.')
  const points = navigation.path(start, end)
  if (!points) throw new Error('No walkable route connects these locations.')
  return { route: { ...describeRoute(points), floor: space.floor, elevation: 0, start: start.name || 'Map position', end: end.name || 'Map position' } }
}
