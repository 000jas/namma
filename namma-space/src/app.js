import './style.css'
import { captureAPI, initializeCaptures } from './captures.js'
import { isLocalCapture, localAssets, localSpatialAPI } from './local-captures.js'
import { icon } from './icons.js'

const captureId = new URLSearchParams(location.search).get('capture')
let captureBase = captureId ? '/api/captures/' + encodeURIComponent(captureId) : undefined
const $ = id => document.getElementById(id)
const state = { space: null, categories: {}, pois: [], results: [], selected: null, viewer: null, route: null, mode: 'walk' }
let searchTimer
let searchRequest
let routeRequest
let toastTimer
let placing = false

for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon)
initializeCaptures(captureId)
$('office-link').hidden = !import.meta.env.VITE_PUBLIC_DEMO
if (!captureId) {
  const activeLink = import.meta.env.VITE_PUBLIC_DEMO && !new URLSearchParams(location.search).has('studio') ? 'office-link' : 'sample-link'
  $(activeLink).setAttribute('aria-current', 'page')
}

async function api(path, options = {}) {
  if (isLocalCapture(captureId)) return localSpatialAPI(captureId, path, options)
  const url = new URL(`/api/${path}`, location.origin)
  if (captureId) url.searchParams.set('capture', captureId)
  const response = await fetch(url, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || 'The spatial service is unavailable. Please try again.')
  return data
}
const post = (path, data, signal) => api(path, { method: 'POST', body: JSON.stringify(data), signal })
function text(tag, content, className) {
  const el = document.createElement(tag)
  el.textContent = content
  if (className) el.className = className
  return el
}
function elementWithIcon(tag, name, className) {
  const el = document.createElement(tag)
  if (className) el.className = className
  el.innerHTML = icon(name)
  return el
}
function option(value, label) {
  const el = document.createElement('option')
  el.value = value
  el.textContent = label
  return el
}
function notify(message) {
  clearTimeout(toastTimer)
  $('toast').textContent = message
  $('toast').hidden = false
  toastTimer = setTimeout(() => { $('toast').hidden = true }, 3300)
}
function mapMessage(message) {
  $('map-message').textContent = message
  $('map-message').hidden = !message
}
function categoryIcon(poi) {
  const category = state.categories[poi.category]
  const el = elementWithIcon('span', category?.icon ?? 'pin', 'category-icon')
  el.style.setProperty('--pin', category?.color ?? '#08796e')
  return el
}
function resultMessage(message, retry) {
  const row = text('p', message, 'list-message')
  $('results').replaceChildren(row)
  if (retry) {
    const button = text('button', 'Retry', 'secondary retry')
    button.addEventListener('click', retry)
    $('results').append(button)
  }
}
function renderList() {
  $('count').textContent = state.results.length
  if (!state.results.length) {
    resultMessage('No locations found. Try another search or category.')
    return
  }
  const fragment = document.createDocumentFragment()
  for (const poi of state.results) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'result'
    button.setAttribute('aria-pressed', String(poi.id === state.selected?.id))
    const description = document.createElement('span')
    const context = poi.roomName && poi.roomName !== poi.name && !poi.name.startsWith(poi.roomName) ? poi.roomName : poi.floorName
    description.append(text('strong', poi.name), text('small', `${poi.category} · ${context}`))
    button.append(categoryIcon(poi), description, elementWithIcon('span', 'chevron', 'result-chevron'))
    button.addEventListener('click', () => select(poi, true))
    fragment.append(button)
  }
  const scroll = $('results').scrollTop
  const focus = $('results').contains(document.activeElement)
  $('results').replaceChildren(fragment)
  if (focus) $('results').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
  $('results').scrollTop = scroll
}
function showDetail() {
  const detail = $('detail')
  const poi = state.selected
  detail.hidden = !poi || !$('route-panel').hidden || placing
  if (detail.hidden) return
  const heading = document.createElement('div')
  heading.className = 'detail-heading'
  const title = document.createElement('div')
  title.append(text('h2', poi.name), text('small', [poi.category, poi.roomName, poi.floorName].filter(Boolean).join(' · ')))
  const close = elementWithIcon('button', 'close', 'icon-btn detail-close')
  close.type = 'button'
  close.setAttribute('aria-label', 'Close location details')
  close.addEventListener('click', () => select(null))
  heading.append(categoryIcon(poi), title, close)
  const route = elementWithIcon('button', 'route', 'detail-route')
  route.type = 'button'
  route.append(' Navigate')
  route.addEventListener('click', () => {
    switchPanel('route')
    if ($('start').value === poi.id) $('start').value = ''
    $('end').value = poi.id
    clearRoute()
    $('start').focus()
  })
  detail.replaceChildren(heading)
  if (poi.description) detail.append(text('p', poi.description))
  const footer = document.createElement('div')
  footer.className = 'detail-footer'
  footer.append(text('span', `X ${poi.x.toFixed(2)} · Y ${poi.y.toFixed(2)} · Z ${poi.z.toFixed(2)} m`), route)
  detail.append(footer)
}
function select(poi, focus = false) {
  state.selected = poi
  state.viewer?.highlight(poi?.id)
  if (focus && poi && state.viewer && !state.viewer.focus(poi)) {
    setMode('orbit')
    state.viewer.focus(poi)
  }
  showDetail()
  renderList()
}
function switchPanel(panel) {
  const route = panel === 'route'
  $('explore-panel').hidden = route
  $('route-panel').hidden = !route
  $('explore-tab').setAttribute('aria-pressed', String(!route))
  $('route-tab').setAttribute('aria-pressed', String(route))
  showDetail()
}
function endpoints() {
  for (const [id, label] of [['start', 'Select a starting point'], ['end', 'Select a destination']]) {
    const control = $(id)
    const previous = control.value || (!control.options.length && id === 'start' ? 'reception-desk' : '')
    control.replaceChildren(option('', label), ...state.pois.map(poi => option(poi.id, poi.name)))
    control.value = state.pois.some(poi => poi.id === previous) ? previous : ''
  }
}
function refreshMarkers() {
  state.viewer?.setMarkers(state.pois, state.categories, icon)
  endpoints()
}
function queueSearch() {
  searchRequest?.abort()
  clearTimeout(searchTimer)
  searchTimer = setTimeout(runSearch, 180)
}
async function runSearch() {
  if (!state.space) return
  searchRequest?.abort()
  const request = new AbortController()
  searchRequest = request
  const query = $('search').value.trim()
  const filter = $('category').value
  $('results-heading').textContent = query ? 'Search results' : 'Points of interest'
  if (!query && !filter) {
    state.results = state.pois
    $('results').removeAttribute('aria-busy')
    renderList()
    return
  }
  $('results').setAttribute('aria-busy', 'true')
  try {
    const data = await api(`pois?${new URLSearchParams({ q: query, category: filter })}`, { signal: request.signal })
    if (request.signal.aborted) return
    state.results = data.pois
    renderList()
  } catch (error) {
    if (request.signal.aborted) return
    $('count').textContent = ''
    resultMessage(error.message, runSearch)
  } finally {
    if (searchRequest === request) $('results').removeAttribute('aria-busy')
  }
}
function clearRoute() {
  routeRequest?.abort()
  routeRequest = null
  state.route = null
  state.viewer?.setRoute(null)
  $('route-legend').hidden = true
  $('clear-route').hidden = true
  $('directions').replaceChildren()
  $('calculate').disabled = !state.pois.length
}
function showRoute(route) {
  $('directions').replaceChildren()
  const summary = document.createElement('div')
  summary.className = 'route-summary'
  const title = elementWithIcon('div', 'route')
  title.append(text('strong', `${route.meters} m`))
  const info = elementWithIcon('div', 'time')
  info.append(text('span', `${route.seconds} sec walk`))
  summary.append(title, info)
  const steps = document.createElement('ol')
  steps.className = 'steps'
  for (const step of route.steps) {
    const item = document.createElement('li')
    item.append(text('span', step.text), text('small', `${step.meters} m`))
    steps.append(item)
  }
  steps.append(text('li', `Arrive at ${route.end}`))
  const preview = text('button', 'Walk from start', 'secondary walk-route')
  preview.type = 'button'
  preview.disabled = !state.viewer
  preview.addEventListener('click', () => {
    setPlacement(false)
    setMode('walk')
    state.viewer.beginRoute()
  })
  $('directions').append(summary, preview, text('h3', 'Walking directions'), steps)
}
function setMode(mode) {
  if (!state.viewer) return
  state.mode = mode
  const walk = mode === 'walk'
  $('walk').setAttribute('aria-pressed', String(walk))
  $('orbit').setAttribute('aria-pressed', String(!walk))
  $('movement').hidden = !walk
  $('minimap').hidden = !walk
  $('camera-hints').replaceChildren(elementWithIcon('span', 'mouse'), walk ? ' Drag to look · Click floor or use WASD to move' : ' Drag to orbit · Scroll to zoom')
  state.viewer.setMode(mode)
}
function setPlacement(on) {
  placing = on
  $('placement').hidden = !on
  $('add').setAttribute('aria-pressed', String(on))
  state.viewer?.placement(on)
  showDetail()
}
function openLocationForm(point) {
  setPlacement(false)
  $('poi-form').reset()
  $('poi-error').hidden = true
  $('poi-position').textContent = `${state.space.floorName} · Y ${state.space.elevation.toFixed(2)} m`
  $('poi-x').value = point?.x ?? ''
  $('poi-z').value = point?.z ?? ''
  $('add-dialog').showModal()
  $('poi-name').focus()
}
function pick(point) {
  if (point) openLocationForm(point)
  else notify('Choose open floor clear of walls and furniture.')
}

