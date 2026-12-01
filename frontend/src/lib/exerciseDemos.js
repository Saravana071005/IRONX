/**
 * Beginner Exercise Demonstration Library for the IRONX 30-Day Adaptive Coach.
 *
 * Strategy:
 * - Reuses verified Exercise Library animations/thumbnails (`EXIDX` + `imgSrc`/`gifSrc`)
 *   for exercises that have an accurate matching bodyweight demonstration.
 * - Uses clear illustrated exercise guides (never unrelated videos) where the base
 *   Exercise Library lacks an accurate bodyweight version (e.g. Reverse Lunges, Supine Flutter Kicks).
 * - Never autoplays multiple videos simultaneously; thumbnails stay static until opened & played.
 */

import { EXIDX, imgSrc, gifSrc, cdnImgSrc, cdnGifSrc } from './exercises.js'

export const BEGINNER_EXERCISE_DEMOS = {
  squats: {
    exerciseId: 'squats',
    name: 'Bodyweight Squats',
    libraryId: '3119',
    altLibraryId: '3132',
    illustrationType: 'squat',
    simpleExplanation: 'Strengthens your legs, hips, and glutes by lowering and standing up cleanly like sitting back into a chair.',
    startingPosition: 'Stand with feet shoulder-width apart, toes slightly turned out (10–15°), chest proud, arms forward for balance.',
    steps: [
      'Push your hips gently back as you bend both knees together.',
      'Keep your heels flat on the floor and knees tracking over your middle toes.',
      'Lower to a comfortable depth (about thigh-parallel or higher for beginners).',
      'Press evenly through your whole foot to stand tall again.'
    ],
    breathing: 'Inhale gently as you lower down; exhale steadily as you stand back up.',
    commonMistakes: [
      'Letting your heels lift off the floor.',
      'Allowing knees to collapse inward toward each other.',
      'Rounding your lower back instead of keeping your chest open.'
    ],
    beginnerAlternative: 'Chair Support Squat: Place a sturdy chair behind you and tap it lightly before standing up, or hold a counter edge.'
  },
  jump_squats: {
    exerciseId: 'jump_squats',
    name: 'Jump Squats',
    libraryId: '0514',
    illustrationType: 'squat',
    simpleExplanation: 'Adds a light, controlled hop at the top of a squat to build lower-body power and elevate your heart rate.',
    startingPosition: 'Stand with feet shoulder-width apart, core lightly braced, arms ready by your sides.',
    steps: [
      'Sit hips back into a comfortable half-squat (about 45–60° knee bend).',
      'Press quickly through your feet to hop a few inches off the ground.',
      'Swing arms back slightly as you lift, keeping torso balanced.',
      'Land quietly on the balls of your feet first, absorbing cleanly back into a soft knee bend.'
    ],
    breathing: 'Inhale during the squat dip; exhale briskly as you jump up.',
    commonMistakes: [
      'Landing stiff-legged with loud, jarring impact on knees.',
      'Dropping too deep when tired and losing torso balance.'
    ],
    beginnerAlternative: 'Squat to Calf Raise: Perform a regular Bodyweight Squat and rise onto your tiptoes at the top with zero jumping.'
  },
  lunges: {
    exerciseId: 'lunges',
    name: 'Forward Lunges',
    libraryId: '3470',
    illustrationType: 'lunge',
    simpleExplanation: 'Trains single-leg leg strength, hip mobility, and balance one step forward at a time.',
    startingPosition: 'Stand tall with feet hip-width apart and hands resting comfortably on your hips.',
    steps: [
      'Take one controlled step forward (about 2–2.5 feet), landing flat on your front foot.',
      'Lower your back knee straight down smoothly until both knees reach comfortable bends.',
      'Keep your front knee stacked roughly above your ankle—avoid letting it shoot far past toes.',
      'Push firmly through your front heel to return back to standing, then switch legs.'
    ],
    breathing: 'Inhale as you step forward and lower; exhale as you push back to standing.',
    commonMistakes: [
      'Stepping too narrow (feet on a tightrope), which causes wobbling.',
      'Leaning your chest far forward over your front knee.'
    ],
    beginnerAlternative: 'Short-Range Split Squat: Keep feet fixed apart instead of stepping, and hold onto a wall or chair.'
  },
  reverse_lunges: {
    exerciseId: 'reverse_lunges',
    name: 'Reverse Lunges',
    libraryId: null, // Uses crisp step-back illustrated guide rather than dumbbell video
    illustrationType: 'reverse_lunge',
    simpleExplanation: 'Steps backward instead of forward, making it gentler on your knees while building leg and glute control.',
    startingPosition: 'Stand tall with feet hip-width apart; lightly touch a wall or sturdy chair beside you if needed.',
    steps: [
      'Step your right foot straight back roughly 2 feet onto the ball of that foot.',
      'Lower your hips smoothly so both knees bend slightly (keep your front shin nearly vertical).',
      'Keep 75% of your weight balanced evenly over your front flat foot.',
      'Press through your front heel to bring your back foot forward to standing, then switch sides.'
    ],
    breathing: 'Inhale smoothly as you step back; exhale as you return forward to stand.',
    commonMistakes: [
      'Slamming your back knee hard into the floor.',
      'Cross-stepping directly behind your front foot, causing loss of balance.'
    ],
    beginnerAlternative: 'Supported Shallow Step-Back: Hold a kitchen counter and take small comfortable half-bends without dropping low.'
  },
  calf_raises: {
    exerciseId: 'calf_raises',
    name: 'Calf Raises',
    libraryId: '1373',
    illustrationType: 'calf_raise',
    simpleExplanation: 'Strengthens your lower legs and ankles safely with simple vertical heel lifts.',
    startingPosition: 'Stand upright with feet hip-width apart, touching a wall lightly with fingertips if helpful.',
    steps: [
      'Press evenly through the balls of your feet to lift both heels smoothly off the ground.',
      'Pause for 1 full second at the top while squeezing your calves.',
      'Lower heels slowly and under control back down to the floor.'
    ],
    breathing: 'Exhale gently as heels rise; inhale slowly as heels lower.',
    commonMistakes: [
      'Bouncing rapidly using momentum instead of pausing cleanly at the top.',
      'Rolling weight onto your outer pinky toes instead of pushing across all toes.'
    ],
    beginnerAlternative: 'Seated Calf Raises: Perform the same heel lifts while sitting upright in a sturdy chair.'
  },
  high_knees: {
    exerciseId: 'high_knees',
    name: 'High Knees',
    libraryId: '3221',
    altLibraryId: '3636',
    illustrationType: 'high_knees',
    simpleExplanation: 'Lifts alternating knees briskly in place to raise your heart rate and build stamina without extra space.',
    startingPosition: 'Stand tall with feet hip-width apart, elbows bent at sides, torso upright.',
    steps: [
      'Drive your right knee upward toward waist height while the opposite arm swings naturally forward.',
      'Place that foot softly back on the floor and immediately lift your left knee up.',
      'Keep your chest lifted rather than leaning back as knees come up.'
    ],
    breathing: 'Breathe rhythmically and steadily every 2 steps—never hold your breath.',
    commonMistakes: [
      'Hunching shoulders or rounding forward to touch your knees.',
      'Landing stiffly on flat heels if jogging fast.'
    ],
    beginnerAlternative: 'Standing High-Knee March: Perform alternating slow marches with zero jumping impact.'
  },
  jumping_jacks: {
    exerciseId: 'jumping_jacks',
    name: 'Jumping Jacks',
    libraryId: '3224',
    illustrationType: 'jumping_jacks',
    simpleExplanation: 'Full-body rhythmic cardio exercise moving arms overhead and legs wide together.',
    startingPosition: 'Stand straight with feet close together and arms relaxed down by your sides.',
    steps: [
      'Jump (or step) feet wider than shoulder width while sweeping both arms overhead.',
      'Keep elbows softly unlocked and knees slightly cushioned upon landing.',
      'Jump (or step) feet smoothly back together as arms return down to your sides.'
    ],
    breathing: 'Exhale as arms sweep up; inhale as feet return together.',
    commonMistakes: [
      'Slapping hands hard overhead with tense, shrugged shoulders.',
      'Landing with completely locked knees.'
    ],
    beginnerAlternative: 'Step Jacks: Step only one foot out to the side at a time while lifting arms—100% low-impact.'
  },
  mountain_climbers: {
    exerciseId: 'mountain_climbers',
    name: 'Mountain Climbers',
    libraryId: '0630',
    illustrationType: 'mountain_climbers',
    simpleExplanation: 'Builds core strength and cardio endurance by driving knees smoothly from a plank posture.',
    startingPosition: 'Start in a strong push-up plank with hands directly below shoulders and body forming a straight line.',
    steps: [
      'Brace your stomach gently and keep hips level—do not let them pike high or sag down.',
      'Bring your right knee toward your chest quietly without rounding sharply.',
      'Return your right foot back cleanly and alternate with your left knee at a steady pace.'
    ],
    breathing: 'Maintain calm, continuous exhales in sync with your knee rhythm.',
    commonMistakes: [
      'Bouncing hips high in the air while moving fast.',
      'Letting lower back arch downward toward the floor.'
    ],
    beginnerAlternative: 'Incline Mountain Climbers: Place hands on a sturdy couch seat, table, or wall to reduce wrist/core strain.'
  },
  crunches: {
    exerciseId: 'crunches',
    name: 'Crunches',
    libraryId: '0274',
    illustrationType: 'crunches',
    simpleExplanation: 'Targets the upper abdominals through a short, controlled curl of your shoulder blades off the mat.',
    startingPosition: 'Lie comfortably on your back, knees bent with feet flat on the floor, fingertips resting lightly beside your temples.',
    steps: [
      'Press your lower back softly against the mat.',
      'Curl just your head, neck, and upper shoulder blades a few inches off the floor using your abs.',
      'Pause briefly at the top, then lower shoulders slowly back down with control.'
    ],
    breathing: 'Exhale smoothly as you curl up; inhale as you lower down.',
    commonMistakes: [
      'Pulling forward hard on your neck or head with interlocked hands.',
      'Swinging arms wildly to jerk yourself upward.'
    ],
    beginnerAlternative: 'Hands-on-Thighs Reach: Slide palms lightly up toward your knees to avoid any neck pulling.'
  },
  reverse_crunches: {
    exerciseId: 'reverse_crunches',
    name: 'Reverse Crunches',
    libraryId: '0872',
    illustrationType: 'reverse_crunches',
    simpleExplanation: 'Focuses gently on the lower core by curling your knees toward your chest with control.',
    startingPosition: 'Lie flat on your back with arms resting palms-down beside your hips and knees bent at 90° in the air.',
    steps: [
      'Tighten your lower stomach and curl your knees gently toward your chest.',
      'Allow your tailbone to lift just 1–2 inches off the mat smoothly—avoid swinging legs overhead.',
      'Slowly return knees back over your hips without letting your lower back arch off the mat.'
    ],
    breathing: 'Exhale while lifting hips/knees slightly; inhale slowly while lowering.',
    commonMistakes: [
      'Kicking legs up rapidly with lower-body momentum.',
      'Letting feet drop too low and arching the lower back.'
    ],
    beginnerAlternative: 'Heel Taps / Knee Tucks: Keep lower back flat and alternate lowering one bent knee slightly toward the floor.'
  },
  sit_ups: {
    exerciseId: 'sit_ups',
    name: 'Sit-ups',
    libraryId: '0001',
    altLibraryId: '3202',
    illustrationType: 'crunches',
    simpleExplanation: 'Raises your full torso up from lying flat to seated, challenging core endurance and hip control.',
    startingPosition: 'Lie on your back with knees bent, feet planted cleanly on the floor, and hands crossed lightly across your chest.',
    steps: [
      'Engage your stomach smoothly and begin lifting upper shoulders off the floor.',
      'Continue sitting upright evenly until torso nears vertical near your thighs.',
      'Lower down vertebrae-by-vertebrae under control—do not flop straight backward.'
    ],
    breathing: 'Exhale through the effort of sitting upright; inhale evenly on the controlled descent.',
    commonMistakes: [
      'Yanking your neck forward with arms behind your head.',
      'Dropping back abruptly instead of controlling the descent.'
    ],
    beginnerAlternative: 'Partial 3/4 Curl or Bent-Knee Crunches until full sit-up control builds.'
  },
  bicycle_crunches: {
    exerciseId: 'bicycle_crunches',
    name: 'Bicycle Crunches',
    libraryId: '0003',
    illustrationType: 'bicycle',
    simpleExplanation: 'Combines steady pedaling motion with gentle torso rotation to engage upper abs and side obliques.',
    startingPosition: 'Lie on your back, knees bent above hips, fingertips resting lightly beside temples.',
    steps: [
      'Lift shoulder blades slightly and gently rotate your right shoulder toward your rising left knee.',
      'Simultaneously extend your opposite leg outward at a comfortable angle.',
      'Switch smoothly side-to-side like slow controlled pedaling.'
    ],
    breathing: 'Exhale calmly on each rotation; never hold your breath.',
    commonMistakes: [
      'Wiggling elbows rapidly while keeping torso still (twist from ribs, not just elbows).',
      'Pedaling too quickly with poor lower-back contact.'
    ],
    beginnerAlternative: 'Heel-Supported March Twist: Keep feet planted flat on the floor and alternate bringing one knee up cleanly.'
  },
  leg_raises: {
    exerciseId: 'leg_raises',
    name: 'Leg Raises',
    libraryId: '0620',
    illustrationType: 'leg_raises',
    simpleExplanation: 'Trains core stability and lower abs by raising and slowly lowering straight or slightly bent legs.',
    startingPosition: 'Lie flat on an exercise mat (or bench), hands tucked lightly under outer glutes for lower-back support.',
    steps: [
      'Press lower back firmly against the mat and raise legs together cleanly toward vertical.',
      'Pause slightly at the top without swinging hips.',
      'Lower heels slowly halfway or just above the floor without letting your back arch up.'
    ],
    breathing: 'Exhale as legs raise upward; inhale steadily as legs lower with control.',
    commonMistakes: [
      'Allowing an arch/gap under the lower back when heels near the floor.',
      'Lowering too fast and using gravity instead of core tension.'
    ],
    beginnerAlternative: 'Bent-Knee Raises or Single-Leg Alternating Raises: Keep one knee bent on the mat to reduce back strain.'
  },
  flutter_kicks: {
    exerciseId: 'flutter_kicks',
    name: 'Flutter Kicks',
    libraryId: null, // Uses supine abdominal mat SVG guide (not prone bench clip)
    illustrationType: 'flutter_kicks',
    simpleExplanation: 'Small, steady alternating leg kicks while keeping your lower back pressed evenly into a mat.',
    startingPosition: 'Lie face-up on a mat, hands slipped slightly under outer hips for support, head resting comfortably or slightly lifted.',
    steps: [
      'Press your lower back gently into the floor and lift heels roughly 6–12 inches up (higher if lower back feels strained).',
      'Alternate lifting one leg a few inches upward while lowering the other in crisp scissor motions.',
      'Keep breaths calm and core braced evenly throughout the set.'
    ],
    breathing: 'Take steady rhythmic breaths throughout every 4 kicks.',
    commonMistakes: [
      'Lowering legs so low that your lower back pops off the mat.',
      'Holding breath tightly.'
    ],
    beginnerAlternative: 'High-Angle Flutter Kicks: Raise feet higher at a 45° angle—much easier on your lower back!'
  },
  russian_twists: {
    exerciseId: 'russian_twists',
    name: 'Russian Twists',
    libraryId: '0687',
    illustrationType: 'russian_twists',
    simpleExplanation: 'Seated torso rotation strengthening side obliques and balanced posture control.',
    startingPosition: 'Sit comfortably with knees bent and heels resting securely on the floor, chest tall, slight lean back.',
    steps: [
      'Clasp hands softly in front of your chest.',
      'Rotate your ribcage and shoulders cleanly toward the right side.',
      'Return through center and rotate smoothly toward the left side with feet planted still.'
    ],
    breathing: 'Exhale on each side twist; inhale returning briefly through center.',
    commonMistakes: [
      'Slouching and rounding the lower back.',
      'Moving only hands side-to-side instead of actually rotating the torso.'
    ],
    beginnerAlternative: 'Sit upright more vertically with feet planted flat on the floor.'
  },
  plank: {
    exerciseId: 'plank',
    name: 'Plank',
    libraryId: '0464',
    altLibraryId: '3239',
    illustrationType: 'plank',
    simpleExplanation: 'Isometric full-core hold teaching healthy posture, shoulder support, and trunk bracing without spinal bending.',
    startingPosition: 'Rest forearms directly under your shoulders on a soft mat and step feet back onto toes (or knees for beginner scaling).',
    steps: [
      'Create one straight, gentle line from ears through shoulders, hips, and heels.',
      'Squeeze glutes lightly and draw belly button gently inward—keep breathing naturally.',
      'Hold steady cleanly until your timer completes or before lower back dips.'
    ],
    breathing: 'Breathe slowly and calmly in through the nose and out through the mouth—never hold your breath.',
    commonMistakes: [
      'Letting hips drop toward the floor (lower back pinch).',
      'Hiking hips high into a tent shape or looking straight upward straining the neck.'
    ],
    beginnerAlternative: 'Kneeling Plank or Incline Wall/Counter Plank: Reduces load cleanly while learning clean alignment.'
  },
  knee_push_ups: {
    exerciseId: 'knee_push_ups',
    name: 'Knee Push-ups',
    libraryId: null,
    illustrationType: 'plank',
    simpleExplanation: 'Beginner-friendly upper body pushing strength on knees.',
    startingPosition: 'Kneel on a mat with hands wider than shoulders and straight torso from head to knees.',
    steps: ['Lower chest smoothly toward the floor with elbows angled ~45° back.', 'Press palms firmly to return upright.'],
    breathing: 'Inhale lowering; exhale pushing up.',
    commonMistakes: ['Dropping hips ahead of chest.', 'Flaring elbows out 90°.'],
    beginnerAlternative: 'Wall Push-ups standing upright.'
  },
  push_ups: {
    exerciseId: 'push_ups',
    name: 'Push-ups',
    libraryId: null,
    illustrationType: 'plank',
    simpleExplanation: 'Full-body chest, shoulder, and core pushing strength.',
    startingPosition: 'High plank with hands slightly wider than shoulders.',
    steps: ['Lower body cleanly as one straight plank line.', 'Press through palms back to start.'],
    breathing: 'Inhale down; exhale pressing up.',
    commonMistakes: ['Sagging lower back.', 'Partial shallow reps.'],
    beginnerAlternative: 'Knee Push-ups or Incline Push-ups.'
  }
}

