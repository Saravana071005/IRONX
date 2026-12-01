import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { getMongoDb } from '../db/mongo.js';

let db = null;

export function getDb() {
  if (db) return db;
  const isVercel = !!(process.env.VERCEL || process.env.NOW_REGION);
  const dataDir = process.env.DATA_DIR || (isVercel ? path.join(os.tmpdir(), 'opengym-data') : './data');
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}

  // Locate nutrition.db — on Vercel lambda, /var/task is read-only, so copy seed DB to writable /tmp
  let targetDbPath = path.join(dataDir, 'nutrition.db');
  if (isVercel && !fs.existsSync(targetDbPath)) {
    const seedCandidates = [
      path.join(process.cwd(), 'data', 'nutrition.db'),
      path.join(process.cwd(), '..', 'data', 'nutrition.db')
    ];
    const seed = seedCandidates.find(p => fs.existsSync(p));
    if (seed) {
      try {
        fs.copyFileSync(seed, targetDbPath);
      } catch (e) {
        console.error('Failed to copy seed nutrition.db to /tmp:', e.message);
      }
    }
  } else if (!isVercel && !fs.existsSync(targetDbPath)) {
    const fallback = [
      path.join(process.cwd(), 'data', 'nutrition.db'),
      path.join(process.cwd(), '..', 'data', 'nutrition.db')
    ].find(p => fs.existsSync(p));
    if (fallback) targetDbPath = fallback;
  }
  try { fs.mkdirSync(path.dirname(targetDbPath), { recursive: true }); } catch {}
  db = new DatabaseSync(targetDbPath);
  try { db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;"); } catch {}

  // Initialize health log tables if needed
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS water_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        amount_ml REAL NOT NULL,
        unit TEXT DEFAULT 'ml',
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_water_user_date ON water_logs(user_id, date);

      CREATE TABLE IF NOT EXISTS cardio_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        activity_type TEXT NOT NULL,
        duration_min REAL NOT NULL,
        distance_km REAL,
        steps REAL,
        calories_burned REAL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cardio_user_date ON cardio_logs(user_id, date);

      CREATE TABLE IF NOT EXISTS daily_step_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        steps REAL NOT NULL,
        distance_km REAL,
        active_energy_kcal REAL,
        source TEXT NOT NULL DEFAULT 'apple_health',
        synced_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_steps_user_date ON daily_step_logs(user_id, date);

      CREATE TABLE IF NOT EXISTS strength_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        exercise_name TEXT NOT NULL,
        muscle_group TEXT,
        sets REAL,
        reps REAL,
        weight_kg REAL,
        duration_min REAL,
        calories_burned REAL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_strength_user_date ON strength_logs(user_id, date);

      CREATE TABLE IF NOT EXISTS daily_health_settings (
        user_id TEXT PRIMARY KEY,
        calorie_target REAL DEFAULT 1900,
        water_goal_litres REAL DEFAULT 2.5,
        updated_at TEXT
      );

      CREATE TABLE IF NOT EXISTS meal_templates (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        meal_type TEXT NOT NULL,
        items_json TEXT NOT NULL,
        total_calories REAL NOT NULL,
        total_protein REAL NOT NULL,
        total_carbs REAL NOT NULL,
        total_fat REAL NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_meal_templates_user ON meal_templates(user_id);

      CREATE TABLE IF NOT EXISTS custom_recipes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        ingredients_json TEXT NOT NULL,
        oil_grams REAL DEFAULT 0,
        total_raw_weight_g REAL NOT NULL,
        cooked_weight_g REAL,
        servings REAL NOT NULL DEFAULT 1,
        total_calories REAL NOT NULL,
        total_protein REAL NOT NULL,
        total_carbs REAL NOT NULL,
        total_fat REAL NOT NULL,
        per_serving_calories REAL,
        per_serving_protein REAL,
        per_serving_carbs REAL,
        per_serving_fat REAL,
        per_100g_calories REAL,
        per_100g_protein REAL,
        per_100g_carbs REAL,
        per_100g_fat REAL,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_custom_recipes_user ON custom_recipes(user_id);

      DROP TABLE IF EXISTS user_diet_plans;
      DROP TABLE IF EXISTS user_ai_conversations;
      DROP TABLE IF EXISTS ai_usage_logs;
      CREATE TABLE IF NOT EXISTS saved_diet_plans (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        is_active INTEGER DEFAULT 0,
        meals_json TEXT NOT NULL,
        source_pdf_name TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_saved_diet_plans_user ON saved_diet_plans(user_id);

      CREATE TABLE IF NOT EXISTS daily_meal_plans (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        plan_id TEXT,
        meals_json TEXT NOT NULL,
        status_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_daily_meal_plans_user_date ON daily_meal_plans(user_id, date);

      CREATE TABLE IF NOT EXISTS user_nutrition_goals (
        user_id TEXT PRIMARY KEY,
        profile_json TEXT NOT NULL,
        calculated_targets_json TEXT NOT NULL,
        custom_targets_json TEXT,
        history_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_available_foods (
        user_id TEXT PRIMARY KEY,
        foods_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cheat_meal_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        food_name TEXT NOT NULL,
        serving_quantity REAL NOT NULL,
        serving_unit TEXT NOT NULL,
        serving_grams REAL NOT NULL,
        energy_kcal REAL NOT NULL,
        protein_g REAL NOT NULL,
        carb_g REAL NOT NULL,
        fat_g REAL NOT NULL,
        fibre_g REAL NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cheat_meal_logs_user_date ON cheat_meal_logs(user_id, date);

      CREATE TABLE IF NOT EXISTS notification_preferences (
        user_id TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_targets (
        user_id TEXT PRIMARY KEY,
        goal_type TEXT DEFAULT 'maintenance',
        current_weight_kg REAL,
        height_cm REAL,
        age INTEGER,
        sex TEXT,
        activity_level TEXT,
        workout_frequency REAL,
        cardio_frequency REAL,
        cardio_duration_min REAL,
        bmr_estimate REAL,
        tdee_estimate REAL,
        calorie_target REAL NOT NULL DEFAULT 2000,
        protein_target_g REAL NOT NULL DEFAULT 140,
        carb_target_g REAL NOT NULL DEFAULT 220,
        fat_target_g REAL NOT NULL DEFAULT 60,
        fibre_target_g REAL NOT NULL DEFAULT 28,
        calculation_method TEXT DEFAULT 'mifflin_st_jeor',
        goal_version INTEGER DEFAULT 1,
        effective_date TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_user_targets_user ON user_targets(user_id);

      CREATE TABLE IF NOT EXISTS user_target_history (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        goal_type TEXT,
        calorie_target REAL NOT NULL,
        protein_target_g REAL,
        carb_target_g REAL,
        fat_target_g REAL,
        fibre_target_g REAL,
        weight_kg REAL,
        bmr_estimate REAL,
        tdee_estimate REAL,
        reason TEXT,
        goal_version INTEGER,
        effective_date TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_user_target_history_user ON user_target_history(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS weight_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        date TEXT NOT NULL,
        weight_kg REAL NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_weight_logs_user_date ON weight_logs(user_id, date);
      CREATE INDEX IF NOT EXISTS idx_weight_logs_user ON weight_logs(user_id, date DESC);

      CREATE TABLE IF NOT EXISTS weekly_nutrition_reviews (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        week_start_date TEXT NOT NULL,
        week_end_date TEXT NOT NULL,
        starting_avg_weight REAL,
        ending_avg_weight REAL,
        weight_change_kg REAL,
        avg_calories_consumed REAL,
        avg_protein_consumed REAL,
        target_calories REAL,
        workouts_completed INTEGER,
        cardio_sessions_completed INTEGER,
        goal_type TEXT,
        status TEXT,
        recommended_calorie_target REAL,
        adjustment_kcal REAL,
        applied INTEGER DEFAULT 0,
        reasoning TEXT,
        review_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_weekly_reviews_user ON weekly_nutrition_reviews(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS ai_workout_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        exercise_id TEXT NOT NULL,
        exercise_name TEXT NOT NULL,
        mode TEXT DEFAULT 'reps',
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        total_duration_sec INTEGER DEFAULT 0,
        set_count INTEGER DEFAULT 0,
        target_sets INTEGER DEFAULT 0,
        target_reps_per_set INTEGER DEFAULT 0,
        sets_json TEXT,
        ai_counted_reps INTEGER DEFAULT 0,
        manual_adjusted_reps INTEGER DEFAULT 0,
        total_completed_reps INTEGER DEFAULT 0,
        tracking_quality_json TEXT,
        status TEXT DEFAULT 'completed',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_workouts_user_date ON ai_workout_sessions(user_id, date DESC, created_at DESC);

      CREATE TABLE IF NOT EXISTS fat_loss_programs (
        user_id TEXT PRIMARY KEY,
        program_start_date TEXT NOT NULL,
        duration_days INTEGER DEFAULT 30,
        starting_weight_kg REAL,
        custom_target_kg REAL,
        onboarding_json TEXT,
        body_fat_chart_data_url TEXT,
        body_fat_estimate_json TEXT,
        body_fat_history_json TEXT,
        daily_checkins_json TEXT,
        daily_plans_json TEXT,
        completed_days_json TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

    `);
    try {
      db.exec("ALTER TABLE meal_logs ADD COLUMN notes TEXT");
    } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN start_time TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN end_time TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN distance_method TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN calorie_method TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN source TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN sync_status TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN pauses TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN coordinates TEXT"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN avg_speed_kmh REAL"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN active_duration_sec REAL"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN total_elapsed_sec REAL"); } catch {}
    try { db.exec("ALTER TABLE cardio_logs ADD COLUMN status TEXT"); } catch {}

    // Safe migration: seed user_targets from user_nutrition_targets if user_targets is empty
    try {
      db.exec(`
        INSERT OR IGNORE INTO user_targets (
          user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g, created_at, updated_at
        )
        SELECT user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
               COALESCE(updated_at, datetime('now')), COALESCE(updated_at, datetime('now'))
        FROM user_nutrition_targets;
      `);
    } catch (e) {}

    // Ensure STAPLE:mixed_veg is seeded in foods table for deterministic composite vegetable tracking
    try {
      const stapleCheck = db.prepare("SELECT id FROM foods WHERE id = 'STAPLE:mixed_veg'").get();
      if (!stapleCheck) {
        db.prepare(`
          INSERT INTO foods (
            id, name, canonical_name, alternate_names, tamil_name, hindi_name,
            food_group, prep_state, source, source_id, serving_basis_g,
            energy_kcal, protein_g, carb_g, fat_g, fibre_g, sugar_g,
            sodium_mg, calcium_mg, iron_mg, is_recipe, serving_size_g,
            serving_unit, confidence, metadata, food_name_english,
            food_name_tamil, food_name_hindi, scientific_name, preparation_state,
            edible_portion_basis, moisture_g, source_reference, source_version,
            data_quality_status, licence_status, last_verified_date, category, subcategory
          ) VALUES (
            'STAPLE:mixed_veg', 'Mixed Vegetables (Steamed / Cooked)', 'mixed vegetables vegetable mix steamed vegetables boiled vegetables veggies sabzi',
            '["mixed vegetables","vegetable mix","steamed vegetables","veggies","sabzi","mixed veg"]',
            'கலவை காய்கறிகள்', 'सब्जी', 'Vegetables', 'cooked', 'NIN_STAPLE', 'MIXED_VEG', 100,
            48, 2.1, 8.4, 0.4, 3.2, 2.5, 35, 40, 0.8, 0, 100,
            'bowl', 'verified_lab', '{"notes":"Standard steamed mixed vegetable blend (peas, carrots, beans, corn, cauliflower) per 100g = ~48 kcal."}',
            'Mixed Vegetables (Steamed / Cooked)', 'கலவை காய்கறிகள்', 'सब्जी',
            'Brassica oleracea / Pisum sativum / Daucus carota', 'Steamed without added oil or butter',
            '100g edible portion', 85.0, 'Indian Food Composition Tables 2017 & INDB',
            'IFCT-2017-v1', 'Verified Laboratory Analysis', 'Open Access / Public Health Data',
            '2026-11-24', 'Vegetables', 'Cooked Vegetables & Greens'
          )
        `).run();
      }
    } catch (e) {
      // Table may not exist yet during initial migrations
    }
  } catch (e) {
    console.error('Error ensuring health log schema:', e);
  }

  return db;
}


const TAMIL_FOOD_MAP = {
  'சப்பாத்தி': 'chapati',
  'சப்பாத்தி': 'roti',
  'தோசை': 'dosa',
  'தோசை': 'dosai',
  'இட்லி': 'idli',
  'இட்லி': 'idly',
  'சாதம்': 'rice',
  'சோறு': 'rice',
  'முட்டை': 'egg',
  'கோழி': 'chicken',
  'மீன்': 'fish',
  'பருப்பு': 'dal',
  'சாம்பார்': 'sambar',
  'தயிர்': 'curd',
  'வெங்காயம்': 'onion',
  'தக்காளி': 'tomato',
  'சுண்டல்': 'sundal',
  'பாசிப்பயறு': 'green gram',
  'வாழைப்பழம்': 'banana',
  'தர்பூசணி': 'watermelon',
  'பால்': 'milk',
  'கீரை': 'spinach',
  'பன்னீர்': 'paneer'
};

export function searchFoods(query, limit = 20, group = null) {
  const d = getDb();
  let qClean = String(query || '').trim().toLowerCase();
  if (!qClean) {
    let rawRows = [];
    if (group) {
      rawRows = d.prepare(`
        SELECT id, name, canonical_name, alternate_names, tamil_name, hindi_name,
               food_group, prep_state, source, serving_basis_g, energy_kcal, protein_g, carb_g, fat_g, fibre_g,
               is_recipe, serving_size_g, serving_unit, confidence
        FROM foods
        WHERE food_group = ?
        LIMIT ?
      `).all(group, limit);
    } else {
      rawRows = d.prepare(`
        SELECT id, name, canonical_name, alternate_names, tamil_name, hindi_name,
               food_group, prep_state, source, serving_basis_g, energy_kcal, protein_g, carb_g, fat_g, fibre_g,
               is_recipe, serving_size_g, serving_unit, confidence
        FROM foods
        LIMIT ?
      `).all(limit);
    }
    return rawRows.map(r => ({
      ...r,
      calories: r.energy_kcal,
      protein: r.protein_g,
      carbs: r.carb_g,
      fat: r.fat_g,
      fibre: r.fibre_g,
      category: r.food_group,
      serving_size: r.serving_size_g,
      serving_basis_g: r.serving_basis_g || 100,
      name_regional: r.tamil_name || r.hindi_name || null
    }));
  }

  // Check if Tamil alias exists
  let extraAliases = [];
  for (const [ta, en] of Object.entries(TAMIL_FOOD_MAP)) {
    if (qClean.includes(ta) && !extraAliases.includes(en)) {
      extraAliases.push(en);
    }
  }

  // Token-based matching: split query into tokens
  const tokens = qClean.split(/\s+/).filter(Boolean);
  const conditions = tokens.map(() => "(canonical_name LIKE ? OR alternate_names LIKE ? OR tamil_name LIKE ? OR hindi_name LIKE ?)");
  const params = [];
  tokens.forEach(tok => {
    const like = `%${tok}%`;
    params.push(like, like, like, like);
  });

  // If Tamil alias matched, allow OR match on English staple
  let extraCondition = "";
  if (extraAliases.length > 0) {
    const orParts = extraAliases.map(() => "(canonical_name LIKE ? OR alternate_names LIKE ?)");
    extraCondition = " OR (" + orParts.join(" OR ") + ")";
    extraAliases.forEach(al => {
      const like = `%${al}%`;
      params.push(like, like);
    });
  }

  let sql = `
    SELECT id, name, canonical_name, alternate_names, tamil_name, hindi_name,
           food_group, prep_state, source, serving_basis_g, energy_kcal, protein_g, carb_g, fat_g, fibre_g,
           is_recipe, serving_size_g, serving_unit, confidence
    FROM foods
    WHERE (${conditions.join(" AND ")})${extraCondition}
  `;

  if (group) {
    sql += " AND food_group = ?";
    params.push(group);
  }

  // Prioritize exact/prefix matches and recipes/verified foods
  sql += `
    ORDER BY 
      (canonical_name = ? OR alternate_names LIKE '%"' || ? || '"%') DESC,
      (canonical_name LIKE ? || ' %') DESC,
      (id LIKE 'STAPLE:%' OR source = 'NIN_STAPLE') DESC,
      (source = 'INDB_ICMR' OR source LIKE '%ICMR%' OR source LIKE '%NIN%') DESC,
      (source = 'INDB_RECIPE') DESC,
      (source = 'USDA' OR source LIKE '%USDA%') DESC,
      (source != 'OFF') DESC,
      LENGTH(canonical_name) ASC
    LIMIT ?
  `;
  params.push(qClean, qClean, qClean, limit);

  const rawResults = d.prepare(sql).all(...params);
  return rawResults.map(r => ({
    ...r,
    calories: r.energy_kcal,
    protein: r.protein_g,
    carbs: r.carb_g,
    fat: r.fat_g,
    fibre: r.fibre_g,
    category: r.food_group,
    serving_size: r.serving_size_g,
    serving_basis_g: r.serving_basis_g || 100,
    name_regional: r.tamil_name || r.hindi_name || null
  }));
}

export function getFoodById(id) {
  const d = getDb();
  return d.prepare(`
    SELECT id, name, canonical_name, alternate_names, tamil_name, hindi_name,
           food_group, prep_state, source, source_id, serving_basis_g,
           energy_kcal, protein_g, carb_g, fat_g, fibre_g, sugar_g,
           sodium_mg, calcium_mg, iron_mg, is_recipe, serving_size_g, serving_unit,
           confidence, metadata
    FROM foods
    WHERE id = ?
  `).get(id);
}

export function getRecipeIngredients(recipeCode) {
  const d = getDb();
  return d.prepare(`
    SELECT recipe_code, ingredient_food_id, ingredient_name, amount, unit, gram_weight
    FROM recipe_ingredients
    WHERE recipe_code = ?
  `).all(recipeCode);
}

export function getPortionUnits(foodPattern = null) {
  const d = getDb();
  let specific = [];
  if (foodPattern) {
    const pat = String(foodPattern).toLowerCase().trim();
    specific = d.prepare(`
      SELECT food_pattern, unit_name, gram_weight, source
      FROM portion_units
      WHERE food_pattern IS NOT NULL AND (? LIKE '%' || food_pattern || '%' OR food_pattern LIKE '%' || ? || '%')
    `).all(pat, pat);
  }
  const generic = d.prepare(`
    SELECT food_pattern, unit_name, gram_weight, source
    FROM portion_units
    WHERE food_pattern IS NULL
  `).all();
  return [...specific, ...generic];
}

export function getUserTargets(userId) {
  const d = getDb();
  if (!d || !userId) return null;
  try {
    const row = d.prepare(`
      SELECT user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
             goal_type, current_weight_kg, height_cm, age, sex, activity_level,
             workout_frequency, cardio_frequency, cardio_duration_min,
             bmr_estimate, tdee_estimate, calculation_method, goal_version, effective_date, updated_at
      FROM user_targets
      WHERE user_id = ?
    `).get(userId);
    if (row) return row;
  } catch {}

  try {
    const row = d.prepare(`
      SELECT user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g, diet_preference, updated_at
      FROM user_nutrition_targets
      WHERE user_id = ?
    `).get(userId);
    return row || null;
  } catch {
    return null;
  }
}

export function setUserTargets(userId, targets) {
  const d = getDb();
  if (!d || !userId || !targets) return null;
  const now = new Date().toISOString();
  const cal = targets.calorie_target != null ? targets.calorie_target : (targets.calories != null ? targets.calories : 2000);
  const p = targets.protein_target_g != null ? targets.protein_target_g : (targets.protein != null ? targets.protein : 140);
  const c = targets.carb_target_g != null ? targets.carb_target_g : (targets.carbs != null ? targets.carbs : 220);
  const f = targets.fat_target_g != null ? targets.fat_target_g : (targets.fat != null ? targets.fat : 60);
  const fb = targets.fibre_target_g != null ? targets.fibre_target_g : (targets.fibre != null ? targets.fibre : 28);

  try {
    d.prepare(`
      INSERT INTO user_targets (
        user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
        goal_type, current_weight_kg, height_cm, age, sex, activity_level,
        workout_frequency, cardio_frequency, cardio_duration_min,
        bmr_estimate, tdee_estimate, calculation_method, goal_version, effective_date, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        calorie_target = excluded.calorie_target,
        protein_target_g = excluded.protein_target_g,
        carb_target_g = excluded.carb_target_g,
        fat_target_g = excluded.fat_target_g,
        fibre_target_g = excluded.fibre_target_g,
        goal_type = COALESCE(excluded.goal_type, user_targets.goal_type),
        current_weight_kg = COALESCE(excluded.current_weight_kg, user_targets.current_weight_kg),
        height_cm = COALESCE(excluded.height_cm, user_targets.height_cm),
        age = COALESCE(excluded.age, user_targets.age),
        sex = COALESCE(excluded.sex, user_targets.sex),
        activity_level = COALESCE(excluded.activity_level, user_targets.activity_level),
        workout_frequency = COALESCE(excluded.workout_frequency, user_targets.workout_frequency),
        cardio_frequency = COALESCE(excluded.cardio_frequency, user_targets.cardio_frequency),
        cardio_duration_min = COALESCE(excluded.cardio_duration_min, user_targets.cardio_duration_min),
        bmr_estimate = COALESCE(excluded.bmr_estimate, user_targets.bmr_estimate),
        tdee_estimate = COALESCE(excluded.tdee_estimate, user_targets.tdee_estimate),
        calculation_method = COALESCE(excluded.calculation_method, user_targets.calculation_method),
        goal_version = user_targets.goal_version + 1,
        effective_date = COALESCE(excluded.effective_date, user_targets.effective_date),
        updated_at = excluded.updated_at
    `).run(
      userId, Number(cal), Number(p), Number(c), Number(f), Number(fb),
      targets.goal_type || 'maintenance',
      targets.current_weight_kg ? Number(targets.current_weight_kg) : null,
      targets.height_cm ? Number(targets.height_cm) : null,
      targets.age ? Number(targets.age) : null,
      targets.sex || 'male',
      targets.activity_level || 'moderately_active',
      targets.workout_frequency ? Number(targets.workout_frequency) : null,
      targets.cardio_frequency ? Number(targets.cardio_frequency) : null,
      targets.cardio_duration_min ? Number(targets.cardio_duration_min) : null,
      targets.bmr_estimate ? Number(targets.bmr_estimate) : null,
      targets.tdee_estimate ? Number(targets.tdee_estimate) : null,
      targets.calculation_method || 'mifflin_st_jeor',
      1,
      targets.effective_date || now.slice(0, 10),
      now
    );
  } catch (err) {
    console.error('setUserTargets user_targets error:', err.message);
  }

  try {
    d.prepare(`
      INSERT OR REPLACE INTO user_nutrition_targets (
        user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g, diet_preference, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, cal, p, c, f, fb, targets.diet_preference || 'all', now);
  } catch {}

  return getUserTargets(userId);
}

export function getMealLogs(userId, date) {
  const d = getDb();
  return d.prepare(`
    SELECT id, user_id, date, meal_type, food_id, food_name, serving_quantity,
           serving_unit, serving_grams, energy_kcal, protein_g, carb_g, fat_g, fibre_g,
           notes, assumptions, created_at
    FROM meal_logs
    WHERE user_id = ? AND date = ?
    ORDER BY created_at ASC
  `).all(userId, date);
}

export function addMealLog(entry) {
  const d = getDb();
  const id = entry.id || ('meal_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  d.prepare(`
    INSERT OR REPLACE INTO meal_logs (
      id, user_id, date, meal_type, food_id, food_name, serving_quantity,
      serving_unit, serving_grams, energy_kcal, protein_g, carb_g, fat_g, fibre_g,
      notes, assumptions, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.user_id,
    entry.date,
    entry.meal_type,
    entry.food_id || null,
    entry.food_name,
    entry.serving_quantity != null ? entry.serving_quantity : 1,
    entry.serving_unit || 'g',
    entry.serving_grams != null ? entry.serving_grams : 0,
    entry.energy_kcal != null ? entry.energy_kcal : 0,
    entry.protein_g != null ? entry.protein_g : 0,
    entry.carb_g != null ? entry.carb_g : 0,
    entry.fat_g != null ? entry.fat_g : 0,
    entry.fibre_g != null ? entry.fibre_g : 0,
    entry.notes || null,
    typeof entry.assumptions === 'string' ? entry.assumptions : JSON.stringify(entry.assumptions || []),
    entry.created_at || new Date().toISOString()
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('meal_logs').updateOne({ id, user_id: entry.user_id }, { $set: { ...entry, id } }, { upsert: true }).catch(() => {});
    }).catch(() => {});
  }
  return { ...entry, id };
}

export function updateMealLog(id, userId, updates) {
  const d = getDb();
  const existing = d.prepare("SELECT * FROM meal_logs WHERE id = ? AND user_id = ?").get(id, userId);
  if (!existing) {
    return addMealLog({ ...updates, id, user_id: userId });
  }
  const merged = { ...existing, ...updates };
  d.prepare(`
    UPDATE meal_logs
    SET meal_type = ?, food_name = ?, serving_quantity = ?, serving_unit = ?,
        serving_grams = ?, energy_kcal = ?, protein_g = ?, carb_g = ?, fat_g = ?, fibre_g = ?,
        notes = ?, assumptions = ?
    WHERE id = ? AND user_id = ?
  `).run(
    merged.meal_type,
    merged.food_name,
    merged.serving_quantity != null ? merged.serving_quantity : 1,
    merged.serving_unit || 'g',
    merged.serving_grams != null ? merged.serving_grams : 0,
    merged.energy_kcal != null ? merged.energy_kcal : 0,
    merged.protein_g != null ? merged.protein_g : 0,
    merged.carb_g != null ? merged.carb_g : 0,
    merged.fat_g != null ? merged.fat_g : 0,
    merged.fibre_g != null ? merged.fibre_g : 0,
    merged.notes || null,
    typeof merged.assumptions === 'string' ? merged.assumptions : JSON.stringify(merged.assumptions || []),
    id,
    userId
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('meal_logs').updateOne({ id, user_id: userId }, { $set: merged }).catch(() => {});
    }).catch(() => {});
  }
  return d.prepare("SELECT * FROM meal_logs WHERE id = ?").get(id);
}

export function deleteMealLog(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM meal_logs WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) {
        mongo.collection('meal_logs').deleteOne({ id, user_id: userId }).catch(() => {});
        mongo.collection('states').updateOne(
          { userId },
          { $pull: { 'state.meals': { id } } }
        ).catch(() => {});
      }
    }).catch(() => {});
  }
  return res.changes > 0;
}

/* ==================== Water Logs ==================== */
export function getWaterLogs(userId, date) {
  const d = getDb();
  return d.prepare(`
    SELECT id, user_id, date, amount_ml, unit, notes, created_at
    FROM water_logs
    WHERE user_id = ? AND date = ?
    ORDER BY created_at ASC
  `).all(userId, date);
}

export function getWaterHistory(userId, limit = 14) {
  const d = getDb();
  return d.prepare(`
    SELECT date, SUM(amount_ml) as total_ml, COUNT(*) as entry_count
    FROM water_logs
    WHERE user_id = ?
    GROUP BY date
    ORDER BY date DESC
    LIMIT ?
  `).all(userId, Math.min(90, Math.max(1, Number(limit) || 14)));
}

export function addWaterLog(entry) {
  const d = getDb();
  const id = entry.id || ('water_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  d.prepare(`
    INSERT OR REPLACE INTO water_logs (
      id, user_id, date, amount_ml, unit, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.user_id,
    entry.date,
    entry.amount_ml,
    entry.unit || 'ml',
    entry.notes || null,
    entry.created_at || new Date().toISOString()
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('water_logs').updateOne({ id, user_id: entry.user_id }, { $set: { ...entry, id } }, { upsert: true }).catch(() => {});
    }).catch(() => {});
  }
  return { ...entry, id };
}

export function deleteWaterLog(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM water_logs WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('water_logs').deleteOne({ id, user_id: userId }).catch(() => {});
    }).catch(() => {});
  }
  return res.changes > 0;
}

function parseJsonArraySafe(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function hydrateCardioRow(row) {
  if (!row) return row;
  return {
    ...row,
    pauses: parseJsonArraySafe(row.pauses),
    coordinates: parseJsonArraySafe(row.coordinates)
  };
}

/* ==================== Cardio Logs ==================== */
export function getCardioLogs(userId, date) {
  const d = getDb();
  const rows = d.prepare(`
    SELECT id, user_id, date, activity_type, duration_min, distance_km, steps, calories_burned, notes,
           start_time, end_time, distance_method, calorie_method, source, sync_status, pauses,
           coordinates, avg_speed_kmh, active_duration_sec, total_elapsed_sec, status, created_at
    FROM cardio_logs
    WHERE user_id = ? AND date = ?
    ORDER BY created_at ASC
  `).all(userId, date);
  return rows.map(hydrateCardioRow);
}

export function getCardioHistory(userId, limit = 30) {
  const d = getDb();
  const rows = d.prepare(`
    SELECT id, user_id, date, activity_type, duration_min, distance_km, steps, calories_burned, notes,
           start_time, end_time, distance_method, calorie_method, source, sync_status, pauses,
           coordinates, avg_speed_kmh, active_duration_sec, total_elapsed_sec, status, created_at
    FROM cardio_logs
    WHERE user_id = ?
    ORDER BY date DESC, created_at DESC
    LIMIT ?
  `).all(userId, limit);
  return rows.map(hydrateCardioRow);
}

export function addCardioLog(entry) {
  const d = getDb();
  const id = entry.id || ('cardio_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  const pausesJson = entry.pauses ? (typeof entry.pauses === 'string' ? entry.pauses : JSON.stringify(entry.pauses)) : null;
  const coordsJson = entry.coordinates ? (typeof entry.coordinates === 'string' ? entry.coordinates : JSON.stringify(entry.coordinates)) : null;
  d.prepare(`
    INSERT OR REPLACE INTO cardio_logs (
      id, user_id, date, activity_type, duration_min, distance_km, steps, calories_burned, notes,
      start_time, end_time, distance_method, calorie_method, source, sync_status, pauses,
      coordinates, avg_speed_kmh, active_duration_sec, total_elapsed_sec, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.user_id,
    entry.date,
    entry.activity_type,
    entry.duration_min,
    entry.distance_km != null ? entry.distance_km : null,
    entry.steps != null ? entry.steps : null,
    entry.calories_burned != null ? entry.calories_burned : null,
    entry.notes || null,
    entry.start_time || null,
    entry.end_time || null,
    entry.distance_method || null,
    entry.calorie_method || null,
    entry.source || null,
    entry.sync_status || null,
    pausesJson,
    coordsJson,
    entry.avg_speed_kmh != null ? Number(entry.avg_speed_kmh) : null,
    entry.active_duration_sec != null ? Number(entry.active_duration_sec) : null,
    entry.total_elapsed_sec != null ? Number(entry.total_elapsed_sec) : null,
    entry.status || 'completed',
    entry.created_at || new Date().toISOString()
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('cardio_logs').updateOne({ id, user_id: entry.user_id }, { $set: { ...entry, id } }, { upsert: true }).catch(() => {});
    }).catch(() => {});
  }
  return { ...entry, id };
}

export function updateCardioLog(id, userId, updates) {
  const d = getDb();
  const existing = d.prepare("SELECT * FROM cardio_logs WHERE id = ? AND user_id = ?").get(id, userId);
  if (!existing) return null;
  const merged = { ...hydrateCardioRow(existing), ...updates };
  const pausesJson = merged.pauses ? (typeof merged.pauses === 'string' ? merged.pauses : JSON.stringify(merged.pauses)) : null;
  const coordsJson = merged.coordinates ? (typeof merged.coordinates === 'string' ? merged.coordinates : JSON.stringify(merged.coordinates)) : null;
  d.prepare(`
    UPDATE cardio_logs
    SET activity_type = ?, duration_min = ?, distance_km = ?, steps = ?, calories_burned = ?, notes = ?,
        start_time = ?, end_time = ?, distance_method = ?, calorie_method = ?, source = ?, sync_status = ?,
        pauses = ?, coordinates = ?, avg_speed_kmh = ?, active_duration_sec = ?, total_elapsed_sec = ?, status = ?
    WHERE id = ? AND user_id = ?
  `).run(
    merged.activity_type,
    merged.duration_min,
    merged.distance_km != null ? merged.distance_km : null,
    merged.steps != null ? merged.steps : null,
    merged.calories_burned != null ? merged.calories_burned : null,
    merged.notes || null,
    merged.start_time || null,
    merged.end_time || null,
    merged.distance_method || null,
    merged.calorie_method || null,
    merged.source || null,
    merged.sync_status || null,
    pausesJson,
    coordsJson,
    merged.avg_speed_kmh != null ? Number(merged.avg_speed_kmh) : null,
    merged.active_duration_sec != null ? Number(merged.active_duration_sec) : null,
    merged.total_elapsed_sec != null ? Number(merged.total_elapsed_sec) : null,
    merged.status || 'completed',
    id,
    userId
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('cardio_logs').updateOne({ id, user_id: userId }, { $set: merged }).catch(() => {});
    }).catch(() => {});
  }
  return hydrateCardioRow(d.prepare("SELECT * FROM cardio_logs WHERE id = ?").get(id));
}

export function deleteCardioLog(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM cardio_logs WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('cardio_logs').deleteOne({ id, user_id: userId }).catch(() => {});
    }).catch(() => {});
  }
  return res.changes > 0;
}

/* ==================== Daily Step Logs (Apple Health) ==================== */
export function getDailyStepLog(userId, date) {
  if (!userId || !date) return null;
  const d = getDb();
  return d.prepare(`
    SELECT id, user_id, date, steps, distance_km, active_energy_kcal, source, synced_at, created_at, updated_at
    FROM daily_step_logs
    WHERE user_id = ? AND date = ?
  `).get(userId, date) || null;
}

export function upsertDailyStepLog(entry) {
  if (!entry || !entry.user_id || !entry.date) return null;
  const d = getDb();
  const id = entry.id || ('steps_' + entry.user_id + '_' + entry.date);
  const now = new Date().toISOString();
  const existing = d.prepare("SELECT * FROM daily_step_logs WHERE user_id = ? AND date = ?").get(entry.user_id, entry.date);
  
  if (existing) {
    d.prepare(`
      UPDATE daily_step_logs
      SET steps = ?, distance_km = ?, active_energy_kcal = ?, source = ?, synced_at = ?, updated_at = ?
      WHERE id = ?
    `).run(
      entry.steps != null ? Number(entry.steps) : existing.steps,
      entry.distance_km != null ? Number(entry.distance_km) : existing.distance_km,
      entry.active_energy_kcal != null ? Number(entry.active_energy_kcal) : existing.active_energy_kcal,
      entry.source || existing.source || 'apple_health',
      entry.synced_at || now,
      now,
      existing.id
    );
  } else {
    d.prepare(`
      INSERT INTO daily_step_logs (
        id, user_id, date, steps, distance_km, active_energy_kcal, source, synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      entry.user_id,
      entry.date,
      Number(entry.steps) || 0,
      entry.distance_km != null ? Number(entry.distance_km) : null,
      entry.active_energy_kcal != null ? Number(entry.active_energy_kcal) : null,
      entry.source || 'apple_health',
      entry.synced_at || now,
      entry.created_at || now,
      now
    );
  }

  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) {
        mongo.collection('daily_step_logs').updateOne(
          { user_id: entry.user_id, date: entry.date },
          { $set: { ...entry, id, updated_at: now } },
          { upsert: true }
        ).catch(() => {});
      }
    }).catch(() => {});
  }

  return d.prepare("SELECT * FROM daily_step_logs WHERE user_id = ? AND date = ?").get(entry.user_id, entry.date);
}