$('explore-tab').addEventListener('click', () => switchPanel('explore'))
$('route-tab').addEventListener('click', () => switchPanel('route'))
$('search').addEventListener('input', queueSearch)
$('search').addEventListener('keydown', async event => {
  if (event.key !== 'Enter') return
  event.preventDefault()
  clearTimeout(searchTimer)
  await runSearch()
  $('results').querySelector('.result')?.click()
})
$('category').addEventListener('change', queueSearch)
$('start').addEventListener('change', clearRoute)
$('end').addEventListener('change', clearRoute)
$('clear-route').addEventListener('click', () => { clearRoute(); $('calculate').focus() })
$('orbit').addEventListener('click', () => setMode('orbit'))
$('minimap').addEventListener('click', () => { setMode('orbit'); $('orbit').focus() })
$('walk').addEventListener('click', () => { setPlacement(false); setMode('walk') })
$('face-north').addEventListener('click', () => state.viewer?.faceNorth())
$('reset').addEventListener('click', () => state.viewer?.reset())
$('zoom-in').addEventListener('click', () => state.viewer?.zoom(.82))
$('zoom-out').addEventListener('click', () => state.viewer?.zoom(1.22))
$('add').addEventListener('click', () => setPlacement(!placing))
$('enter-coordinates').addEventListener('click', () => openLocationForm())
$('cancel-placement').addEventListener('click', () => setPlacement(false))
$('help').addEventListener('click', () => $('help-dialog').showModal())
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => {
    if (button.dataset.close !== 'add-dialog' || !$('save').disabled) $(button.dataset.close).close()
  })
}
$('add-dialog').addEventListener('cancel', event => { if ($('save').disabled) event.preventDefault() })
document.addEventListener('keydown', event => {
  if (event.code === 'Escape' && placing) setPlacement(false)
  if (document.querySelector('dialog[open]') || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return
  if (state.viewer?.key(event.code, true)) event.preventDefault()
})
document.addEventListener('keyup', event => state.viewer?.key(event.code, false))
for (const button of document.querySelectorAll('[data-move]')) {
  button.addEventListener('pointerdown', event => {
    button.setPointerCapture(event.pointerId)
    state.viewer?.key(button.dataset.move, true)
  })
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(event, () => state.viewer?.key(button.dataset.move, false))
  }
  button.addEventListener('click', event => {
    if (event.detail !== 0) return
    state.viewer?.key(button.dataset.move, true)
    setTimeout(() => state.viewer?.key(button.dataset.move, false), 180)
  })
}
$('route-form').addEventListener('submit', async event => {
  event.preventDefault()
  clearRoute()
  const start = $('start').value
  const end = $('end').value
  if (!start || !end) return
  if (start === end) {
    $('directions').append(text('p', 'Choose a different starting point and destination.', 'error'))
    return
  }
  routeRequest = new AbortController()
  const request = routeRequest
  $('calculate').disabled = true
  $('directions').append(text('p', 'Calculating a walkable route…', 'list-message'))
  try {
    const data = await post('routes', { start, end }, request.signal)
    if (request.signal.aborted) return
    state.route = data.route
    setPlacement(false)
    setMode('orbit')
    state.viewer?.reset()
    state.viewer?.setRoute(state.route)
    $('route-legend').hidden = false
    $('clear-route').hidden = false
    showRoute(state.route)
  } catch (error) {
    if (!request.signal.aborted) $('directions').replaceChildren(text('p', error.message, 'error'))
  } finally {
    if (routeRequest === request) $('calculate').disabled = false
  }
})
$('poi-form').addEventListener('submit', async event => {
  event.preventDefault()
  if ($('save').disabled) return
  const { name, category, description, x, z } = Object.fromEntries(new FormData(event.currentTarget))
  $('save').disabled = true
  $('save').textContent = 'Saving…'
  $('poi-error').hidden = true
  try {
    const { poi } = await post('pois', { name, category, description, x: Number(x), y: state.space.elevation, z: Number(z), floor: state.space.floor })
    state.pois.push(poi)
    refreshMarkers()
    $('search').value = ''
    $('category').value = ''
    switchPanel('explore')
    await runSearch()
    select(poi, true)
    $('results').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
    $('add-dialog').close()
    notify('Location saved.')
  } catch (error) {
    $('poi-error').textContent = error.message
    $('poi-error').hidden = false
  } finally {
    $('save').disabled = false
    $('save').textContent = 'Save location'
  }
})

