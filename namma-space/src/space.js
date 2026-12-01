const bounds = { minX: -15, maxX: 15, minZ: -10, maxZ: 10 }

export const categories = {
  Reception: { icon: 'door', color: '#08796e' },
  'Meeting room': { icon: 'users', color: '#6c57b3' },
  Workspace: { icon: 'desk', color: '#3773b3' },
  Amenities: { icon: 'cup', color: '#b57435' },
  Facilities: { icon: 'box', color: '#5e7382' },
  Other: { icon: 'pin', color: '#08796e' },
}

const room = (id, name, minX, maxX, minZ, maxZ, color) => ({ id, name, minX, maxX, minZ, maxZ, color })
const rooms = [
  room('boardroom', 'Boardroom', -15, -5, -10, -2, '#d9dfef'),
  room('collaboration', 'Collaboration Hub', -5, 5, -10, -2, '#d8e9e2'),
  room('focus', 'Focus Studio', 5, 15, -10, -2, '#d7e8ee'),
  room('gallery', 'Main Corridor', -15, 15, -2, 2, '#e6ebe4'),
  room('reception', 'Reception', -15, -5, 2, 10, '#dfece4'),
  room('lounge', 'Breakout Lounge', -5, 5, 2, 10, '#efe4d6'),
  room('pantry', 'Pantry', 5, 15, 2, 10, '#e8e8d8'),
  room('archive', 'Archive', 11, 15, 6, 10, '#dce3e2'),
]
const wall = (x, z, w, d, type = 'solid') => ({ x, z, w, d, type })
const row = (z, openings) => {
  let left = -15
  const sections = []
  for (const [from, to] of [...openings, [15, 15]]) {
    sections.push(wall((left + from) / 2, z, from - left, 0.24, 'glass'))
    left = to
  }
  return sections
}
const walls = [
  wall(0, -10, 30.2, .24), wall(0, 10, 30.2, .24),
  wall(-15, 0, .24, 20), wall(15, 0, .24, 20),
  ...row(-2, [[-9.5, -7.5], [-1, 1], [8.5, 10.5]]),
  ...row(2, [[-12, -9.5], [-1, 1.3], [8, 10]]),
  ...[-5, 5].flatMap(x => [wall(x, -6, .24, 8), wall(x, 6, .24, 8)]),
  wall(11, 8, .24, 4), wall(13, 6, 4, .24),
]
const furniture = []
function place(type, x, z, w, d, color, h) {
  furniture.push({ type, x, z, w, d, color, h })
}
function table(x, z, w, d, seats, color) {
  place('table', x, z, w, d, color, .78)
  for (let seat = 0; seat < seats; seat++) {
    const offset = ((seat + .5) / seats - .5) * w
    for (const side of [-1, 1]) place('chair', x + offset, z + side * (d / 2 + .5), .56, .54, '#496977', .74)
  }
}
table(-10, -6.5, 5.4, 1.8, 4, '#af896b')
table(0, -6.8, 4.9, 1.7, 3, '#c19a78')
for (const x of [7.1, 10.1, 13.1]) table(x, -7.2, 1.65, 1.45, 1, '#c6a282')
place('counter', -10.5, 7.8, 4.5, 1.15, '#8cb7a7', 1.15)
place('sofa', -13.6, 5.1, 1.08, 2.5, '#79a99e', .86)
place('sofa', 0, 8.75, 4, .98, '#bf8268', .88)
place('sofa', -3.6, 6.1, .94, 2.5, '#bf8268', .88)
place('table', -.1, 6.85, 2.1, 1.05, '#ae846b', .47)
place('counter', 9.7, 9.1, 2.1, 1.05, '#a5b6a1', 1.05)
place('counter', 13.8, 3.65, 1.2, 2.6, '#a5b6a1', 1.05)
place('table', 8, 6.55, 1.7, 1.2, '#c5a281', .78)
place('chair', 8, 7.6, .61, .6, '#899c83', .72)
place('cabinet', 13.6, 8.7, 1.45, .9, '#a4aeb4', 1.8)
for (const [x, z] of [[-13.8, -8.7], [-6, -8.7], [-1.1, -8.8], [13.8, -8.8], [-13.65, 8.8], [3.9, 8.8], [5.8, 9.15], [-4.6, .95], [4.6, -.95]]) {
  place('plant', x, z, .73, .73, '#4d8a6c', .94)
}

export const sampleSpace = {
  id: 'namma-studio', name: 'Namma Studio', floor: 'ground', floorName: 'Ground floor',
  bounds, rooms, walls, furniture, elevation: 0, entrance: { x: -11, z: 5 },
}
export const samplePOIs = [
  ['reception-desk', 'Reception Desk', 'Reception', 'Visitor check-in and the starting point for a tour of Namma Studio.', -11, 5],
  ['boardroom', 'Boardroom', 'Meeting room', 'A meeting space for presentations, workshops, and team reviews.', -8.5, -4.25],
  ['collaboration-hub', 'Collaboration Hub', 'Workspace', 'A shared project table for team planning and collaborative work.', 0, -4.25],
  ['focus-studio', 'Focus Studio', 'Workspace', 'Quiet desks for individual work and focused study.', 10, -4.25],
  ['breakout-lounge', 'Breakout Lounge', 'Amenities', 'A casual seating area for informal conversations and breaks.', 0, 4.75],
  ['pantry', 'Pantry', 'Amenities', 'Kitchen counter and a small table for coffee and lunch breaks.', 9.2, 4.25],
  ['archive', 'Archive', 'Facilities', 'A sealed facilities room with no public access from the floor.', 12.35, 7.4],
].map(([id, name, category, description, x, z]) => ({
  id, name, category, description, x, z, floor: sampleSpace.floor,
}))

export function roomAt(space, { x, z }) {
  return [...space.rooms].reverse().find(r => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ)
}

export function doorwaysOf(space) {
  const doors = []
  const rows = Map.groupBy(space.walls.filter(wall => wall.type === 'glass'), wall => wall.z)
  for (const [z, walls] of rows) {
    const sections = walls.toSorted((a, b) => a.x - b.x)
    for (let index = 1; index < sections.length; index++) {
      const left = sections[index - 1].x + sections[index - 1].w / 2
      const right = sections[index].x - sections[index].w / 2
      if (right - left < .7) continue
      const x = (left + right) / 2
      const adjoining = [roomAt(space, { x, z: z - .25 }), roomAt(space, { x, z: z + .25 })]
      const room = adjoining.find(room => room && room.id !== 'gallery')
      doors.push({ x, z, width: right - left, room, towardsRoom: room && adjoining[0] === room ? -1 : 1 })
    }
  }
  return doors
}
