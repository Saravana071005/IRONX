import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { BODONI_MODA_BOLD_BASE64 } from './bodoniModaFontBase64.js'

/**
 * Generates deterministic, factual progress observations based strictly on saved user records.
 * Never fabricates values or extrapolates missing logs.
 */
export function generateExpertReportObservations(data = {}) {
  const {
    weightStats = {},
    weightHistory = [],
    foods = [],
    water = [],
    waterGoalLitres = 2.5,
    stepsData = null,
    stepGoal = 10000,
    cardio = [],
    strength = [],
    nutritionTotals = {},
    calorieTarget = 2000
  } = data

  const observations = []

  // 1. Body Weight
  const validWeights = (weightHistory || []).filter(w => w && Number(w.w ?? w.weight_kg) > 0)
  const latestBw = weightStats?.latest?.weight_kg ?? (validWeights.length ? Number(validWeights[validWeights.length - 1].w ?? validWeights[validWeights.length - 1].weight_kg) : null)
  if (latestBw != null) {
    if (validWeights.length >= 2) {
      const firstW = Number(validWeights[0].w ?? validWeights[0].weight_kg)
      const diff = Math.round((latestBw - firstW) * 100) / 100
      const sign = diff > 0 ? '+' : ''
      observations.push(`Body weight latest measurement: ${latestBw} kg (${sign}${diff} kg change across ${validWeights.length} recorded logs).`)
    } else {
      observations.push(`Body weight recorded at ${latestBw} kg. Additional weigh-ins needed to establish multi-day trend.`)
    }
  } else {
    observations.push('Body weight: No data recorded for this period.')
  }

  // 2. Nutrition & Calorie Balance
  const realFoods = (foods || []).filter(f => !f.is_example)
  const cals = Number(nutritionTotals.calories) || 0
  if (realFoods.length > 0 && cals > 0) {
    const pct = calorieTarget > 0 ? Math.round((cals / calorieTarget) * 100) : 0
    observations.push(`Recorded calorie intake: ${Math.round(cals)} kcal (${pct}% of ${calorieTarget} kcal daily target) across ${realFoods.length} food item(s).`)
  } else if (realFoods.length > 0) {
    observations.push(`Recorded ${realFoods.length} food entry(s) without calorie figures specified.`)
  } else {
    observations.push('Nutrition intake: No data recorded for this date.')
  }

  // 3. Hydration
  const waterMl = (water || []).reduce((s, w) => s + (Number(w.amount_ml) || 0), 0)
  if (waterMl > 0) {
    const waterL = Math.round((waterMl / 1000) * 100) / 100
    const goalPct = waterGoalLitres > 0 ? Math.round((waterL / waterGoalLitres) * 100) : 0
    observations.push(`Hydration recorded: ${waterL} L (${goalPct}% of ${waterGoalLitres} L daily goal).`)
  } else {
    observations.push('Water intake: No data recorded for this date.')
  }

  // 4. Daily Steps
  const steps = Number(stepsData?.steps) || 0
  if (steps > 0) {
    const pct = stepGoal > 0 ? Math.round((steps / stepGoal) * 100) : 0
    const srcLabel = stepsData?.source === 'apple_health' ? 'Apple Health' : (stepsData?.source || 'Verified Log')
    observations.push(`Daily step count: ${steps.toLocaleString()} steps (${pct}% of ${stepGoal.toLocaleString()} goal, source: ${srcLabel}).`)
  } else {
    observations.push('Daily steps: No data recorded or synchronized for this date.')
  }

  // 5. Cardio & Strength Training
  const cardioCount = (cardio || []).length
  const strengthCount = (strength || []).length
  if (cardioCount > 0) {
    const totalMin = cardio.reduce((s, c) => s + (Number(c.duration_min ?? c.totalDurationMinutes) || 0), 0)
    observations.push(`Cardio training: ${cardioCount} session(s) totaling ${Math.round(totalMin)} minutes.`)
  }
  if (strengthCount > 0) {
    const groups = new Set()
    strength.forEach(s => (s.muscleGroups || [s.muscle_group]).filter(Boolean).forEach(g => groups.add(g)))
    const groupText = groups.size > 0 ? Array.from(groups).join(', ') : 'General Strength'
    observations.push(`Strength training: ${strengthCount} workout/exercise record(s) targeting ${groupText}.`)
  }
  if (cardioCount === 0 && strengthCount === 0) {
    observations.push('Physical workouts (cardio & strength): No data recorded for this date.')
  }

  return observations
}