export function getBeginnerExerciseDemo(exerciseId) {
  const key = String(exerciseId || '').trim()
  const base = BEGINNER_EXERCISE_DEMOS[key] || {
    exerciseId: key,
    name: key.replace(/_/g, ' '),
    libraryId: null,
    illustrationType: 'squat',
    simpleExplanation: 'Perform controlled, comfortable repetitions within your pain-free range of motion.',
    startingPosition: 'Start balanced with posture upright and core lightly braced.',
    steps: ['Move smoothly with control.', 'Return calmly to starting posture.'],
    breathing: 'Breathe steadily throughout every repetition.',
    commonMistakes: ['Rushing movements cleanly without control.'],
    beginnerAlternative: 'Slow down tempo and reduce range of motion as needed.'
  }

  const libEx = base.libraryId ? EXIDX[base.libraryId] : null
  const altLibEx = base.altLibraryId ? EXIDX[base.altLibraryId] : null

  return {
    ...base,
    hasLibraryMedia: !!(libEx && (libEx.gif || libEx.img)),
    stillUrl: libEx ? (imgSrc(libEx) || cdnImgSrc(libEx)) : null,
    animatedUrl: libEx ? (gifSrc(libEx) || cdnGifSrc(libEx)) : null,
    fallbackStillUrl: libEx ? cdnImgSrc(libEx) : null,
    fallbackAnimatedUrl: libEx ? cdnGifSrc(libEx) : null,
    libraryName: libEx?.n || null,
    altStillUrl: altLibEx ? (imgSrc(altLibEx) || cdnImgSrc(altLibEx)) : null,
    altAnimatedUrl: altLibEx ? (gifSrc(altLibEx) || cdnGifSrc(altLibEx)) : null,
    altLibraryName: altLibEx?.n || null
  }
}
