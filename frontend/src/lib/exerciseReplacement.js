/**
 * Smart Muscle-Based Workout Replacement Engine
 *
 * Classifies exercises across 24 anatomical muscle regions, movement patterns,
 * difficulty, and normalized equipment tags, and computes 3-tier replacement
 * recommendations while scoping all session swaps exclusively to S.active.
 */
import { EXDB, EXIDX, loadFullExercises } from './exercises.js'
import { getExerciseMedia, getExerciseSteps } from './exercisePreview.js'
import { INITIAL_PREDEFINED_EXERCISES } from './customPlanner.js'
import { modeOf, bestWeightFor, lastEntryFor } from './history.js'
import { nextPrescription, applyPrescription } from './progression.js'

export const MUSCLE_GROUPS_AND_REGIONS = {
  Chest: ['Upper Chest', 'Middle Chest', 'Lower Chest'],
  Back: ['Lats', 'Upper Back', 'Middle Back', 'Lower Back'],
  Shoulders: ['Anterior Deltoid', 'Lateral Deltoid', 'Posterior Deltoid'],
  Arms: ['Biceps', 'Triceps', 'Forearms'],
  Legs: ['Quadriceps', 'Hamstrings', 'Glutes', 'Adductors', 'Abductors'],
  Calves: ['Gastrocnemius', 'Soleus'],
  Core: ['Upper Abs', 'Lower Abs', 'Obliques', 'Core Stabilizers']
}

export const ALL_MUSCLE_REGIONS = Object.values(MUSCLE_GROUPS_AND_REGIONS).flat()

export const EQUIPMENT_FILTERS = [
  'Dumbbells',
  'Barbells',
  'Cable Machines',
  'Smith Machines',
  'Resistance Bands',
  'Weight Plates',
  'Selectorized Machines',
  'Bodyweight',
  'Benches'
]

export const EQUIPMENT_SYNONYMS = {
  dumbbells: 'Dumbbells',
  dumbbell: 'Dumbbells',
  db: 'Dumbbells',
  barbells: 'Barbells',
  barbell: 'Barbells',
  'ez barbell': 'Barbells',
  'olympic barbell': 'Barbells',
  'trap bar': 'Barbells',
  cable: 'Cable Machines',
  'cable machine': 'Cable Machines',
  'cable machines': 'Cable Machines',
  'smith machine': 'Smith Machines',
  'smith machines': 'Smith Machines',
  band: 'Resistance Bands',
  bands: 'Resistance Bands',
  'resistance band': 'Resistance Bands',
  'resistance bands': 'Resistance Bands',
  'weight plate': 'Weight Plates',
  'weight plates': 'Weight Plates',
  plate: 'Weight Plates',
  weighted: 'Weight Plates',
  'leverage machine': 'Selectorized Machines',
  'sled machine': 'Selectorized Machines',
  'selectorized machine': 'Selectorized Machines',
  'selectorized machines': 'Selectorized Machines',
  assisted: 'Selectorized Machines',
  machine: 'Selectorized Machines',
  'body weight': 'Bodyweight',
  bodyweight: 'Bodyweight',
  none: 'Bodyweight',
  bench: 'Benches',
  benches: 'Benches',
  kettlebell: 'Kettlebells',
  'medicine ball': 'Medicine Ball',
  'stability ball': 'Stability Ball',
  'bosu ball': 'Stability Ball',
  rope: 'Rope',
  'wheel roller': 'Ab Wheel',
  roller: 'Other'
}

// Verified EXDB IDs providing authentic demonstration media for predefined library IDs (no invented URLs)
const PREDEFINED_EXDB_MEDIA_IDS = {
  lib_sh_db_press: '0405',
  lib_sh_bb_press: '0091',
  lib_sh_lat_raise: '0334',
  lib_sh_rear_fly: '0378',
  lib_ch_bench_press: '0025',
  lib_ch_flat_bench: '0025',
  lib_ch_inc_db_press: '0314',
  lib_ch_inc_bb_press: '0047',
  lib_ch_dec_bench: '0033',
  lib_ch_chest_fly: '0308',
  lib_tri_pushdown: '0201',
  lib_tri_cable_pushdown: '0201',
  lib_tri_rope_pushdown: '0200',
  lib_tri_cg_bench: '0030',
  lib_bk_lat_pulldown: '0150',
  lib_bk_bent_over_row: '0027',
  lib_bk_bb_row: '0027',
  lib_bi_bb_curl: '0031',
  lib_bi_db_curl: '0294',
  lib_bi_hammer_curl: '0313',
  lib_leg_squat: '0043',
  lib_leg_squat_single: '0043',
  lib_leg_rdl: '0085'
}

export function normalizeExerciseName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[\u2019'`]/g, "'")
    .replace(/\s+/g, ' ')
}