/**
 * Helper to draw a framed vector chart box with optional "No data recorded" fallback.
 */
function drawChartFrame(doc, { x, y, w, h, title, subtitle }) {
  doc.setFillColor(250, 250, 251)
  doc.setDrawColor(212, 212, 216)
  doc.setLineWidth(0.75)
  doc.roundedRect(x, y, w, h, 4, 4, 'FD')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9.5)
  doc.setTextColor(9, 9, 11)
  doc.text(title, x + 10, y + 15)

  if (subtitle) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(113, 113, 122)
    doc.text(subtitle, x + 10, y + 25)
  }

  return {
    plotX: x + 28,
    plotY: y + 34,
    plotW: w - 42,
    plotH: h - 54
  }
}

function drawEmptyChartText(doc, box, msg = 'No data recorded') {
  doc.setFont('helvetica', 'italic')
  doc.setFontSize(9)
  doc.setTextColor(113, 113, 122)
  doc.text(msg, box.plotX + box.plotW / 2, box.plotY + box.plotH / 2 + 3, { align: 'center' })
}

function drawLineTrendChart(doc, rect, items, valueAccessor, labelAccessor, unit) {
  const box = drawChartFrame(doc, rect)
  const valid = (items || []).filter(i => valueAccessor(i) != null && !isNaN(valueAccessor(i)))
  if (valid.length === 0) {
    drawEmptyChartText(doc, box)
    return
  }

  const pts = valid.slice(-14)
  const vals = pts.map(valueAccessor)
  const minV = Math.min(...vals)
  const maxV = Math.max(...vals)
  const range = Math.max(0.5, maxV - minV)

  // Horizontal axis line
  doc.setDrawColor(228, 228, 231)
  doc.setLineWidth(0.5)
  doc.line(box.plotX, box.plotY + box.plotH, box.plotX + box.plotW, box.plotY + box.plotH)
  doc.line(box.plotX, box.plotY, box.plotX + box.plotW, box.plotY)

  // Y labels
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(113, 113, 122)
  doc.text(`${maxV.toFixed(1)}`, box.plotX - 4, box.plotY + 4, { align: 'right' })
  doc.text(`${minV.toFixed(1)}`, box.plotX - 4, box.plotY + box.plotH, { align: 'right' })

  const coords = pts.map((item, idx) => {
    const px = pts.length === 1
      ? box.plotX + box.plotW / 2
      : box.plotX + (idx / (pts.length - 1)) * box.plotW
    const v = valueAccessor(item)
    const py = box.plotY + box.plotH - ((v - minV) / range) * box.plotH
    return { x: px, y: py, val: v, lbl: labelAccessor(item) }
  })

  // Draw polyline in monochrome charcoal (#18181B)
  doc.setDrawColor(24, 24, 27)
  doc.setLineWidth(1.5)
  for (let i = 1; i < coords.length; i++) {
    doc.line(coords[i - 1].x, coords[i - 1].y, coords[i].x, coords[i].y)
  }

  // Draw markers
  coords.forEach((c, idx) => {
    doc.setFillColor(24, 24, 27)
    doc.circle(c.x, c.y, 2.2, 'F')
    if (idx === 0 || idx === coords.length - 1 || coords.length <= 5) {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(6.5)
      doc.setTextColor(24, 24, 27)
      doc.text(`${c.val}${unit}`, c.x, Math.max(box.plotY - 2, c.y - 5), { align: 'center' })
      doc.setFont('helvetica', 'normal')
      doc.setTextColor(113, 113, 122)
      doc.text(String(c.lbl || '').slice(-5), c.x, box.plotY + box.plotH + 10, { align: 'center' })
    }
  })
}

