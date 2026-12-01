const stopwords = new Set('i im can could need want please find me a an the where is are there to go on for near in at of get any some somewhere place room space area places rooms show looking around'.split(' '))
const tokenize = text => (text.normalize('NFKD').toLowerCase().match(/[a-z0-9]+/g) ?? [])
const terms = text => tokenize(text).filter(word => !stopwords.has(word))

// A small in-process Naive Bayes intent model trained on indoor-search examples.
const training = {
  Reception: ['visitor check in', 'front desk entrance', 'register badge guest', 'arrival welcome host'],
  'Meeting room': ['present to the team', 'conference group meeting', 'book a workshop', 'review slides presentation'],
  Workspace: ['quiet work focus', 'individual study desk', 'collaborative project table', 'workstation brainstorming team'],
  Pantry: ['grab a coffee', 'heat lunch in kitchen', 'drink water tea', 'food snack microwave refreshments'],
  'Breakout Lounge': ['sit on couch', 'take a break', 'relax on sofa', 'casual chat rest seating'],
  Facilities: ['records storage archive', 'maintenance stock supplies', 'filing cabinets', 'documents equipment'],
}
const vocabulary = new Set()
const model = Object.entries(training).map(([label, examples]) => {
  const words = terms(examples.join(' '))
  const counts = new Map()
  for (const word of words) {
    vocabulary.add(word)
    counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return { label, counts, total: words.length }
})

function classify(words) {
  const hits = words.filter(word => vocabulary.has(word))
  if (!hits.length) return null
  const scores = model.map(({ label, counts, total }) => ({
    label, score: hits.reduce((sum, word) => sum + Math.log(((counts.get(word) ?? 0) + 1) / (total + vocabulary.size)), 0),
  })).sort((a, b) => b.score - a.score)
  return scores[0].score - scores[1].score > .32 ? scores[0].label : null
}

export function searchPOIs(pois, query, category) {
  const list = category ? pois.filter(poi => poi.category === category) : pois
  const phrase = tokenize(query).join(' ')
  if (!phrase) return list
  const words = terms(query)
  const intent = classify(words)
  return list.map(poi => {
    const fields = [poi.name, poi.category, poi.roomName, poi.floorName, poi.floor].map(field => tokenize(field).join(' '))
    const description = tokenize(poi.description)
    const matches = words.filter(word => fields.some(field => field.includes(word)) || description.includes(word))
    const lexical = fields.some(field => field === phrase) ? 100
      : fields.some(field => field.includes(phrase)) ? 85
      : words.length && matches.length === words.length ? 60
      : matches.length ? 20 + 5 * matches.length : 0
    const semantic = intent && [poi.name, poi.category, poi.roomName].includes(intent) ? 30 : 0
    return { poi, score: lexical + semantic }
  }).filter(result => result.score > 0).sort((a, b) => b.score - a.score).map(result => result.poi)
}
