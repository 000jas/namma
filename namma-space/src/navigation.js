const clearance = .24
const gridSize = .4
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)

export function createNavigation(space) {
  const { minX, maxX, minZ, maxZ } = space.bounds
  const obstacles = [...space.walls, ...space.furniture].map(({ x, z, w, d }) => ({
    left: x - w / 2 - clearance, right: x + w / 2 + clearance,
    top: z - d / 2 - clearance, bottom: z + d / 2 + clearance,
  }))
  function walkable({ x, z }) {
    return x >= minX + clearance && x <= maxX - clearance && z >= minZ + clearance && z <= maxZ - clearance
      && !obstacles.some(o => x >= o.left && x <= o.right && z >= o.top && z <= o.bottom)
  }
  function openSegment(a, b) {
    if (!walkable(a) || !walkable(b)) return false
    const dx = b.x - a.x
    const dz = b.z - a.z
    const left = Math.min(a.x, b.x)
    const right = Math.max(a.x, b.x)
    const top = Math.min(a.z, b.z)
    const bottom = Math.max(a.z, b.z)
    return !obstacles.some(o => {
      if (right < o.left || left > o.right || bottom < o.top || top > o.bottom) return false
      let enter = 0
      let exit = 1
      if (dx) {
        const first = (o.left - a.x) / dx
        const last = (o.right - a.x) / dx
        enter = Math.max(enter, Math.min(first, last))
        exit = Math.min(exit, Math.max(first, last))
      }
      if (dz) {
        const first = (o.top - a.z) / dz
        const last = (o.bottom - a.z) / dz
        enter = Math.max(enter, Math.min(first, last))
        exit = Math.min(exit, Math.max(first, last))
      }
      return enter <= exit
    })
  }

  let graph
  function buildGraph() {
    const columns = Math.ceil((maxX - minX) / gridSize)
    const rows = Math.ceil((maxZ - minZ) / gridSize)
    const nodes = Array.from({ length: columns * rows }, (_, i) => ({
      x: minX + (i % columns + .5) * gridSize,
      z: minZ + (Math.floor(i / columns) + .5) * gridSize,
    })).map(point => walkable(point) ? point : null)

    const neighbors = nodes.map((point, i) => {
      if (!point) return []
      const x = i % columns
      const z = Math.floor(i / columns)
      const result = []
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((!dx && !dz) || x + dx < 0 || x + dx >= columns || z + dz < 0 || z + dz >= rows) continue
          const next = i + dx + dz * columns
          if (nodes[next] && openSegment(point, nodes[next])) result.push(next)
        }
      }
      return result
    })
    return { nodes, neighbors }
  }

  function path(start, end) {
    if (!walkable(start) || !walkable(end)) return null
    if (openSegment(start, end)) return distance(start, end) < 1e-7 ? [start] : [start, end]
    graph ??= buildGraph()
    const { nodes, neighbors } = graph
    // Connect exact endpoints to all nearby grid positions they can reach directly.
    const connections = point => nodes.flatMap((node, index) =>
      node && distance(point, node) <= gridSize * 2.5 && openSegment(point, node) ? [index] : [])
    const starts = connections(start)
    const ends = new Set(connections(end))
    if (!starts.length || !ends.size) return null

    const target = nodes.length
    const costs = new Float64Array(target + 1).fill(Infinity)
    const previous = new Int32Array(target + 1).fill(-1)
    const open = new Set(starts)
    for (const id of starts) costs[id] = distance(start, nodes[id])

    while (open.size) {
      let current = -1
      let best = Infinity
      for (const id of open) {
        const score = costs[id] + (id === target ? 0 : distance(nodes[id], end))
        if (score < best) { current = id; best = score }
      }
      if (current === target) {
        const result = [end]
        for (let id = previous[target]; id !== -1; id = previous[id]) result.push(nodes[id])
        result.push(start)
        result.reverse()
        const simplified = [start]
        for (let at = 0; at < result.length - 1;) {
          let next = result.length - 1
          while (!openSegment(result[at], result[next])) next--
          simplified.push(result[next])
          at = next
        }
        return simplified
      }
      open.delete(current)
      const adjacent = ends.has(current) ? [...neighbors[current], target] : neighbors[current]
      for (const id of adjacent) {
        const next = costs[current] + distance(nodes[current], id === target ? end : nodes[id])
        if (next < costs[id]) {
          costs[id] = next
          previous[id] = current
          open.add(id)
        }
      }
    }
    return null
  }
  return { walkable, openSegment, path }
}

export function describeRoute(points) {
  let total = 0
  let lastAngle
  const steps = points.slice(1).map((end, index) => {
    const start = points[index]
    const meters = distance(start, end)
    total += meters
    const angle = Math.atan2(end.x - start.x, -(end.z - start.z))
    const directions = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
    const bearing = directions[(Math.round(angle / (Math.PI / 4)) + 8) % 8]
    const delta = lastAngle === undefined ? 0 : Math.atan2(Math.sin(angle - lastAngle), Math.cos(angle - lastAngle))
    lastAngle = angle
    const action = Math.abs(delta) < .5 ? 'Head' : delta > 0 ? 'Turn right and head' : 'Turn left and head'
    return { text: `${action} ${bearing}`, meters: Math.round(meters * 10) / 10 }
  })
  return { points, meters: Math.round(total * 10) / 10, seconds: Math.ceil(total / 1.35), steps }
}