function drawBarChart(doc, rect, bars, unit = '') {
  const box = drawChartFrame(doc, rect)
  const valid = (bars || []).filter(b => b.value > 0)
  if (valid.length === 0) {
    drawEmptyChartText(doc, box)
    return
  }

  const maxV = Math.max(1, ...valid.map(b => b.value))
  const count = valid.length
  const slotW = box.plotW / count
  const barW = Math.min(26, Math.max(8, slotW * 0.56))

  doc.setDrawColor(212, 212, 216)
  doc.setLineWidth(0.5)
  doc.line(box.plotX, box.plotY + box.plotH, box.plotX + box.plotW, box.plotY + box.plotH)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(113, 113, 122)
  doc.text(`${Math.round(maxV)}`, box.plotX - 4, box.plotY + 4, { align: 'right' })
  doc.text('0', box.plotX - 4, box.plotY + box.plotH, { align: 'right' })

  valid.forEach((b, i) => {
    const barH = Math.max(2, (b.value / maxV) * box.plotH)
    const bx = box.plotX + i * slotW + (slotW - barW) / 2
    const by = box.plotY + box.plotH - barH
    doc.setFillColor(24, 24, 27)
    doc.roundedRect(bx, by, barW, barH, 1.5, 1.5, 'F')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(24, 24, 27)
    doc.text(`${Math.round(b.value)}${unit}`, bx + barW / 2, Math.max(box.plotY - 2, by - 3), { align: 'center' })

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.5)
    doc.setTextColor(82, 82, 91)
    doc.text(String(b.label || '').slice(0, 9), bx + barW / 2, box.plotY + box.plotH + 10, { align: 'center' })
  })
}

function drawHorizontalTargetChart(doc, rect, rows) {
  const box = drawChartFrame(doc, rect)
  const hasAny = (rows || []).some(r => r.actual > 0)
  if (!hasAny) {
    drawEmptyChartText(doc, box)
    return
  }

  const rowH = box.plotH / Math.max(1, rows.length)
  rows.forEach((r, idx) => {
    const cy = box.plotY + idx * rowH + rowH * 0.25
    const pct = r.target > 0 ? Math.min(1, r.actual / r.target) : (r.actual > 0 ? 1 : 0)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.5)
    doc.setTextColor(24, 24, 27)
    doc.text(r.label, box.plotX - 24, cy + 7)

    // Track
    const barX = box.plotX + 26
    const barMaxW = Math.max(40, box.plotW - 76)
    doc.setFillColor(228, 228, 231)
    doc.roundedRect(barX, cy, barMaxW, 8, 2, 2, 'F')

    if (pct > 0) {
      doc.setFillColor(24, 24, 27)
      doc.roundedRect(barX, cy, Math.max(4, barMaxW * pct), 8, 2, 2, 'F')
    }

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7)
    doc.setTextColor(63, 63, 70)
    doc.text(`${Math.round(r.actual)} / ${Math.round(r.target)} ${r.unit}`, barX + barMaxW + 6, cy + 7)
  })
}

/**
 * Builds the IRONX Expert Daily Report PDF using strictly saved user records.
 * Missing fields render cleanly as "No data recorded".
 */