export function getDailyStepHistory(userId, limit = 30) {
  if (!userId) return [];
  const d = getDb();
  return d.prepare(`
    SELECT id, user_id, date, steps, distance_km, active_energy_kcal, source, synced_at, created_at, updated_at
    FROM daily_step_logs
    WHERE user_id = ?
    ORDER BY date DESC
    LIMIT ?
  `).all(userId, limit);
}

/* ==================== Strength Logs ==================== */
export function getStrengthLogs(userId, date) {
  const d = getDb();
  return d.prepare(`
    SELECT id, user_id, date, exercise_name, muscle_group, sets, reps, weight_kg, duration_min, calories_burned, notes, created_at
    FROM strength_logs
    WHERE user_id = ? AND date = ?
    ORDER BY created_at ASC
  `).all(userId, date);
}

export function addStrengthLog(entry) {
  const d = getDb();
  const id = entry.id || ('str_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8));
  d.prepare(`
    INSERT OR REPLACE INTO strength_logs (
      id, user_id, date, exercise_name, muscle_group, sets, reps, weight_kg, duration_min, calories_burned, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.user_id,
    entry.date,
    entry.exercise_name || entry.workout_name || 'Workout',
    entry.muscle_group || null,
    entry.sets != null ? entry.sets : null,
    entry.reps != null ? entry.reps : null,
    entry.weight_kg != null ? entry.weight_kg : null,
    entry.duration_min != null ? entry.duration_min : null,
    entry.calories_burned != null ? entry.calories_burned : null,
    entry.notes || null,
    entry.created_at || new Date().toISOString()
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('strength_logs').updateOne({ id, user_id: entry.user_id }, { $set: { ...entry, id } }, { upsert: true }).catch(() => {});
    }).catch(() => {});
  }
  return { ...entry, id };
}

export function updateStrengthLog(id, userId, updates) {
  const d = getDb();
  const existing = d.prepare("SELECT * FROM strength_logs WHERE id = ? AND user_id = ?").get(id, userId);
  if (!existing) return null;
  const merged = { ...existing, ...updates };
  d.prepare(`
    UPDATE strength_logs
    SET exercise_name = ?, muscle_group = ?, sets = ?, reps = ?, weight_kg = ?, duration_min = ?, calories_burned = ?, notes = ?
    WHERE id = ? AND user_id = ?
  `).run(
    merged.exercise_name,
    merged.muscle_group || null,
    merged.sets != null ? merged.sets : null,
    merged.reps != null ? merged.reps : null,
    merged.weight_kg != null ? merged.weight_kg : null,
    merged.duration_min != null ? merged.duration_min : null,
    merged.calories_burned != null ? merged.calories_burned : null,
    merged.notes || null,
    id,
    userId
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('strength_logs').updateOne({ id, user_id: userId }, { $set: merged }).catch(() => {});
    }).catch(() => {});
  }
  return d.prepare("SELECT * FROM strength_logs WHERE id = ?").get(id);
}

export function deleteStrengthLog(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM strength_logs WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('strength_logs').deleteOne({ id, user_id: userId }).catch(() => {});
    }).catch(() => {});
  }
  return res.changes > 0;
}

/* ==================== Daily Health Settings ==================== */
export function getDailyHealthSettings(userId) {
  const d = getDb();
  const row = d.prepare("SELECT * FROM daily_health_settings WHERE user_id = ?").get(userId);
  if (row) return row;
  return {
    user_id: userId,
    calorie_target: 1900,
    water_goal_litres: 2.5
  };
}

export function setDailyHealthSettings(userId, settings) {
  const d = getDb();
  const now = new Date().toISOString();
  d.prepare(`
    INSERT OR REPLACE INTO daily_health_settings (
      user_id, calorie_target, water_goal_litres, updated_at
    ) VALUES (?, ?, ?, ?)
  `).run(
    userId,
    settings.calorie_target != null ? settings.calorie_target : 1900,
    settings.water_goal_litres != null ? settings.water_goal_litres : 2.5,
    now
  );
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('daily_health_settings').updateOne({ user_id: userId }, { $set: { user_id: userId, ...settings, updated_at: now } }, { upsert: true }).catch(() => {});
    }).catch(() => {});
  }
  return getDailyHealthSettings(userId);
}

/* ==================== Serverless MongoDB Sync Helper ==================== */
export async function syncHealthLogsFromMongo(userId, date) {
  if (!process.env.MONGODB_URI) return;
  try {
    const mongo = await getMongoDb();
    if (!mongo) return;
    const d = getDb();

    // Sync meals if local SQLite cache is empty for date
    const existingMeals = d.prepare("SELECT COUNT(*) as count FROM meal_logs WHERE user_id = ? AND date = ?").get(userId, date);
    if (!existingMeals || existingMeals.count === 0) {
      let mFoods = await mongo.collection('meal_logs').find({ user_id: userId, date }).toArray();
      if (!mFoods || mFoods.length === 0) {
        const stateDoc = await mongo.collection('states').findOne({ userId });
        if (stateDoc?.state?.meals && Array.isArray(stateDoc.state.meals)) {
          mFoods = stateDoc.state.meals.filter(m => (m && (m.date === date || m.d === date)));
        }
      }
      for (const f of (mFoods || [])) {
        addMealLog({
          id: f.id || 'food_' + Math.random().toString(36).slice(2, 9),
          user_id: userId,
          date: f.date || f.d || date,
          meal_type: String(f.meal_type || f.type || 'lunch').toLowerCase(),
          food_id: f.food_id || f.foodId || null,
          food_name: f.food_name || f.name || 'Food item',
          serving_quantity: Number(f.serving_quantity || f.qty) || 1,
          serving_unit: f.serving_unit || f.unit || 'g',
          serving_grams: Number(f.serving_grams || f.grams) || 0,
          energy_kcal: Number(f.energy_kcal != null ? f.energy_kcal : (f.calories != null ? f.calories : 0)),
          protein_g: Number(f.protein_g != null ? f.protein_g : (f.protein != null ? f.protein : 0)),
          carb_g: Number(f.carb_g != null ? f.carb_g : (f.carb != null ? f.carb : 0)),
          fat_g: Number(f.fat_g != null ? f.fat_g : (f.fat != null ? f.fat : 0)),
          fibre_g: Number(f.fibre_g != null ? f.fibre_g : (f.fibre != null ? f.fibre : 0)),
          notes: f.notes || null,
          created_at: f.created_at || f.createdAt || new Date().toISOString()
        });
      }
    }

    // Sync water if local SQLite cache is empty for date
    const existingWater = d.prepare("SELECT COUNT(*) as count FROM water_logs WHERE user_id = ? AND date = ?").get(userId, date);
    if (!existingWater || existingWater.count === 0) {
      const mWater = await mongo.collection('water_logs').find({ user_id: userId, date }).toArray();
      for (const w of mWater) {
        addWaterLog(w);
      }
    }

    // Sync cardio if local SQLite cache is empty for date
    const existingCardio = d.prepare("SELECT COUNT(*) as count FROM cardio_logs WHERE user_id = ? AND date = ?").get(userId, date);
    if (!existingCardio || existingCardio.count === 0) {
      let mCardio = await mongo.collection('cardio_logs').find({ $or: [{ userId, d: date }, { user_id: userId, date }] }).toArray();
      if (!mCardio || mCardio.length === 0) {
        const stateDoc = await mongo.collection('states').findOne({ userId });
        if (stateDoc?.state?.cardioLogs && Array.isArray(stateDoc.state.cardioLogs)) {
          mCardio = stateDoc.state.cardioLogs.filter(c => (c && (c.d === date || c.date === date)));
        }
      }
      for (const c of (mCardio || [])) {
        addCardioLog({
          id: c.id,
          user_id: userId,
          date: c.date || c.d || date,
          activity_type: c.activity_type || c.activity || 'Walking',
          duration_min: Number(c.duration_min != null ? c.duration_min : (c.totalDurationMinutes || c.durationMinutes || 0)),
          distance_km: c.distance_km != null ? Number(c.distance_km) : (c.distanceKm != null ? Number(c.distanceKm) : null),
          steps: c.steps != null ? Number(c.steps) : null,
          calories_burned: c.calories_burned != null ? Number(c.calories_burned) : null,
          notes: c.notes || null,
          created_at: c.created_at || c.createdAt || new Date().toISOString()
        });
      }
    }

    // Sync strength from completed workout sessions if local SQLite strength cache is empty for date
    const existingStrength = d.prepare("SELECT COUNT(*) as count FROM strength_logs WHERE user_id = ? AND date = ?").get(userId, date);
    if (!existingStrength || existingStrength.count === 0) {
      let mStrength = await mongo.collection('strength_logs').find({ user_id: userId, date }).toArray();
      if (mStrength && mStrength.length > 0) {
        for (const s of mStrength) {
          addStrengthLog(s);
        }
      } else {
        // Look up completed workout sessions for this date
        let mWorkouts = await mongo.collection('workout_sessions').find({ userId, d: date }).toArray();
        if (!mWorkouts || mWorkouts.length === 0) {
          const stateDoc = await mongo.collection('states').findOne({ userId });
          if (stateDoc?.state?.workouts && Array.isArray(stateDoc.state.workouts)) {
            mWorkouts = stateDoc.state.workouts.filter(w => (w && w.d === date));
          }
        }
        if (mWorkouts && mWorkouts.length > 0) {
          for (const w of mWorkouts) {
            const durMin = Math.max(1, Math.round((w.dur || 0) / 60000));
            const entries = w.entries || [];
            for (let i = 0; i < entries.length; i++) {
              const e = entries[i];
              const doneSets = (e.sets || []).filter(s => s.done);
              const topWeight = Math.max(0, ...doneSets.map(s => s.w || 0), e.topW || 0);
              const repsStr = doneSets.map(s => s.r).filter(Boolean).join(', ');
              addStrengthLog({
                id: `w_${w.id}_${e.id || i}`,
                user_id: userId,
                date: w.d || date,
                exercise_name: e.name || e.id || 'Exercise',
                muscle_group: w.name || 'Strength',
                sets: doneSets.length || (e.sets || []).length || 1,
                reps: doneSets.length ? (doneSets[0]?.r || null) : null,
                weight_kg: topWeight || null,
                duration_min: i === 0 ? durMin : null,
                calories_burned: null,
                notes: `${w.name || 'Strength Workout'} · ${doneSets.length} sets${repsStr ? ` (${repsStr} reps)` : ''}`,
                created_at: w.createdAt || new Date(w.start || Date.now()).toISOString()
              });
            }
          }
        }
      }
    }

    // Sync settings if local SQLite cache is empty
    const existingSettings = d.prepare("SELECT * FROM daily_health_settings WHERE user_id = ?").get(userId);
    if (!existingSettings) {
      const mSettings = await mongo.collection('daily_health_settings').findOne({ user_id: userId });
      if (mSettings) {
        setDailyHealthSettings(userId, mSettings);
      }
    }
  } catch (err) {
    console.error('Mongo health log sync error:', err.message);
  }
}

export function clearAllNutritionDataForUser(userId) {
  if (!userId) return;
  const d = getDb();
  if (!d) return;
  try {
    try { d.prepare("DELETE FROM meal_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM water_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM cardio_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM daily_step_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM strength_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM user_nutrition_targets WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM user_targets WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM user_target_history WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM weight_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM weekly_nutrition_reviews WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM daily_health_settings WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM meal_templates WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM saved_diet_plans WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM daily_meal_plans WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM user_nutrition_goals WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM user_available_foods WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM cheat_meal_logs WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM notification_preferences WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM custom_recipes WHERE user_id = ?").run(userId); } catch {}
    try { d.prepare("DELETE FROM ai_workout_sessions WHERE user_id = ?").run(userId); } catch {}
  } catch (err) {
    console.error('Error clearing SQLite nutrition data for user:', err.message);
  }
}

function hydrateAiWorkoutRow(row) {
  if (!row) return row;
  let sets = [];
  let trackingQuality = {};
  try { sets = JSON.parse(row.sets_json || '[]'); } catch { sets = []; }
  try { trackingQuality = JSON.parse(row.tracking_quality_json || '{}'); } catch { trackingQuality = {}; }
  return {
    id: row.id,
    userId: row.user_id,
    exercise_id: row.exercise_id,
    exercise_name: row.exercise_name,
    mode: row.mode || 'reps',
    date: row.date,
    start_time: row.start_time,
    end_time: row.end_time,
    total_duration_sec: row.total_duration_sec,
    set_count: row.set_count,
    target_sets: row.target_sets,
    target_reps_per_set: row.target_reps_per_set,
    sets: Array.isArray(sets) ? sets : [],
    ai_counted_reps: row.ai_counted_reps,
    manual_adjusted_reps: row.manual_adjusted_reps,
    total_completed_reps: row.total_completed_reps,
    tracking_quality: trackingQuality,
    status: row.status || 'completed',
    created_at: row.created_at
  };
}

export function saveAiWorkoutSession(entry) {
  const d = getDb();
  const id = String(entry.id || ('aiw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8)));
  const existing = d.prepare("SELECT user_id FROM ai_workout_sessions WHERE id = ?").get(id);
  if (existing && existing.user_id !== entry.user_id) {
    return null; // Reject cross-user ID collision / hijack
  }

  const createdAt = entry.created_at || new Date().toISOString();
  const setsJson = JSON.stringify(Array.isArray(entry.sets) ? entry.sets : []);
  const qualityJson = JSON.stringify(entry.tracking_quality || {});

  d.prepare(`
    INSERT OR REPLACE INTO ai_workout_sessions (
      id, user_id, exercise_id, exercise_name, mode, date, start_time, end_time,
      total_duration_sec, set_count, target_sets, target_reps_per_set, sets_json,
      ai_counted_reps, manual_adjusted_reps, total_completed_reps, tracking_quality_json,
      status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.user_id,
    entry.exercise_id,
    entry.exercise_name,
    entry.mode || 'reps',
    entry.date,
    entry.start_time,
    entry.end_time,
    Math.max(0, Math.round(Number(entry.total_duration_sec) || 0)),
    Math.max(0, Math.round(Number(entry.set_count) || 0)),
    Math.max(0, Math.round(Number(entry.target_sets) || 0)),
    Math.max(0, Math.round(Number(entry.target_reps_per_set) || 0)),
    setsJson,
    Math.max(0, Math.round(Number(entry.ai_counted_reps) || 0)),
    Math.round(Number(entry.manual_adjusted_reps) || 0),
    Math.max(0, Math.round(Number(entry.total_completed_reps) || 0)),
    qualityJson,
    entry.status || 'completed',
    createdAt
  );

  return hydrateAiWorkoutRow(d.prepare("SELECT * FROM ai_workout_sessions WHERE id = ?").get(id));
}

export function getAiWorkoutHistory(userId, limit = 30) {
  const d = getDb();
  const rows = d.prepare(`
    SELECT * FROM ai_workout_sessions
    WHERE user_id = ?
    ORDER BY date DESC, created_at DESC
    LIMIT ?
  `).all(userId, limit);
  return rows.map(hydrateAiWorkoutRow);
}

export function deleteAiWorkoutSession(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM ai_workout_sessions WHERE id = ? AND user_id = ?").run(id, userId);
  return res.changes > 0;
}

/* ==================== Meal Templates (Saved Custom Meals) ==================== */
export async function getMealTemplates(userId) {
  const d = getDb();
  let rows = d.prepare(`
    SELECT id, user_id, name, meal_type, items_json, total_calories, total_protein, total_carbs, total_fat, notes, created_at, updated_at
    FROM meal_templates
    WHERE user_id = ?
    ORDER BY updated_at DESC
  `).all(userId);

  if (rows.length === 0 && process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const mTemplates = await mongo.collection('meal_templates').find({ user_id: userId }).toArray();
        for (const t of mTemplates) {
          d.prepare(`
            INSERT OR REPLACE INTO meal_templates (
              id, user_id, name, meal_type, items_json, total_calories, total_protein, total_carbs, total_fat, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            t.id || t._id.toString(),
            userId,
            t.name,
            t.meal_type || 'breakfast',
            typeof t.items_json === 'string' ? t.items_json : JSON.stringify(t.items || []),
            Number(t.total_calories || t.calories || 0),
            Number(t.total_protein || t.protein || 0),
            Number(t.total_carbs || t.carbs || 0),
            Number(t.total_fat || t.fat || 0),
            t.notes || null,
            t.created_at || new Date().toISOString(),
            t.updated_at || new Date().toISOString()
          );
        }
        if (mTemplates.length > 0) {
          rows = d.prepare(`
            SELECT id, user_id, name, meal_type, items_json, total_calories, total_protein, total_carbs, total_fat, notes, created_at, updated_at
            FROM meal_templates
            WHERE user_id = ?
            ORDER BY updated_at DESC
          `).all(userId);
        }
      }
    } catch (err) {
      console.error('Mongo getMealTemplates sync error:', err.message);
    }
  }

  return rows.map(r => ({
    ...r,
    items: typeof r.items_json === 'string' ? JSON.parse(r.items_json || '[]') : (r.items_json || [])
  }));
}

export function saveMealTemplate(userId, template) {
  const d = getDb();
  const id = template.id || ('mtpl_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
  const now = new Date().toISOString();
  const items = Array.isArray(template.items) ? template.items : [];
  const itemsJson = typeof template.items_json === 'string' ? template.items_json : JSON.stringify(items);
  
  let totalKcal = Number(template.total_calories != null ? template.total_calories : (template.calories != null ? template.calories : 0));
  let totalP = Number(template.total_protein != null ? template.total_protein : (template.protein != null ? template.protein : 0));
  let totalC = Number(template.total_carbs != null ? template.total_carbs : (template.carbs != null ? template.carbs : 0));
  let totalF = Number(template.total_fat != null ? template.total_fat : (template.fat != null ? template.fat : 0));

  if (!totalKcal && items.length > 0) {
    totalKcal = Math.round(items.reduce((acc, it) => acc + (Number(it.energy_kcal || it.calories) || 0), 0));
    totalP = Math.round(items.reduce((acc, it) => acc + (Number(it.protein_g || it.protein) || 0), 0) * 10) / 10;
    totalC = Math.round(items.reduce((acc, it) => acc + (Number(it.carb_g || it.carbs) || 0), 0) * 10) / 10;
    totalF = Math.round(items.reduce((acc, it) => acc + (Number(it.fat_g || it.fat) || 0), 0) * 10) / 10;
  }

  d.prepare(`
    INSERT OR REPLACE INTO meal_templates (
      id, user_id, name, meal_type, items_json, total_calories, total_protein, total_carbs, total_fat, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    String(template.name || 'Saved Meal').trim(),
    String(template.meal_type || 'breakfast').toLowerCase(),
    itemsJson,
    totalKcal,
    totalP,
    totalC,
    totalF,
    template.notes || null,
    template.created_at || now,
    now
  );

  const entry = {
    id,
    user_id: userId,
    name: String(template.name || 'Saved Meal').trim(),
    meal_type: String(template.meal_type || 'breakfast').toLowerCase(),
    items_json: itemsJson,
    items,
    total_calories: totalKcal,
    total_protein: totalP,
    total_carbs: totalC,
    total_fat: totalF,
    notes: template.notes || null,
    created_at: template.created_at || now,
    updated_at: now
  };

  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) {
        mongo.collection('meal_templates').updateOne(
          { id, user_id: userId },
          { $set: entry },
          { upsert: true }
        ).catch(() => {});
      }
    }).catch(() => {});
  }

  return entry;
}

export function deleteMealTemplate(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM meal_templates WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('meal_templates').deleteOne({ id, user_id: userId }).catch(() => {});
    }).catch(() => {});
  }
  return res.changes > 0;
}

