import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'

/**
 * Procedural Three.js 3D Male Anatomical Mannequin with 14 separately
 * raycastable, selectable muscle-group meshes.
 *
 * Designed for low mobile GPU/battery usage on iPhone Safari & Home Screen PWA:
 * - On-demand render loop that stops once view/drag transitions settle
 * - Clamped pixel ratio <= 2
 * - Full geometry, material, and WebGLRenderer disposal on unmount
 * - Calls onWebGLFallback() cleanly if WebGL context is unavailable
 */

const MUSCLE_COLORS = {
  completed: {
    color: 0x34d399,
    emissive: 0x059669,
    emissiveIntensity: 0.42,
    roughness: 0.34,
    metalness: 0.14
  },
  planned: {
    color: 0x94a3b8,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.24,
    roughness: 0.44,
    metalness: 0.16
  },
  untrained: {
    color: 0xadb3be,
    emissive: 0x111116,
    emissiveIntensity: 0.04,
    roughness: 0.56,
    metalness: 0.08
  }
}

function makeCapsuleMesh(radiusTop, radiusBottom, height, segs = 16) {
  return new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segs, 1)
}

export function createMannequinScene(muscleMapOut) {
  const root = new THREE.Group()

  // Neutral structural body material (matte cool architectural stone)
  const chassisMat = new THREE.MeshStandardMaterial({
    color: 0x767c87,
    roughness: 0.68,
    metalness: 0.06
  })
  const jointMat = new THREE.MeshStandardMaterial({
    color: 0x5c616c,
    roughness: 0.72,
    metalness: 0.05
  })

  const addStatic = (geo, pos, rot = [0, 0, 0], scale = [1, 1, 1], mat = chassisMat) => {
    const mesh = new THREE.Mesh(geo, mat)
    mesh.position.set(...pos)
    mesh.rotation.set(...rot)
    mesh.scale.set(...scale)
    mesh.userData.isChassis = true
    root.add(mesh)
    return mesh
  }

  // Head + Jaw + Neck
  addStatic(new THREE.SphereGeometry(0.115, 22, 18), [0, 0.94, 0.01], [0, 0, 0], [0.92, 1.12, 0.98])
  addStatic(new THREE.CylinderGeometry(0.056, 0.068, 0.14, 16), [0, 0.79, 0.0], [0, 0, 0], [1, 1, 0.96])

  // Structural Torso Core (ribcage + tapered waist + pelvis)
  addStatic(new THREE.CylinderGeometry(0.22, 0.155, 0.42, 22), [0, 0.48, 0], [0, 0, 0], [1.1, 1, 0.68])
  addStatic(new THREE.CylinderGeometry(0.152, 0.168, 0.24, 20), [0, 0.16, 0], [0, 0, 0], [1.04, 1, 0.66])

  // Shoulder sockets + Humerus cores + Forearms + Hands
  for (const side of [-1, 1]) {
    addStatic(new THREE.SphereGeometry(0.064, 14, 14), [side * 0.27, 0.63, 0], [0, 0, 0], [1, 1, 1], jointMat)
    // Upper arm structural core
    addStatic(makeCapsuleMesh(0.054, 0.045, 0.28, 16), [side * 0.31, 0.46, 0], [0, 0, side * 0.14])
    // Elbow joint
    addStatic(new THREE.SphereGeometry(0.044, 12, 12), [side * 0.34, 0.31, 0.01], [0, 0, 0], [1, 1, 1], jointMat)
    // Forearm structural tapered limb
    addStatic(makeCapsuleMesh(0.048, 0.032, 0.27, 14), [side * 0.365, 0.16, 0.035], [-0.14, 0, side * 0.08], [1.05, 1, 0.95])
    // Stylized Hand
    addStatic(new THREE.SphereGeometry(0.04, 12, 12), [side * 0.38, -0.01, 0.06], [0, 0, 0], [0.75, 1.35, 0.55], jointMat)
  }

  // Leg structural cores + Knees + Shins + Feet
  for (const side of [-1, 1]) {
    // Hip joint
    addStatic(new THREE.SphereGeometry(0.065, 14, 14), [side * 0.115, 0.02, 0], [0, 0, 0], [1, 1, 1], jointMat)
    // Femur inner leg cylinder
    addStatic(makeCapsuleMesh(0.082, 0.06, 0.44, 16), [side * 0.12, -0.22, 0], [0, 0, -side * 0.03])
    // Knee cap
    addStatic(new THREE.SphereGeometry(0.058, 14, 14), [side * 0.11, -0.46, 0.02], [0, 0, 0], [0.95, 1, 0.95], jointMat)
    // Lower leg / Shin bone core
    addStatic(makeCapsuleMesh(0.056, 0.038, 0.42, 16), [side * 0.11, -0.69, 0.005], [0, 0, 0])
    // Ankle & Athletic Foot
    addStatic(new THREE.SphereGeometry(0.04, 12, 12), [side * 0.11, -0.91, 0], [0, 0, 0], [1, 0.85, 1], jointMat)
    addStatic(new THREE.BoxGeometry(0.095, 0.052, 0.21), [side * 0.11, -0.96, 0.055], [0, 0, 0], [1, 1, 1], jointMat)
  }

  // Helper to attach distinct clickable/highlightable anatomical muscle meshes
  const attachMuscleParts = (muscleId, specs) => {
    const mat = new THREE.MeshStandardMaterial({
      color: MUSCLE_COLORS.untrained.color,
      emissive: MUSCLE_COLORS.untrained.emissive,
      emissiveIntensity: MUSCLE_COLORS.untrained.emissiveIntensity,
      roughness: MUSCLE_COLORS.untrained.roughness,
      metalness: MUSCLE_COLORS.untrained.metalness
    })
    const meshes = []
    for (const sp of specs) {
      const mesh = new THREE.Mesh(sp.geo, mat)
      mesh.position.set(...sp.pos)
      if (sp.rot) mesh.rotation.set(...sp.rot)
      if (sp.scale) mesh.scale.set(...sp.scale)
      mesh.userData.muscleId = muscleId
      root.add(mesh)
      meshes.push(mesh)
    }
    muscleMapOut[muscleId] = { material: mat, meshes }
  }

  // 1. CHEST (Paired Pectoralis Major slabs)
  attachMuscleParts('chest', [
    { geo: new THREE.SphereGeometry(0.11, 22, 16), pos: [-0.095, 0.57, 0.105], rot: [0.15, 0.22, -0.08], scale: [1.05, 0.78, 0.46] },
    { geo: new THREE.SphereGeometry(0.11, 22, 16), pos: [0.095, 0.57, 0.105], rot: [0.15, -0.22, 0.08], scale: [1.05, 0.78, 0.46] }
  ])

  // 2. FRONT SHOULDERS (Anterior Deltoids)
  attachMuscleParts('front-delts', [
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [-0.245, 0.625, 0.058], rot: [0.2, 0.35, 0.18], scale: [0.95, 1.15, 0.72] },
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [0.245, 0.625, 0.058], rot: [0.2, -0.35, -0.18], scale: [0.95, 1.15, 0.72] }
  ])

  // 3. SIDE SHOULDERS (Lateral Deltoids)
  attachMuscleParts('side-delts', [
    { geo: new THREE.SphereGeometry(0.066, 18, 14), pos: [-0.282, 0.632, 0.0], rot: [0, 0, 0.2], scale: [0.76, 1.24, 0.92] },
    { geo: new THREE.SphereGeometry(0.066, 18, 14), pos: [0.282, 0.632, 0.0], rot: [0, 0, -0.2], scale: [0.76, 1.24, 0.92] }
  ])

  // 4. REAR SHOULDERS (Posterior Deltoids)
  attachMuscleParts('rear-delts', [
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [-0.242, 0.622, -0.056], rot: [-0.15, -0.35, -0.15], scale: [0.92, 1.1, 0.7] },
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [0.242, 0.622, -0.056], rot: [-0.15, 0.35, 0.15], scale: [0.92, 1.1, 0.7] }
  ])

  // 5. BICEPS (Anterior upper-arm bellies)
  attachMuscleParts('biceps', [
    { geo: new THREE.SphereGeometry(0.055, 18, 14), pos: [-0.302, 0.46, 0.042], rot: [0.05, 0, -0.14], scale: [0.88, 1.95, 0.78] },
    { geo: new THREE.SphereGeometry(0.055, 18, 14), pos: [0.302, 0.46, 0.042], rot: [0.05, 0, 0.14], scale: [0.88, 1.95, 0.78] }
  ])

  // 6. TRICEPS (Posterior upper-arm bellies)
  attachMuscleParts('triceps', [
    { geo: new THREE.SphereGeometry(0.056, 18, 14), pos: [-0.308, 0.465, -0.042], rot: [-0.06, 0, -0.14], scale: [0.92, 2.0, 0.82] },
    { geo: new THREE.SphereGeometry(0.056, 18, 14), pos: [0.308, 0.465, -0.042], rot: [-0.06, 0, 0.14], scale: [0.92, 2.0, 0.82] }
  ])

  // 7. ABS (Sculpted 6-pack segmented Rectus Abdominis)
  attachMuscleParts('abs', [
    { geo: new THREE.SphereGeometry(0.052, 14, 12), pos: [-0.048, 0.39, 0.115], scale: [0.92, 0.72, 0.42] },
    { geo: new THREE.SphereGeometry(0.052, 14, 12), pos: [0.048, 0.39, 0.115], scale: [0.92, 0.72, 0.42] },
    { geo: new THREE.SphereGeometry(0.05, 14, 12), pos: [-0.046, 0.30, 0.115], scale: [0.9, 0.7, 0.42] },
    { geo: new THREE.SphereGeometry(0.05, 14, 12), pos: [0.046, 0.30, 0.115], scale: [0.9, 0.7, 0.42] },
    { geo: new THREE.SphereGeometry(0.048, 14, 12), pos: [-0.042, 0.21, 0.11], scale: [0.88, 0.76, 0.4] },
    { geo: new THREE.SphereGeometry(0.048, 14, 12), pos: [0.042, 0.21, 0.11], scale: [0.88, 0.76, 0.4] }
  ])

  // 8. TRAPEZIUS (Upper collar ridges + Diamond mid-trap back)
  attachMuscleParts('traps', [
    { geo: new THREE.SphereGeometry(0.088, 18, 14), pos: [-0.088, 0.715, -0.032], rot: [-0.25, -0.25, -0.48], scale: [1.15, 0.65, 0.75] },
    { geo: new THREE.SphereGeometry(0.088, 18, 14), pos: [0.088, 0.715, -0.032], rot: [-0.25, 0.25, 0.48], scale: [1.15, 0.65, 0.75] },
    { geo: new THREE.SphereGeometry(0.085, 18, 14), pos: [0, 0.59, -0.105], scale: [1.05, 1.35, 0.52] }
  ])

  // 9. LATS (Broad V-taper Latissimus Dorsi wings)
  attachMuscleParts('lats', [
    { geo: new THREE.SphereGeometry(0.115, 20, 16), pos: [-0.135, 0.465, -0.088], rot: [0.1, -0.32, -0.22], scale: [0.95, 1.35, 0.52] },
    { geo: new THREE.SphereGeometry(0.115, 20, 16), pos: [0.135, 0.465, -0.088], rot: [0.1, 0.32, 0.22], scale: [0.95, 1.35, 0.52] }
  ])

  // 10. LOWER BACK (Erector Spinae lumbar columns)
  attachMuscleParts('lower-back', [
    { geo: new THREE.SphereGeometry(0.056, 16, 14), pos: [-0.052, 0.23, -0.098], scale: [0.85, 1.85, 0.58] },
    { geo: new THREE.SphereGeometry(0.056, 16, 14), pos: [0.052, 0.23, -0.098], scale: [0.85, 1.85, 0.58] }
  ])

  // 11. GLUTES (Gluteus Maximus & Medius)
  attachMuscleParts('glutes', [
    { geo: new THREE.SphereGeometry(0.098, 20, 16), pos: [-0.088, 0.025, -0.085], scale: [1.02, 1.06, 0.74] },
    { geo: new THREE.SphereGeometry(0.098, 20, 16), pos: [0.088, 0.025, -0.085], scale: [1.02, 1.06, 0.74] }
  ])

  // 12. QUADRICEPS (Anterior thigh vastus sweep)
  attachMuscleParts('quadriceps', [
    { geo: new THREE.SphereGeometry(0.084, 20, 16), pos: [-0.122, -0.22, 0.048], rot: [0.02, 0.08, -0.04], scale: [0.98, 2.25, 0.75] },
    { geo: new THREE.SphereGeometry(0.084, 20, 16), pos: [0.122, -0.22, 0.048], rot: [0.02, -0.08, 0.04], scale: [0.98, 2.25, 0.75] }
  ])

  // 13. HAMSTRINGS (Posterior thigh bellies)
  attachMuscleParts('hamstrings', [
    { geo: new THREE.SphereGeometry(0.08, 18, 14), pos: [-0.12, -0.23, -0.05], rot: [-0.02, -0.08, -0.03], scale: [0.92, 2.15, 0.72] },
    { geo: new THREE.SphereGeometry(0.08, 18, 14), pos: [0.12, -0.23, -0.05], rot: [-0.02, 0.08, 0.03], scale: [0.92, 2.15, 0.72] }
  ])

  // 14. CALVES (Gastrocnemius & Soleus)
  attachMuscleParts('calves', [
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [-0.115, -0.64, -0.038], scale: [0.95, 1.95, 0.88] },
    { geo: new THREE.SphereGeometry(0.062, 18, 14), pos: [0.115, -0.64, -0.038], scale: [0.95, 1.95, 0.88] }
  ])

  // Subtle dark floor podium disc beneath feet
  const podiumGeo = new THREE.CylinderGeometry(0.48, 0.5, 0.022, 36)
  const podiumMat = new THREE.MeshStandardMaterial({
    color: 0x1e1e24,
    roughness: 0.45,
    metalness: 0.35
  })
  const podium = new THREE.Mesh(podiumGeo, podiumMat)
  podium.position.set(0, -1.0, 0)
  podium.userData.isChassis = true
  root.add(podium)

  const ringGeo = new THREE.RingGeometry(0.485, 0.505, 48)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x3f3f46,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.7
  })
  const ring = new THREE.Mesh(ringGeo, ringMat)
  ring.rotation.x = -Math.PI / 2
  ring.position.set(0, -0.986, 0)
  ring.userData.isChassis = true
  root.add(ring)

  return root
}

