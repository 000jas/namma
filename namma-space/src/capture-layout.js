import { createNavigation } from './navigation.js'

const vector = (value, size) => Array.isArray(value) && value.length === size && value.every(Number.isFinite)
const coord = value => Number.isFinite(value) && Math.abs(value) <= 500
const text = (value, max = 80) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

export function captureLayout(input, id, name) {
  const { bounds, entrance, walls, furniture = [], rooms = [], transform } = input ?? {}
  const rect = r => r && [r.minX, r.maxX, r.minZ, r.maxZ].every(coord)
    && r.minX < r.maxX && r.minZ < r.maxZ
  const obstacle = o => o && [o.x, o.z, o.w, o.d].every(coord) && o.w > 0 && o.d > 0 && (o.height === undefined || (Number.isFinite(o.height) && o.height > 0 && o.height <= 12))
  const list = (value, max, validate) => Array.isArray(value) && value.length <= max && value.every(validate)
  if (!rect(bounds) || bounds.maxX - bounds.minX > 80 || bounds.maxZ - bounds.minZ > 80
    || !entrance || !coord(entrance.x) || !coord(entrance.z)
    || !list(walls, 180, obstacle) || !list(furniture, 120, obstacle)
    || !list(rooms, 40, r => rect(r) && text(r.id) && text(r.name))
    || !vector(transform?.position, 3) || !transform.position.every(coord)
    || !vector(transform?.quaternion, 4) || Math.abs(Math.hypot(...transform.quaternion) - 1) > .001
    || !Number.isFinite(transform?.scale) || transform.scale < .001 || transform.scale > 1000) {
    throw new Error('Provide metric floor bounds, a walkable entrance, wall footprints, and a valid scan transform.')
  }
  const layout = { id, name, floor: 'ground', floorName: 'Ground floor', elevation: 0, bounds, entrance, walls, furniture, rooms, transform }
  if (!createNavigation(layout).walkable(entrance)) throw new Error('The entrance must be inside the floor and clear of obstacles.')
  return layout
}