/* ==================== Raw Ingredient Recipes ==================== */
export async function getCustomRecipes(userId) {
  const d = getDb();
  let rows = d.prepare(`
    SELECT id, user_id, name, ingredients_json, oil_grams, total_raw_weight_g, cooked_weight_g, servings,
           total_calories, total_protein, total_carbs, total_fat,
           per_serving_calories, per_serving_protein, per_serving_carbs, per_serving_fat,
           per_100g_calories, per_100g_protein, per_100g_carbs, per_100g_fat,
           notes, created_at, updated_at
    FROM custom_recipes
    WHERE user_id = ?
    ORDER BY updated_at DESC
  `).all(userId);

  if (rows.length === 0 && process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const mRecipes = await mongo.collection('custom_recipes').find({ user_id: userId }).toArray();
        for (const r of mRecipes) {
          d.prepare(`
            INSERT OR REPLACE INTO custom_recipes (
              id, user_id, name, ingredients_json, oil_grams, total_raw_weight_g, cooked_weight_g, servings,
              total_calories, total_protein, total_carbs, total_fat,
              per_serving_calories, per_serving_protein, per_serving_carbs, per_serving_fat,
              per_100g_calories, per_100g_protein, per_100g_carbs, per_100g_fat,
              notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            r.id || r._id.toString(),
            userId,
            r.name,
            typeof r.ingredients_json === 'string' ? r.ingredients_json : JSON.stringify(r.ingredients || []),
            Number(r.oil_grams || 0),
            Number(r.total_raw_weight_g || 0),
            r.cooked_weight_g != null ? Number(r.cooked_weight_g) : null,
            Number(r.servings || 1),
            Number(r.total_calories || 0),
            Number(r.total_protein || 0),
            Number(r.total_carbs || 0),
            Number(r.total_fat || 0),
            Number(r.per_serving_calories || 0),
            Number(r.per_serving_protein || 0),
            Number(r.per_serving_carbs || 0),
            Number(r.per_serving_fat || 0),
            Number(r.per_100g_calories || 0),
            Number(r.per_100g_protein || 0),
            Number(r.per_100g_carbs || 0),
            Number(r.per_100g_fat || 0),
            r.notes || null,
            r.created_at || new Date().toISOString(),
            r.updated_at || new Date().toISOString()
          );
        }
        if (mRecipes.length > 0) {
          rows = d.prepare(`
            SELECT id, user_id, name, ingredients_json, oil_grams, total_raw_weight_g, cooked_weight_g, servings,
                   total_calories, total_protein, total_carbs, total_fat,
                   per_serving_calories, per_serving_protein, per_serving_carbs, per_serving_fat,
                   per_100g_calories, per_100g_protein, per_100g_carbs, per_100g_fat,
                   notes, created_at, updated_at
            FROM custom_recipes
            WHERE user_id = ?
            ORDER BY updated_at DESC
          `).all(userId);
        }
      }
    } catch (err) {
      console.error('Mongo getCustomRecipes sync error:', err.message);
    }
  }

  return rows.map(r => ({
    ...r,
    ingredients: typeof r.ingredients_json === 'string' ? JSON.parse(r.ingredients_json || '[]') : (r.ingredients_json || [])
  }));
}

export function saveCustomRecipe(userId, recipe) {
  const d = getDb();
  const id = recipe.id || ('rcp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
  const now = new Date().toISOString();
  const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  const ingredientsJson = typeof recipe.ingredients_json === 'string' ? recipe.ingredients_json : JSON.stringify(ingredients);

  const oilGrams = Math.max(0, Number(recipe.oil_grams || 0));
  const oilKcal = oilGrams * 8.84; // ~884 kcal per 100g cooking oil
  const oilFat = oilGrams;

  let rawWeight = Number(recipe.total_raw_weight_g) || 0;
  if (!rawWeight && ingredients.length > 0) {
    rawWeight = ingredients.reduce((sum, ing) => sum + (Number(ing.raw_weight_g || ing.grams || ing.serving_quantity) || 0), 0) + oilGrams;
  }

  const cookedWeight = recipe.cooked_weight_g != null && Number(recipe.cooked_weight_g) > 0 ? Number(recipe.cooked_weight_g) : null;
  const servings = Math.max(0.5, Number(recipe.servings || 1));

  let totalKcal = Math.round((ingredients.reduce((sum, ing) => sum + (Number(ing.energy_kcal || ing.calories) || 0), 0) + oilKcal));
  let totalP = Math.round(ingredients.reduce((sum, ing) => sum + (Number(ing.protein_g || ing.protein) || 0), 0) * 10) / 10;
  let totalC = Math.round(ingredients.reduce((sum, ing) => sum + (Number(ing.carb_g || ing.carbs) || 0), 0) * 10) / 10;
  let totalF = Math.round((ingredients.reduce((sum, ing) => sum + (Number(ing.fat_g || ing.fat) || 0), 0) + oilFat) * 10) / 10;

  const perServingKcal = Math.round(totalKcal / servings);
  const perServingP = Math.round((totalP / servings) * 10) / 10;
  const perServingC = Math.round((totalC / servings) * 10) / 10;
  const perServingF = Math.round((totalF / servings) * 10) / 10;

  let per100gKcal = 0;
  let per100gP = 0;
  let per100gC = 0;
  let per100gF = 0;

  const basisWeight = cookedWeight || rawWeight;
  if (basisWeight > 0) {
    const factor = 100 / basisWeight;
    per100gKcal = Math.round(totalKcal * factor);
    per100gP = Math.round(totalP * factor * 10) / 10;
    per100gC = Math.round(totalC * factor * 10) / 10;
    per100gF = Math.round(totalF * factor * 10) / 10;
  }

  d.prepare(`
    INSERT OR REPLACE INTO custom_recipes (
      id, user_id, name, ingredients_json, oil_grams, total_raw_weight_g, cooked_weight_g, servings,
      total_calories, total_protein, total_carbs, total_fat,
      per_serving_calories, per_serving_protein, per_serving_carbs, per_serving_fat,
      per_100g_calories, per_100g_protein, per_100g_carbs, per_100g_fat,
      notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    userId,
    String(recipe.name || 'Custom Recipe').trim(),
    ingredientsJson,
    oilGrams,
    rawWeight,
    cookedWeight,
    servings,
    totalKcal,
    totalP,
    totalC,
    totalF,
    perServingKcal,
    perServingP,
    perServingC,
    perServingF,
    per100gKcal,
    per100gP,
    per100gC,
    per100gF,
    recipe.notes || null,
    recipe.created_at || now,
    now
  );

  const entry = {
    id,
    user_id: userId,
    name: String(recipe.name || 'Custom Recipe').trim(),
    ingredients_json: ingredientsJson,
    ingredients,
    oil_grams: oilGrams,
    total_raw_weight_g: rawWeight,
    cooked_weight_g: cookedWeight,
    servings,
    total_calories: totalKcal,
    total_protein: totalP,
    total_carbs: totalC,
    total_fat: totalF,
    per_serving_calories: perServingKcal,
    per_serving_protein: perServingP,
    per_serving_carbs: perServingC,
    per_serving_fat: perServingF,
    per_100g_calories: per100gKcal,
    per_100g_protein: per100gP,
    per_100g_carbs: per100gC,
    per_100g_fat: per100gF,
    notes: recipe.notes || null,
    created_at: recipe.created_at || now,
    updated_at: now
  };

  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) {
        mongo.collection('custom_recipes').updateOne(
          { id, user_id: userId },
          { $set: entry },
          { upsert: true }
        ).catch(() => {});
      }
    }).catch(() => {});
  }

  return entry;
}

