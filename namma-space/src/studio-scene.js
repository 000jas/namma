import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { doorwaysOf } from './space.js'

const boxGeo = new T.BoxGeometry()
const cylinder = new T.CylinderGeometry(1, 1, 1, 18)
const sphere = new T.IcosahedronGeometry(1, 1)
const rounded = new RoundedBoxGeometry(1, 1, 1, 2, .14)
const materials = new Map()
function material(color, options = {}) {
  const key = JSON.stringify([color, options])
  if (!materials.has(key)) materials.set(key, new T.MeshStandardMaterial({ color, roughness: .78, ...options }))
  return materials.get(key)
}
function mesh(parent, geometry, color, x, y, z, w, h, d, options) {
  const part = new T.Mesh(geometry, material(color, options))
  part.position.set(x, y, z)
  part.scale.set(w, h, d)
  part.castShadow = !options?.transparent
  part.receiveShadow = true
  parent.add(part)
  return part
}
const box = (parent, color, x, y, z, w, h, d, options) => mesh(parent, boxGeo, color, x, y, z, w, h, d, options)

function outfitting(parent, item) {
  const { x, z, w, d, type, color, h } = item
  const add = (shade, px, y, pz, sx, sy, sz, soft = false) => mesh(parent, soft ? rounded : boxGeo, shade, x + px, y, z + pz, sx, sy, sz)
  if (type === 'table') {
    add(color, 0, h - .045, 0, w, .09, d, true)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add('#536466', sx * (w / 2 - .14), h / 2 - .04, sz * (d / 2 - .14), .09, h - .1, .09)
    if (w > 2.5 && h > .65) {
      for (const px of [-w * .28, 0, w * .28]) {
        add('#66757b', px, h + .02, 0, .51, .04, .32)
        const screen = add('#27363e', px, h + .18, -.15, .51, .28, .035, true)
        screen.rotation.x = -.17
        add('#d3c7ab', px - .34, h + .013, .23, .145, .025, .225, true)
      }
    }
  } else if (type === 'chair') {
    add(color, 0, .44, 0, w, .14, d, true)
    add(color, 0, .57, d * .38, w, .34, .11, true)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) add('#52615f', sx * w * .33, .2, sz * d * .33, .065, .4, .065)
  } else if (type === 'sofa') {
    add(color, 0, .32, 0, w, .34, d, true)
    if (w >= d) {
      add(color, 0, h - .19, d * .38, w, .38, .21, true)
      for (const sx of [-1, 1]) add(color, sx * (w / 2 - .12), .55, 0, .24, .24, d, true)
      for (const px of [-w * .25, 0, w * .25]) add('#d89d83', px, .52, -d * .10, w * .22, .12, d * .57, true)
    } else {
      add(color, -w * .38, h - .19, 0, .2, .38, d, true)
      for (const sz of [-1, 1]) add(color, 0, .55, sz * (d / 2 - .11), w, .24, .22, true)
    }
  } else if (type === 'plant') {
    mesh(parent, cylinder, '#a98563', x, .22, z, w * .34, .44, d * .34)
    for (let index = 0; index < 9; index++) {
      const angle = index * 2.4
      const spread = .1 + (index % 3) * .045
      const leaf = mesh(parent, sphere, index % 3 ? color : '#34664a', x + Math.cos(angle) * spread, .64 + (index % 4) * .055, z + Math.sin(angle) * spread, .075, .22, .043)
      leaf.rotation.set(Math.sin(angle) * .98, -angle, Math.cos(angle) * .98)
    }
  } else {
    add('#4c4d46', 0, .045, 0, w * .95, .09, d * .92)
    add(color, 0, h / 2, 0, w, h - .085, d * .97, true)
    add('#ddd1bd', 0, h - .035, 0, w, .07, d, true)
    const reception = h > 1.1 && w > 3
    if (reception) {
      for (let pos = -w / 2 + .055; pos < w / 2; pos += .095) add('#8b6346', pos, h * .48, -d * .49, .047, h * .78, .022)
      add('#283338', .65, h + .11, 0, .48, .22, .045, true)
      add('#e8e5dc', -.7, h + .028, -.07, .23, .055, .31)
    } else {
      for (const offset of [-.25, .25]) add('#53645e', offset * w, h * .72, -d * .49, w * .14, .028, .022)
      if (h < 1.1 && w > 2) {
        add('#343c3b', .46, h + .16, .09, .41, .32, .39, true)
        add('#eee7da', -.34, h + .061, -.09, .12, .122, .11, true)
      }
    }
  }
}


const wallHeight = 2.85
const frameColor = '#364342'
const paint = '#e4dfd4'
const textures = new Map()