export function buildExpertDailyReportPdf(reportData = {}) {
  const {
    date = new Date().toISOString().slice(0, 10),
    userName = 'Athlete',
    weightStats = {},
    weightHistory = [],
    foods = [],
    water = [],
    waterGoalLitres = 2.5,
    stepsData = null,
    stepsHistory = [],
    stepGoal = 10000,
    cardio = [],
    strength = [],
    muscleGroupsTrained = [],
    nutritionTotals = {},
    calorieTarget = 2000,
    macroTargets = { protein: 140, carbs: 220, fat: 65 }
  } = reportData

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 36
  const contentW = pageWidth - margin * 2
  const autoTableFn = autoTable.default || autoTable

  let brandFont = 'helvetica'
  try {
    if (BODONI_MODA_BOLD_BASE64) {
      doc.addFileToVFS('BodoniModa-Bold.ttf', BODONI_MODA_BOLD_BASE64)
      doc.addFont('BodoniModa-Bold.ttf', 'BodoniModa', 'bold')
      brandFont = 'BodoniModa'
    }
  } catch {
    brandFont = 'helvetica'
  }

  let y = margin

  // 1. Monochrome Black Header Banner (IRONX Branding)
  doc.setFillColor(9, 9, 11) // #09090B
  doc.roundedRect(margin, y, contentW, 64, 5, 5, 'F')

  try { doc.setFont(brandFont, 'bold') } catch { doc.setFont('helvetica', 'bold') }
  doc.setFontSize(22)
  doc.setTextColor(255, 255, 255)
  doc.text('IRONX', margin + 16, y + 28)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(212, 212, 216)
  doc.text('EXPERT DAILY HEALTH & PERFORMANCE REPORT', margin + 100, y + 26)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(161, 161, 170)
  doc.text(`Report Date: ${date}   |   Athlete: ${userName || 'User'}   |   Generated: ${new Date().toLocaleTimeString()}`, margin + 16, y + 48)

  y += 78

  // 2. Key Daily Metrics Overview Table (all 13 required items check)
  const validWeights = (weightHistory || []).filter(w => w && Number(w.w ?? w.weight_kg) > 0)
  const latestWeight = weightStats?.latest?.weight_kg ?? (validWeights.length ? Number(validWeights[validWeights.length - 1].w ?? validWeights[validWeights.length - 1].weight_kg) : null)
  const latestWeightTime = weightStats?.latest?.timeLabel || (validWeights.length ? validWeights[validWeights.length - 1].timeLabel : '')

  const realFoods = (foods || []).filter(f => !f.is_example)
  const cals = Number(nutritionTotals.calories) || 0
  const prot = Number(nutritionTotals.protein) || 0
  const carbs = Number(nutritionTotals.carbs) || 0
  const fat = Number(nutritionTotals.fat) || 0
  const hasFoodData = realFoods.length > 0 || cals > 0

  const waterMl = (water || []).reduce((s, w) => s + (Number(w.amount_ml) || 0), 0)
  const waterLitres = Math.round((waterMl / 1000) * 100) / 100

  const stepsVal = Number(stepsData?.steps) || 0
  const stepSource = stepsData?.source === 'apple_health'
    ? 'Apple Health (HealthKit)'
    : stepsData?.source === 'manual_import'
      ? 'Manual Verified Import'
      : (stepsData?.source && stepsData.source !== 'none' ? stepsData.source : null)

  const cardioDur = cardio.reduce((s, c) => s + (Number(c.duration_min ?? c.totalDurationMinutes) || 0), 0)
  const cardioDist = Math.round(cardio.reduce((s, c) => s + (Number(c.distance_km ?? c.distanceKm) || 0), 0) * 100) / 100
  const cardioKcal = cardio.reduce((s, c) => s + (Number(c.calories_burned) || 0), 0)

  const strengthDur = strength.reduce((s, w) => s + (Number(w.duration_min) || 0), 0)
  const totalWorkoutDuration = cardioDur + strengthDur
  const activeEnergyVal = Number(stepsData?.active_energy_kcal) || cardioKcal || 0

  const summaryRows = [
    ['Daily Body Weight', latestWeight != null ? `${latestWeight} kg${latestWeightTime ? ` (${latestWeightTime})` : ''}` : 'No data recorded'],
    ['Daily Calorie Intake', hasFoodData ? `${Math.round(cals).toLocaleString()} kcal (Target: ${Number(calorieTarget).toLocaleString()} kcal)` : 'No data recorded'],
    ['Macronutrients (P / C / F)', hasFoodData ? `Protein: ${Math.round(prot)}g · Carbs: ${Math.round(carbs)}g · Fat: ${Math.round(fat)}g` : 'No data recorded'],
    ['Water Intake', waterMl > 0 ? `${waterLitres} L (${waterMl} ml) / ${waterGoalLitres} L goal` : 'No data recorded'],
    ['Daily Steps & Source', stepsVal > 0 ? `${stepsVal.toLocaleString()} steps · Source: ${stepSource || 'Verified Log'}` : 'No data recorded'],
    ['Cardio Activity Summary', cardio.length > 0 ? `${cardio.length} session(s) · ${Math.round(cardioDur)} min · ${cardioDist > 0 ? `${cardioDist} km` : 'Distance N/A'}` : 'No data recorded'],
    ['Active Energy Burned', activeEnergyVal > 0 ? `${Math.round(activeEnergyVal)} kcal` : 'No data recorded'],
    ['Strength Workout & Duration', strength.length > 0 ? `${strength.length} session(s) · ${Math.round(totalWorkoutDuration)} min total activity` : (totalWorkoutDuration > 0 ? `${Math.round(totalWorkoutDuration)} min cardio only` : 'No data recorded')],
    ['Muscle Groups Trained', muscleGroupsTrained.length > 0 ? muscleGroupsTrained.join(', ') : 'No data recorded']
  ]

  autoTableFn(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Health Metric', 'Recorded Value (Verified Saved Data)']],
    body: summaryRows,
    theme: 'grid',
    headStyles: { fillColor: [24, 24, 27], textColor: 255, fontSize: 8.5, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8.5, textColor: [24, 24, 27] },
    alternateRowStyles: { fillColor: [250, 250, 251] },
    columnStyles: { 0: { cellWidth: 165, fontStyle: 'bold' }, 1: { cellWidth: 'auto' } }
  })

  y = doc.lastAutoTable.finalY + 14

  // 3. Progress Observations
  if (y > pageHeight - 130) { doc.addPage(); y = margin }
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(9, 9, 11)
  doc.text('Progress Observations', margin, y)
  y += 10

  const observations = generateExpertReportObservations(reportData)
  doc.setFillColor(244, 244, 245)
  doc.setDrawColor(212, 212, 216)
  const obsHeight = Math.max(46, observations.length * 14 + 14)
  doc.roundedRect(margin, y, contentW, obsHeight, 4, 4, 'FD')

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.5)
  doc.setTextColor(24, 24, 27)
  observations.forEach((line, idx) => {
    doc.text(`• ${line}`, margin + 10, y + 15 + idx * 14, { maxWidth: contentW - 20 })
  })

  // 4. Visual Analytics & Charts Page (5 Required Charts)
  doc.addPage()
  y = margin
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(9, 9, 11)
  doc.text('Health & Performance Charts (Actual Saved Data)', margin, y + 4)
  y += 18

  const halfW = (contentW - 12) / 2
  const chartH = 148

  // Chart 1: Body-weight trend chart
  drawLineTrendChart(
    doc,
    { x: margin, y, w: halfW, h: chartH, title: '1. Body-Weight Trend', subtitle: 'Saved workout & Health Logs weigh-ins (kg)' },
    validWeights,
    w => Number(w.w ?? w.weight_kg),
    w => w.d || w.date || '',
    'kg'
  )

  // Chart 2: Daily steps chart
  const stepBars = (stepsHistory && stepsHistory.length > 0
    ? [...stepsHistory].reverse().slice(-7).map(s => ({ label: String(s.date || '').slice(5), value: Number(s.steps) || 0 }))
    : (stepsVal > 0 ? [{ label: date.slice(5), value: stepsVal }] : [])
  )
  drawBarChart(
    doc,
    { x: margin + halfW + 12, y, w: halfW, h: chartH, title: '2. Daily Steps Chart', subtitle: 'Recent step volume (actual synced records)' },
    stepBars,
    ''
  )

  y += chartH + 14

  // Chart 3: Cardio activity chart
  const cardioBars = cardio.map(c => ({
    label: String(c.activity_type || c.activity || 'Cardio').slice(0, 8),
    value: Number(c.duration_min ?? c.totalDurationMinutes) || 0
  }))
  drawBarChart(
    doc,
    { x: margin, y, w: halfW, h: chartH, title: '3. Cardio Activity Chart', subtitle: 'Session duration breakdown (minutes)' },
    cardioBars,
    'm'
  )

  // Chart 4: Nutrition progress chart
  drawHorizontalTargetChart(
    doc,
    { x: margin + halfW + 12, y, w: halfW, h: chartH, title: '4. Nutrition Progress', subtitle: 'Consumed intake vs daily goals' },
    hasFoodData ? [
      { label: 'Calories', actual: cals, target: calorieTarget, unit: 'kcal' },
      { label: 'Protein', actual: prot, target: macroTargets.protein || 140, unit: 'g' },
      { label: 'Carbs', actual: carbs, target: macroTargets.carbs || 220, unit: 'g' },
      { label: 'Fat', actual: fat, target: macroTargets.fat || 65, unit: 'g' }
    ] : []
  )

  y += chartH + 14

  // Chart 5: Workout activity chart (Sets per Muscle Group or Workout)
  const mgCounts = {}
  strength.forEach(s => {
    const groups = s.muscleGroups && s.muscleGroups.length ? s.muscleGroups : [s.muscle_group || 'Strength']
    const setsCount = Number(s.sets) || 1
    groups.forEach(g => {
      const k = String(g || 'Other').slice(0, 10)
      mgCounts[k] = (mgCounts[k] || 0) + setsCount
    })
  })
  const workoutBars = Object.entries(mgCounts).map(([label, value]) => ({ label, value }))
  drawBarChart(
    doc,
    { x: margin, y, w: contentW, h: chartH, title: '5. Workout Activity Chart', subtitle: 'Completed working sets by muscle group' },
    workoutBars,
    ' sets'
  )

  y += chartH + 18

  // 5. Detailed Records Tables (if page space allows or new page)
  if (y > pageHeight - 160) { doc.addPage(); y = margin }

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11)
  doc.setTextColor(9, 9, 11)
  doc.text('Recorded Activity & Nutrition Details', margin, y)
  y += 8

  const cardioTableRows = cardio.length > 0
    ? cardio.map(c => [
        c.activity_type || c.activity || 'Cardio',
        c.source === 'apple_health' ? 'HealthKit' : (c.source === 'gps' ? 'GPS' : 'Manual'),
        c.duration_min != null ? `${c.duration_min} min` : 'No data recorded',
        c.distance_km != null ? `${c.distance_km} km` : 'No data recorded',
        c.avg_speed_kmh != null ? `${c.avg_speed_kmh} km/h` : 'No data recorded',
        c.calories_burned != null ? `${c.calories_burned} kcal` : 'No data recorded'
      ])
    : [['No data recorded', '-', '-', '-', '-', '-']]

  autoTableFn(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Cardio Activity', 'Source', 'Duration', 'Distance', 'Avg Speed', 'Energy']],
    body: cardioTableRows,
    theme: 'grid',
    headStyles: { fillColor: [39, 39, 42], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8, textColor: [24, 24, 27] }
  })

  y = doc.lastAutoTable.finalY + 14
  if (y > pageHeight - 120) { doc.addPage(); y = margin }

  const strengthTableRows = strength.length > 0
    ? strength.map(s => [
        s.exercise_name || s.workout_name || 'Exercise',
        s.muscle_group || 'Strength',
        s.sets != null ? String(s.sets) : '-',
        s.reps != null ? String(s.reps) : '-',
        s.weight_kg != null && s.weight_kg > 0 ? `${s.weight_kg} kg` : '-',
        s.status || 'Completed'
      ])
    : [['No data recorded', '-', '-', '-', '-', '-']]

  autoTableFn(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Strength Exercise', 'Muscle Group', 'Sets', 'Reps', 'Weight', 'Status']],
    body: strengthTableRows,
    theme: 'grid',
    headStyles: { fillColor: [39, 39, 42], textColor: 255, fontSize: 8, fontStyle: 'bold' },
    bodyStyles: { fontSize: 8, textColor: [24, 24, 27] }
  })

  // Footer on every page
  const totalPages = doc.internal.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(113, 113, 122)
    doc.text(
      `IRONX Expert Daily Report  |  Date: ${date}  |  Actual Saved User Data Only  |  Page ${i} of ${totalPages}`,
      pageWidth / 2,
      pageHeight - 20,
      { align: 'center' }
    )
  }

  return doc
}