export function deleteCustomRecipe(id, userId) {
  const d = getDb();
  const res = d.prepare("DELETE FROM custom_recipes WHERE id = ? AND user_id = ?").run(id, userId);
  if (process.env.MONGODB_URI) {
    getMongoDb().then(mongo => {
      if (mongo) mongo.collection('custom_recipes').deleteOne({ id, user_id: userId }).catch(() => {});
    }).catch(() => {});
  }
  return res.changes > 0;
}

/* ==================== Previous Meals (Repeat Previous Meal) ==================== */
export function getPreviousMeals(userId, limitDays = 30) {
  const d = getDb();
  const rows = d.prepare(`
    SELECT id, user_id, date, meal_type, food_id, food_name, serving_quantity, serving_unit,
           serving_grams, energy_kcal, protein_g, carb_g, fat_g, fibre_g, notes, created_at
    FROM meal_logs
    WHERE user_id = ?
    ORDER BY date DESC, created_at ASC
  `).all(userId);

  const groups = {};
  for (const r of rows) {
    const mType = (r.meal_type || 'breakfast').toLowerCase();
    const key = `${r.date}__${mType}`;
    if (!groups[key]) {
      groups[key] = {
        date: r.date,
        meal_type: mType,
        items: [],
        total_calories: 0,
        total_protein: 0,
        total_carbs: 0,
        total_fat: 0
      };
    }
    groups[key].items.push({
      id: r.id,
      food_id: r.food_id,
      food_name: r.food_name,
      name: r.food_name,
      serving_quantity: r.serving_quantity,
      qty: r.serving_quantity,
      serving_unit: r.serving_unit,
      unit: r.serving_unit,
      serving_grams: r.serving_grams,
      energy_kcal: r.energy_kcal,
      calories: r.energy_kcal,
      protein_g: r.protein_g,
      protein: r.protein_g,
      carb_g: r.carb_g,
      carbs: r.carb_g,
      fat_g: r.fat_g,
      fat: r.fat_g,
      fibre_g: r.fibre_g,
      notes: r.notes
    });
    groups[key].total_calories += Number(r.energy_kcal) || 0;
    groups[key].total_protein += Number(r.protein_g) || 0;
    groups[key].total_carbs += Number(r.carb_g) || 0;
    groups[key].total_fat += Number(r.fat_g) || 0;
  }

  const list = Object.values(groups).map(g => ({
    ...g,
    total_calories: Math.round(g.total_calories),
    total_protein: Math.round(g.total_protein * 10) / 10,
    total_carbs: Math.round(g.total_carbs * 10) / 10,
    total_fat: Math.round(g.total_fat * 10) / 10
  }));

  return {
    all: list,
    breakfast: list.filter(m => m.meal_type === 'breakfast'),
    lunch: list.filter(m => m.meal_type === 'lunch'),
    dinner: list.filter(m => m.meal_type === 'dinner'),
    snacks: list.filter(m => m.meal_type === 'snacks')
  };
}