function floorTexture(kind) {
  if (textures.has(kind)) return textures.get(kind)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 384
  const ctx = canvas.getContext('2d')
  const colors = {
    oak: ['#c5a482', '#b69573', '#cbb092', '#be9e7d'],
    tile: ['#ababa3', '#b2b2aa', '#a5a9a3', '#aeada5'],
    carpet: ['#7b827a', '#81867e', '#777f78', '#7e847c'],
  }[kind]
  const planks = kind === 'oak'
  const rows = planks ? 9 : 3
  const columns = planks ? 2 : 3
  const width = canvas.width / columns
  const height = canvas.height / rows
  let seed = 79
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  ctx.fillStyle = planks ? '#927e69' : '#8f908a'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (let row = 0; row < rows; row++) {
    const stagger = planks ? row % 3 * width / 3 : 0
    for (let column = -1; column < columns; column++) {
      ctx.fillStyle = colors[(row * 7 + column + 4) % colors.length]
      ctx.fillRect(column * width + stagger + .7, row * height + .75, width - 1.4, height - 1.5)
    }
  }
  for (let index = 0; index < (planks ? 2300 : 19000); index++) {
    const opacity = random() * (kind === 'carpet' ? .22 : .10)
    ctx.fillStyle = random() > .52 ? `rgba(255,249,233,${opacity})` : `rgba(36,31,26,${opacity})`
    ctx.fillRect(random() * canvas.width, random() * canvas.height, planks ? 10 + random() * 120 : 1.3, random() * 1.35 + .4)
  }
  const texture = new T.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.colorSpace = T.SRGBColorSpace
  textures.set(kind, texture)
  return texture
}

function floorSurface(parent, room) {
  const { minX, maxX, minZ, maxZ } = room
  const width = maxX - minX
  const depth = maxZ - minZ
  const kind = ['gallery', 'pantry', 'archive'].includes(room.id) ? 'tile'
    : ['boardroom', 'focus', 'collaboration'].includes(room.id) ? 'carpet' : 'oak'
  const geometry = new T.PlaneGeometry(width, depth)
  const uv = geometry.attributes.uv
  const repeats = kind === 'oak' ? [2.8, 1.7] : [2, 2]
  for (let index = 0; index < uv.count; index++) {
    uv.setXY(index, (minX + uv.getX(index) * width) / repeats[0], (maxZ - uv.getY(index) * depth) / repeats[1])
  }
  const material = new T.MeshStandardMaterial({
    map: floorTexture(kind), roughness: kind === 'tile' ? .67 : .9, polygonOffset: room.id === 'archive',
    polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const floor = new T.Mesh(geometry, material)
  floor.rotation.x = -Math.PI / 2
  floor.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
  floor.receiveShadow = true
  parent.add(floor)
}

function shadowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')
  const shade = ctx.createRadialGradient(48, 48, 3, 48, 48, 48)
  shade.addColorStop(0, '#232322a6')
  shade.addColorStop(.52, '#23232272')
  shade.addColorStop(1, '#23232200')
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, 96, 96)
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}

function contactShadows(parent, furniture) {
  const geometry = new T.PlaneGeometry()
  const surface = new T.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: .68 })
  for (const { x, z, w, d } of furniture) {
    const shadow = new T.Mesh(geometry, surface)
    shadow.position.set(x, .006, z)
    shadow.rotation.x = -Math.PI / 2
    shadow.scale.set(w * 1.5 + .16, d * 1.5 + .16, 1)
    parent.add(shadow)
  }
}

function buildWalls(parent, walls) {
  for (const { x, z, w, d, type } of walls) {
    if (type === 'glass') {
      box(parent, frameColor, x, .086, z, w, .172, d)
      box(parent, paint, x, 2.64, z, w, .42, d)
      box(parent, frameColor, x, 2.405, z, w, .055, d * .86)
      box(parent, '#a7c2c8', x, 1.28, z, w, 2.24, d * .20, { transparent: true, opacity: .19, depthWrite: false, roughness: .14 })
      box(parent, '#d8ded7', x, 1.03, z, w, .056, d * .28, { transparent: true, opacity: .61, depthWrite: false })
      box(parent, '#e3e5dc', x, .96, z, w, .017, d * .28, { transparent: true, opacity: .54, depthWrite: false })
      const frames = Math.ceil(w / 1.83)
      for (let frame = 0; frame <= frames; frame++) {
        box(parent, frameColor, x + (frame / frames - .5) * (w - .056), 1.29, z, .056, 2.31, d * .90)
      }
    } else {
      box(parent, paint, x, wallHeight / 2, z, w, wallHeight, d)
      // Thin trim sits directly over the wall faces.
      if (w > d) {
        for (const side of [-1, 1]) box(parent, '#a9a399', x, .066, z + side * d / 2, w, .13, .012)
      } else {
        for (const side of [-1, 1]) box(parent, '#a9a399', x + side * w / 2, .066, z, .012, .13, d)
      }
    }
  }
}

function roomSign(name, width) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 92
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#2b3d3a'
  ctx.fillRect(0, 0, 512, 92)
  ctx.fillStyle = '#8ac3af'
  ctx.fillRect(22, 26, 5, 40)
  ctx.fillStyle = '#f7f2e8'
  ctx.font = '600 36px system-ui'
  ctx.textBaseline = 'middle'
  ctx.fillText(name, 45, 47, 445)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return new T.Mesh(new T.PlaneGeometry(width, width * 92 / 512), new T.MeshBasicMaterial({ map }))
}