export default function Anatomy3DCanvas({
  muscleStatuses = {},
  view = 'front',
  selectedMuscle = null,
  onSelectMuscle,
  onWebGLFallback,
  resetSignal = 0
}) {
  const containerRef = useRef(null)
  const muscleMapRef = useRef({})
  const targetYawRef = useRef(view === 'back' ? Math.PI : 0)
  const currentYawRef = useRef(view === 'back' ? Math.PI : 0)
  const targetPitchRef = useRef(0.05)
  const currentPitchRef = useRef(0.05)
  const velocityYawRef = useRef(0)
  const requestRenderRef = useRef(null)
  const selectCallbackRef = useRef(onSelectMuscle)
  const [hoveredMuscle, setHoveredMuscle] = useState(null)

  useEffect(() => {
    selectCallbackRef.current = onSelectMuscle
  }, [onSelectMuscle])

  // Apply front/back preset yaw when user toggles Front View / Back View or clicks Reset
  useEffect(() => {
    targetYawRef.current = view === 'back' ? Math.PI : 0
    targetPitchRef.current = 0.05
    velocityYawRef.current = 0
    requestRenderRef.current?.()
  }, [view, resetSignal])

  // Sync muscle materials when workout statuses or selectedMuscle update
  useEffect(() => {
    const map = muscleMapRef.current
    if (!map) return
    for (const [slug, entry] of Object.entries(map)) {
      const st = muscleStatuses[slug]?.status || 'untrained'
      const palette = MUSCLE_COLORS[st] || MUSCLE_COLORS.untrained
      const isSelected = selectedMuscle === slug
      const isHovered = hoveredMuscle === slug
      const mat = entry.material

      if (isSelected) {
        mat.color.setHex(st === 'completed' ? 0x6ee7b7 : st === 'planned' ? 0xe0f2fe : 0xf4f4f5)
        mat.emissive.setHex(st === 'completed' ? 0x10b981 : 0xffffff)
        mat.emissiveIntensity = st === 'completed' ? 0.62 : 0.34
        mat.roughness = 0.28
      } else if (isHovered) {
        mat.color.setHex(palette.color)
        mat.emissive.setHex(st === 'untrained' ? 0x52525b : palette.emissive)
        mat.emissiveIntensity = Math.min(0.65, palette.emissiveIntensity + 0.16)
        mat.roughness = Math.max(0.28, palette.roughness - 0.1)
      } else {
        mat.color.setHex(palette.color)
        mat.emissive.setHex(palette.emissive)
        mat.emissiveIntensity = palette.emissiveIntensity
        mat.roughness = palette.roughness
      }
      mat.metalness = palette.metalness
      mat.needsUpdate = true
    }
    requestRenderRef.current?.()
  }, [muscleStatuses, selectedMuscle, hoveredMuscle])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof window === 'undefined') return

    // Guard WebGL availability cleanly for non-WebGL / restricted browsers
    let testCanvas = null
    let hasGL = false
    try {
      testCanvas = document.createElement('canvas')
      hasGL = !!(testCanvas.getContext('webgl2') || testCanvas.getContext('webgl') || testCanvas.getContext('experimental-webgl'))
    } catch {
      hasGL = false
    }
    if (!hasGL) {
      onWebGLFallback?.()
      return
    }

    let renderer = null
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'default'
      })
    } catch {
      onWebGLFallback?.()
      return
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(220, el.clientWidth || 300)
    const height = Math.max(280, el.clientHeight || 340)

    renderer.setPixelRatio(dpr)
    renderer.setSize(width, height, false)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    renderer.domElement.style.touchAction = 'pan-y'
    el.innerHTML = ''
    el.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 20)
    camera.position.set(0, 0.08, 4.15)
    camera.lookAt(0, -0.02, 0)

    // Balanced 3-point athletic studio lighting
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x18181b, 0.85)
    scene.add(hemi)

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35)
    keyLight.position.set(2.2, 2.8, 3.2)
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.72)
    rimLight.position.set(-2.4, 1.6, -2.5)
    scene.add(rimLight)

    const fillLight = new THREE.DirectionalLight(0x94a3b8, 0.5)
    fillLight.position.set(-2.0, -0.6, 2.0)
    scene.add(fillLight)

    const muscleMap = {}
    muscleMapRef.current = muscleMap
    const mannequin = createMannequinScene(muscleMap)
    scene.add(mannequin)

    // Initial sync with props
    for (const [slug, entry] of Object.entries(muscleMap)) {
      const st = muscleStatuses[slug]?.status || 'untrained'
      const palette = MUSCLE_COLORS[st] || MUSCLE_COLORS.untrained
      const isSelected = selectedMuscle === slug
      entry.material.color.setHex(isSelected ? (st === 'completed' ? 0x6ee7b7 : 0xf4f4f5) : palette.color)
      entry.material.emissive.setHex(isSelected ? (st === 'completed' ? 0x10b981 : 0xffffff) : palette.emissive)
      entry.material.emissiveIntensity = isSelected ? (st === 'completed' ? 0.62 : 0.34) : palette.emissiveIntensity
    }

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let allMuscleMeshes = []
    for (const entry of Object.values(muscleMap)) {
      allMuscleMeshes.push(...entry.meshes)
    }

    let rafId = null
    let disposed = false
    let isDragging = false
    let dragMovedDist = 0
    let lastClientX = 0
    let lastClientY = 0

    const scheduleRender = () => {
      if (disposed || rafId !== null) return
      rafId = window.requestAnimationFrame(renderStep)
    }
    requestRenderRef.current = scheduleRender

    const renderStep = () => {
      rafId = null
      if (disposed) return

      // Apply inertia when released
      if (!isDragging && Math.abs(velocityYawRef.current) > 0.0005) {
        targetYawRef.current += velocityYawRef.current
        velocityYawRef.current *= 0.9
      } else if (!isDragging) {
        velocityYawRef.current = 0
      }

      const dYaw = targetYawRef.current - currentYawRef.current
      const dPitch = targetPitchRef.current - currentPitchRef.current
      currentYawRef.current += dYaw * 0.16
      currentPitchRef.current += dPitch * 0.16

      mannequin.rotation.y = currentYawRef.current
      mannequin.rotation.x = currentPitchRef.current

      renderer.render(scene, camera)

      if (
        isDragging ||
        Math.abs(dYaw) > 0.0015 ||
        Math.abs(dPitch) > 0.0015 ||
        Math.abs(velocityYawRef.current) > 0.0005
      ) {
        scheduleRender()
      }
    }

    const hitTestMuscle = (clientX, clientY) => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (!rect.width || !rect.height) return null
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(allMuscleMeshes, false)
      if (hits.length > 0) {
        return hits[0].object?.userData?.muscleId || null
      }
      return null
    }

    const onPointerDown = (e) => {
      if (e.button !== undefined && e.button !== 0) return
      isDragging = true
      dragMovedDist = 0
      lastClientX = e.clientX
      lastClientY = e.clientY
      velocityYawRef.current = 0
    }

    const onPointerMove = (e) => {
      if (isDragging) {
        const dx = e.clientX - lastClientX
        const dy = e.clientY - lastClientY
        dragMovedDist += Math.hypot(dx, dy)
        lastClientX = e.clientX
        lastClientY = e.clientY
        targetYawRef.current += dx * 0.011
        targetPitchRef.current = Math.max(-0.22, Math.min(0.28, targetPitchRef.current + dy * 0.004))
        velocityYawRef.current = dx * 0.0055
        scheduleRender()
      } else if (e.pointerType === 'mouse') {
        const hit = hitTestMuscle(e.clientX, e.clientY)
        setHoveredMuscle(prev => (prev === hit ? prev : hit))
      }
    }

    const onPointerUp = (e) => {
      if (!isDragging) return
      isDragging = false
      if (dragMovedDist < 7) {
        const hit = hitTestMuscle(e.clientX, e.clientY)
        if (hit && selectCallbackRef.current) {
          selectCallbackRef.current(hit)
        }
      }
      scheduleRender()
    }

    const canvasEl = renderer.domElement
    canvasEl.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)

    const onResize = () => {
      if (!el || disposed) return
      const w = Math.max(220, el.clientWidth || 300)
      const h = Math.max(280, el.clientHeight || 340)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h, false)
      scheduleRender()
    }
    window.addEventListener('resize', onResize)

    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(onResize)
      ro.observe(el)
    }

    scheduleRender()

    return () => {
      disposed = true
      requestRenderRef.current = null
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      canvasEl.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()

      scene.traverse(obj => {
        if (obj.isMesh) {
          obj.geometry?.dispose()
          if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose())
          else obj.material?.dispose()
        }
      })
      renderer.dispose()
      if (canvasEl.parentNode === el) el.removeChild(canvasEl)
      muscleMapRef.current = {}
    }
  }, [onWebGLFallback])

  return (
    <div
      ref={containerRef}
      className="ironx-3d-canvas-host"
      style={{
        width: '100%',
        height: '100%',
        minHeight: 300,
        position: 'relative',
        cursor: hoveredMuscle ? 'pointer' : 'grab',
        userSelect: 'none'
      }}
      aria-label="Interactive 3D Muscle Anatomy Mannequin"
    />
  )
}