/* =========================================================================
   IRONX AI: VERIFIED NUTRITION KNOWLEDGE RETRIEVAL & CALCULATION ENGINE
   ========================================================================= */

export function searchVerifiedFoods({ query = '', category = null, foodState = null, limit = 25, offset = 0 } = {}) {
  const d = getDb();
  let sql = `
    SELECT id, name, food_name_english, food_name_tamil, food_name_hindi, alternate_names,
           category, subcategory, scientific_name, prep_state, preparation_state,
           edible_portion_basis, energy_kcal, protein_g, carb_g, fat_g, fibre_g, moisture_g,
           source, source_reference, source_version, data_quality_status, licence_status, last_verified_date
    FROM foods
    WHERE is_recipe = 0
  `;
  const params = [];

  if (category) {
    sql += ` AND (category = ? OR food_group = ?)`;
    params.push(category, category);
  }

  if (foodState) {
    sql += ` AND prep_state = ?`;
    params.push(foodState);
  }

  const qClean = String(query || '').trim().toLowerCase();
  let exactTerm = qClean;
  if (qClean) {
    // Check Tamil alias
    let searchTerms = [qClean];
    for (const [ta, en] of Object.entries(TAMIL_FOOD_MAP)) {
      if (qClean.includes(ta) && !searchTerms.includes(en)) {
        searchTerms.push(en);
      }
    }

    const orClauses = searchTerms.map(() =>
      `(LOWER(name) LIKE ? OR LOWER(food_name_english) LIKE ? OR LOWER(food_name_tamil) LIKE ? OR LOWER(canonical_name) LIKE ? OR LOWER(alternate_names) LIKE ?)`
    );
    sql += ` AND (${orClauses.join(' OR ')})`;
    for (const term of searchTerms) {
      const p = `%${term}%`;
      params.push(p, p, p, p, p);
    }
  }

  sql += `
    ORDER BY
      (LOWER(name) = ? OR LOWER(food_name_english) = ? OR LOWER(alternate_names) LIKE '%"' || ? || '"%') DESC,
      (LOWER(name) LIKE ? || ' %' OR LOWER(canonical_name) LIKE ? || ' %') DESC,
      (id LIKE 'INX_STAPLE_%' OR id LIKE 'STAPLE:%') DESC,
      CASE WHEN source LIKE '%NIN%' THEN 1 WHEN source LIKE '%ICMR%' THEN 2 ELSE 3 END,
      name ASC
    LIMIT ? OFFSET ?
  `;
  params.push(exactTerm, exactTerm, exactTerm, exactTerm, exactTerm, Math.min(100, Math.max(1, limit)), Math.max(0, offset));

  const rows = d.prepare(sql).all(...params);
  return rows.map(r => ({
    food_id: r.id,
    id: r.id,
    name: r.name,
    food_name: r.name,
    food_name_english: r.food_name_english || r.name,
    food_name_tamil: r.food_name_tamil || '',
    food_name_hindi: r.food_name_hindi || '',
    category: r.category || 'Other',
    subcategory: r.subcategory || '',
    scientific_name: r.scientific_name || '',
    food_state: r.prep_state || 'raw',
    preparation_state: r.preparation_state || 'Standard preparation',
    edible_portion_basis: r.edible_portion_basis || '100g edible portion',
    energy_kcal: r.energy_kcal,
    calories: r.energy_kcal,
    protein_g: r.protein_g,
    protein: r.protein_g,
    carb_g: r.carb_g,
    carbs: r.carb_g,
    fat_g: r.fat_g,
    fat: r.fat_g,
    fibre_g: r.fibre_g,
    fibre: r.fibre_g,
    moisture_g: r.moisture_g,
    source_name: r.source,
    source_reference: r.source_reference || '',
    source_version: r.source_version || '',
    data_quality_status: r.data_quality_status || 'Verified Laboratory Analysis',
    licence_status: r.licence_status || 'Open Access',
    last_verified_date: r.last_verified_date || '2026-11-24'
  }));
}

export function searchVerifiedRecipes({ query = '', category = null, cuisine = null, limit = 20, offset = 0 } = {}) {
  const d = getDb();
  let sql = `
    SELECT recipe_id, recipe_name, recipe_name_tamil, recipe_category, cuisine,
           ingredients, ingredient_food_ids, ingredient_quantities_g, ingredient_preparation_states,
           cooking_method, total_recipe_weight_g, serving_count, serving_weight_g,
           total_energy_kcal, total_protein_g, total_carbohydrate_g, total_fat_g, total_fibre_g,
           nutrition_per_100g, nutrition_per_serving, source_name, source_reference,
           calculation_method, confidence_level
    FROM verified_recipes
    WHERE 1=1
  `;
  const params = [];

  if (category) {
    sql += ` AND recipe_category = ?`;
    params.push(category);
  }

  if (cuisine) {
    sql += ` AND cuisine LIKE ?`;
    params.push(`%${cuisine}%`);
  }

  const qClean = String(query || '').trim().toLowerCase();
  if (qClean) {
    sql += ` AND (LOWER(recipe_name) LIKE ? OR LOWER(recipe_name_tamil) LIKE ? OR LOWER(ingredients) LIKE ?)`;
    params.push(`%${qClean}%`, `%${qClean}%`, `%${qClean}%`);
  }

  sql += ` ORDER BY recipe_name ASC LIMIT ? OFFSET ?`;
  params.push(Math.min(100, Math.max(1, limit)), Math.max(0, offset));

  const rows = d.prepare(sql).all(...params);
  return rows.map(r => ({
    ...r,
    nutrition_per_100g: r.nutrition_per_100g ? JSON.parse(r.nutrition_per_100g) : {},
    nutrition_per_serving: r.nutrition_per_serving ? JSON.parse(r.nutrition_per_serving) : {}
  }));
}

export function getVerifiedRecipeById(recipeId) {
  const d = getDb();
  const recipe = d.prepare("SELECT * FROM verified_recipes WHERE recipe_id = ?").get(recipeId);
  if (!recipe) return null;

  const ingredients = d.prepare(`
    SELECT ingredient_sequence, ingredient_food_id, ingredient_name, ingredient_quantity,
           ingredient_unit, ingredient_weight_g, prep_state, contribution_energy_kcal,
           contribution_protein_g, contribution_carbs_g, contribution_fat_g, contribution_fibre_g
    FROM verified_recipe_ingredients
    WHERE recipe_id = ?
    ORDER BY ingredient_sequence ASC
  `).all(recipeId);

  return {
    ...recipe,
    ingredients_summary: recipe.ingredients,
    ingredients: ingredients,
    ingredient_list: ingredients,
    nutrition_per_100g: recipe.nutrition_per_100g ? JSON.parse(recipe.nutrition_per_100g) : {},
    nutrition_per_serving: recipe.nutrition_per_serving ? JSON.parse(recipe.nutrition_per_serving) : {}
  };
}