function doorwayFrames(parent, signs, space) {
  for (const { x, z, width, room, towardsRoom } of doorwaysOf(space)) {
    const frame = .075
    const height = 2.36
    for (const side of [-1, 1]) {
      box(parent, frameColor, x + side * (width / 2 + frame / 2), height / 2, z, frame, height, .254)
    }
    box(parent, frameColor, x, height, z, width, .10, .25)
    box(parent, paint, x, (height + wallHeight) / 2 + .03, z, width, wallHeight - height - .06, .24)
    box(parent, '#91928b', x, -.018, z, width, .04, .25).castShadow = false
    if (!room) continue
    const sign = roomSign(room.name, Math.min(width * .82, 1.42))
    sign.position.set(x, 2.59, z - towardsRoom * .129)
    sign.rotation.y = towardsRoom > 0 ? Math.PI : 0
    signs.add(sign)
  }
}

function buildCeiling(parent, space) {
  const { minX, maxX, minZ, maxZ } = space.bounds
  const centerX = (minX + maxX) / 2
  const centerZ = (minZ + maxZ) / 2
  box(parent, '#e8e3da', centerX, wallHeight + .05, centerZ, maxX - minX, .10, maxZ - minZ).castShadow = false
  const rails = new T.BufferGeometry()
  const vertices = []
  for (let x = minX; x <= maxX; x += 1.25) vertices.push(x, wallHeight - .004, minZ, x, wallHeight - .004, maxZ)
  for (let z = minZ; z <= maxZ; z += 1.25) vertices.push(minX, wallHeight - .004, z, maxX, wallHeight - .004, z)
  rails.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  parent.add(new T.LineSegments(rails, new T.LineBasicMaterial({ color: '#a5a8a0', transparent: true, opacity: .36 })))
  for (const room of space.rooms) {
    if (room.id === 'archive') continue
    const corridor = room.id === 'gallery'
    for (let x = room.minX + 2; x < room.maxX - 1; x += corridor ? 3.7 : 5.8) {
      const z = (room.minZ + room.maxZ) / 2
      box(parent, '#434945', x, wallHeight - .043, z, 1.68, .085, corridor ? .26 : .55).castShadow = false
      box(parent, '#fff4dc', x, wallHeight - .088, z, 1.55, .018, corridor ? .17 : .43, { emissive: '#e8dbc6', emissiveIntensity: .8 }).castShadow = false
    }
  }
}

function corridorEnd(parent, signs, space) {
  const corridor = space.rooms.find(room => room.id === 'gallery')
  const wall = space.walls.find(wall => wall.x === corridor?.maxX && wall.d >= corridor.maxZ - corridor.minZ)
  if (!wall) return
  const { minZ, maxZ } = corridor
  const x = wall.x - wall.w / 2
  const z = (minZ + maxZ) / 2
  box(parent, '#52675a', x - .015, 1.48, z, .03, 2.54, maxZ - minZ - .04)
  for (let strip = minZ + .13; strip < minZ + 1.18; strip += .086) {
    box(parent, '#927655', x - .04, 1.48, strip, .032, 2.54, .047)
  }
  const sign = roomSign(space.name, 1.45)
  sign.position.set(x - .04, 1.8, z)
  sign.rotation.y = -Math.PI / 2
  signs.add(sign)
}

export function buildStudio(scene, space) {
  const root = new T.Group()
  root.position.y = space.elevation ?? 0
  scene.add(root)
  const architecture = new T.Group()
  const signs = new T.Group()
  const ceiling = new T.Group()
  const furnishing = new T.Group()
  const floors = new T.Group()
  root.add(floors, architecture, signs, ceiling, furnishing)
  for (const room of space.rooms) floorSurface(floors, room)
  const { minX, maxX, minZ, maxZ } = space.bounds
  const x = (minX + maxX) / 2
  const z = (minZ + maxZ) / 2
  box(root, '#656b62', x, -.184, z, maxX - minX + .26, .34, maxZ - minZ + .26).castShadow = false
  box(root, '#aaa9a0', x, -.37, z, maxX - minX + .45, .08, maxZ - minZ + .45).castShadow = false
  buildWalls(architecture, space.walls)
  doorwayFrames(architecture, signs, space)
  corridorEnd(architecture, signs, space)
  buildCeiling(ceiling, space)
  contactShadows(root, space.furniture)
  for (const item of space.furniture) outfitting(furnishing, item)
  return {
    floors: floors.children,
    occluders: [...architecture.children, ...furnishing.children],
    setWalkMode(walk) {
      architecture.scale.y = walk ? 1 : .355
      ceiling.visible = walk
      signs.visible = walk
      root.updateMatrixWorld(true)
    },
  }
}
