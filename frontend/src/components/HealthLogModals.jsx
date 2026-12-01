import React, { useState, useEffect, useMemo } from 'react'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { Button } from './ui.jsx'

export const MEAL_TYPES = [
  { id: 'breakfast', label: 'Breakfast', icon: 'sun' },
  { id: 'lunch', label: 'Lunch', icon: 'sun' },
  { id: 'dinner', label: 'Dinner', icon: 'moon' },
  { id: 'snacks', label: 'Snacks', icon: 'apple' }
]

const UNITS = ['g', 'kg', 'ml', 'L', 'piece', 'cup', 'serving']
const MUSCLE_GROUPS = ['Chest', 'Back', 'Legs', 'Shoulders', 'Arms', 'Core', 'Full Body', 'Other']

const PORTION_WEIGHT_MAP = {
  'wheat roti / chapati': 35,
  'roti': 35,
  'chapati': 35,
  'egg': 50,
  'boiled egg': 50,
  'egg white': 33,
  'banana': 120,
  'apple': 150,
  'idli': 50,
  'dosa': 80,
  'slice': 30,
  'cup': 150,
  'bowl': 150,
  'katori': 150,
  'glass': 200,
  'tbsp': 15,
  'tsp': 5,
  'scoop': 30,
  'plate': 300,
  'serving': 150,
  'portion': 150
}