export function canonicalBaseName(name) {
  return normalizeExerciseName(name)
    .replace(/\((male|female|with .*?|on .*?|v\.\s*\d+|version \d+)\)/gi, '')
    .replace(/\bv\.\s*\d+\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeEquipmentLabel(rawEq) {
  const key = String(rawEq || '').trim().toLowerCase()
  if (!key) return 'Bodyweight'
  if (EQUIPMENT_SYNONYMS[key]) return EQUIPMENT_SYNONYMS[key]
  if (key.includes('dumbbell')) return 'Dumbbells'
  if (key.includes('barbell')) return 'Barbells'
  if (key.includes('cable')) return 'Cable Machines'
  if (key.includes('smith')) return 'Smith Machines'
  if (key.includes('band')) return 'Resistance Bands'
  if (key.includes('plate') || key === 'weighted') return 'Weight Plates'
  if (key.includes('machine') || key.includes('leverage') || key.includes('sled') || key === 'assisted') return 'Selectorized Machines'
  if (key.includes('bench')) return 'Benches'
  if (key.includes('body')) return 'Bodyweight'
  return rawEq.charAt(0).toUpperCase() + rawEq.slice(1)
}

export function getEquipmentTags(ex) {
  if (!ex) return ['Bodyweight']
  const tags = new Set()
  const primary = normalizeEquipmentLabel(ex.eq || ex.equipment)
  tags.add(primary)

  const name = String(ex.n || ex.name || '').toLowerCase()
  const desc = String(ex.description || ex.desc || (Array.isArray(ex.st) ? ex.st[0] : '') || '').toLowerCase()
  const combined = `${name} ${desc}`

  const explicitlyFloorOrBall = /floor press|on floor|stability ball|exercise ball|bosu ball|standing|seated on chair/i.test(combined)
  const usesBench =
    primary === 'Benches' ||
    /\bbench\b/i.test(name) ||
    (/\b(incline|decline)\b/i.test(name) && !/push[\s-]?up|crunch|row|plank|treadmill/i.test(name) && !explicitlyFloorOrBall && primary !== 'Resistance Bands') ||
    /\b(preacher curl|bench dip|bulgarian split|step-up|hip thrust on bench)\b/i.test(name) ||
    (/skull crusher|lying.*tricep/i.test(name) && !/on floor/i.test(combined)) ||
    (primary === 'Dumbbells' && /\b(dumbbell fly|chest fly|incline.*curl)\b/i.test(name) && !explicitlyFloorOrBall)

  if (usesBench && primary !== 'Bodyweight' && primary !== 'Resistance Bands') {
    tags.add('Benches')
  } else if (primary === 'Bodyweight' && /\b(bench dip|decline sit-up|decline crunch)\b/i.test(name)) {
    tags.add('Benches')
  }

  if (Array.isArray(ex.equipmentTags)) {
    ex.equipmentTags.forEach(t => tags.add(normalizeEquipmentLabel(t)))
  }

  return Array.from(tags)
}

function titleCase(str) {
  return String(str || '')
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function mapCleanMuscleList(arr, excludeLabel) {
  if (!Array.isArray(arr)) return []
  const map = {
    pectorals: 'Chest',
    'upper chest': 'Upper Chest',
    delts: 'Shoulders',
    deltoids: 'Shoulders',
    shoulders: 'Shoulders',
    shoulder: 'Shoulders',
    'front delts': 'Anterior Deltoid',
    'front deltoid': 'Anterior Deltoid',
    'front deltoids': 'Anterior Deltoid',
    'rear deltoids': 'Posterior Deltoid',
    lats: 'Lats',
    'upper back': 'Upper Back',
    rhomboids: 'Middle Back',
    traps: 'Traps',
    trapezius: 'Traps',
    'lower back': 'Lower Back',
    spine: 'Lower Back',
    biceps: 'Biceps',
    brachialis: 'Biceps',
    triceps: 'Triceps',
    forearms: 'Forearms',
    quads: 'Quadriceps',
    quadriceps: 'Quadriceps',
    hamstrings: 'Hamstrings',
    glutes: 'Glutes',
    adductors: 'Adductors',
    abductors: 'Abductors',
    calves: 'Calves',
    soleus: 'Soleus',
    abs: 'Abs',
    core: 'Core',
    obliques: 'Obliques',
    'hip flexors': 'Hip Flexors'
  }
  const exLower = String(excludeLabel || '').toLowerCase()
  const out = []
  arr.forEach(item => {
    const raw = String(item || '').trim().toLowerCase()
    if (!raw || raw === 'cardiovascular system' || raw === 'hands' || raw === 'feet' || raw === 'ankles') return
    const pretty = map[raw] || titleCase(raw)
    if (pretty.toLowerCase() !== exLower && !out.includes(pretty)) {
      out.push(pretty)
    }
  })
  return out
}

function inferDifficulty(ex, category, name) {
  if (ex.difficulty) return ex.difficulty
  const n = name.toLowerCase()
  if (/snatch|clean|muscle up|pistol|dragon flag|human flag|planche|handstand|lever|advanced/i.test(n)) return 'Advanced'
  if (/deadlift|barbell.*squat|pull-up|chin-up|dip|pendlay|overhead squat|nordic|ab wheel|rollout/i.test(n)) return 'Intermediate'
  if (category === 'Isolation') return 'Beginner'
  if (/smith|machine|cable|band|assisted|dumbbell|bodyweight|plank|crunch|calf/i.test(n)) return 'Beginner'
  return 'Intermediate'
}

/**
 * Resolves full structured biomechanics metadata for any exercise object or ID.
 */
export function getStructuredExerciseMeta(exOrId, customEx = []) {
  const libMatch = typeof exOrId === 'string'
    ? (INITIAL_PREDEFINED_EXERCISES.find(e => e.id === exOrId) || null)
    : null
  const customMatch = typeof exOrId === 'string' && Array.isArray(customEx)
    ? (customEx.find(e => e.id === exOrId) || null)
    : null

  let ex = typeof exOrId === 'object' && exOrId
    ? exOrId
    : (EXIDX[exOrId] || customMatch || libMatch || { id: String(exOrId || ''), n: String(exOrId || 'Exercise') })

  if (ex && EXIDX[ex.id] && EXIDX[ex.id] !== ex) {
    ex = { ...EXIDX[ex.id], ...ex }
  }
  // Attach verified EXDB demonstration media to matching lib_* predefined exercises if missing
  if (ex && !ex.img && !ex.gif && PREDEFINED_EXDB_MEDIA_IDS[ex.id] && EXIDX[PREDEFINED_EXDB_MEDIA_IDS[ex.id]]) {
    const src = EXIDX[PREDEFINED_EXDB_MEDIA_IDS[ex.id]]
    ex = {
      ...ex,
      img: src.img,
      gif: src.gif,
      st: (ex.st && ex.st.length) ? ex.st : (src.st || [])
    }
  }

  const name = String(ex.n || ex.name || ex.id || 'Exercise').trim()
  const nLow = name.toLowerCase()
  const bp = String(ex.bp || ex.category || '').trim().toLowerCase()
  const tg = String(ex.tg || ex.muscleGroup || '').trim().toLowerCase()
  const smRaw = Array.isArray(ex.sm) ? ex.sm.map(x => String(x).toLowerCase()) : []

  const equipment = normalizeEquipmentLabel(ex.eq || ex.equipment)
  const equipmentRequired = getEquipmentTags(ex)
  const instructions = getExerciseSteps(ex)
  const media = getExerciseMedia(ex)

  const isStretch = /stretch|mobility|yoga|pose|foam roll|warm-up|ankle circle|release/i.test(nLow) && !/pullover|nordic/i.test(nLow)
  const isCardioEx = bp === 'cardio' || tg === 'cardiovascular system' || String(ex.type || '').toLowerCase() === 'cardio' || /\b(boxing|jab|uppercut|sparring|left hook|right hook)\b/i.test(nLow)

  // Pre-declared explicit metadata (e.g. supplementary exercises)
  if (ex.muscleRegion && ex.movementPattern) {
    const canonPrimaryMap = {
      delts: 'Shoulders',
      deltoids: 'Shoulders',
      shoulders: 'Shoulders',
      pectorals: 'Chest',
      chest: 'Chest',
      calves: 'Calves',
      quads: 'Quadriceps',
      quadriceps: 'Quadriceps',
      hamstrings: 'Hamstrings',
      glutes: 'Glutes',
      adductors: 'Adductors',
      abductors: 'Abductors',
      lats: 'Lats',
      spine: 'Lower Back',
      biceps: 'Biceps',
      triceps: 'Triceps',
      forearms: 'Forearms',
      abs: ex.muscleRegion === 'Obliques' ? 'Obliques' : 'Core'
    }
    const canonGroupMap = {
      chest: 'Chest',
      back: 'Back',
      shoulders: 'Shoulders',
      'upper arms': 'Arms',
      'lower arms': 'Arms',
      'upper legs': 'Legs',
      'lower legs': 'Calves',
      waist: 'Core'
    }
    const primaryMuscle = canonPrimaryMap[tg] || titleCase(ex.primaryMuscle || ex.tg || tg || bp)
    const muscleGroup = canonGroupMap[bp] || titleCase(bp)
    const diff = inferDifficulty(ex, ex.category || 'Isolation', name)
    return {
      id: ex.id,
      name,
      muscleGroup,
      primaryMuscle,
      secondaryMuscles: mapCleanMuscleList(ex.sm, primaryMuscle),
      muscleRegion: ex.muscleRegion,
      secondaryRegions: ex.secondaryRegions || [],
      movementPattern: ex.movementPattern,
      equipment,
      equipmentRequired,
      equipmentTags: equipmentRequired,
      category: ex.category || 'Isolation',
      difficulty: diff,
      instructions: instructions.length ? instructions : [ex.description || ex.desc || `Perform ${name} with controlled form.`],
      media,
      sourceEx: ex
    }
  }

  let muscleGroup = 'Full Body'
  let primaryMuscle = 'General'
  let muscleRegion = 'Core Stabilizers'
  let secondaryRegions = []
  let movementPattern = 'general'
  let category = isCardioEx ? 'Cardio' : (isStretch ? 'Mobility / Stretch' : 'Compound')

  // ---------------- 1. STRETCH / CARDIO EARLY CLASSIFICATION ----------------
  if (isCardioEx) {
    muscleGroup = 'Cardio'
    primaryMuscle = 'Cardiovascular System'
    muscleRegion = 'Cardio'
    movementPattern = 'cardio'
    category = 'Cardio'
  } else if (isStretch) {
    category = 'Mobility / Stretch'
    movementPattern = 'stretch'
    if (bp.includes('chest') || tg === 'pectorals') { muscleGroup = 'Chest'; primaryMuscle = 'Chest'; muscleRegion = 'Middle Chest' }
    else if (bp.includes('shoulder') || tg === 'delts') { muscleGroup = 'Shoulders'; primaryMuscle = 'Shoulders'; muscleRegion = 'Anterior Deltoid' }
    else if (bp.includes('back')) { muscleGroup = 'Back'; primaryMuscle = 'Back'; muscleRegion = 'Upper Back' }
    else if (tg === 'calves' || bp === 'lower legs') { muscleGroup = 'Calves'; primaryMuscle = 'Calves'; muscleRegion = /seated/i.test(nLow) ? 'Soleus' : 'Gastrocnemius' }
    else if (tg === 'hamstrings') { muscleGroup = 'Legs'; primaryMuscle = 'Hamstrings'; muscleRegion = 'Hamstrings' }
    else if (tg === 'glutes') { muscleGroup = 'Legs'; primaryMuscle = 'Glutes'; muscleRegion = 'Glutes' }
    else if (tg === 'adductors') { muscleGroup = 'Legs'; primaryMuscle = 'Adductors'; muscleRegion = 'Adductors' }
    else if (tg === 'quads') { muscleGroup = 'Legs'; primaryMuscle = 'Quadriceps'; muscleRegion = 'Quadriceps' }
    else { muscleGroup = 'Core'; primaryMuscle = 'Core'; muscleRegion = 'Lower Back' }
  }
  // ---------------- 2. SHOULDERS (Check Rear -> Lateral -> Front BEFORE Chest/Back) ----------------
  else if (
    !/\bshrugs?\b/i.test(nLow) &&
    (
      bp === 'shoulders' ||
      bp === 'shoulder' ||
      tg === 'delts' ||
      /\b(shoulder press|overhead press|military press|arnold press|handstand push[-\s]*up|pike push[-\s]*up|lateral raise|front raise|rear delt|reverse fly|face pull|upright row)\b/i.test(nLow)
    )
  ) {
    // Guard against chest front-raise pullover (`0040`: bp chest, tg pectorals)
    if (bp === 'chest' && tg === 'pectorals') {
      muscleGroup = 'Chest'
      primaryMuscle = 'Chest'
      muscleRegion = 'Upper Chest'
      movementPattern = 'pullover'
      category = 'Isolation'
    } else {
      muscleGroup = 'Shoulders'
      primaryMuscle = 'Shoulders'
      if (/\b(rear\s*delt|reverse\s*fly|reverse\s*pec|face\s*pull|rear\s*lateral|bent[-\s]*over.*(raise|fly)|prone.*fly|incline.*rear|lying.*rear)\b/i.test(nLow)) {
        muscleRegion = 'Posterior Deltoid'
        movementPattern = /\b(row|face\s*pull|pull)\b/i.test(nLow) ? 'rear_delt_row' : 'rear_delt_fly'
        secondaryRegions = ['Upper Back']
        category = /\b(row|face\s*pull)\b/i.test(nLow) ? 'Compound' : 'Isolation'
      } else if (/\b(front\s*lateral|lateral\s*to\s*front)\b/i.test(nLow)) {
        muscleRegion = 'Anterior Deltoid'
        movementPattern = 'front_lateral_raise'
        secondaryRegions = ['Lateral Deltoid']
        category = 'Isolation'
      } else if (/\b(front\s*raise|anterior\s*delt)\b/i.test(nLow)) {
        muscleRegion = 'Anterior Deltoid'
        movementPattern = 'front_raise'
        secondaryRegions = ['Upper Chest']
        category = 'Isolation'
      } else if (/\b(lateral\s*raise|side\s*raise|y-raise|full\s*can|upright\s*row)\b/i.test(nLow)) {
        muscleRegion = 'Lateral Deltoid'
        movementPattern = /\bupright\s*row\b/i.test(nLow) ? 'upright_row' : 'lateral_raise'
        secondaryRegions = /\bupright\s*row\b/i.test(nLow) ? ['Upper Back', 'Anterior Deltoid'] : []
        category = /\bupright\s*row\b/i.test(nLow) ? 'Compound' : 'Isolation'
      } else if (/\b(press|bradford|push\s*press|clean\s*and\s*press|thruster)\b/i.test(nLow)) {
        muscleRegion = 'Anterior Deltoid'
        movementPattern = 'overhead_press'
        secondaryRegions = ['Lateral Deltoid', 'Triceps']
        category = 'Compound'
      } else if (/\bexternal rotation|internal rotation|rotator\b/i.test(nLow)) {
        muscleRegion = 'Posterior Deltoid'
        movementPattern = 'rotator_cuff'
        category = 'Isolation'
      } else {
        muscleRegion = 'Anterior Deltoid'
        movementPattern = 'shoulder_raise'
        secondaryRegions = ['Lateral Deltoid']
        category = 'Isolation'
      }
    }
  }
  // ---------------- 3. CHEST ----------------
  else if (
    bp === 'chest' ||
    tg === 'pectorals' ||
    tg === 'serratus anterior' ||
    /\b(bench press|chest press|incline.*press|decline.*press|chest fly|pec deck|cable crossover|push[-\s]*up|chest dip)\b/i.test(nLow)
  ) {
    muscleGroup = 'Chest'
    primaryMuscle = 'Chest'
    const isCloseGripTri = /\bclose[-\s]*grip\b/i.test(nLow) && tg === 'triceps'
    if (isCloseGripTri) {
      muscleGroup = 'Arms'
      primaryMuscle = 'Triceps'
      muscleRegion = 'Triceps'
      secondaryRegions = ['Middle Chest']
      movementPattern = 'close_grip_press'
      category = 'Compound'
    } else if (/\bpush[-\s]*up\b/i.test(nLow)) {
      if (/\bdecline\b/i.test(nLow)) {
        muscleRegion = 'Upper Chest'
        secondaryRegions = ['Anterior Deltoid', 'Triceps']
        movementPattern = 'push_up'
        category = 'Compound'
      } else if (/\bincline\b/i.test(nLow)) {
        muscleRegion = 'Lower Chest'
        secondaryRegions = ['Triceps']
        movementPattern = 'push_up'
        category = 'Compound'
      } else {
        muscleRegion = 'Middle Chest'
        secondaryRegions = ['Upper Chest', 'Triceps']
        movementPattern = 'push_up'
        category = 'Compound'
      }
    } else if (/\b(incline|clavicular|low[-\s]*to[-\s]*high|reverse[-\s]*grip.*(bench|chest press))\b/i.test(nLow)) {
      muscleRegion = 'Upper Chest'
      secondaryRegions = ['Anterior Deltoid']
      if (/\bfly|cross|breeding\b/i.test(nLow)) {
        movementPattern = 'incline_fly'
        category = 'Isolation'
      } else if (/\bpush[-\s]*up\b/i.test(nLow)) {
        movementPattern = 'incline_push_up'
        category = 'Compound'
      } else if (/\breverse[-\s]*grip\b/i.test(nLow)) {
        movementPattern = 'horizontal_press'
        category = 'Compound'
      } else {
        movementPattern = 'incline_press'
        category = 'Compound'
      }
    } else if (/\b(decline|chest\s*dip|gironda|high[-\s]*to[-\s]*low|lower\s*chest)\b/i.test(nLow)) {
      muscleRegion = 'Lower Chest'
      secondaryRegions = ['Triceps']
      if (/\bdip\b/i.test(nLow)) {
        movementPattern = 'chest_dip'
        category = 'Compound'
      } else if (/\bfly|cross|breeding\b/i.test(nLow)) {
        movementPattern = 'decline_fly'
        category = 'Isolation'
      } else {
        movementPattern = 'decline_press'
        category = 'Compound'
      }
    } else {
      muscleRegion = 'Middle Chest'
      secondaryRegions = ['Upper Chest', 'Triceps']
      if (/\bfly|cross|pec\s*deck|breeding\b/i.test(nLow)) {
        movementPattern = 'horizontal_fly'
        category = 'Isolation'
      } else if (/\bpullover\b/i.test(nLow)) {
        movementPattern = 'pullover'
        secondaryRegions = ['Lats']
        category = 'Isolation'
      } else if (/\bpush[-\s]*up\b/i.test(nLow)) {
        movementPattern = 'push_up'
        category = 'Compound'
      } else {
        movementPattern = 'horizontal_press'
        category = 'Compound'
      }
    }
  }
  // ---------------- 4. BACK ----------------
  else if (
    bp === 'back' ||
    tg === 'lats' ||
    tg === 'upper back' ||
    tg === 'traps' ||
    tg === 'levator scapulae' ||
    tg === 'spine' ||
    bp === 'neck' ||
    /\b(pulldown|pull[-\s]*up|chin[-\s]*up|row|shrugs?|back extension|hyperextension|good morning|superman)\b/i.test(nLow)
  ) {
    muscleGroup = 'Back'
    if (
      tg === 'lats' ||
      (/\b(pulldown|pull[-\s]*up|chin[-\s]*up|muscle[\s-]?up|straight[\s-]?arm|pullover)\b/i.test(nLow) && !/face\s*pull/i.test(nLow))
    ) {
      primaryMuscle = 'Lats'
      muscleRegion = 'Lats'
      secondaryRegions = ['Middle Back', 'Biceps']
      if (/\b(straight[\s-]?arm|pullover)\b/i.test(nLow)) {
        movementPattern = 'lat_isolation'
        category = 'Isolation'
      } else {
        movementPattern = 'vertical_pull'
        category = 'Compound'
      }
    } else if (tg === 'spine' || /\b(back\s*extension|hyperextension|reverse\s*hyper|superman|erector)\b/i.test(nLow)) {
      primaryMuscle = 'Lower Back'
      muscleRegion = 'Lower Back'
      secondaryRegions = ['Glutes', 'Hamstrings']
      movementPattern = 'lower_back_extension'
      category = /\b(good\s*morning|deadlift)\b/i.test(nLow) ? 'Compound' : 'Isolation'
    } else if (/\bdeadlift|rack\s*pull\b/i.test(nLow) && tg !== 'hamstrings' && tg !== 'glutes') {
      primaryMuscle = 'Lower Back'
      muscleRegion = 'Lower Back'
      secondaryRegions = ['Glutes', 'Hamstrings', 'Upper Back']
      movementPattern = 'hinge_deadlift'
      category = 'Compound'
    } else if (tg === 'traps' || tg === 'levator scapulae' || bp === 'neck' || /\b(shrugs?|kelso)\b/i.test(nLow)) {
      primaryMuscle = 'Upper Back'
      muscleRegion = 'Upper Back'
      secondaryRegions = ['Forearms']
      movementPattern = /\bshrugs?\b/i.test(nLow) ? 'shrug' : 'high_row'
      category = 'Isolation'
    } else if (/\b(face\s*pull|high\s*row)\b/i.test(nLow)) {
      primaryMuscle = 'Upper Back'
      muscleRegion = 'Upper Back'
      secondaryRegions = ['Posterior Deltoid', 'Middle Back']
      movementPattern = 'high_row'
      category = 'Compound'
    } else {
      primaryMuscle = 'Middle Back'
      muscleRegion = 'Middle Back'
      secondaryRegions = ['Lats', 'Upper Back', 'Posterior Deltoid']
      movementPattern = 'horizontal_row'
      category = 'Compound'
    }
  }
  // ---------------- 5. FOREARMS & ARMS ----------------
  else if (bp === 'lower arms' || tg === 'forearms' || /\b(wrist curl|reverse curl|farmer|forearm)\b/i.test(nLow)) {
    muscleGroup = 'Arms'
    primaryMuscle = 'Forearms'
    muscleRegion = 'Forearms'
    category = 'Isolation'
    if (/\breverse.*wrist\b/i.test(nLow)) movementPattern = 'reverse_wrist_curl'
    else if (/\bwrist\b/i.test(nLow)) movementPattern = 'wrist_curl'
    else if (/\breverse.*curl\b/i.test(nLow)) { movementPattern = 'reverse_curl'; secondaryRegions = ['Biceps'] }
    else movementPattern = 'grip_forearm'
  } else if (bp === 'upper arms' || tg === 'biceps' || tg === 'triceps' || /\b(bicep|tricep|curl|pushdown|skull crusher|kickback|dip)\b/i.test(nLow)) {
    muscleGroup = 'Arms'
    if (tg === 'triceps' || /\b(tricep|pushdown|skull\s*crusher|french\s*press|kickback|jm\s*press|close[-\s]*grip|dip)\b/i.test(nLow)) {
      primaryMuscle = 'Triceps'
      muscleRegion = 'Triceps'
      if (/\bpushdown\b/i.test(nLow)) {
        movementPattern = 'triceps_pushdown'
        category = 'Isolation'
      } else if (/\boverhead|behind.*head\b/i.test(nLow)) {
        movementPattern = 'overhead_triceps_extension'
        category = 'Isolation'
      } else if (/\bkickback\b/i.test(nLow)) {
        movementPattern = 'triceps_kickback'
        category = 'Isolation'
      } else if (/\bdip\b/i.test(nLow)) {
        movementPattern = 'triceps_dip'
        secondaryRegions = ['Lower Chest']
        category = 'Compound'
      } else if (/\bclose[-\s]*grip.*(bench|press)\b/i.test(nLow)) {
        movementPattern = 'close_grip_press'
        secondaryRegions = ['Middle Chest']
        category = 'Compound'
      } else {
        movementPattern = 'lying_triceps_extension'
        category = 'Isolation'
      }
    } else {
      primaryMuscle = 'Biceps'
      muscleRegion = 'Biceps'
      if (/\bhammer|neutral|cross\s*body|zottman\b/i.test(nLow)) {
        movementPattern = 'hammer_curl'
        secondaryRegions = ['Forearms']
        category = 'Isolation'
      } else if (/\bpreacher|concentration|spider|incline\b/i.test(nLow)) {
        movementPattern = 'preacher_curl'
        category = 'Isolation'
      } else {
        movementPattern = 'biceps_curl'
        secondaryRegions = ['Forearms']
        category = 'Isolation'
      }
    }
  }
  // ---------------- 6. CALVES ----------------
  else if (bp === 'lower legs' || tg === 'calves' || /\b(calf|calves|soleus|tibialis)\b/i.test(nLow)) {
    muscleGroup = 'Calves'
    primaryMuscle = 'Calves'
    if (/\b(seated|bent[-\s]*knee|soleus)\b/i.test(nLow)) {
      muscleRegion = 'Soleus'
      movementPattern = 'seated_calf_raise'
    } else {
      muscleRegion = 'Gastrocnemius'
      movementPattern = /\bdonkey\b/i.test(nLow) ? 'standing_calf_raise' : 'standing_calf_raise'
    }
    category = 'Isolation'
  }
  // ---------------- 7. LEGS ----------------
  else if (
    bp === 'upper legs' ||
    ['quads', 'hamstrings', 'glutes', 'adductors', 'abductors'].includes(tg) ||
    /\b(squat|lunge|leg press|leg extension|leg curl|romanian deadlift|rdl|hip thrust|glute|adduct|abduct|step-up)\b/i.test(nLow)
  ) {
    muscleGroup = 'Legs'
    if (tg === 'adductors' || /\badduct|copenhagen\b/i.test(nLow)) {
      primaryMuscle = 'Adductors'
      muscleRegion = 'Adductors'
      movementPattern = 'hip_adduction'
      category = 'Isolation'
    } else if (tg === 'abductors' || /\babduct|clamshell|outer hip\b/i.test(nLow)) {
      primaryMuscle = 'Abductors'
      muscleRegion = 'Abductors'
      secondaryRegions = ['Glutes']
      movementPattern = 'hip_abduction'
      category = 'Isolation'
    } else if (tg === 'hamstrings' || /\b(leg\s*curl|hamstring\s*curl|nordic|romanian\s*deadlift|stiff[-\s]*leg|rdl|good\s*morning)\b/i.test(nLow)) {
      primaryMuscle = 'Hamstrings'
      muscleRegion = 'Hamstrings'
      secondaryRegions = ['Glutes', 'Lower Back']
      movementPattern = /\bcurl|nordic\b/i.test(nLow) ? 'leg_curl' : 'hip_hinge'
      category = /\bcurl\b/i.test(nLow) ? 'Isolation' : 'Compound'
    } else if (tg === 'glutes' && !/\b(squat|leg press|lunge)\b/i.test(nLow)) {
      primaryMuscle = 'Glutes'
      muscleRegion = 'Glutes'
      secondaryRegions = ['Hamstrings']
      if (/\bthrust|bridge|frog\b/i.test(nLow)) {
        movementPattern = 'hip_thrust_bridge'
        category = 'Compound'
      } else if (/\bpull\s*through\b/i.test(nLow)) {
        movementPattern = 'hip_hinge'
        category = 'Compound'
      } else if (/\bhinge|good\s*morning|extension\b/i.test(nLow)) {
        movementPattern = 'hip_hinge'
        category = 'Compound'
      } else {
        movementPattern = 'glute_kickback'
        category = 'Isolation'
      }
    } else if (/\b(hip\s*thrust|glute\s*bridge|kickback|pull\s*through|frog\s*pump|donkey\s*kick)\b/i.test(nLow)) {
      primaryMuscle = 'Glutes'
      muscleRegion = 'Glutes'
      secondaryRegions = ['Hamstrings']
      if (/\bthrust|bridge|frog\b/i.test(nLow)) {
        movementPattern = 'hip_thrust_bridge'
        category = 'Compound'
      } else if (/\bpull\s*through\b/i.test(nLow)) {
        movementPattern = 'hip_hinge'
        category = 'Compound'
      } else {
        movementPattern = 'glute_kickback'
        category = 'Isolation'
      }
    } else {
      primaryMuscle = 'Quadriceps'
      muscleRegion = 'Quadriceps'
      secondaryRegions = ['Glutes']
      if (/\bleg\s*extension\b/i.test(nLow)) {
        movementPattern = 'leg_extension'
        category = 'Isolation'
      } else if (/\blunge|split\s*squat|step[-\s]*up\b/i.test(nLow)) {
        movementPattern = 'lunge_split_squat'
        secondaryRegions = ['Glutes', 'Hamstrings']
        category = 'Compound'
      } else if (/\bleg\s*press\b/i.test(nLow)) {
        movementPattern = 'leg_press'
        category = 'Compound'
      } else {
        movementPattern = 'squat'
        category = 'Compound'
      }
    }
  }
  // ---------------- 8. CORE ----------------
  else if (bp === 'waist' || tg === 'abs' || /\b(crunch|sit-up|sit up|plank|leg raise|knee raise|twist|oblique|pallof|rollout|ab|v-up|dead bug|flutter|scissor|heel touch|side bend)\b/i.test(nLow)) {
    muscleGroup = 'Core'
    primaryMuscle = 'Core'
    if (/\b(plank|pallof|dead\s*bug|bird\s*dog|rollout|ab\s*wheel|hollow|bear\s*crawl)\b/i.test(nLow) && !/side\s*plank.*adduction/i.test(nLow)) {
      muscleRegion = 'Core Stabilizers'
      secondaryRegions = ['Upper Abs', 'Lower Abs']
      if (/\bpallof\b/i.test(nLow)) {
        movementPattern = 'anti_rotation_core'
        secondaryRegions = ['Obliques', 'Core Stabilizers']
      } else {
        movementPattern = 'anti_extension_plank'
      }
      category = 'Isolation'
    } else if (/\b(oblique|side\s*bend|russian\s*twist|bicycle|twisting|woodchop|windshield|heel\s*touch|rotation|cross\s*body.*crunch|side\s*crunch)\b/i.test(nLow)) {
      primaryMuscle = 'Obliques'
      muscleRegion = 'Obliques'
      secondaryRegions = ['Upper Abs']
      movementPattern = /\bside\s*bend\b/i.test(nLow) ? 'lateral_flexion_core' : 'rotational_core'
      category = 'Isolation'
    } else if (/\b(leg\s*raise|knee\s*raise|reverse\s*crunch|flutter|scissor|v-up|jack\s*knife|jackknife|hip\s*raise|pulse\s*up|toe.*bar|air\s*bike)\b/i.test(nLow)) {
      muscleRegion = 'Lower Abs'
      secondaryRegions = ['Upper Abs']
      movementPattern = 'lower_abs_raise'
      category = 'Isolation'
    } else {
      muscleRegion = 'Upper Abs'
      secondaryRegions = ['Lower Abs']
      movementPattern = 'spinal_flexion_crunch'
      category = 'Isolation'
    }
  }

  const secondaryMuscles = mapCleanMuscleList(
    [...(smRaw || []), ...secondaryRegions],
    primaryMuscle
  )

  return {
    id: ex.id,
    name,
    muscleGroup,
    primaryMuscle,
    secondaryMuscles,
    muscleRegion,
    secondaryRegions,
    movementPattern,
    equipment,
    equipmentRequired,
    equipmentTags: equipmentRequired,
    category,
    difficulty: inferDifficulty(ex, category, name),
    instructions: instructions.length ? instructions : [ex.description || ex.desc || `Control every rep of ${name} through a full range of motion.`],
    media,
    sourceEx: ex
  }
}

/**
 * Unified deduplicated exercise catalogue combining custom, EXDB, and predefined exercises.
 */
export function getUnifiedReplacementCatalogue(state = null) {
  const custom = Array.isArray(state?.customEx) ? state.customEx : []
  const byId = new Map()

  const add = item => {
    if (!item || !item.id || item.deleted) return
    if (!byId.has(item.id)) {
      byId.set(item.id, item)
    }
  }

  custom.forEach(add)
  EXDB.forEach(add)
  INITIAL_PREDEFINED_EXERCISES.forEach(p => {
    add({
      ...p,
      n: p.name,
      bp: p.category?.toLowerCase() || 'other',
      tg: p.muscleGroup?.toLowerCase() || '',
      eq: p.equipment?.toLowerCase() || 'bodyweight',
      desc: p.description || ''
    })
  })

  return Array.from(byId.values())
}

const NOISE_VARIANT_REGEX = /\b(v\.\s*\d+|male|female|with arm blaster|on exercise ball|on stability ball|with towel)\b/i
const EQUIP_PREFIX_REGEX = /\b(dumbbell|barbell|cable|smith|machine|lever|leverage|band|resistance|plate|weight|weighted|bodyweight|body|assisted|ez|trap|kettlebell|medicine|stability|bosu)\b/gi

function movementTokens(name) {
  return normalizeExerciseName(name)
    .replace(EQUIP_PREFIX_REGEX, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1)
}

function movementSimilarityBonus(origName, candName) {
  const a = movementTokens(origName)
  const b = movementTokens(candName)
  if (!a.length || !b.length) return 0
  const bSet = new Set(b)
  const aJoined = a.join(' ')
  const bJoined = b.join(' ')
  if (aJoined === bJoined) return 45
  let overlap = 0
  a.forEach(tok => { if (bSet.has(tok)) overlap++ })
  const jaccard = overlap / (a.length + b.length - overlap)
  return Math.round(jaccard * 35)
}

function buildReasonText(origMeta, candMeta, tier) {
  const region = origMeta.muscleRegion
  if (tier === 1) {
    if (candMeta.equipment !== origMeta.equipment) {
      return `Targets the same ${region} muscle with the same movement pattern using ${candMeta.equipment.toLowerCase()}.`
    }
    return `Targets the same ${region} muscle with a matching movement pattern.`
  }
  if (tier === 2) {
    return `Targets the same ${region} muscle using a complementary movement pattern.`
  }
  return `Strongly activates your ${region} alongside ${candMeta.primaryMuscle.toLowerCase()}.`
}

/**
 * Finds and ranks smart replacement exercises for a scheduled or active exercise.
 *
 * Matching Priority:
 *  Priority 1: Same primary muscle, same muscle region, and same movement pattern.
 *  Priority 2: Same primary muscle and same muscle region, alternative suitable movement pattern.
 *  Priority 3: Strongly targets the same muscle region (even with different primary muscle/equipment/movement).
 */
export function findReplacementExercises(originalExOrId, options = {}) {
  const {
    state = null,
    availableEquipment = [],
    unavailableEquipment = [],
    query = '',
    limit = 40
  } = options || {}

  const customEx = state?.customEx || []
  const origMeta = getStructuredExerciseMeta(originalExOrId, customEx)
  const origNorm = normalizeExerciseName(origMeta.name)
  const availSet = new Set((availableEquipment || []).map(normalizeEquipmentLabel).filter(Boolean))
  const unavailSet = new Set((unavailableEquipment || []).map(normalizeEquipmentLabel).filter(Boolean))
  const q = String(query || '').trim().toLowerCase()

  const catalog = getUnifiedReplacementCatalogue(state)
  const allEquipmentOptions = new Set()
  const rawTiered = []
  let filteredOutByEquipmentCount = 0

  for (const candEx of catalog) {
    if (!candEx || candEx.id === origMeta.id) continue
    const candMeta = getStructuredExerciseMeta(candEx, customEx)
    const candNorm = normalizeExerciseName(candMeta.name)
    if (candNorm === origNorm) continue

    // Exclude stretches when replacing working strength exercises, and cardio when replacing strength
    if (origMeta.category !== 'Mobility / Stretch' && candMeta.category === 'Mobility / Stretch') continue
    if (origMeta.category !== 'Cardio' && candMeta.category === 'Cardio') continue
    if (origMeta.category === 'Cardio' && candMeta.category !== 'Cardio') continue

    // Priority tiering
    let tier = null
    if (
      candMeta.primaryMuscle === origMeta.primaryMuscle &&
      candMeta.muscleRegion === origMeta.muscleRegion &&
      candMeta.movementPattern === origMeta.movementPattern
    ) {
      tier = 1
    } else if (
      candMeta.primaryMuscle === origMeta.primaryMuscle &&
      candMeta.muscleRegion === origMeta.muscleRegion
    ) {
      tier = 2
    } else if (
      candMeta.muscleRegion === origMeta.muscleRegion ||
      (Array.isArray(candMeta.secondaryRegions) && candMeta.secondaryRegions.includes(origMeta.muscleRegion))
    ) {
      tier = 3
    }

    if (!tier) continue

    candMeta.equipmentTags.forEach(t => allEquipmentOptions.add(t))

    // Exclude any exercise whose required equipment is explicitly marked unavailable
    const blockedEquip = candMeta.equipmentTags.filter(t => unavailSet.has(t))
    if (blockedEquip.length > 0) {
      filteredOutByEquipmentCount++
      continue
    }

    // Available equipment filter: when user specifies available equipment, keep only exercises
    // whose required equipment is covered (prioritizing exact equipment matches cleanly).
    if (availSet.size > 0) {
      const primaryMatches = availSet.has(candMeta.equipment)
      const tagMatches = candMeta.equipmentTags.some(t => availSet.has(t))
      if (!primaryMatches && !tagMatches) {
        filteredOutByEquipmentCount++
        continue
      }
      // Also ensure secondary bench requirement isn't violated when ONLY non-bench equipment was selected and user explicitly selected single non-bench availability?
      // Wait: keep tagMatches flexible if user picked e.g. ['Barbells'] to see Bench Press, unless Benches was marked unavailable!
    }

    if (q) {
      const hay = `${candMeta.name} ${candMeta.muscleRegion} ${candMeta.primaryMuscle} ${candMeta.equipment} ${candMeta.category}`.toLowerCase()
      if (!hay.includes(q)) continue
    }

    // Quality scoring within each tier
    let quality = movementSimilarityBonus(origMeta.name, candMeta.name)
    if (candMeta.equipment !== origMeta.equipment) quality += 25 // prefer different equipment when replacing occupied gear
    if (availSet.size > 0 && availSet.has(candMeta.equipment)) quality += 30
    if (candMeta.media && candMeta.media.type !== 'none') quality += 8
    if (!NOISE_VARIANT_REGEX.test(candMeta.name)) quality += 20
    if (candMeta.name.length <= 36) quality += 8
    if (candMeta.id && !String(candMeta.id).startsWith('lib_')) quality += 4
    if (candMeta.id && String(candMeta.id).startsWith('rep_')) quality += 12
    if (candMeta.muscleRegion === origMeta.muscleRegion) quality += 15

    rawTiered.push({
      id: candMeta.id,
      exercise: candEx,
      meta: candMeta,
      tier,
      tierLabel: tier === 1 ? 'Exact Match' : tier === 2 ? 'Same Muscle Region' : 'Supporting Region Match',
      reason: buildReasonText(origMeta, candMeta, tier),
      quality
    })
  }

  // Deduplicate candidates with identical normalized base names + equipment (e.g. duplicate dataset entries),
  // keeping the highest-scoring / media-backed canonical entry.
  rawTiered.sort((a, b) => a.tier - b.tier || b.quality - a.quality || a.meta.name.localeCompare(b.meta.name))
  const seenBase = new Map()
  const deduped = []
  for (const item of rawTiered) {
    const baseKey = `${canonicalBaseName(item.meta.name)}::${item.meta.equipment}`
    const exactKey = normalizeExerciseName(item.meta.name)
    if (seenBase.has(exactKey) || seenBase.has(baseKey)) continue
    seenBase.set(exactKey, true)
    seenBase.set(baseKey, true)
    deduped.push(item)
  }

  // Within each tier, promote the top canonical representative per equipment type first
  // so Barbell / Cable / Resistance Band / Weight Plate / Machine / Bodyweight alternatives
  // all appear immediately without getting buried behind 8 variants of one equipment.
  const seenTierEquip = new Set()
  const finalSorted = deduped
    .map(item => {
      const teKey = `${item.tier}::${item.meta.equipment}`
      const isFirstOfEquipmentInTier = !seenTierEquip.has(teKey)
      if (isFirstOfEquipmentInTier) seenTierEquip.add(teKey)
      const diversityScore = isFirstOfEquipmentInTier ? 100 : 0
      return { ...item, score: (4 - item.tier) * 1000 + diversityScore + item.quality }
    })
    .sort((a, b) => a.tier - b.tier || b.score - a.score || a.meta.name.localeCompare(b.meta.name))

  const orderedEquipOptions = [
    ...EQUIPMENT_FILTERS.filter(eq => allEquipmentOptions.has(eq)),
    ...[...allEquipmentOptions].filter(eq => !EQUIPMENT_FILTERS.includes(eq)).sort()
  ]

  let emptyReason = null
  if (finalSorted.length === 0) {
    if (filteredOutByEquipmentCount > 0) {
      emptyReason = 'all_equipment_unavailable'
    } else {
      emptyReason = 'no_match_found'
    }
  }

  return {
    originalMeta: origMeta,
    availableEquipmentOptions: orderedEquipOptions,
    replacements: finalSorted.slice(0, limit),
    totalMatches: finalSorted.length,
    filteredOutByEquipmentCount,
    emptyReason
  }
}

/**
 * Applies a session-only replacement to an active workout entry without touching
 * saved templates, routines, or future weekly schedules.
 *
 * Preserves completed sets on the original exercise by splitting remaining sets
 * into the replacement entry if sets were already completed on the original.
 */
export function applySessionExerciseReplacement(activeSession, entryIdx, replacementExOrMeta, state, options = {}) {
  if (!activeSession || !Array.isArray(activeSession.entries) || entryIdx < 0 || entryIdx >= activeSession.entries.length) {
    return null
  }

  const nextActive = JSON.parse(JSON.stringify(activeSession))
  const existing = nextActive.entries[entryIdx]
  if (!existing) return null

  const newEx = replacementExOrMeta?.sourceEx || replacementExOrMeta
  const newMeta = getStructuredExerciseMeta(newEx, state?.customEx || [])
  const origMeta = getStructuredExerciseMeta(existing.plannedExerciseId || existing.id, state?.customEx || [])
  const curMeta = getStructuredExerciseMeta(existing.id, state?.customEx || [])

  const plannedExerciseId = existing.plannedExerciseId || existing.id
  const plannedExerciseName = existing.plannedExerciseName || existing.name || origMeta.name
  const plannedTarget = existing.plannedTarget || (existing.target ? { ...existing.target } : null)
  const reason = options.reason || `Targets the same ${origMeta.muscleRegion} muscle.`

  const routine = (state?.routines || []).find(r => r.id === nextActive.routineId) || null
  const existingSets = Array.isArray(existing.sets) ? existing.sets : []
  const doneSets = existingSets.filter(s => s && s.done)
  const undoneSets = existingSets.filter(s => s && !s.done)

  const targetCount = undoneSets.length > 0 ? undoneSets.length : Math.max(1, Number(existing.target?.sets) || existingSets.length || 3)
  const targetReps = Number(existing.target?.reps) || Number(undoneSets[0]?.r) || Number(existingSets[0]?.r) || 10
  const targetSec = Number(existing.target?.sec) || Number(undoneSets[0]?.sec) || undefined
  const mode = newMeta.muscleRegion === 'Core Stabilizers' && /plank/i.test(newMeta.name)
    ? 'time'
    : (existing.target?.mode || modeOf({ ...(existing.target || {}), id: newEx.id }))

  const seedLast = state ? lastEntryFor(state, newEx.id) : null
  const seedBest = state ? bestWeightFor(state, newEx.id) : 0
  const seedStored = state?.exWeights?.[newEx.id]?.w || 0
  const defaultNewWeight = newMeta.equipment === 'Bodyweight'
    ? 0
    : (seedStored || seedBest || 0)

  const newCfg = mode === 'time'
    ? { name: newMeta.name, sets: targetCount, mode: 'time', sec: targetSec || 45, weight: defaultNewWeight }
    : mode === 'cardio'
      ? { name: newMeta.name, sets: 1, min: 20, speed: 8 }
      : { name: newMeta.name, sets: targetCount, mode: 'reps', reps: targetReps, weight: defaultNewWeight }

  const plan = state ? nextPrescription(state, { ...newCfg, id: newEx.id }, routine) : null
  const rawNewSets = Array.from({ length: targetCount }, (_, i) => {
    const prev = seedLast?.sets?.[i] || seedLast?.sets?.[seedLast.sets.length - 1] || null
    if (mode === 'time') {
      return {
        setNumber: i + 1,
        sec: prev?.sec > 0 ? prev.sec : (newCfg.sec || 45),
        w: prev?.w > 0 ? prev.w : defaultNewWeight,
        done: false
      }
    }
    if (mode === 'cardio') {
      return { setNumber: i + 1, min: prev?.min || 20, speed: prev?.speed || 8, done: false }
    }
    return {
      setNumber: i + 1,
      w: prev?.w > 0 ? prev.w : defaultNewWeight,
      r: prev?.r > 0 ? prev.r : targetReps,
      done: false
    }
  })
  const finalSets = plan ? applyPrescription(rawNewSets, plan) : rawNewSets

  const historyArr = Array.isArray(existing.replacementHistory) ? [...existing.replacementHistory] : []
  historyArr.push({
    fromId: existing.id,
    fromName: curMeta.name,
    toId: newEx.id,
    toName: newMeta.name,
    reason,
    at: Date.now()
  })

  // Case 1: Original/current entry already has completed sets -> keep completed sets safely intact,
  // and insert the replacement right after for remaining sets.
  if (doneSets.length > 0) {
    existing.sets = doneSets.map((s, idx) => ({ ...s, setNumber: idx + 1 }))
    const replacementEntry = {
      id: newEx.id,
      exerciseId: newEx.id,
      name: newMeta.name,
      category: newMeta.muscleGroup,
      bodyPart: newMeta.muscleGroup,
      muscleGroup: newMeta.muscleRegion,
      plannedExerciseId,
      plannedExerciseName,
      plannedTarget,
      replacedFrom: {
        id: existing.id,
        name: curMeta.name,
        plannedId: plannedExerciseId,
        plannedName: plannedExerciseName,
        reason,
        splitFromCompleted: true,
        at: Date.now()
      },
      replacementHistory: historyArr,
      splitParentEntryIndex: entryIdx,
      sg: existing.sg,
      target: newCfg,
      plan,
      sets: finalSets
    }
    nextActive.entries.splice(entryIdx + 1, 0, replacementEntry)
    nextActive.cur = entryIdx + 1
    return {
      nextActive,
      mode: 'split_after_completed_sets',
      targetIdx: entryIdx + 1,
      preservedCompletedSets: doneSets.length
    }
  }

  // Case 2: No completed sets yet -> swap in place cleanly and retain original snapshot for one-tap restore
  const originalSnapshot = existing.originalEntrySnapshot || {
    id: existing.id,
    exerciseId: existing.exerciseId || existing.id,
    name: existing.name || curMeta.name,
    category: existing.category,
    bodyPart: existing.bodyPart,
    target: plannedTarget,
    sets: existingSets
  }

  nextActive.entries[entryIdx] = {
    ...existing,
    id: newEx.id,
    exerciseId: newEx.id,
    name: newMeta.name,
    category: newMeta.muscleGroup,
    bodyPart: newMeta.muscleGroup,
    muscleGroup: newMeta.muscleRegion,
    plannedExerciseId,
    plannedExerciseName,
    plannedTarget,
    originalEntrySnapshot: originalSnapshot,
    replacedFrom: {
      id: plannedExerciseId,
      name: plannedExerciseName,
      reason,
      at: Date.now()
    },
    replacementHistory: historyArr,
    target: newCfg,
    plan,
    sets: finalSets,
    asked: false
  }

  return {
    nextActive,
    mode: 'replaced_in_place',
    targetIdx: entryIdx,
    preservedCompletedSets: 0
  }
}

/**
 * Restores an active-session replaced exercise back to its original planned exercise
 * without losing any sets already completed on the replacement.
 */
export function restoreOriginalExerciseInSession(activeSession, entryIdx, state = null) {
  if (!activeSession || !Array.isArray(activeSession.entries) || entryIdx < 0 || entryIdx >= activeSession.entries.length) {
    return null
  }
  const nextActive = JSON.parse(JSON.stringify(activeSession))
  const current = nextActive.entries[entryIdx]
  if (!current || !current.plannedExerciseId || current.plannedExerciseId === current.id) {
    return null
  }

  const origMeta = getStructuredExerciseMeta(current.plannedExerciseId, state?.customEx || [])
  const currentSets = Array.isArray(current.sets) ? current.sets : []
  const doneCurrentSets = currentSets.filter(s => s && s.done)

  // If this entry was created by splitting after partial completed sets of the previous entry,
  // and no sets have been completed on this replacement yet, merge undone sets back cleanly.
  if (
    current.replacedFrom?.splitFromCompleted &&
    doneCurrentSets.length === 0 &&
    entryIdx > 0 &&
    nextActive.entries[entryIdx - 1]?.id === current.plannedExerciseId
  ) {
    const parent = nextActive.entries[entryIdx - 1]
    const parentPlanned = parent.target || current.plannedTarget || { sets: 3, reps: 10, weight: 0 }
    const addCount = Math.max(1, currentSets.length)
    const lastParentSet = parent.sets?.[parent.sets.length - 1] || {}
    for (let i = 0; i < addCount; i++) {
      parent.sets.push({
        setNumber: parent.sets.length + 1,
        w: lastParentSet.w ?? (parentPlanned.weight || 0),
        r: lastParentSet.r ?? (parentPlanned.reps || 10),
        sec: lastParentSet.sec,
        done: false
      })
    }
    nextActive.entries.splice(entryIdx, 1)
    nextActive.cur = entryIdx - 1
    return { nextActive, targetIdx: entryIdx - 1, mergedBack: true }
  }

  // If replacement already has completed sets, preserve them and insert a restored original entry next
  if (doneCurrentSets.length > 0) {
    current.sets = doneCurrentSets.map((s, idx) => ({ ...s, setNumber: idx + 1 }))
    const targetSetsCount = Math.max(1, Number(current.plannedTarget?.sets) || currentSets.length || 3)
    const restoredSets = Array.from({ length: targetSetsCount }, (_, i) => ({
      setNumber: i + 1,
      w: Number(current.plannedTarget?.weight) || 0,
      r: Number(current.plannedTarget?.reps) || 10,
      sec: current.plannedTarget?.sec,
      done: false
    }))
    nextActive.entries.splice(entryIdx + 1, 0, {
      id: current.plannedExerciseId,
      exerciseId: current.plannedExerciseId,
      name: current.plannedExerciseName || origMeta.name,
      category: origMeta.muscleGroup,
      bodyPart: origMeta.muscleGroup,
      target: current.plannedTarget || { name: origMeta.name, sets: targetSetsCount, reps: 10, weight: 0 },
      sets: restoredSets
    })
    nextActive.cur = entryIdx + 1
    return { nextActive, targetIdx: entryIdx + 1, preservedReplacementSets: doneCurrentSets.length }
  }

  // Otherwise restore cleanly in place from snapshot or original metadata
  if (current.originalEntrySnapshot) {
    nextActive.entries[entryIdx] = {
      ...current.originalEntrySnapshot,
      sg: current.sg
    }
  } else {
    nextActive.entries[entryIdx] = {
      id: current.plannedExerciseId,
      exerciseId: current.plannedExerciseId,
      name: current.plannedExerciseName || origMeta.name,
      category: origMeta.muscleGroup,
      bodyPart: origMeta.muscleGroup,
      sg: current.sg,
      target: current.plannedTarget || { name: origMeta.name, sets: currentSets.length || 3, reps: 10, weight: 0 },
      sets: currentSets.map((s, idx) => ({
        setNumber: idx + 1,
        w: Number(current.plannedTarget?.weight) || 0,
        r: Number(current.plannedTarget?.reps) || Number(s.r) || 10,
        sec: current.plannedTarget?.sec,
        done: false
      }))
    }
  }

  return { nextActive, targetIdx: entryIdx, mergedBack: false }
}

export async function ensureFullCatalogLoaded() {
  return loadFullExercises()
}