export function calculateDeterministicRecipe(ingredients = [], { cookingOilGrams = 0, servings = 1, cookedBatchWeightG = null } = {}) {
  const d = getDb();
  let totalKcal = 0;
  let totalProtein = 0;
  let totalCarbs = 0;
  let totalFat = 0;
  let totalFibre = 0;
  let totalRawWeight = 0;

  const calculatedIngredients = [];

  for (const ing of ingredients) {
    const g = Number(ing.grams || ing.weight_g || ing.amount_g || ing.amount) || 100;
    totalRawWeight += g;

    let food = null;
    if (ing.food_id) {
      food = d.prepare("SELECT energy_kcal, protein_g, carb_g, fat_g, fibre_g FROM foods WHERE id = ?").get(ing.food_id);
    }
    if (!food && ing.name) {
      food = d.prepare("SELECT energy_kcal, protein_g, carb_g, fat_g, fibre_g FROM foods WHERE LOWER(name) LIKE ? LIMIT 1").get(`%${String(ing.name).toLowerCase()}%`);
    }

    const baseKcal = Number(food?.energy_kcal) || 0;
    const baseP = Number(food?.protein_g) || 0;
    const baseC = Number(food?.carb_g) || 0;
    const baseF = Number(food?.fat_g) || 0;
    const baseFib = Number(food?.fibre_g) || 0;

    const ratio = g / 100.0;
    const cKcal = Math.round(baseKcal * ratio * 10) / 10;
    const cP = Math.round(baseP * ratio * 10) / 10;
    const cC = Math.round(baseC * ratio * 10) / 10;
    const cF = Math.round(baseF * ratio * 10) / 10;
    const cFib = Math.round(baseFib * ratio * 10) / 10;

    totalKcal += cKcal;
    totalProtein += cP;
    totalCarbs += cC;
    totalFat += cF;
    totalFibre += cFib;

    calculatedIngredients.push({
      food_id: ing.food_id || null,
      name: ing.name || 'Ingredient',
      grams: g,
      contribution_energy_kcal: cKcal,
      contribution_protein_g: cP,
      contribution_carbs_g: cC,
      contribution_fat_g: cF,
      contribution_fibre_g: cFib
    });
  }

  // Cooking Oil: ~8.84 kcal per gram / 100% lipid fat
  const oilG = Number(cookingOilGrams) || 0;
  const oilKcal = Math.round(oilG * 8.84 * 10) / 10;
  const oilFat = oilG;

  totalRawWeight += oilG;
  totalKcal += oilKcal;
  totalFat += oilFat;

  const sCount = Math.max(0.25, Number(servings) || 1);
  const finalCookedWeight = Number(cookedBatchWeightG) > 0 ? Number(cookedBatchWeightG) : Math.round(totalRawWeight * 0.88);

  const perServingKcal = Math.round(totalKcal / sCount);
  const perServingP = Math.round((totalProtein / sCount) * 10) / 10;
  const perServingC = Math.round((totalCarbs / sCount) * 10) / 10;
  const perServingF = Math.round((totalFat / sCount) * 10) / 10;
  const perServingFib = Math.round((totalFibre / sCount) * 10) / 10;

  const scale100 = 100.0 / finalCookedWeight;
  const per100gKcal = Math.round(totalKcal * scale100);
  const per100gP = Math.round(totalProtein * scale100 * 10) / 10;
  const per100gC = Math.round(totalCarbs * scale100 * 10) / 10;
  const per100gF = Math.round(totalFat * scale100 * 10) / 10;
  const per100gFib = Math.round(totalFibre * scale100 * 10) / 10;

  const totalNutrientsObj = {
    energy_kcal: Math.round(totalKcal),
    protein_g: Math.round(totalProtein * 10) / 10,
    carbohydrate_g: Math.round(totalCarbs * 10) / 10,
    fat_g: Math.round(totalFat * 10) / 10,
    fibre_g: Math.round(totalFibre * 10) / 10
  };

  const perServingObj = {
    energy_kcal: perServingKcal,
    protein_g: perServingP,
    carbohydrate_g: perServingC,
    fat_g: perServingF,
    fibre_g: perServingFib
  };

  const per100gObj = {
    energy_kcal: per100gKcal,
    protein_g: per100gP,
    carbohydrate_g: per100gC,
    fat_g: per100gF,
    fibre_g: per100gFib
  };

  return {
    ingredients: calculatedIngredients,
    cooking_oil: { grams: oilG, calories: oilKcal, fat_g: oilFat },
    total_raw_weight_g: totalRawWeight,
    final_cooked_weight_g: finalCookedWeight,
    cooked_batch_weight_g: finalCookedWeight,
    servings: sCount,
    serving_count: sCount,
    serving_weight_g: Math.round(finalCookedWeight / sCount),
    total_nutrition: totalNutrientsObj,
    total_nutrients: totalNutrientsObj,
    nutrition_per_serving: perServingObj,
    per_serving: perServingObj,
    nutrition_per_100g: per100gObj,
    per_100g: per100gObj
  };
}

/* ==================== MODULE 1, 2, 3: SAVED DIET PLANS & DAILY MEAL PLANS ==================== */

export function getSavedDietPlans(userId) {
  if (!userId) return [];
  const d = getDb();
  if (!d) return [];
  try {
    const rows = d.prepare("SELECT * FROM saved_diet_plans WHERE user_id = ? ORDER BY is_active DESC, updated_at DESC").all(userId);
    return rows.map(r => ({
      ...r,
      is_active: Boolean(r.is_active),
      meals: JSON.parse(r.meals_json || '{}')
    }));
  } catch (err) {
    console.error('getSavedDietPlans error:', err.message);
    return [];
  }
}

export function getSavedDietPlanById(id, userId) {
  if (!id || !userId) return null;
  const d = getDb();
  if (!d) return null;
  try {
    const row = d.prepare("SELECT * FROM saved_diet_plans WHERE id = ? AND user_id = ?").get(id, userId);
    if (!row) return null;
    return {
      ...row,
      is_active: Boolean(row.is_active),
      meals: JSON.parse(row.meals_json || '{}')
    };
  } catch (err) {
    console.error('getSavedDietPlanById error:', err.message);
    return null;
  }
}