export function SimplifiedFoodFormModal({ existing, defaultMeal = 'breakfast', onSave, onSaveBatch }) {
  const [mealType, setMealType] = useState(existing?.meal_type || existing?.type || defaultMeal)
  const [foodName, setFoodName] = useState(existing?.food_name || existing?.name || '')
  const [quantity, setQuantity] = useState(existing?.serving_quantity != null ? String(existing.serving_quantity) : (existing?.qty != null ? String(existing.qty) : '100'))
  const [unit, setUnit] = useState(existing?.serving_unit || existing?.unit || 'g')
  const [calories, setCalories] = useState(existing?.energy_kcal != null ? String(existing.energy_kcal) : (existing?.calories != null ? String(existing.calories) : ''))
  const [protein, setProtein] = useState(existing?.protein_g != null ? String(existing.protein_g) : (existing?.protein != null ? String(existing.protein) : ''))
  const [carbs, setCarbs] = useState(existing?.carb_g != null ? String(existing.carb_g) : (existing?.carbs != null ? String(existing.carbs) : ''))
  const [fat, setFat] = useState(existing?.fat_g != null ? String(existing.fat_g) : (existing?.fat != null ? String(existing.fat) : ''))
  const [notes, setNotes] = useState(existing?.notes || '')
  const [err, setErr] = useState('')
  const [draftItems, setDraftItems] = useState([])
  const [customFoodConfirmed, setCustomFoodConfirmed] = useState(existing?.is_custom || false)
  const [searchResults, setSearchResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [baseFood, setBaseFood] = useState(existing ? {
    id: existing.food_id || existing.id,
    name: existing.food_name || existing.name,
    calories: existing.energy_kcal != null ? existing.energy_kcal : existing.calories,
    protein: existing.protein_g != null ? existing.protein_g : existing.protein,
    carbs: existing.carb_g != null ? existing.carb_g : existing.carbs,
    fat: existing.fat_g != null ? existing.fat_g : existing.fat,
    serving_unit: existing.serving_unit || existing.unit,
    serving_size: existing.serving_quantity || existing.qty
  } : null)

  const computeNutrients = (food, qVal, uVal) => {
    const q = parseFloat(qVal) || 0
    if (!food || q <= 0) return { kcal: 0, p: 0, c: 0, f: 0, grams: 0 }

    let grams = q
    const lowerName = (food.name || food.food_name || '').toLowerCase()

    if (uVal === 'g' || uVal === 'ml') {
      grams = q
    } else if (uVal === 'piece' || uVal === 'pieces') {
      let pw = food.piece_weight_g
      if (!pw) {
        if (lowerName.includes('chapati') || lowerName.includes('roti')) pw = 35
        else if (lowerName.includes('egg white')) pw = 33
        else if (lowerName.includes('egg')) pw = 50
        else if (lowerName.includes('banana')) pw = 120
        else if (lowerName.includes('apple')) pw = 150
        else if (lowerName.includes('idli')) pw = 50
        else if (lowerName.includes('dosa')) pw = 80
        else pw = 50
      }
      grams = q * pw
    } else if (PORTION_WEIGHT_MAP[uVal]) {
      grams = q * PORTION_WEIGHT_MAP[uVal]
    } else if (food.serving_unit === uVal && Number(food.serving_size) > 0) {
      grams = q * Number(food.serving_size)
    } else if (uVal === 'serving' || uVal === 'portion' || uVal === 'plate') {
      grams = q * (PORTION_WEIGHT_MAP[uVal] || Number(food.serving_size) || 150)
    } else {
      grams = q
    }

    if (grams > 10000) grams = 10000

    const baseKcal = Number(food.energy_kcal != null ? food.energy_kcal : food.calories) || 0
    const baseP = Number(food.protein_g != null ? food.protein_g : food.protein) || 0
    const baseC = Number(food.carb_g != null ? food.carb_g : food.carbs) || 0
    const baseF = Number(food.fat_g != null ? food.fat_g : food.fat) || 0

    const ratio = grams / 100
    return {
      grams: Math.round(grams),
      kcal: Math.round(baseKcal * ratio),
      p: Math.round(baseP * ratio * 10) / 10,
      c: Math.round(baseC * ratio * 10) / 10,
      f: Math.round(baseF * ratio * 10) / 10
    }
  }

  const isUnmatched = foodName.trim().length >= 2 &&
    searchResults.length === 0 &&
    !searching &&
    (!baseFood || baseFood.name.toLowerCase() !== foodName.trim().toLowerCase()) &&
    !customFoodConfirmed &&
    !existing

  useEffect(() => {
    if (!foodName || foodName.length < 2 || (baseFood && baseFood.name.toLowerCase() === foodName.toLowerCase())) {
      setSearchResults([])
      return
    }
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await api(`/api/nutrition/search?q=${encodeURIComponent(foodName)}`)
        const items = res?.foods || res?.results || (Array.isArray(res) ? res : [])
        setSearchResults(items.slice(0, 8))
      } catch (e) {
        setSearchResults([])
      } finally {
        setSearching(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [foodName, baseFood])

  const handleFoodNameChange = (val) => {
    setFoodName(val)
    setErr('')
    setCustomFoodConfirmed(false)
    if (baseFood && baseFood.name.toLowerCase() !== val.trim().toLowerCase()) {
      setBaseFood(null)
      setCalories('')
      setProtein('')
      setCarbs('')
      setFat('')
    }
  }

  const handleSelectFood = (item) => {
    setBaseFood(item)
    setFoodName(item.name)
    setSearchResults([])
    setCustomFoodConfirmed(false)
    setErr('')

    const lower = item.name.toLowerCase()
    let initialUnit = item.serving_unit || 'g'
    let initialQty = '100'

    if (item.serving_unit === 'piece' || lower.includes('chapati') || lower.includes('roti') || lower.includes('egg') || lower.includes('idli') || lower.includes('dosa') || lower.includes('banana')) {
      initialUnit = 'piece'
      initialQty = '1'
    } else if (item.serving_size && Number(item.serving_size) > 0) {
      initialQty = String(item.serving_size)
    }

    setUnit(initialUnit)
    setQuantity(initialQty)

    const computed = computeNutrients(item, initialQty, initialUnit)
    setCalories(String(computed.kcal))
    setProtein(String(computed.p))
    setCarbs(String(computed.c))
    setFat(String(computed.f))
  }

  const handleQuantityOrUnitChange = (newQty, newUnit) => {
    setQuantity(newQty)
    setUnit(newUnit)
    if (baseFood && !baseFood.is_custom) {
      const computed = computeNutrients(baseFood, newQty, newUnit)
      setCalories(String(computed.kcal))
      setProtein(String(computed.p))
      setCarbs(String(computed.c))
      setFat(String(computed.f))
    }
  }

  const handleEnableCustomFood = () => {
    setCustomFoodConfirmed(true)
    setBaseFood({
      name: foodName.trim(),
      calories: parseFloat(calories) || 0,
      protein: parseFloat(protein) || 0,
      carbs: parseFloat(carbs) || 0,
      fat: parseFloat(fat) || 0,
      is_custom: true,
      is_verified: false,
      data_source: 'custom_verified'
    })
    setErr('')
  }

  const validateNutritionSanity = (calNum, pNum, cNum, fNum) => {
    if (calNum > 5000) return t('Calories exceed 5,000 kcal single-item limit.')
    if (pNum > 400) return t('Protein exceeds 400g single-item limit.')
    if (cNum > 600) return t('Carbohydrates exceed 600g single-item limit.')
    if (fNum > 300) return t('Fat exceeds 300g single-item limit.')
    return null
  }

  const handleAddToDraft = () => {
    if (!foodName.trim()) { setErr(t('Please enter or select a food name')); return }
    if (isUnmatched || (!baseFood && !customFoodConfirmed && !existing)) {
      setErr(t('Food not found in verified dataset. Select an item or tap "+ Add as Custom Food".'))
      return
    }
    const qNum = parseFloat(quantity)
    if (isNaN(qNum) || qNum <= 0) { setErr(t('Please enter a valid positive quantity')); return }

    const calNum = parseFloat(calories) || 0
    const pNum = parseFloat(protein) || 0
    const cNum = parseFloat(carbs) || 0
    const fNum = parseFloat(fat) || 0

    const sanityErr = validateNutritionSanity(calNum, pNum, cNum, fNum)
    if (sanityErr) { setErr(sanityErr); return }

    setErr('')
    setDraftItems(prev => [...prev, {
      id: 'draft_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      meal_type: mealType,
      food_name: foodName.trim(),
      serving_quantity: qNum,
      serving_unit: unit,
      energy_kcal: calNum,
      protein_g: pNum,
      carb_g: cNum,
      fat_g: fNum,
      notes: notes.trim() || null,
      is_verified: baseFood?.is_verified,
      data_source: baseFood?.data_source || (customFoodConfirmed ? 'custom_user' : undefined)
    }])

    setFoodName('')
    setBaseFood(null)
    setQuantity('100')
    setUnit('g')
    setCalories('')
    setProtein('')
    setCarbs('')
    setFat('')
    setNotes('')
    setCustomFoodConfirmed(false)
  }

  const draftTotals = useMemo(() => draftItems.reduce((acc, it) => ({
    kcal: acc.kcal + (Number(it.energy_kcal) || 0),
    p: Math.round((acc.p + (Number(it.protein_g) || 0)) * 10) / 10,
    c: Math.round((acc.c + (Number(it.carb_g) || 0)) * 10) / 10,
    f: Math.round((acc.f + (Number(it.fat_g) || 0)) * 10) / 10
  }), { kcal: 0, p: 0, c: 0, f: 0 }), [draftItems])

  const handleSubmit = (e) => {
    e.preventDefault()

    if (draftItems.length > 0) {
      const finalItems = [...draftItems]
      if (foodName.trim()) {
        if (isUnmatched || (!baseFood && !customFoodConfirmed && !existing)) {
          setErr(t('Unmatched food in progress. Clear the field or confirm as custom food.'))
          return
        }
        const qNum = parseFloat(quantity)
        if (!isNaN(qNum) && qNum > 0) {
          const calNum = parseFloat(calories) || 0
          const pNum = parseFloat(protein) || 0
          const cNum = parseFloat(carbs) || 0
          const fNum = parseFloat(fat) || 0
          const sanityErr = validateNutritionSanity(calNum, pNum, cNum, fNum)
          if (sanityErr) { setErr(sanityErr); return }
          finalItems.push({
            id: 'draft_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            meal_type: mealType,
            food_name: foodName.trim(),
            serving_quantity: qNum,
            serving_unit: unit,
            energy_kcal: calNum,
            protein_g: pNum,
            carb_g: cNum,
            fat_g: fNum,
            notes: notes.trim() || null,
            is_verified: baseFood?.is_verified,
            data_source: baseFood?.data_source || (customFoodConfirmed ? 'custom_user' : undefined)
          })
        }
      }

      if (onSaveBatch) onSaveBatch(finalItems)
      else finalItems.forEach(it => onSave(it))
      return
    }

    if (!foodName.trim()) { setErr(t('Please enter or select a food name')); return }
    if (isUnmatched || (!baseFood && !customFoodConfirmed && !existing)) {
      setErr(t('Food not found in verified dataset. Select an item or tap "+ Add as Custom Food".'))
      return
    }
    const qNum = parseFloat(quantity)
    if (isNaN(qNum) || qNum <= 0) { setErr(t('Please enter a valid positive quantity')); return }

    const calNum = parseFloat(calories) || 0
    const pNum = parseFloat(protein) || 0
    const cNum = parseFloat(carbs) || 0
    const fNum = parseFloat(fat) || 0
    const sanityErr = validateNutritionSanity(calNum, pNum, cNum, fNum)
    if (sanityErr) { setErr(sanityErr); return }

    onSave({
      id: existing?.id || 'meal_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      meal_type: mealType,
      type: mealType,
      food_name: foodName.trim(),
      name: foodName.trim(),
      serving_quantity: qNum,
      qty: qNum,
      serving_unit: unit,
      unit: unit,
      energy_kcal: calNum,
      calories: calNum,
      protein_g: pNum,
      protein: pNum,
      carb_g: cNum,
      carbs: cNum,
      fat_g: fNum,
      fat: fNum,
      notes: notes.trim() || null,
      is_verified: baseFood?.is_verified,
      data_source: baseFood?.data_source || (customFoodConfirmed ? 'custom_user' : undefined),
      created_at: existing?.created_at || new Date().toISOString()
    })
  }

  const isPieceFood = unit === 'piece' || (baseFood && (baseFood.serving_unit === 'piece' || /roti|chapati|egg|idli|dosa|banana|apple/i.test(baseFood.name)))
  const hasActiveFood = Boolean(foodName.trim() && (baseFood || customFoodConfirmed || existing))
  const canSubmit = (draftItems.length > 0 || hasActiveFood) && !isUnmatched

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        padding: '4px 0 24px',
        maxHeight: '85vh',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 20px) + 60px)'
      }}
    >
      <h3 style={{ margin: '0 0 14px', fontSize: '1.2rem', fontWeight: 800, color: '#F5F5F5' }}>
        {existing ? t('Edit Food Entry') : t('Add Food & Meal Builder')}
      </h3>

      {draftItems.length > 0 && (
        <div style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: '#F5F5F5' }}>
              {t('Meal Draft ({0} items)', draftItems.length)}
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA' }}>
              {draftTotals.kcal} kcal · {draftTotals.p}g P · {draftTotals.c}g C · {draftTotals.f}g F
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {draftItems.map((item, idx) => (
              <div key={item.id || idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#111114', padding: '6px 10px', borderRadius: 8, fontSize: 13 }}>
                <div>
                  <strong style={{ color: '#F5F5F5' }}>{item.food_name}</strong>
                  <span style={{ color: '#A1A1AA', marginLeft: 6, fontSize: 12 }}>({item.serving_quantity} {item.serving_unit})</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ fontWeight: 600, color: '#F5F5F5', fontSize: 12 }}>{item.energy_kcal} kcal</span>
                  <button
                    type="button"
                    onClick={() => setDraftItems(prev => prev.filter(it => it.id !== item.id))}
                    style={{ background: 'none', border: 'none', color: '#EF4444', cursor: 'pointer', padding: 2, fontSize: 14 }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {err && (
        <div style={{ color: '#EF4444', fontSize: '0.85rem', marginBottom: 12, padding: '8px 12px', background: 'rgba(239, 68, 68, 0.1)', borderRadius: 8, border: '1px solid rgba(239, 68, 68, 0.28)' }}>
          {err}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 14 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>
            {t('Meal *')}
          </label>
          <select
            value={mealType}
            onChange={e => setMealType(e.target.value)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontWeight: 600 }}
          >
            {MEAL_TYPES.map(m => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </div>

        <div style={{ position: 'relative' }}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>
            {t('Food Name *')}
          </label>
          <input
            type="text"
            required={draftItems.length === 0}
            placeholder={t('Search or enter food (e.g. oats, egg, chicken)')}
            value={foodName}
            onChange={e => handleFoodNameChange(e.target.value)}
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 8,
              border: '1px solid #303036',
              background: '#242429',
              color: '#FFFFFF',
              fontSize: 14,
              fontWeight: 600
            }}
          />
          {searching && (
            <div style={{ position: 'absolute', right: 10, top: 34, fontSize: 11, color: '#9CA3AF' }}>
              {t('Searching...')}
            </div>
          )}

          {isUnmatched && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              background: '#1C1C20',
              border: '1px solid #303036',
              borderRadius: 8,
              marginTop: 4,
              zIndex: 100,
              padding: '12px 14px',
              boxShadow: '0 8px 24px rgba(0,0,0,0.6)'
            }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#F5F5F5', marginBottom: 4 }}>
                {t('Food not found in verified dataset.')}
              </div>
              <button
                type="button"
                onClick={handleEnableCustomFood}
                style={{
                  background: '#F5F5F5',
                  border: 'none',
                  borderRadius: 6,
                  color: '#09090B',
                  padding: '6px 12px',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                + {t('Add as Custom Food')}
              </button>
            </div>
          )}

          {searchResults.length > 0 && (
            <div style={{
              position: 'absolute',
              top: '100%',
              left: 0,
              right: 0,
              background: '#1C1C20',
              border: '1px solid #303036',
              borderRadius: 8,
              marginTop: 4,
              zIndex: 100,
              boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
              maxHeight: 240,
              overflowY: 'auto'
            }}>
              {searchResults.map(item => {
                const itemKcal = item.calories != null ? item.calories : (item.energy_kcal != null ? item.energy_kcal : null)
                const itemP = item.protein != null ? item.protein : (item.protein_g != null ? item.protein_g : 0)
                const itemC = item.carbs != null ? item.carbs : (item.carb_g != null ? item.carb_g : 0)
                const itemF = item.fat != null ? item.fat : (item.fat_g != null ? item.fat_g : 0)
                const hasNutrition = itemKcal != null && Number(itemKcal) > 0

                return (
                  <div
                    key={item.id || item.name}
                    onClick={() => handleSelectFood(item)}
                    style={{
                      padding: '10px 14px',
                      cursor: 'pointer',
                      borderBottom: '1px solid #242429',
                      fontSize: 13,
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center'
                    }}
                  >
                    <div>
                      <strong style={{ color: '#FFFFFF' }}>{item.name}</strong>
                      <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                        {hasNutrition ? `100g = ${itemKcal} kcal · ${itemP}g P · ${itemC}g C · ${itemF}g F` : t('Verify manually')}
                      </div>
                    </div>
                    <span style={{ color: '#F5F5F5', fontWeight: 700, fontSize: 12 }}>
                      {hasNutrition ? `${itemKcal} kcal` : t('Manual')}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>
            {t('Quantity *')}
          </label>
          <input
            type="number"
            step="any"
            min="0.1"
            max="5000"
            required={draftItems.length === 0}
            value={quantity}
            onChange={e => handleQuantityOrUnitChange(e.target.value, unit)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontWeight: 600 }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>
            {t('Unit *')}
          </label>
          <select
            value={unit}
            onChange={e => handleQuantityOrUnitChange(quantity, e.target.value)}
            style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontWeight: 600 }}
          >
            {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
        </div>
      </div>

      {/* Quick Portions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ fontSize: 12, color: '#A1A1AA', fontWeight: 600 }}>{t('Quick Portions')}:</span>
        {(isPieceFood
          ? [{ label: '1 pc', q: '1', u: 'piece' }, { label: '2 pc', q: '2', u: 'piece' }, { label: '100 g', q: '100', u: 'g' }]
          : [{ label: '50 g', q: '50', u: 'g' }, { label: '100 g', q: '100', u: 'g' }, { label: '150 g', q: '150', u: 'g' }, { label: '200 g', q: '200', u: 'g' }]
        ).map(chip => (
          <button
            key={chip.label}
            type="button"
            onClick={() => handleQuantityOrUnitChange(chip.q, chip.u)}
            style={{
              padding: '4px 10px',
              borderRadius: 9999,
              border: '1px solid #303036',
              background: quantity === chip.q && unit === chip.u ? '#F5F5F5' : '#242429',
              color: quantity === chip.q && unit === chip.u ? '#09090B' : '#F5F5F5',
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Editable Macros */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 14 }}>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#F5F5F5', marginBottom: 4 }}>{t('kcal')}</label>
          <input
            type="number"
            step="any"
            min="0"
            max="5000"
            placeholder="0"
            value={calories}
            onChange={e => setCalories(e.target.value)}
            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontSize: 13 }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Protein (g)')}</label>
          <input
            type="number"
            step="any"
            min="0"
            max="400"
            placeholder="0"
            value={protein}
            onChange={e => setProtein(e.target.value)}
            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontSize: 13 }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Carbs (g)')}</label>
          <input
            type="number"
            step="any"
            min="0"
            max="600"
            placeholder="0"
            value={carbs}
            onChange={e => setCarbs(e.target.value)}
            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontSize: 13 }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Fat (g)')}</label>
          <input
            type="number"
            step="any"
            min="0"
            max="300"
            placeholder="0"
            value={fat}
            onChange={e => setFat(e.target.value)}
            style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF', fontSize: 13 }}
          />
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Notes (optional)')}</label>
        <input
          type="text"
          placeholder={t('Preparation details (e.g. boiled, dry weight)')}
          value={notes}
          onChange={e => setNotes(e.target.value)}
          style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid #303036', background: '#242429', color: '#FFFFFF' }}
        />
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        {!existing && (
          <Button
            type="button"
            variant="secondary"
            onClick={handleAddToDraft}
            disabled={!foodName.trim() || isUnmatched || (!baseFood && !customFoodConfirmed)}
          >
            + {t('Add to Meal Draft')}
          </Button>
        )}
        <button
          type="submit"
          disabled={!canSubmit}
          style={{
            marginLeft: 'auto',
            background: '#F5F5F5',
            color: '#09090B',
            border: 'none',
            borderRadius: 10,
            padding: '10px 20px',
            fontWeight: 800,
            fontSize: 14,
            cursor: canSubmit ? 'pointer' : 'not-allowed',
            opacity: canSubmit ? 1 : 0.5
          }}
        >
          {draftItems.length > 0
            ? t('Save Complete Meal ({0} items)', draftItems.length + (hasActiveFood ? 1 : 0))
            : (existing ? t('Update Food Entry') : t('Save Food Entry'))}
        </button>
      </div>
    </form>
  )
}

export function StrengthFormModal({ date, existing, onSave }) {
  const [exerciseName, setExerciseName] = useState(existing?.exercise_name || '')
  const [muscleGroup, setMuscleGroup] = useState(existing?.muscle_group || 'Chest')
  const [sets, setSets] = useState(existing?.sets != null ? String(existing.sets) : '')
  const [reps, setReps] = useState(existing?.reps != null ? String(existing.reps) : '')
  const [weightKg, setWeightKg] = useState(existing?.weight_kg != null ? String(existing.weight_kg) : '')
  const [durationMin, setDurationMin] = useState(existing?.duration_min != null ? String(existing.duration_min) : '')
  const [caloriesBurned, setCaloriesBurned] = useState(existing?.calories_burned != null ? String(existing.calories_burned) : '')
  const [notes, setNotes] = useState(existing?.notes || '')
  const [err, setErr] = useState('')

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!exerciseName.trim()) { setErr(t('Please enter exercise name')); return }
    onSave({
      id: existing?.id || 'strength_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      date,
      exercise_name: exerciseName.trim(),
      muscle_group: muscleGroup || null,
      sets: sets !== '' ? Math.max(1, parseInt(sets, 10)) : null,
      reps: reps !== '' ? Math.max(1, parseInt(reps, 10)) : null,
      weight_kg: weightKg !== '' ? Math.max(0, parseFloat(weightKg)) : null,
      duration_min: durationMin !== '' ? Math.max(0, parseFloat(durationMin)) : null,
      calories_burned: caloriesBurned !== '' ? Math.max(0, parseFloat(caloriesBurned)) : null,
      notes: notes.trim() || null
    })
  }

  return (
    <form onSubmit={handleSubmit} style={{ padding: '4px 0 16px' }}>
      <h3 style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 800, color: '#F5F5F5' }}>
        {existing ? t('Edit Strength Exercise') : t('Add Strength Exercise')}
      </h3>

      {err && (
        <div style={{ color: '#EF4444', fontSize: 12, marginBottom: 12, padding: '6px 10px', background: 'rgba(239,68,68,0.1)', borderRadius: 6 }}>
          {err}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Exercise Name *')}</label>
          <input type="text" required placeholder="e.g. Barbell Squat" value={exerciseName} onChange={e => setExerciseName(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Muscle Group')}</label>
          <select value={muscleGroup} onChange={e => setMuscleGroup(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }}>
            {MUSCLE_GROUPS.map(mg => <option key={mg} value={mg}>{mg}</option>)}
          </select>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 12 }}>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Sets')}</label>
          <input type="number" min="1" placeholder="4" value={sets} onChange={e => setSets(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Reps')}</label>
          <input type="number" min="1" placeholder="10" value={reps} onChange={e => setReps(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Weight (kg)')}</label>
          <input type="number" step="0.5" min="0" placeholder="60" value={weightKg} onChange={e => setWeightKg(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Duration (min)')}</label>
          <input type="number" min="0" placeholder="20" value={durationMin} onChange={e => setDurationMin(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Est. Calories')}</label>
          <input type="number" min="0" placeholder="optional" value={caloriesBurned} onChange={e => setCaloriesBurned(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 4 }}>{t('Notes (optional)')}</label>
        <input type="text" placeholder="e.g. top set" value={notes} onChange={e => setNotes(e.target.value)} style={{ width: '100%', padding: '8px 10px', borderRadius: 8 }} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button type="submit" style={{ background: '#F5F5F5', color: '#09090B', border: 'none', borderRadius: 10, padding: '10px 20px', fontWeight: 800 }}>
          {t('Save Strength Exercise')}
        </button>
      </div>
    </form>
  )
}
