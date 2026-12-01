import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createNavigation } from './navigation.js'
import { buildStudio } from './studio-scene.js'
import { createMinimap } from './minimap.js'

const up = new T.Vector3(0, 1, 0)
const cameraAngle = new T.Vector3(17, 33, 34).normalize()
const keys = {
  KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
}
const { clamp, lerp } = T.MathUtils
const ease = value => value * value * (3 - 2 * value)
const length = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const yawTo = (from, to) => Math.atan2(from.x - to.x, from.z - to.z)
const nearestAngle = (from, to) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from))
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const routeBlue = '#2468d3'
const finishOrange = '#ad5c26'

function groundChevron(size) {
  const shape = new T.Shape()
  shape.moveTo(-size, -size * .45)
  shape.lineTo(0, size * .80)
  shape.lineTo(size, -size * .45)
  shape.lineTo(size, -size)
  shape.lineTo(0, size * .20)
  shape.lineTo(-size, -size)
  shape.closePath()
  return new T.ShapeGeometry(shape)
}

function groundMesh(geometry, color, x, y, z, yaw = 0) {
  const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color, toneMapped: false }))
  mesh.rotation.set(-Math.PI / 2, 0, yaw, 'YXZ')
  mesh.position.set(x, y, z)
  return mesh
}

export async function createViewer({ host, markerHost, needle, minimap, space, captureBase, onSelect, onPlace, onError }) {
  const collision = createNavigation(space)
  const ground = space.elevation ?? 0
  const eye = ground + 1.65
  const flat = ({ x, z }, y = ground) => new T.Vector3(x, y, z)
  const home = { x: space.entrance.x - 1.4, z: .95 }
  const start = !captureBase && collision.walkable(home) ? home : space.entrance
  const homeYaw = start === home ? -1.38 : 0
  const center = new T.Vector3((space.bounds.minX + space.bounds.maxX) / 2, ground, (space.bounds.minZ + space.bounds.maxZ) / 2)
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', 'Interactive 3D floor plan')
  host.append(canvas)

  const scene = new T.Scene()
  const ambient = new T.HemisphereLight('#f9f8ee', '#bdc3bb', 2.1)
  const sun = new T.DirectionalLight('#fff0d8', 2.1)
  sun.position.set(-16, 23, 12)
  sun.castShadow = true
  sun.shadow.mapSize.set(1536, 1536)
  Object.assign(sun.shadow.camera, { left: -23, right: 23, top: 23, bottom: -23, near: 1, far: 85 })
  sun.shadow.normalBias = .035
  sun.shadow.bias = -.00015
  const bounce = new T.DirectionalLight('#e0eeff', .5)
  bounce.position.set(1, 3, -9)
  scene.add(ambient, sun, bounce)

  const catcher = new T.Mesh(new T.PlaneGeometry(180, 180), new T.ShadowMaterial({ opacity: .23 }))
  catcher.rotation.x = -Math.PI / 2
  catcher.position.y = ground - .418
  catcher.receiveShadow = true
  if (!captureBase) scene.add(catcher)
  const camera = new T.PerspectiveCamera(62, 1, .04, 150)
  camera.position.copy(flat(start, eye))
  let studio
  try {
    if (captureBase) {
      const { loadCalibratedCapture } = await import('./capture-viewer.js')
      studio = await loadCalibratedCapture(scene, space, captureBase, renderer, camera)
    } else studio = buildStudio(scene, space)
  } catch (error) {
    renderer.dispose()
    canvas.remove()
    throw error
  }
  const orbit = new OrbitControls(camera, canvas)
  orbit.enableDamping = true
  orbit.dampingFactor = .12
  orbit.minDistance = 8
  orbit.maxDistance = captureBase ? 190 : 108
  orbit.minPolarAngle = .07
  orbit.maxPolarAngle = Math.PI * .44
  orbit.maxTargetRadius = 30
  orbit.target.copy(center)
  orbit.cursor.copy(center)
  orbit.enabled = false
  const look = { yaw: homeYaw, pitch: -.055, toYaw: homeYaw, toPitch: -.055 }
  const motion = new Set()
  const raycaster = new T.Raycaster()
  const ndc = new T.Vector2()
  const projected = new T.Vector3()
  const forward = new T.Vector3()
  const lateral = new T.Vector3()
  const move = new T.Vector3()
  const routes = new T.Group()
  const pins = new T.Group()
  const cursor = new T.Group()
  cursor.add(
    groundMesh(new T.RingGeometry(.20, .235, 40), '#ffffff', 0, 0, 0),
    groundMesh(groundChevron(.115), '#ffffff', 0, .004, 0),
  )
  cursor.visible = false
  const overlay = studio.depthScene ?? scene
  overlay.add(routes, pins, cursor)
  const drawMap = createMinimap(minimap, space)
  const anchorGeometry = new T.RingGeometry(.11, .148, 24)
  let marks = []
  let selected
  let activeRoute
  let mode = 'walk'
  let placement = false
  let activeDrag
  let hover
  let transition
  let dirty = true
  let w = 0
  let h = 0
  let elapsedFrame = performance.now()
  let stopped = false
  let redrawUntil = 0

  function overviewDistance() {
    const { minX, maxX, minZ, maxZ } = space.bounds
    const base = captureBase ? Math.max(8, Math.hypot(maxX - minX, maxZ - minZ) * 1.18) : 43
    return Math.min(orbit.maxDistance, base / Math.min(camera.aspect / 1.35, 1))
  }
  function animateOrbit(position, target, immediate = false) {
    transition = {
      from: camera.position.clone(), to: position, targetFrom: orbit.target.clone(), targetTo: target,
      started: performance.now(), duration: 540,
    }
    if (immediate || reducedMotion()) updateOrbit(transition.started + transition.duration)
    dirty = true
  }
  function updateOrbit(time) {
    const { from, to, targetFrom, targetTo, started, duration } = transition
    const amount = clamp((time - started) / duration, 0, 1)
    camera.position.lerpVectors(from, to, ease(amount))
    orbit.target.lerpVectors(targetFrom, targetTo, ease(amount))
    orbit.update()
    if (amount === 1) transition = null
  }
  function setLook(yaw, pitch) {
    Object.assign(look, { yaw, pitch, toYaw: yaw, toPitch: pitch })
    camera.rotation.set(pitch, yaw, 0, 'YXZ')
    dirty = true
  }
  function applyMode() {
    const walk = mode === 'walk'
    orbit.enabled = !walk
    studio.setWalkMode(walk)
    catcher.visible = !walk
    sun.intensity = walk ? 1.12 : 2.1
    ambient.intensity = walk ? 2.15 : 1.9
    canvas.classList.toggle('walking', walk)
    canvas.setAttribute('aria-label', walk ? 'First-person view of the studio' : 'Interactive 3D floor plan')
    renderer.shadowMap.needsUpdate = true
    camera.fov = walk ? 62 : 41
    camera.updateProjectionMatrix()
    dirty = true
  }
  function reset() {
    transition = null
    motion.clear()
    if (mode === 'walk') {
      camera.position.copy(flat(start, eye))
      setLook(homeYaw, -.055)
      camera.fov = 62
      camera.updateProjectionMatrix()
    } else animateOrbit(center.clone().addScaledVector(cameraAngle, overviewDistance()), center)
  }
  function syncSize() {
    const bounds = host.getBoundingClientRect()
    w = Math.max(bounds.width, 1)
    h = Math.max(bounds.height, 1)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    dirty = true
  }
  applyMode()
  setLook(homeYaw, -.055)
  const observer = new ResizeObserver(syncSize)
  observer.observe(host)
  syncSize()
  orbit.addEventListener('change', () => { dirty = true })
  orbit.addEventListener('start', () => { transition = null })
  window.addEventListener('blur', () => motion.clear())
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    stopped = true
    observer.disconnect()
    onError('The 3D context was lost. Reload to reopen the model.')
  })

  function hitFloor(pointer) {
    const rect = canvas.getBoundingClientRect()
    ndc.set((pointer.x - rect.left) / w * 2 - 1, -((pointer.y - rect.top) / h * 2 - 1))
    camera.updateMatrixWorld()
    raycaster.setFromCamera(ndc, camera)
    const hit = raycaster.intersectObjects(studio.floors, false)[0]
    if (!hit) return null
    const point = { x: Math.round(hit.point.x * 100) / 100, z: Math.round(hit.point.z * 100) / 100 }
    if (!collision.walkable(point)) return null
    raycaster.far = hit.distance - .015
    const blocked = raycaster.intersectObjects(studio.occluders, false).length > 0
    raycaster.far = Infinity
    return blocked ? null : point
  }
  function walkTarget(point) {
    return point && length(camera.position, point) < 5.8 && length(camera.position, point) > .22
      && collision.openSegment(camera.position, point)
  }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    activeDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, total: 0 }
    if (mode === 'walk') canvas.setPointerCapture(event.pointerId)
  })
  canvas.addEventListener('pointermove', event => {
    hover = { x: event.clientX, y: event.clientY }
    if (mode === 'walk' || placement) dirty = true
    if (activeDrag?.id !== event.pointerId) return
    const dx = event.clientX - activeDrag.x
    const dy = event.clientY - activeDrag.y
    activeDrag.total += Math.abs(dx) + Math.abs(dy)
    activeDrag.x = event.clientX
    activeDrag.y = event.clientY
    if (mode === 'walk' && activeDrag.total >= 5) {
      transition = null
      look.toYaw -= dx * .0037
      look.toPitch = clamp(look.toPitch - dy * .0037, -1.25, 1.25)
    }
  })
  canvas.addEventListener('pointerleave', () => { hover = null; dirty = true })
  canvas.addEventListener('pointerup', event => {
    const click = activeDrag?.id === event.pointerId && activeDrag.total < 5
    activeDrag = null
    dirty = true
    if (!click || (!placement && mode !== 'walk')) return
    const point = hitFloor({ x: event.clientX, y: event.clientY })
    if (placement) onPlace(point)
    else if (walkTarget(point)) animateWalk([camera.position, point], look.toYaw, look.toPitch, true)
  })
  canvas.addEventListener('pointercancel', () => { activeDrag = null; hover = null; dirty = true })
  canvas.addEventListener('wheel', event => {
    if (mode !== 'walk' || !event.deltaY) return
    event.preventDefault()
    zoom(Math.exp(clamp(event.deltaY * .0011, -.2, .2)))
  }, { passive: false })

  function setMode(next) {
    if (mode === next) return
    mode = next
    transition = null
    motion.clear()
    applyMode()
    if (mode === 'orbit') animateOrbit(center.clone().addScaledVector(cameraAngle, overviewDistance()), center, true)
    else reset()
  }
  function animateWalk(path, yaw, pitch, short = false) {
    const fromYaw = look.yaw
    const toYaw = nearestAngle(fromYaw, yaw)
    if (reducedMotion()) {
      camera.position.copy(flat(path.at(-1), eye))
      setLook(toYaw, pitch)
      return
    }
    const points = path.map(point => flat(point, eye))
    const distances = [0]
    for (let index = 1; index < points.length; index++) {
      distances.push(distances.at(-1) + length(points[index - 1], points[index]))
    }
    const total = distances.at(-1)
    transition = {
      points, distances, total, fromYaw, toYaw, fromPitch: look.pitch, pitch,
      started: performance.now(), duration: short ? clamp(180 + total * 93, 210, 690) : clamp(530 + total * 110, 540, 3600),
    }
    dirty = true
  }
  function updateWalk(time) {
    const { points, distances, total, fromYaw, toYaw, fromPitch, pitch, started, duration } = transition
    const amount = clamp((time - started) / duration, 0, 1)
    const travelled = total * ease(amount)
    const index = distances.findIndex(distance => distance >= travelled)
    if (index > 0) {
      camera.position.lerpVectors(points[index - 1], points[index], (travelled - distances[index - 1]) / (distances[index] - distances[index - 1]))
    } else camera.position.copy(points[0])
    setLook(lerp(fromYaw, toYaw, ease(amount)), lerp(fromPitch, pitch, ease(amount)))
    if (amount === 1) transition = null
  }
  function focus(poi) {
    if (mode === 'orbit') {
      const target = flat(poi, ground + .15)
      animateOrbit(target.clone().addScaledVector(cameraAngle, Math.min(28, overviewDistance() * .63)), target)
      return true
    }
    const position = camera.position
    let choice
    const current = { x: position.x, z: position.z }
    const distance = length(current, poi)
    if (distance > .75 && distance < 5 && collision.openSegment(current, poi)) choice = { path: [current], point: current }
    else {
      const candidates = []
      for (const radius of [1.9, 1.15]) {
        for (let index = 0; index < 12; index++) {
          const angle = index * Math.PI / 6
          const point = { x: poi.x + Math.cos(angle) * radius, z: poi.z + Math.sin(angle) * radius }
          if (collision.openSegment(point, poi)) candidates.push(point)
        }
      }
      candidates.push(poi)
      for (const point of candidates.sort((a, b) => length(a, current) - length(b, current))) {
        const path = collision.path(current, point)
        if (path) { choice = { path, point }; break }
      }
    }
    if (!choice) return false
    motion.clear()
    animateWalk(choice.path, length(choice.point, poi) > .05 ? yawTo(choice.point, poi) : look.yaw, -.13)
    return true
  }
  function zoom(factor) {
    if (mode === 'walk') {
      camera.fov = clamp(camera.fov * factor, 30, 83)
      camera.updateProjectionMatrix()
      dirty = true
    } else {
      const offset = camera.position.clone().sub(orbit.target)
      offset.setLength(clamp(offset.length() * factor, orbit.minDistance, orbit.maxDistance))
      animateOrbit(orbit.target.clone().add(offset), orbit.target.clone())
    }
  }

  function setMarkers(pois, categoryInfo, icon) {
    markerHost.replaceChildren()
    for (const { anchor } of marks) anchor.material.dispose()
    pins.clear()
    marks = pois.map(poi => {
      const category = categoryInfo[poi.category]
      const color = category?.color ?? '#08796e'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'map-pin'
      button.style.setProperty('--pin', color)
      button.innerHTML = `<span class="pin-icon">${icon(category?.icon)}</span><span class="pin-label"></span>`
      button.lastElementChild.textContent = poi.name
      button.setAttribute('aria-label', poi.name)
      button.addEventListener('click', () => onSelect(poi))
      markerHost.append(button)
      const anchor = groundMesh(anchorGeometry, color, poi.x, (poi.y ?? ground) + .015, poi.z)
      pins.add(anchor)
      return { poi, button, anchor }
    })
    highlight(selected)
  }
  function highlight(id) {
    selected = id
    for (const { poi, button, anchor } of marks) {
      const active = poi.id === selected
      button.classList.toggle('selected', active)
      button.setAttribute('aria-pressed', String(active))
      anchor.scale.setScalar(active ? 1.8 : 1)
    }
    dirty = true
  }
  function markerVisible(anchor) {
    const origin = camera.position
    raycaster.set(origin, projected.copy(anchor).sub(origin).normalize())
    raycaster.far = origin.distanceTo(anchor) - .025
    const visible = raycaster.intersectObjects(studio.occluders, false).length === 0
    raycaster.far = Infinity
    return visible
  }
  function setRoute(route) {
    activeRoute = route
    for (const child of [...routes.children]) {
      routes.remove(child)
      child.geometry.dispose()
      child.material.dispose()
    }
    if (route) {
      const points = route.points
      const layer = ground + .032
      const add = (geometry, color, point, elevation, yaw) => {
        routes.add(groundMesh(geometry, color, point.x, elevation, point.z, yaw))
      }
      for (const [width, color, y] of [[.36, '#faffff', layer], [.24, routeBlue, layer + .005]]) {
        for (const [index, point] of points.entries()) {
          add(new T.CircleGeometry(width / 2, 20), color, point, y)
          const next = points[index + 1]
          if (!next) break
          const midpoint = { x: (point.x + next.x) / 2, z: (point.z + next.z) / 2 }
          add(new T.PlaneGeometry(width, length(point, next)), color, midpoint, y, yawTo(point, next))
          if (color !== routeBlue) continue
          const distance = length(point, next)
          for (let offset = .65; offset < distance - .3; offset += 1.55) {
            const position = { x: lerp(point.x, next.x, offset / distance), z: lerp(point.z, next.z, offset / distance) }
            add(groundChevron(.084), '#fff', position, y + .004, yawTo(point, next))
          }
        }
      }
      for (const [point, color] of [[points[0], routeBlue], [points.at(-1), finishOrange]]) {
        add(new T.CircleGeometry(.29, 32), '#fff', point, layer + .014)
        add(new T.CircleGeometry(.22, 32), color, point, layer + .018)
        add(new T.CircleGeometry(.105, 20), '#fff', point, layer + .021)
        const post = new T.Mesh(new T.CylinderGeometry(.026, .033, .50, 12), new T.MeshBasicMaterial({ color, toneMapped: false }))
        post.position.copy(flat(point, ground + .25))
        const cap = new T.Mesh(new T.SphereGeometry(.078, 12, 8), new T.MeshBasicMaterial({ color, toneMapped: false }))
        cap.position.copy(flat(point, ground + .52))
        routes.add(post, cap)
      }
    }
    dirty = true
  }
  function beginRoute() {
    if (!activeRoute?.points.length) return
    const [start, next] = activeRoute.points
    transition = null
    motion.clear()
    camera.position.copy(flat(start, eye))
    setLook(next ? yawTo(start, next) : homeYaw, -.21)
  }
  function key(code, on) {
    if (!keys[code] || mode !== 'walk') return false
    if (on) {
      transition = null
      motion.add(code)
    } else motion.delete(code)
    return true
  }
  function faceNorth() {
    if (mode === 'walk') animateWalk([camera.position], 0, look.pitch, true)
    else {
      const offset = camera.position.clone().sub(orbit.target)
      offset.z = Math.hypot(offset.x, offset.z)
      offset.x = 0
      animateOrbit(orbit.target.clone().add(offset), orbit.target.clone())
    }
  }
  function render(time) {
    if (stopped) return
    requestAnimationFrame(render)
    const dt = Math.min(.035, (time - elapsedFrame) / 1000)
    elapsedFrame = time
    if (mode === 'orbit') {
      if (transition) updateOrbit(time)
      else orbit.update()
    } else if (transition) updateWalk(time)
    else {
      if (Math.abs(look.yaw - look.toYaw) + Math.abs(look.pitch - look.toPitch) > .0001) {
        const alpha = 1 - Math.exp(-dt * 21)
        look.yaw += (look.toYaw - look.yaw) * alpha
        look.pitch += (look.toPitch - look.pitch) * alpha
        camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ')
        dirty = true
      }
      if (motion.size) {
        const moving = new Set([...motion].map(code => keys[code]))
        const advance = Number(moving.has('forward')) - Number(moving.has('back'))
        const strafe = Number(moving.has('right')) - Number(moving.has('left'))
        forward.set(-Math.sin(look.yaw), 0, -Math.cos(look.yaw))
        lateral.crossVectors(forward, up)
        move.copy(forward).multiplyScalar(advance).addScaledVector(lateral, strafe).normalize().multiplyScalar(dt * 2.45)
        const { x, z } = camera.position
        if (move.x && collision.openSegment({ x, z }, { x: x + move.x, z })) camera.position.x += move.x
        if (move.z && collision.openSegment(camera.position, { x: camera.position.x, z: z + move.z })) camera.position.z += move.z
        dirty ||= camera.position.x !== x || camera.position.z !== z
      }
    }
    if (dirty && captureBase) redrawUntil = time + 850
    if (!dirty && time > redrawUntil) return
    const point = hover && !activeDrag && !transition && (placement || mode === 'walk') ? hitFloor(hover) : null
    cursor.visible = Boolean(placement ? point : walkTarget(point))
    cursor.children[1].visible = !placement
    canvas.classList.toggle('walk-target', cursor.visible && !placement)
    if (cursor.visible) {
      cursor.position.copy(flat(point, ground + .054))
      cursor.rotation.y = yawTo(camera.position, point)
    }
    renderer.render(scene, camera)
    if (captureBase) {
      renderer.autoClear = false
      renderer.clearDepth()
      renderer.render(overlay, camera)
      renderer.autoClear = true
    }
    camera.getWorldDirection(forward)
    needle.style.transform = `rotate(${-Math.atan2(forward.x, -forward.z)}rad)`
    if (mode === 'walk') drawMap(camera.position, forward, activeRoute, marks.find(mark => mark.poi.id === selected)?.poi)
    for (const { poi, button } of marks) {
      const anchor = flat(poi, (poi.y ?? ground) + (mode === 'walk' ? 1.36 : 1.11))
      projected.copy(anchor).project(camera)
      const { x, y, z } = projected
      const inFrame = z >= -1 && z <= 1 && Math.abs(x) < .95 && Math.abs(y) < .94
      const visible = inFrame && (mode === 'orbit' || (length(camera.position, poi) < 15 && markerVisible(anchor)))
      button.hidden = !visible
      if (visible) {
        button.classList.toggle('label-left', x > .53)
        button.style.transform = `translate(${(x + 1) * w / 2}px,${(1 - y) * h / 2}px) translate(-50%, -100%)`
      }
    }
    dirty = false
  }
  requestAnimationFrame(render)
  return {
    setMarkers, highlight, focus, zoom, setMode, reset, setRoute, beginRoute, faceNorth, key,
    placement(on) {
      placement = on
      markerHost.classList.toggle('placing', on)
      canvas.classList.toggle('placing', on)
      dirty = true
    },
  }
}
