/**
 * Supplementary equipment variations for muscle regions underrepresented in the base dataset.
 * Never invents external demonstration URLs; UI falls back gracefully when img/gif are absent.
 */
export const SUPPLEMENTARY_EXERCISES = [
  {
    id: 'rep_plate_front_raise',
    n: 'plate front raise',
    bp: 'shoulders',
    eq: 'weight plate',
    tg: 'delts',
    mg: 'upper chest',
    sm: ['trapezius', 'upper chest'],
    muscleRegion: 'Anterior Deltoid',
    movementPattern: 'front_raise',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Stand tall with feet shoulder-width apart and hold a weight plate by the sides at 3 and 9 o’clock with arms straight in front of your thighs.',
      'Brace your core, keep your shoulders down away from your ears, and exhale as you raise the plate forward to eye height.',
      'Pause briefly at the top without swinging your torso, then lower the plate slowly back to the starting position.'
    ]
  },
  {
    id: 'rep_band_lateral_raise',
    n: 'resistance band lateral raise',
    bp: 'shoulders',
    eq: 'resistance band',
    tg: 'delts',
    mg: 'trapezius',
    sm: ['trapezius'],
    muscleRegion: 'Lateral Deltoid',
    movementPattern: 'lateral_raise',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Stand on the center of a resistance band with feet hip-width apart and hold an end in each hand at your sides.',
      'With a slight bend in your elbows, raise both arms out to your sides until parallel with the floor, leading gently with the elbows.',
      'Control the descent back to your thighs while keeping tension on the lateral deltoids.'
    ]
  },
  {
    id: 'rep_plate_lateral_raise',
    n: 'plate lateral raise',
    bp: 'shoulders',
    eq: 'weight plate',
    tg: 'delts',
    mg: 'trapezius',
    sm: ['trapezius'],
    muscleRegion: 'Lateral Deltoid',
    movementPattern: 'lateral_raise',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Stand upright holding a light weight plate in each hand by your sides with a soft bend in the elbows.',
      'Lift the plates outward to shoulder height while keeping your torso still and shoulder blades depressed.',
      'Lower slowly for 2 seconds back to the starting position.'
    ]
  },
  {
    id: 'rep_band_inc_chest_press',
    n: 'resistance band incline chest press',
    bp: 'chest',
    eq: 'resistance band',
    tg: 'pectorals',
    mg: 'front deltoids',
    sm: ['triceps', 'shoulders'],
    muscleRegion: 'Upper Chest',
    movementPattern: 'incline_press',
    category: 'Compound',
    difficulty: 'Beginner',
    st: [
      'Anchor a resistance band low behind you (around waist or shin height) and step forward into a staggered stance holding the handles.',
      'Press the handles forward and upward along an incline path until your arms extend comfortably in front of your upper chest.',
      'Squeeze the upper pecs briefly, then return slowly with elbows tucked slightly below shoulder height.'
    ]
  },
  {
    id: 'rep_band_inc_fly',
    n: 'resistance band low-to-high incline fly',
    bp: 'chest',
    eq: 'resistance band',
    tg: 'pectorals',
    mg: 'shoulders',
    sm: ['shoulders'],
    muscleRegion: 'Upper Chest',
    movementPattern: 'incline_fly',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Anchor the band near the floor and step forward holding the handles with palms facing forward and elbows slightly bent.',
      'Sweep both arms up and inward in an arc until your hands meet in front of your upper chest.',
      'Pause to contract the upper chest, then slowly return down and out along the same arc.'
    ]
  },
  {
    id: 'rep_band_standing_calf_raise',
    n: 'resistance band standing calf raise',
    bp: 'lower legs',
    eq: 'resistance band',
    tg: 'calves',
    mg: 'tibialis',
    sm: ['ankles'],
    muscleRegion: 'Gastrocnemius',
    movementPattern: 'standing_calf_raise',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Step onto a resistance band with the balls of both feet and loop or hold the ends up at shoulder height to set tension.',
      'With knees extended straight, press upward onto your tiptoes as high as possible.',
      'Pause for 1 second at peak contraction, then lower your heels under control.'
    ]
  },
  {
    id: 'rep_band_seated_calf_raise',
    n: 'resistance band seated calf raise',
    bp: 'lower legs',
    eq: 'resistance band',
    tg: 'calves',
    mg: 'soleus',
    sm: ['ankles'],
    muscleRegion: 'Soleus',
    movementPattern: 'seated_calf_raise',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Sit upright with knees bent at 90 degrees and loop a heavy resistance band across the top of your thighs or around the ball of your foot.',
      'Press downward through the balls of your feet to raise your heels against band tension.',
      'Lower your heels slowly for a full stretch in the soleus before starting the next repetition.'
    ]
  },
  {
    id: 'rep_cable_standing_hip_abduction',
    n: 'cable standing hip abduction',
    bp: 'upper legs',
    eq: 'cable',
    tg: 'abductors',
    mg: 'glutes',
    sm: ['glutes'],
    muscleRegion: 'Abductors',
    movementPattern: 'hip_abduction',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Attach an ankle cuff to a low cable pulley and stand sideways next to the machine holding the frame for balance.',
      'Keeping your torso upright and working leg straight, sweep the cuffed leg smoothly out to the side.',
      'Pause at the outer peak, then return the leg slowly without letting the weight stack touch.'
    ]
  },
  {
    id: 'rep_band_standing_hip_adduction',
    n: 'resistance band standing hip adduction',
    bp: 'upper legs',
    eq: 'resistance band',
    tg: 'adductors',
    mg: 'hip flexors',
    sm: ['glutes'],
    muscleRegion: 'Adductors',
    movementPattern: 'hip_adduction',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Loop a resistance band around a sturdy post at ankle height and strap the other end around your inside ankle.',
      'Stand sideways holding a stable support, then pull your working leg smoothly across the front of your standing leg.',
      'Control the return back outward against band tension.'
    ]
  },
  {
    id: 'rep_cable_pallof_press',
    n: 'cable pallof press',
    bp: 'waist',
    eq: 'cable',
    tg: 'abs',
    mg: 'obliques',
    sm: ['obliques', 'lower back'],
    muscleRegion: 'Core Stabilizers',
    movementPattern: 'anti_rotation_core',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Stand perpendicular to a chest-height cable pulley holding a single handle at the center of your sternum with both hands.',
      'Brace your core and glutes, then press the handle straight forward without letting the cable rotate your torso.',
      'Hold extended for 1–2 seconds, then bring the handle smoothly back to your chest.'
    ]
  },
  {
    id: 'rep_plate_russian_twist',
    n: 'weight plate russian twist',
    bp: 'waist',
    eq: 'weight plate',
    tg: 'abs',
    mg: 'obliques',
    sm: ['obliques', 'hip flexors'],
    muscleRegion: 'Obliques',
    movementPattern: 'rotational_core',
    category: 'Isolation',
    difficulty: 'Beginner',
    st: [
      'Sit with knees bent and heels lightly grounded, leaning back slightly with a neutral spine while holding a weight plate at chest level.',
      'Rotate your ribcage smoothly from side to side, tapping or hovering the plate beside each hip.',
      'Keep your lower back braced and breathe steadily throughout each twist.'
    ]
  },
  {
    id: 'rep_pike_push_up',
    n: 'bodyweight pike push-up',
    bp: 'shoulders',
    eq: 'body weight',
    tg: 'delts',
    mg: 'triceps',
    sm: ['triceps', 'upper chest'],
    muscleRegion: 'Anterior Deltoid',
    secondaryRegions: ['Lateral Deltoid', 'Upper Chest'],
    movementPattern: 'overhead_press',
    category: 'Compound',
    difficulty: 'Beginner',
    st: [
      'Start in a downward-dog inverted V position with hands shoulder-width apart and hips lifted high.',
      'Bend your elbows back at roughly 45 degrees and lower the top of your head forward toward a spot just ahead of your hands.',
      'Press forcefully back through your palms to the starting pike position.'
    ]
  }
]
