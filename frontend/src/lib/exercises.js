import { CORE_EXDB } from './exercises-core.js'
import { SUPPLEMENTARY_EXERCISES } from './supplementaryExercises.js'
import { t } from './i18n.js'

const normalizeExKey = name => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ')
const existingCoreNames = new Set(CORE_EXDB.map(e => normalizeExKey(e.n)))

export const EXDB = [...CORE_EXDB]
export const EXIDX = {}
EXDB.forEach(e => {
  if (!e.st) e.st = []
  EXIDX[e.id] = e
})
SUPPLEMENTARY_EXERCISES.forEach(s => {
  const key = normalizeExKey(s.n)
  if (!EXIDX[s.id] && !existingCoreNames.has(key)) {
    const entry = { st: [], sm: [], ...s }
    EXIDX[entry.id] = entry
    EXDB.push(entry)
    existingCoreNames.add(key)
  }
})
export const BODYPARTS = [...new Set(EXDB.map(e => e.bp))].sort()

// Dynamic lazy-loader for complete instructions and metadata on demand
let fullLoaded = false
let fullPromise = null
export async function loadFullExercises() {
  if (fullLoaded) return EXDB
  if (!fullPromise) {
    fullPromise = import('./exercises-data.js').then(mod => {
      const fullList = mod.EXDB || []
      fullList.forEach(full => {
        const existing = EXIDX[full.id]
        if (existing) {
          Object.assign(existing, full)
        } else {
          EXIDX[full.id] = full
          EXDB.push(full)
        }
      })
      fullLoaded = true
      return EXDB
    }).catch(err => {
      console.warn('Failed to lazy load full exercise database:', err)
      return EXDB
    })
  }
  return fullPromise
}

// Equipment options present in a given list of exercises, most common first (issue #6).
// Deriving them from the *already filtered* list keeps the chip row short and means
// every body-part × equipment combination on screen has results behind it.
export function equipmentOf(list) {
  const c = {}
  list.forEach(e => { if (e.eq) c[e.eq] = (c[e.eq] || 0) + 1 })
  return Object.keys(c).sort((a, b) => c[b] - c[a] || (a < b ? -1 : 1))
}

// Custom (user-created) exercises live in synced state S.customEx (issue #11) and are
// merged into the id index here so every EXIDX[id] lookup keeps working unchanged.
let customIds = []
export function registerCustom(list) {
  customIds.forEach(id => delete EXIDX[id])
  customIds = (list || []).map(e => e.id)
  ;(list || []).forEach(e => { EXIDX[e.id] = e })
}
// Full searchable catalogue — customs first so your own exercises are easy to find.
export const allExercises = st => [...(st.customEx || []), ...EXDB]

// Media normally sits next to the app (img/ and gif/, mounted into the web container).
// A build can point them somewhere else — the demo build pulls them off a CDN instead of
// shipping ~140 MB of images into the deployment.
export const CDN_IMG_BASE = 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@7455efae41b330c265e7cd4b78dfa848e7ce5ebd/images/'
export const CDN_GIF_BASE = 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@7455efae41b330c265e7cd4b78dfa848e7ce5ebd/videos/'
// Default directly to CDN to eliminate 404 roundtrips when local img/ and gif/ folders are not mounted
const IMG_BASE = import.meta.env.VITE_IMG_BASE || CDN_IMG_BASE
const GIF_BASE = import.meta.env.VITE_GIF_BASE || CDN_GIF_BASE

export const imgSrc = ex => ex.customImage || (ex.img ? (IMG_BASE + ex.img) : '')
export const gifSrc = ex => ex.customImage || (ex.gif ? (GIF_BASE + ex.gif) : '')
export const cdnImgSrc = ex => ex.customImage || (ex.img ? (CDN_IMG_BASE + ex.img) : '')
export const cdnGifSrc = ex => ex.customImage || (ex.gif ? (CDN_GIF_BASE + ex.gif) : '')

// Cardio exercises log time + speed instead of weight × reps.
export const isCardio = idOrEx => (typeof idOrEx === 'string' ? EXIDX[idOrEx] : idOrEx)?.bp === 'cardio'

// An id that resolves to nothing — a plan file built against a different exercise dataset,
// a custom exercise deleted on another device before the sync arrived — still has to
// render. A placeholder keeps it visible (and removable) instead of taking the whole view
// down on the first `ex.n`.
export const exOr = id => EXIDX[id] ||
  { id, n: t('Unknown exercise'), bp: '', tg: '', eq: '', sm: [], st: [], missing: true }
