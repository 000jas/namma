import * as T from 'three'
import { DropInViewer, RenderMode, SceneRevealMode, SceneFormat, Viewer } from '@mkkellogg/gaussian-splats-3d'

const options = { sharedMemoryForWorkers: false, gpuAcceleratedSort: false, sceneRevealMode: SceneRevealMode.Instant }
const modelOptions = { showLoadingUI: false, splatAlphaRemovalThreshold: 5, format: SceneFormat.Splat }

export async function openCapturePreview(host, base) {
  const poseResponse = await fetch(base.cameras ?? base + '/cameras.json')
  if (!poseResponse.ok) throw new Error('Could not load the capture camera poses.')
  const { initial, cameras } = await poseResponse.json()
  const pose = cameras[initial] ?? cameras[0]
  const target = pose.pos.map((coordinate, index) => coordinate + pose.forward[index] * 2)
  const viewer = new Viewer({
    ...options, rootElement: host, cameraUp: [0, -1, 0],
    initialCameraPosition: pose.pos, initialCameraLookAt: target, renderMode: RenderMode.OnChange,
  })
  try {
    await viewer.addSplatScene(base.scene ?? base + '/scene.splat', modelOptions)
    viewer.start()
  } catch (error) {
    await viewer.dispose()
    throw error
  }
}

export async function loadCalibratedCapture(scene, space, base, renderer, camera) {
  const model = new DropInViewer(options)
  const { position, quaternion, scale } = space.transform
  scene.add(model)
  // A DropInViewer needs a render callback to initialize its camera and renderer.
  renderer.render(scene, camera)
  try {
    await model.addSplatScene(base.scene ?? base + '/scene.splat', {
      ...modelOptions, position, rotation: quaternion, scale: [scale, scale, scale],
    })
  } catch (error) {
    scene.remove(model)
    await model.dispose()
    throw error
  }

  const depthScene = new T.Scene()
  const material = new T.MeshBasicMaterial({ colorWrite: false })
  const { minX, maxX, minZ, maxZ } = space.bounds
  const ground = new T.Mesh(new T.PlaneGeometry(maxX - minX, maxZ - minZ), material)
  ground.rotation.x = -Math.PI / 2
  ground.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2)
  ground.updateMatrixWorld()
  const blockers = [...space.walls.map(item => ({ height: 2.6, ...item })), ...space.furniture.map(item => ({ height: 1, ...item }))]
  const occluders = blockers.map(({ x, z, w, d, height }) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, height, d), material)
    mesh.position.set(x, height / 2, z)
    depthScene.add(mesh)
    return mesh
  })
  depthScene.updateMatrixWorld(true)
  return {
    floors: [ground], occluders, depthScene,
    setWalkMode(walk) {
      for (const mesh of occluders) mesh.scale.y = walk ? 1 : .35
      depthScene.updateMatrixWorld(true)
    },
  }
}
