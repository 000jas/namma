export function createMinimap(canvas, space) {
  const ctx = canvas.getContext('2d')
  const { minX, maxX, minZ, maxZ } = space.bounds
  const width = maxX - minX
  const depth = maxZ - minZ
  const scale = Math.min((canvas.width - 20) / width, (canvas.height - 20) / depth)
  const left = (canvas.width - width * scale) / 2
  const top = (canvas.height - depth * scale) / 2
  const xAt = x => left + (x - minX) * scale
  const zAt = z => top + (z - minZ) * scale
  const plan = document.createElement('canvas')
  plan.width = canvas.width
  plan.height = canvas.height
  const base = plan.getContext('2d')
  base.fillStyle = '#e9ebe4'
  base.fillRect(left, top, width * scale, depth * scale)
  for (const room of space.rooms) {
    base.fillStyle = room.id === 'gallery' ? '#e9ebe4' : '#cbd4cc'
    base.fillRect(xAt(room.minX), zAt(room.minZ), (room.maxX - room.minX) * scale, (room.maxZ - room.minZ) * scale)
  }
  for (const { x, z, w, d } of space.furniture) {
    base.fillStyle = '#96a8a0'
    base.fillRect(xAt(x - w / 2), zAt(z - d / 2), w * scale, d * scale)
  }
  for (const { x, z, w, d } of space.walls) {
    base.fillStyle = '#4e655f'
    const strokeX = Math.max(1.5, w * scale)
    const strokeZ = Math.max(1.5, d * scale)
    base.fillRect(xAt(x) - strokeX / 2, zAt(z) - strokeZ / 2, strokeX, strokeZ)
  }
  return function draw(position, direction, route, selected) {
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(plan, 0, 0)
    if (route) {
      ctx.beginPath()
      route.points.forEach(({ x, z }, index) => {
        if (index) ctx.lineTo(xAt(x), zAt(z))
        else ctx.moveTo(xAt(x), zAt(z))
      })
      ctx.lineWidth = 3
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#2265c5'
      ctx.stroke()
    }
    if (selected) {
      ctx.fillStyle = '#076b59'
      ctx.beginPath()
      ctx.arc(xAt(selected.x), zAt(selected.z), 4, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.save()
    ctx.translate(xAt(position.x), zAt(position.z))
    ctx.rotate(Math.atan2(direction.x, -direction.z))
    ctx.fillStyle = '#2365c9'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1.75
    ctx.beginPath()
    ctx.moveTo(0, -9)
    ctx.lineTo(5.5, 5)
    ctx.lineTo(0, 3)
    ctx.lineTo(-5.5, 5)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }
}