export function saveSavedDietPlan(plan) {
  if (!plan || !plan.id || !plan.user_id) return null;
  const d = getDb();
  if (!d) return null;
  const now = new Date().toISOString();
  const mealsJson = typeof plan.meals === 'string' ? plan.meals : JSON.stringify(plan.meals || {});
  const isActive = plan.is_active ? 1 : 0;

  try {
    const existing = d.prepare("SELECT id FROM saved_diet_plans WHERE id = ? AND user_id = ?").get(plan.id, plan.user_id);
    if (existing) {
      d.prepare(`
        UPDATE saved_diet_plans
        SET name = ?, is_active = ?, meals_json = ?, source_pdf_name = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(plan.name || 'My Diet Plan', isActive, mealsJson, plan.source_pdf_name || null, now, plan.id, plan.user_id);
    } else {
      d.prepare(`
        INSERT INTO saved_diet_plans (id, user_id, name, is_active, meals_json, source_pdf_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(plan.id, plan.user_id, plan.name || 'My Diet Plan', isActive, mealsJson, plan.source_pdf_name || null, plan.created_at || now, now);
    }

    if (isActive) {
      // Unset other active plans for this user
      d.prepare("UPDATE saved_diet_plans SET is_active = 0 WHERE user_id = ? AND id != ?").run(plan.user_id, plan.id);
    }

    return getSavedDietPlanById(plan.id, plan.user_id);
  } catch (err) {
    console.error('saveSavedDietPlan error:', err.message);
    return null;
  }
}

export function deleteSavedDietPlan(id, userId) {
  if (!id || !userId) return false;
  const d = getDb();
  if (!d) return false;
  try {
    d.prepare("DELETE FROM saved_diet_plans WHERE id = ? AND user_id = ?").run(id, userId);
    return true;
  } catch (err) {
    console.error('deleteSavedDietPlan error:', err.message);
    return false;
  }
}

export function setActiveDietPlan(id, userId) {
  if (!id || !userId) return false;
  const d = getDb();
  if (!d) return false;
  try {
    d.prepare("UPDATE saved_diet_plans SET is_active = 0 WHERE user_id = ?").run(userId);
    d.prepare("UPDATE saved_diet_plans SET is_active = 1, updated_at = ? WHERE id = ? AND user_id = ?").run(new Date().toISOString(), id, userId);
    return true;
  } catch (err) {
    console.error('setActiveDietPlan error:', err.message);
    return false;
  }
}

export function getDailyMealPlan(userId, date) {
  if (!userId || !date) return null;
  const d = getDb();
  if (!d) return null;
  try {
    const row = d.prepare("SELECT * FROM daily_meal_plans WHERE user_id = ? AND date = ?").get(userId, date);
    if (!row) return null;
    return {
      ...row,
      meals: JSON.parse(row.meals_json || '{}'),
      status: JSON.parse(row.status_json || '{}')
    };
  } catch (err) {
    console.error('getDailyMealPlan error:', err.message);
    return null;
  }
}

export function saveDailyMealPlan(plan) {
  if (!plan || !plan.id || !plan.user_id || !plan.date) return null;
  const d = getDb();
  if (!d) return null;
  const now = new Date().toISOString();
  const mealsJson = typeof plan.meals === 'string' ? plan.meals : JSON.stringify(plan.meals || {});
  const statusJson = typeof plan.status === 'string' ? plan.status : JSON.stringify(plan.status || {
    breakfast: 'not_done',
    lunch: 'not_done',
    snacks: 'not_done',
    dinner: 'not_done'
  });

  try {
    const existing = d.prepare("SELECT id FROM daily_meal_plans WHERE user_id = ? AND date = ?").get(plan.user_id, plan.date);
    if (existing) {
      d.prepare(`
        UPDATE daily_meal_plans
        SET plan_id = ?, meals_json = ?, status_json = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(plan.plan_id || null, mealsJson, statusJson, now, existing.id, plan.user_id);
    } else {
      d.prepare(`
        INSERT INTO daily_meal_plans (id, user_id, date, plan_id, meals_json, status_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(plan.id, plan.user_id, plan.date, plan.plan_id || null, mealsJson, statusJson, plan.created_at || now, now);
    }
    return getDailyMealPlan(plan.user_id, plan.date);
  } catch (err) {
    console.error('saveDailyMealPlan error:', err.message);
    return null;
  }
}

export function updateDailyMealItem(userId, date, mealType, itemId, updates) {
  if (!userId || !date || !mealType || !itemId) return null;
  const current = getDailyMealPlan(userId, date);
  if (!current) return null;

  const mType = String(mealType).toLowerCase();
  const mealItems = Array.isArray(current.meals[mType]) ? current.meals[mType] : [];
  const idx = mealItems.findIndex(i => i.id === itemId);
  if (idx < 0) return null;

  if (updates.remove) {
    // Mark as removed for today only!
    mealItems[idx].removed = true;
  } else {
    mealItems[idx] = { ...mealItems[idx], ...updates };
  }

  current.meals[mType] = mealItems;
  return saveDailyMealPlan({
    id: current.id,
    user_id: userId,
    date,
    plan_id: current.plan_id,
    meals: current.meals,
    status: current.status
  });
}

export function toggleDailyMealStatus(userId, date, mealType, status) {
  if (!userId || !date || !mealType) return null;
  let current = getDailyMealPlan(userId, date);
  if (!current) {
    const active = getDb().prepare("SELECT * FROM saved_diet_plans WHERE user_id = ? AND is_active = 1").get(userId);
    current = {
      id: 'dplan_' + Math.random().toString(36).slice(2, 10),
      user_id: userId,
      date,
      meals: active ? JSON.parse(active.meals_json || '{}') : {},
      status: { breakfast: 'not_done', lunch: 'not_done', snacks: 'not_done', dinner: 'not_done' }
    };
  }

  const mType = String(mealType).toLowerCase();
  current.status[mType] = status;

  return saveDailyMealPlan({
    id: current.id,
    user_id: userId,
    date,
    plan_id: current.plan_id,
    meals: current.meals,
    status: current.status
  });
}

/* ==================== MODULE 4: PERSONALIZED NUTRITION GOALS ==================== */

export function getUserNutritionGoals(userId) {
  if (!userId) return null;
  const d = getDb();
  if (!d) return null;
  try {
    const row = d.prepare("SELECT * FROM user_nutrition_goals WHERE user_id = ?").get(userId);
    if (!row) return null;
    return {
      user_id: row.user_id,
      profile: JSON.parse(row.profile_json || '{}'),
      calculated_targets: JSON.parse(row.calculated_targets_json || '{}'),
      custom_targets: row.custom_targets_json ? JSON.parse(row.custom_targets_json) : null,
      history: row.history_json ? JSON.parse(row.history_json) : [],
      updated_at: row.updated_at
    };
  } catch (err) {
    console.error('getUserNutritionGoals error:', err.message);
    return null;
  }
}

export function saveUserNutritionGoals(userId, goalsData) {
  if (!userId || !goalsData) return null;
  const d = getDb();
  if (!d) return null;
  const now = new Date().toISOString();

  const profileJson = JSON.stringify(goalsData.profile || {});
  const calcJson = JSON.stringify(goalsData.calculated_targets || {});
  const customJson = goalsData.custom_targets ? JSON.stringify(goalsData.custom_targets) : null;

  try {
    const existing = getUserNutritionGoals(userId);
    const history = existing && Array.isArray(existing.history) ? [...existing.history] : [];
    if (existing && existing.calculated_targets) {
      history.unshift({
        date: existing.updated_at || now,
        targets: existing.custom_targets || existing.calculated_targets,
        profile: existing.profile
      });
      if (history.length > 15) history.length = 15;
    }
    const historyJson = JSON.stringify(history);

    d.prepare(`
      INSERT INTO user_nutrition_goals (user_id, profile_json, calculated_targets_json, custom_targets_json, history_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        profile_json = excluded.profile_json,
        calculated_targets_json = excluded.calculated_targets_json,
        custom_targets_json = excluded.custom_targets_json,
        history_json = excluded.history_json,
        updated_at = excluded.updated_at
    `).run(userId, profileJson, calcJson, customJson, historyJson, now);

    return getUserNutritionGoals(userId);
  } catch (err) {
    console.error('saveUserNutritionGoals error:', err.message);
    return null;
  }
}

/* ==================== MODULE 5: USER AVAILABLE FOODS (PANTRY) ==================== */

export function getUserAvailableFoods(userId) {
  if (!userId) return [];
  const d = getDb();
  if (!d) return [];
  try {
    const row = d.prepare("SELECT foods_json FROM user_available_foods WHERE user_id = ?").get(userId);
    return row ? JSON.parse(row.foods_json || '[]') : [];
  } catch (err) {
    console.error('getUserAvailableFoods error:', err.message);
    return [];
  }
}

export function saveUserAvailableFoods(userId, foods) {
  if (!userId) return [];
  const d = getDb();
  if (!d) return [];
  const now = new Date().toISOString();
  const items = Array.isArray(foods) ? foods : [];
  const foodsJson = JSON.stringify(items);
  try {
    d.prepare(`
      INSERT INTO user_available_foods (user_id, foods_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        foods_json = excluded.foods_json,
        updated_at = excluded.updated_at
    `).run(userId, foodsJson, now);
    return items;
  } catch (err) {
    console.error('saveUserAvailableFoods error:', err.message);
    return [];
  }
}

/* ==================== MODULE 6: CHEAT MEALS ==================== */

export function getCheatMealLogs(userId, date) {
  if (!userId) return [];
  const d = getDb();
  if (!d) return [];
  try {
    if (date) {
      return d.prepare("SELECT * FROM cheat_meal_logs WHERE user_id = ? AND date = ? ORDER BY created_at ASC").all(userId, date);
    }
    return d.prepare("SELECT * FROM cheat_meal_logs WHERE user_id = ? ORDER BY date DESC, created_at DESC LIMIT 50").all(userId);
  } catch (err) {
    console.error('getCheatMealLogs error:', err.message);
    return [];
  }
}

export function addCheatMealLog(entry) {
  if (!entry || !entry.id || !entry.user_id) return null;
  const d = getDb();
  if (!d) return null;
  try {
    d.prepare(`
      INSERT INTO cheat_meal_logs (id, user_id, date, food_name, serving_quantity, serving_unit, serving_grams, energy_kcal, protein_g, carb_g, fat_g, fibre_g, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.user_id,
      entry.date,
      entry.food_name,
      Number(entry.serving_quantity) || 1,
      entry.serving_unit || 'serving',
      Number(entry.serving_grams) || 100,
      Number(entry.energy_kcal) || 0,
      Number(entry.protein_g) || 0,
      Number(entry.carb_g) || 0,
      Number(entry.fat_g) || 0,
      Number(entry.fibre_g) || 0,
      entry.notes || null,
      entry.created_at || new Date().toISOString()
    );
    return entry;
  } catch (err) {
    console.error('addCheatMealLog error:', err.message);
    return null;
  }
}

export function deleteCheatMealLog(id, userId) {
  if (!id || !userId) return false;
  const d = getDb();
  if (!d) return false;
  try {
    d.prepare("DELETE FROM cheat_meal_logs WHERE id = ? AND user_id = ?").run(id, userId);
    return true;
  } catch (err) {
    console.error('deleteCheatMealLog error:', err.message);
    return false;
  }
}

/* ==================== MODULE 7: NUTRITION NOTIFICATION PREFERENCES ==================== */

export function getNotificationPreferences(userId) {
  if (!userId) return null;
  const d = getDb();
  if (!d) return null;
  const defaults = {
    remind_breakfast: true,
    remind_lunch: true,
    remind_snacks: false,
    remind_dinner: true,
    alert_calorie_goal: true,
    alert_protein_target: true,
    alert_calorie_above: true,
    alert_missing_values: true
  };
  try {
    const row = d.prepare("SELECT preferences_json FROM notification_preferences WHERE user_id = ?").get(userId);
    return row ? { ...defaults, ...JSON.parse(row.preferences_json || '{}') } : defaults;
  } catch (err) {
    console.error('getNotificationPreferences error:', err.message);
    return defaults;
  }
}

export function saveNotificationPreferences(userId, prefs) {
  if (!userId) return null;
  const d = getDb();
  if (!d) return null;
  const now = new Date().toISOString();
  const current = getNotificationPreferences(userId) || {};
  const updated = { ...current, ...(prefs || {}) };
  try {
    d.prepare(`
      INSERT INTO notification_preferences (user_id, preferences_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        preferences_json = excluded.preferences_json,
        updated_at = excluded.updated_at
    `).run(userId, JSON.stringify(updated), now);
    return updated;
  } catch (err) {
    console.error('saveNotificationPreferences error:', err.message);
    return updated;
  }
}


/* ==================== MODULE 8: CANONICAL CALORIE GOAL ENGINE ==================== */

export function getCanonicalUserNutritionGoals(userId) {
  const fallback = {
    user_id: userId || 'guest',
    calorie_target: 2000,
    calories: 2000,
    protein_target: 140,
    protein_target_g: 140,
    protein: 140,
    carb_target: 220,
    carb_target_g: 220,
    carbs: 220,
    fat_target: 60,
    fat_target_g: 60,
    fat: 60,
    fibre_target: 28,
    fibre_target_g: 28,
    fiber: 28,
    goal_type: 'maintenance',
    current_weight_kg: null,
    height_cm: null,
    age: null,
    sex: 'male',
    activity_level: 'moderately_active',
    workout_frequency: 4,
    cardio_frequency: 2,
    cardio_duration_min: 20,
    bmr_estimate: 1750,
    tdee_estimate: 2350,
    calculation_method: 'mifflin_st_jeor',
    goal_version: 1,
    effective_date: new Date().toISOString().slice(0, 10),
    source: 'system_default',
    updated_at: new Date().toISOString(),
    profile: {},
    history: []
  };

  if (!userId) return fallback;
  const d = getDb();
  if (!d) return fallback;

  try {
    // 1. Fetch from user_targets directly
    let utRow = null;
    try {
      utRow = d.prepare("SELECT * FROM user_targets WHERE user_id = ?").get(userId);
    } catch (e) {
      console.warn('user_targets lookup warning:', e.message);
    }

    if (utRow && utRow.calorie_target != null && Number(utRow.calorie_target) > 0) {
      const cal = Math.round(Number(utRow.calorie_target));
      const p = Math.round(Number(utRow.protein_target_g) || 140);
      const c = Math.round(Number(utRow.carb_target_g) || 220);
      const f = Math.round(Number(utRow.fat_target_g) || 60);
      const fb = Math.round(Number(utRow.fibre_target_g) || 28);
      return {
        user_id: utRow.user_id,
        calorie_target: cal,
        calories: cal,
        protein_target: p,
        protein_target_g: p,
        protein: p,
        carb_target: c,
        carb_target_g: c,
        carbs: c,
        fat_target: f,
        fat_target_g: f,
        fat: f,
        fibre_target: fb,
        fibre_target_g: fb,
        fiber: fb,
        goal_type: utRow.goal_type || 'maintenance',
        current_weight_kg: utRow.current_weight_kg != null ? Number(utRow.current_weight_kg) : null,
        height_cm: utRow.height_cm != null ? Number(utRow.height_cm) : null,
        age: utRow.age != null ? Number(utRow.age) : null,
        sex: utRow.sex || 'male',
        activity_level: utRow.activity_level || 'moderately_active',
        workout_frequency: utRow.workout_frequency != null ? Number(utRow.workout_frequency) : null,
        cardio_frequency: utRow.cardio_frequency != null ? Number(utRow.cardio_frequency) : null,
        cardio_duration_min: utRow.cardio_duration_min != null ? Number(utRow.cardio_duration_min) : null,
        bmr_estimate: utRow.bmr_estimate != null ? Number(utRow.bmr_estimate) : null,
        tdee_estimate: utRow.tdee_estimate != null ? Number(utRow.tdee_estimate) : null,
        calculation_method: utRow.calculation_method || 'mifflin_st_jeor',
        goal_version: Number(utRow.goal_version) || 1,
        effective_date: utRow.effective_date || (utRow.updated_at ? utRow.updated_at.slice(0, 10) : new Date().toISOString().slice(0, 10)),
        source: 'user_targets',
        created_at: utRow.created_at || utRow.updated_at || new Date().toISOString(),
        updated_at: utRow.updated_at || new Date().toISOString(),
        profile: {
          age: utRow.age,
          sex: utRow.sex,
          height_cm: utRow.height_cm,
          weight_kg: utRow.current_weight_kg,
          fitness_goal: utRow.goal_type,
          activity_level: utRow.activity_level,
          workout_days_per_week: utRow.workout_frequency,
          cardio_frequency_per_week: utRow.cardio_frequency,
          cardio_duration_min: utRow.cardio_duration_min
        },
        history: []
      };
    }

    // 2. Fallback to user_nutrition_goals or daily_health_settings
    let userGoals = null;
    try {
      const goalsRow = d.prepare("SELECT * FROM user_nutrition_goals WHERE user_id = ?").get(userId);
      if (goalsRow) {
        userGoals = {
          profile: JSON.parse(goalsRow.profile_json || '{}'),
          calculated_targets: JSON.parse(goalsRow.calculated_targets_json || '{}'),
          custom_targets: goalsRow.custom_targets_json ? JSON.parse(goalsRow.custom_targets_json) : null,
          history: goalsRow.history_json ? JSON.parse(goalsRow.history_json) : [],
          updated_at: goalsRow.updated_at
        };
      }
    } catch {}

    let dhsRow = null;
    try {
      dhsRow = d.prepare("SELECT * FROM daily_health_settings WHERE user_id = ?").get(userId);
    } catch {}

    let untRow = null;
    try {
      untRow = d.prepare("SELECT * FROM user_nutrition_targets WHERE user_id = ?").get(userId);
    } catch {}

    const cal = Number(
      userGoals?.custom_targets?.calorie_target ||
      dhsRow?.calorie_target ||
      untRow?.calorie_target ||
      userGoals?.calculated_targets?.calorie_target ||
      2000
    );

    const p = Number(userGoals?.custom_targets?.protein_target || userGoals?.calculated_targets?.protein_target || untRow?.protein_target_g || 140);
    const c = Number(userGoals?.custom_targets?.carb_target || userGoals?.calculated_targets?.carb_target || untRow?.carb_target_g || 220);
    const f = Number(userGoals?.custom_targets?.fat_target || userGoals?.calculated_targets?.fat_target || untRow?.fat_target_g || 60);
    const fb = Number(userGoals?.custom_targets?.fibre_target || userGoals?.calculated_targets?.fibre_target || untRow?.fibre_target_g || 28);
    const now = new Date().toISOString();

    // Populate user_targets for future requests
    try {
      d.prepare(`
        INSERT INTO user_targets (
          user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          calorie_target = excluded.calorie_target,
          updated_at = excluded.updated_at
      `).run(userId, cal, p, c, f, fb, now, now);
    } catch {}

    return {
      user_id: userId,
      calorie_target: cal,
      calories: cal,
      protein_target: p,
      protein: p,
      carb_target: c,
      carbs: c,
      fat_target: f,
      fat: f,
      fibre_target: fb,
      fiber: fb,
      goal_type: userGoals?.profile?.fitness_goal || 'maintenance',
      current_weight_kg: userGoals?.profile?.weight_kg || null,
      height_cm: userGoals?.profile?.height_cm || null,
      age: userGoals?.profile?.age || null,
      sex: userGoals?.profile?.sex || 'male',
      activity_level: userGoals?.profile?.activity_level || 'moderately_active',
      workout_frequency: userGoals?.profile?.workout_days_per_week || null,
      cardio_frequency: userGoals?.profile?.cardio_frequency_per_week || null,
      cardio_duration_min: userGoals?.profile?.cardio_duration_min || null,
      bmr_estimate: userGoals?.calculated_targets?.bmr || null,
      tdee_estimate: userGoals?.calculated_targets?.tdee || null,
      calculation_method: 'mifflin_st_jeor',
      goal_version: 1,
      effective_date: now.slice(0, 10),
      source: 'migrated_fallback',
      updated_at: now,
      profile: userGoals?.profile || {},
      history: userGoals?.history || []
    };
  } catch (err) {
    console.error('getCanonicalUserNutritionGoals error:', err.message);
    return fallback;
  }
}

export function saveCanonicalCalorieGoal(userId, newCalorieTarget) {
  if (!userId) throw new Error('User ID is required');
  const target = Math.round(Number(newCalorieTarget));
  if (isNaN(target) || target < 500 || target > 10000) {
    throw new Error('Calorie target must be between 500 and 10,000 kcal');
  }

  const d = getDb();
  if (!d) throw new Error('Database unavailable');
  const now = new Date().toISOString();

  try {
    let existing = null;
    try {
      existing = d.prepare("SELECT * FROM user_targets WHERE user_id = ?").get(userId);
    } catch {}

    const version = (Number(existing?.goal_version) || 0) + 1;
    let proteinG = Number(existing?.protein_target_g) || 140;
    let carbG = Number(existing?.carb_target_g) || 220;
    let fatG = Number(existing?.fat_target_g) || 60;
    let fibreG = Number(existing?.fibre_target_g) || 28;

    // Proportionally scale carbs and fat to match the new calorie target while preserving protein
    const proteinKcal = proteinG * 4;
    const remainingKcal = Math.max(0, target - proteinKcal);
    carbG = Math.round((remainingKcal * 0.65) / 4);
    fatG = Math.round((remainingKcal * 0.35) / 9);
    fibreG = Math.max(25, Math.min(45, Math.round((target / 1000) * 14)));

    // 1. Update user_targets
    d.prepare(`
      INSERT INTO user_targets (
        user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
        goal_version, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        calorie_target = excluded.calorie_target,
        protein_target_g = excluded.protein_target_g,
        carb_target_g = excluded.carb_target_g,
        fat_target_g = excluded.fat_target_g,
        fibre_target_g = excluded.fibre_target_g,
        goal_version = excluded.goal_version,
        updated_at = excluded.updated_at
    `).run(userId, target, proteinG, carbG, fatG, fibreG, version, now);

    // 2. Insert into user_target_history
    try {
      const histId = 'uth_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      d.prepare(`
        INSERT INTO user_target_history (
          id, user_id, goal_type, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g,
          weight_kg, bmr_estimate, tdee_estimate, reason, goal_version, effective_date, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        histId,
        userId,
        existing?.goal_type || 'maintenance',
        target,
        proteinG,
        carbG,
        fatG,
        fibreG,
        existing?.current_weight_kg || null,
        existing?.bmr_estimate || null,
        existing?.tdee_estimate || null,
        'Manual Daily Calorie Goal Update',
        version,
        now.slice(0, 10),
        now
      );
    } catch (hErr) {
      console.warn('user_target_history insertion error:', hErr.message);
    }

    // 3. Update daily_health_settings
    try {
      d.prepare(`
        INSERT INTO daily_health_settings (user_id, calorie_target, water_goal_litres, updated_at)
        VALUES (?, ?, 2.5, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          calorie_target = excluded.calorie_target,
          updated_at = excluded.updated_at
      `).run(userId, target, now);
    } catch {}

    // 4. Update user_nutrition_targets (backwards compatibility)
    try {
      d.prepare(`
        INSERT INTO user_nutrition_targets (user_id, calorie_target, protein_target_g, carb_target_g, fat_target_g, fibre_target_g, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          calorie_target = excluded.calorie_target,
          protein_target_g = excluded.protein_target_g,
          carb_target_g = excluded.carb_target_g,
          fat_target_g = excluded.fat_target_g,
          fibre_target_g = excluded.fibre_target_g,
          updated_at = excluded.updated_at
      `).run(userId, target, proteinG, carbG, fatG, fibreG, now);
    } catch {}

    // 5. Update user_nutrition_goals custom_targets and history
    try {
      const existingGoals = getUserNutritionGoals(userId) || {};
      const existingCustom = existingGoals.custom_targets || {};
      const updatedCustom = {
        ...existingCustom,
        calorie_target: target,
        protein_target: proteinG,
        carb_target: carbG,
        fat_target: fatG,
        fibre_target: fibreG
      };
      const history = Array.isArray(existingGoals.history) ? [...existingGoals.history] : [];
      history.unshift({
        date: now,
        calorie_target: target,
        targets: updatedCustom,
        reason: 'Manual Daily Calorie Goal Update'
      });
      if (history.length > 25) history.length = 25;

      const profileJson = JSON.stringify(existingGoals.profile || {});
      const calcJson = JSON.stringify(existingGoals.calculated_targets || {});
      const customJson = JSON.stringify(updatedCustom);
      const historyJson = JSON.stringify(history);

      d.prepare(`
        INSERT INTO user_nutrition_goals (user_id, profile_json, calculated_targets_json, custom_targets_json, history_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          custom_targets_json = excluded.custom_targets_json,
          history_json = excluded.history_json,
          updated_at = excluded.updated_at
      `).run(userId, profileJson, calcJson, customJson, historyJson, now);
    } catch {}

    // 6. Sync to MongoDB if available
    if (process.env.MONGODB_URI) {
      getMongoDb().then(async mongo => {
        if (!mongo) return;
        try {
          await mongo.collection('user_targets').updateOne(
            { user_id: userId },
            { $set: { user_id: userId, calorie_target: target, protein_target_g: proteinG, carb_target_g: carbG, fat_target_g: fatG, fibre_target_g: fibreG, goal_version: version, updated_at: now } },
            { upsert: true }
          );
          await mongo.collection('daily_health_settings').updateOne(
            { user_id: userId },
            { $set: { user_id: userId, calorie_target: target, updated_at: now } },
            { upsert: true }
          );
          await mongo.collection('states').updateOne(
            { userId },
            { $set: { 'state.nutritionTargets.calorie': target, 'state.nutritionTargets.calories': target, updatedAt: now } }
          );
        } catch (mErr) {
          console.error('Mongo canonical goal sync error:', mErr.message);
        }
      }).catch(() => {});
    }

    return getCanonicalUserNutritionGoals(userId);
  } catch (err) {
    console.error('saveCanonicalCalorieGoal error:', err.message);
    throw err;
  }
}

/* ==================== MODULE 9: DAILY WEIGHT TRACKING & ADAPTIVE STORAGE ==================== */

export function saveWeightLog(userId, { date, weight_kg, notes }) {
  if (!userId) throw new Error('User ID is required');
  const d = getDb();
  if (!d) throw new Error('Database unavailable');
  const dateStr = String(date || '').trim() || new Date().toISOString().slice(0, 10);
  const wVal = Number(weight_kg);
  if (isNaN(wVal) || wVal < 30 || wVal > 350) {
    throw new Error('Weight must be between 30 and 350 kg');
  }
  const roundedWeight = Math.round(wVal * 100) / 100;
  const now = new Date().toISOString();
  const id = 'wl_' + userId + '_' + dateStr;

  d.prepare(`
    INSERT INTO weight_logs (id, user_id, date, weight_kg, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET
      weight_kg = excluded.weight_kg,
      notes = excluded.notes,
      updated_at = excluded.updated_at
  `).run(id, userId, dateStr, roundedWeight, notes || null, now, now);

  // Update current_weight_kg in user_targets if this is the most recent log
  try {
    const latest = d.prepare("SELECT date, weight_kg FROM weight_logs WHERE user_id = ? ORDER BY date DESC LIMIT 1").get(userId);
    if (latest && latest.date === dateStr) {
      d.prepare("UPDATE user_targets SET current_weight_kg = ?, updated_at = ? WHERE user_id = ?").run(roundedWeight, now, userId);
    }
  } catch {}

  // MongoDB sync
  if (process.env.MONGODB_URI) {
    getMongoDb().then(async mongo => {
      if (!mongo) return;
      try {
        await mongo.collection('weight_logs').updateOne(
          { user_id: userId, date: dateStr },
          { $set: { id, user_id: userId, date: dateStr, weight_kg: roundedWeight, notes: notes || null, updatedAt: now } },
          { upsert: true }
        );
      } catch {}
    }).catch(() => {});
  }

  return { id, user_id: userId, date: dateStr, weight_kg: roundedWeight, notes: notes || null };
}

export function getWeightLogs(userId, limit = 90) {
  if (!userId) return [];
  const d = getDb();
  if (!d) return [];
  try {
    return d.prepare("SELECT * FROM weight_logs WHERE user_id = ? ORDER BY date DESC LIMIT ?").all(userId, limit);
  } catch {
    return [];
  }
}

export function deleteWeightLog(userId, idOrDate) {
  if (!userId || !idOrDate) return false;
  const target = typeof idOrDate === 'object' ? (idOrDate.id || idOrDate.date) : idOrDate;
  if (!target) return false;
  const d = getDb();
  if (!d) return false;
  try {
    d.prepare("DELETE FROM weight_logs WHERE user_id = ? AND (id = ? OR date = ?)").run(userId, target, target);
    if (process.env.MONGODB_URI) {
      getMongoDb().then(mongo => {
        if (mongo) mongo.collection('weight_logs').deleteOne({ user_id: userId, $or: [{ id: idOrDate }, { date: idOrDate }] }).catch(() => {});
      }).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export function getWeightStats(userId) {
  const logs = getWeightLogs(userId, 60);
  if (!logs || !logs.length) {
    return {
      current: null,
      currentDate: null,
      sevenDayAvg: null,
      previousWeekAvg: null,
      weeklyChangeKg: 0,
      totalEntries: 0,
      history: []
    };
  }

  const sorted = [...logs].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1].weight_kg;
  const currentDate = sorted[sorted.length - 1].date;

  const latestDateObj = new Date(currentDate + 'T12:00:00');
  const sevenDaysAgo = new Date(latestDateObj.getTime() - 6 * 86400000).toISOString().slice(0, 10);
  const fourteenDaysAgo = new Date(latestDateObj.getTime() - 13 * 86400000).toISOString().slice(0, 10);

  const last7DaysLogs = sorted.filter(l => l.date >= sevenDaysAgo && l.date <= currentDate);
  const prev7DaysLogs = sorted.filter(l => l.date >= fourteenDaysAgo && l.date < sevenDaysAgo);

  const sevenDayAvg = last7DaysLogs.length
    ? Math.round((last7DaysLogs.reduce((acc, l) => acc + l.weight_kg, 0) / last7DaysLogs.length) * 100) / 100
    : current;

  const previousWeekAvg = prev7DaysLogs.length
    ? Math.round((prev7DaysLogs.reduce((acc, l) => acc + l.weight_kg, 0) / prev7DaysLogs.length) * 100) / 100
    : null;

  const weeklyChangeKg = previousWeekAvg != null
    ? Math.round((sevenDayAvg - previousWeekAvg) * 100) / 100
    : 0;

  return {
    current,
    currentDate,
    sevenDayAvg,
    rolling_7day_avg: sevenDayAvg,
    previousWeekAvg,
    previous_week_avg: previousWeekAvg,
    weeklyChangeKg,
    weekly_change: weeklyChangeKg,
    totalEntries: sorted.length,
    count: sorted.length,
    count_14d: sorted.length,
    latest: { weight_kg: current, date: currentDate },
    history: logs
  };
}

export function saveWeeklyNutritionReview(userId, review) {
  if (!userId || !review) return null;
  const d = getDb();
  if (!d) return null;
  const id = review.id || ('wnr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
  const now = new Date().toISOString();

  d.prepare(`
    INSERT OR REPLACE INTO weekly_nutrition_reviews (
      id, user_id, week_start_date, week_end_date, starting_avg_weight, ending_avg_weight,
      weight_change_kg, avg_calories_consumed, avg_protein_consumed, target_calories,
      workouts_completed, cardio_sessions_completed, goal_type, status,
      recommended_calorie_target, adjustment_kcal, applied, reasoning, review_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, userId, review.week_start_date, review.week_end_date,
    review.starting_avg_weight || null, review.ending_avg_weight || null,
    review.weight_change_kg || 0, review.avg_calories_consumed || 0,
    review.avg_protein_consumed || 0, review.target_calories || 2000,
    review.workouts_completed || 0, review.cardio_sessions_completed || 0,
    review.goal_type || 'maintenance', review.status || 'ON_TRACK',
    review.recommended_calorie_target || review.target_calories || 2000,
    review.adjustment_kcal || 0, review.applied ? 1 : 0,
    review.reasoning || '', JSON.stringify(review), now
  );

  return { ...review, id };
}

export function getLatestWeeklyNutritionReview(userId) {
  if (!userId) return null;
  const d = getDb();
  if (!d) return null;
  try {
    const row = d.prepare("SELECT * FROM weekly_nutrition_reviews WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get(userId);
    if (!row) return null;
    return {
      ...row,
      applied: Boolean(row.applied),
      details: row.review_json ? JSON.parse(row.review_json) : null
    };
  } catch {
    return null;
  }
}

/* ==================== 30-Day Adaptive Fat-Loss Coach ==================== */
function safeParseJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

function hydrateFatLossProgramRow(row) {
  if (!row) return null;
  return {
    userId: row.user_id,
    programStartDate: row.program_start_date,
    durationDays: Number(row.duration_days) || 30,
    startingWeightKg: row.starting_weight_kg != null ? Number(row.starting_weight_kg) : null,
    customTargetKg: row.custom_target_kg != null ? Number(row.custom_target_kg) : null,
    onboarding: safeParseJson(row.onboarding_json, {}),
    bodyFatChartDataUrl: row.body_fat_chart_data_url || null,
    bodyFatEstimate: safeParseJson(row.body_fat_estimate_json, null),
    bodyFatHistory: safeParseJson(row.body_fat_history_json, []),
    dailyCheckins: safeParseJson(row.daily_checkins_json, {}),
    dailyPlans: safeParseJson(row.daily_plans_json, {}),
    completedDays: safeParseJson(row.completed_days_json, {}),
    updatedAt: row.updated_at,
    createdAt: row.created_at
  };
}

export function getFatLossProgram(userId) {
  if (!userId) return null;
  const d = getDb();
  if (!d) return null;
  try {
    const row = d.prepare("SELECT * FROM fat_loss_programs WHERE user_id = ?").get(userId);
    return hydrateFatLossProgramRow(row);
  } catch {
    return null;
  }
}

export function saveFatLossProgram(userId, programData = {}) {
  if (!userId || !programData || typeof programData !== 'object') return null;
  const d = getDb();
  if (!d) return null;

  const existing = getFatLossProgram(userId);
  const now = new Date().toISOString();
  const programStartDate = String(
    programData.programStartDate || programData.program_start_date || existing?.programStartDate || now.slice(0, 10)
  ).slice(0, 10);
  const durationDays = Math.max(7, Math.min(90, Math.round(Number(programData.durationDays || existing?.durationDays || 30))));

  const rawStartW = programData.startingWeightKg !== undefined ? programData.startingWeightKg : existing?.startingWeightKg;
  const startingWeightKg = rawStartW != null && Number.isFinite(Number(rawStartW)) ? Math.round(Number(rawStartW) * 100) / 100 : null;

  const rawCustomTgt = programData.customTargetKg !== undefined ? programData.customTargetKg : existing?.customTargetKg;
  const customTargetKg = rawCustomTgt != null && rawCustomTgt !== '' && Number.isFinite(Number(rawCustomTgt))
    ? Math.round(Number(rawCustomTgt) * 100) / 100
    : null;

  const onboarding = programData.onboarding !== undefined
    ? { ...(existing?.onboarding || {}), ...(programData.onboarding || {}) }
    : (existing?.onboarding || {});

  const bodyFatChartDataUrl = programData.bodyFatChartDataUrl !== undefined
    ? (programData.bodyFatChartDataUrl ? String(programData.bodyFatChartDataUrl).slice(0, 2000000) : null)
    : (existing?.bodyFatChartDataUrl || null);

  const bodyFatEstimate = programData.bodyFatEstimate !== undefined
    ? programData.bodyFatEstimate
    : (existing?.bodyFatEstimate || null);

  const bodyFatHistory = programData.bodyFatHistory !== undefined
    ? (Array.isArray(programData.bodyFatHistory) ? programData.bodyFatHistory : [])
    : (existing?.bodyFatHistory || []);

  const dailyCheckins = programData.dailyCheckins !== undefined
    ? { ...(existing?.dailyCheckins || {}), ...(programData.dailyCheckins || {}) }
    : (existing?.dailyCheckins || {});

  const dailyPlans = programData.dailyPlans !== undefined
    ? { ...(existing?.dailyPlans || {}), ...(programData.dailyPlans || {}) }
    : (existing?.dailyPlans || {});

  const completedDays = programData.completedDays !== undefined
    ? { ...(existing?.completedDays || {}), ...(programData.completedDays || {}) }
    : (existing?.completedDays || {});

  const createdAt = existing?.createdAt || now;

  d.prepare(`
    INSERT INTO fat_loss_programs (
      user_id, program_start_date, duration_days, starting_weight_kg, custom_target_kg,
      onboarding_json, body_fat_chart_data_url, body_fat_estimate_json, body_fat_history_json,
      daily_checkins_json, daily_plans_json, completed_days_json, updated_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      program_start_date = excluded.program_start_date,
      duration_days = excluded.duration_days,
      starting_weight_kg = excluded.starting_weight_kg,
      custom_target_kg = excluded.custom_target_kg,
      onboarding_json = excluded.onboarding_json,
      body_fat_chart_data_url = excluded.body_fat_chart_data_url,
      body_fat_estimate_json = excluded.body_fat_estimate_json,
      body_fat_history_json = excluded.body_fat_history_json,
      daily_checkins_json = excluded.daily_checkins_json,
      daily_plans_json = excluded.daily_plans_json,
      completed_days_json = excluded.completed_days_json,
      updated_at = excluded.updated_at
  `).run(
    userId,
    programStartDate,
    durationDays,
    startingWeightKg,
    customTargetKg,
    JSON.stringify(onboarding),
    bodyFatChartDataUrl,
    JSON.stringify(bodyFatEstimate),
    JSON.stringify(bodyFatHistory),
    JSON.stringify(dailyCheckins),
    JSON.stringify(dailyPlans),
    JSON.stringify(completedDays),
    now,
    createdAt
  );

  return getFatLossProgram(userId);
}

export function deleteFatLossProgram(userId) {
  if (!userId) return false;
  const d = getDb();
  if (!d) return false;
  const res = d.prepare("DELETE FROM fat_loss_programs WHERE user_id = ?").run(userId);
  return res.changes > 0;
}