async function initialize() {
  mapMessage('Loading indoor model…')
  resultMessage('Loading locations…')
  try {
    if (import.meta.env.VITE_PUBLIC_DEMO && !captureId && !new URLSearchParams(location.search).has('studio')) {
      await api('space')
      $('space-heading').textContent = 'Office capture'
      $('floor-summary').textContent = 'RoomSplat'
      $('add').hidden = true
      for (const selector of ['.tabs', '.search-label', '.search-wrap', '.filter-line', '.list-title', '.view-tabs', '.camera-dock']) document.querySelector(selector).hidden = true
      resultMessage('Explore the office scan, or open the studio floor plan for walking directions.')
      const studio = text('a', 'Open navigable studio', 'secondary')
      studio.href = '/?studio=1'
      $('results').append(studio)
      $('camera-hints').textContent = 'Drag to orbit · Right-drag to pan · Scroll to zoom'
      const { openCapturePreview } = await import('./capture-viewer.js')
      await openCapturePreview($('viewport'), '/demo')
      mapMessage('')
      return
    }
    if (captureId) {
      if (isLocalCapture(captureId)) captureBase = await localAssets(captureId)
      const { job } = await captureAPI('/' + encodeURIComponent(captureId))
      $('space-heading').textContent = job.name
      if (job.status !== 'completed') throw new Error('This capture is not ready. Check its status in Captures.')
      if (!job.calibrated) {
        $('floor-summary').textContent = 'Captured space'
        for (const selector of ['.tabs', '.search-label', '.search-wrap', '.filter-line', '.list-title', '.view-tabs', '.camera-dock']) {
          document.querySelector(selector).hidden = true
        }
        $('camera-hints').textContent = 'Drag to orbit · Right-drag to pan · Scroll to zoom'
        resultMessage('Add a measured navigation layout to place POIs and plan walkable routes.')
        const calibrate = text('button', 'Import navigation layout', 'secondary retry')
        calibrate.addEventListener('click', () => {
          $('capture-floor-plan').hidden = !job.hasPlan
          $('calibrate-dialog').showModal()
        })
        $('results').append(calibrate)
        try {
          mapMessage('Loading reconstructed model…')
          const { openCapturePreview } = await import('./capture-viewer.js')
          await openCapturePreview($('viewport'), captureBase)
          mapMessage('')
        } catch (error) {
          console.error(error)
          mapMessage('The capture could not load. Check WebGL 2 support and retry.')
        }
        return
      }
    }
    const { space, categories } = await api('space')
    const { pois } = await api('pois')
    state.space = space
    state.categories = categories
    state.pois = pois
    $('space-heading').textContent = space.name
    $('floor-summary').textContent = space.floorName
    const options = () => Object.keys(categories).map(category => option(category, category))
    $('category').replaceChildren(option('', 'All categories'), ...options())
    $('poi-category').replaceChildren(...options())
    await runSearch()
    try {
      const { createViewer } = await import('./viewer.js')
      state.viewer = await createViewer({
        host: $('viewport'), markerHost: $('markers'), needle: $('north-needle'), minimap: $('floor-map'), space, captureBase,
        onSelect: poi => { switchPanel('explore'); select(poi) }, onPlace: pick,
        onError: message => { mapMessage(message); $('add').disabled = true },
      })
      setMode(state.mode)
      mapMessage('')
      $('add').disabled = false
    } catch (error) {
      console.error(error)
      mapMessage(captureBase ? 'The capture could not load. Search and walking directions are still available.' : 'WebGL 2 is unavailable. Search and walking directions are still available.')
      for (const id of ['orbit', 'walk', 'reset', 'zoom-in', 'zoom-out', 'face-north']) $(id).disabled = true
    }
    refreshMarkers()
    $('calculate').disabled = !pois.length
  } catch (error) {
    mapMessage(error.message)
    resultMessage(error.message, initialize)
  }
}
initialize()
