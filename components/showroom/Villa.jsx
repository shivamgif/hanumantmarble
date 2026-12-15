'use client'

import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { mirror } from './mirror'
import { floors, walls, options, grout, product, rooms } from './catalog.mjs'
import { markers, panels } from './surfaces.mjs'
import { finishModel, glass, tileMaterial } from './materials'
import { facadeProbe, lampGlow } from './lighting'
import { Garden } from './Garden'
import { pose, detailPose } from './path.mjs'

const swatches = [...floors, ...walls]
const maps = [...swatches.map(item => item.image), '/showroom/surfaces.webp', '/showroom/lake.webp']
const parser = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
class PackedModel extends THREE.Loader {
  load(url, done, progress, fail) {
    fetch(url).then(r => {
      if (!r.ok) throw new Error('Villa model '+r.status)
      return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    }).then(bytes => parser.parseAsync(bytes,'')).then(done,fail)
  }
}

function Panel({ mesh, finish, textures, faces, outdoor, surface, uniforms, onPick }) {
  const face = faces.get(finish.id)
  const material = useMemo(() => tileMaterial(face || textures[finish.id],
    { ...finish, color:grout[finish.joint], hires:!!face, outdoor }, surface === 'wall', uniforms), [finish, face, textures, outdoor, surface, uniforms])
  useEffect(() => () => material.dispose(), [material])
  return <mesh matrix={mesh.matrixWorld} matrixAutoUpdate={false} userData={{floor:surface==='floor'}}
    geometry={mesh.geometry} material={material} onClick={onPick} />
}

// Full-resolution faces load for the current and next room only, after the first frame.
function useFaces(design, room, started, invalidate) {
  const cache = useRef(new Map()).current
  const [,loaded] = useState(0)
  useEffect(() => {
    if (!started) return
    const at = rooms.findIndex(r => r.id===room.id)
    for (const entry of [room,rooms[at+1]]) for (const key of ['floor','wall']) {
      const id = design[entry?.id]?.[key]?.id
      const face = id && product(key,{id}).face
      if (!face || cache.has(id)) continue
      cache.set(id,null)
      // Decode off the main thread, so scrolling does not hitch.
      new THREE.ImageBitmapLoader().setOptions({ imageOrientation:'flipY' }).loadAsync(face).then(bitmap => {
        const map = new THREE.Texture(bitmap)
        map.flipY = false
        map.colorSpace = THREE.SRGBColorSpace
        map.wrapS = map.wrapT = key === 'floor' ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping
        map.anisotropy = 8
        map.needsUpdate = true
        cache.set(id,map)
        loaded(n => n+1)
        invalidate()
      }).catch(() => cache.delete(id))
    }
  }, [design, room, started, cache, invalidate])
  useEffect(() => () => { for (const map of cache.values()) map?.dispose(); cache.clear() }, [cache])
  return cache
}

function Fixtures({ bath, pick }) {
  const model = options.basin.findIndex(x => x.id === bath.basin.id)
  const color = options.mixer.find(x => x.id === bath.mixer.id).color
  const bowl = useMemo(() => {
    const profiles = [[.45,.14,.45],[.455,.135,.455],[.47,.15,.345]]
    const [w,h,d] = profiles[model]
    // Superellipse rings form the glazed inner and outer faces of each basin.
    const points = [], indexes = []
    const exp = model === 0 ? 1 : .46
    const shape = x => Math.sign(x)*Math.pow(Math.abs(x),exp)
    const rings = [[.06,0],[.71,0],[.87,.17],[1,.92],[.99,1],[.939,1],[.92,.74],[.78,.32],[.14,.14],[.06,.14]]
    rings.forEach(([r,y],j) => {
      for (let i=0;i<48;i++) {
        const a = i*Math.PI/24
        points.push(shape(Math.cos(a))*w*.5*r,h*y,shape(Math.sin(a))*d*.5*r)
        const k=j*48+i, n=j*48+(i+1)%48
        if (j) indexes.push(k-48,k,n,n,n-48,k-48)
      }
    })
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points,3))
    geometry.setIndex(indexes)
    geometry.computeVertexNormals()
    return geometry
  }, [model])
  return (
    <group position={[5.13,4.365,4]}>
      <mesh position={[0,-.003,0]} rotation={[-Math.PI/2,0,0]}>
        <circleGeometry args={[.177,32]} />
        <meshBasicMaterial color="#4f3b31" transparent opacity={.46} />
      </mesh>
      <mesh position={[0,.022,0]}>
        <cylinderGeometry args={[.028,.028,.009,24]} />
        <meshStandardMaterial color={color} roughness={.19} metalness={.7} />
      </mesh>
      <mesh geometry={bowl} castShadow onClick={() => pick('basin')}>
        <meshStandardMaterial color="#fffcf6" roughness={.15} side={THREE.DoubleSide} />
      </mesh>
      <group position={[.04,0,.32]} onClick={() => pick('mixer')}>
        {[[0,.167,0,.046,.33,0],[0,.305,-.088,.038,.21,Math.PI/2],[.024,.36,0,.023,.095,1.4]].map(([x,y,z,d,h,r],i) => (
          <mesh key={i} position={[x,y,z]} rotation={[r,0,0]}>
            <cylinderGeometry args={[d/2,d/2,h,24]} />
            <meshStandardMaterial color={color} metalness={.86} roughness={.17} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

function useIrradiance(gl, failed) {
  const [atlas,setAtlas] = useState(null)
  useEffect(() => {
    let dead = false, texture
    useLoader.preload(PackedModel, '/showroom/villa.glb.bin')
    useLoader.preload(THREE.TextureLoader, maps)
    useLoader.preload(THREE.TextureLoader, ['/showroom/canopy.webp','/showroom/tuft.webp'])
    new THREE.TextureLoader().loadAsync('/showroom/light.webp').then(map => {
      if (dead) return map.dispose()
      texture = map
      texture.format = THREE.RedFormat
      texture.colorSpace = THREE.NoColorSpace
      texture.flipY = false
      setAtlas(texture)
    }).catch(() => { if (!dead) failed() })
    return () => { dead = true; texture?.dispose() }
  }, [gl,failed])
  return atlas
}

function Resources(props) {
  const gl = useThree(state => state.gl)
  const irradiance = useIrradiance(gl, props.failed)
  return irradiance && <House {...props} irradiance={irradiance} />
}

function House({ irradiance, design, dark, reduced, progress, room, focus, pins, edit, ready }) {
  const { camera, gl, scene, invalidate, size, setFrameloop } = useThree()
  const gltf = useLoader(PackedModel, '/showroom/villa.glb.bin')
  const images = useLoader(THREE.TextureLoader, maps)
  const textures = useMemo(() => Object.fromEntries(swatches.map((item, i) => {
    const map = images[i]
    map.colorSpace = THREE.SRGBColorSpace
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = Math.min(8,gl.capabilities.getMaxAnisotropy())
    return [item.id,map]
  })), [images, gl])
  const night = useRef({ value: Number(dark) }).current
  const probe = useMemo(facadeProbe, [])
  const floorMirror = useMemo(mirror, [])
  const bloom = useMemo(() => lampGlow(night), [night])
  const uniforms = useMemo(() => {
    const grain = images[swatches.length]
    const lake = images[swatches.length+1]
    grain.wrapS = grain.wrapT = THREE.RepeatWrapping
    lake.colorSpace = THREE.SRGBColorSpace
    return { night, mirrorMap:{value:floorMirror.target.texture}, mirrorOn:floorMirror.on, mirrorRes:floorMirror.res, facade:{value:probe.texture}, lake:{ value:lake }, grain:{ value:grain }, irradianceMap:{ value:irradiance }, clockTime:{value:0} }
  },[images,irradiance,night,probe,floorMirror])
  const { model, receivers, doorGlass } = useMemo(() => {
    const model = gltf.scene.clone()
    const receivers = finishModel(model, uniforms)
    return { model, receivers, doorGlass:glass(uniforms) }
  }, [gltf,uniforms])
  const hemi = useRef(), sun = useRef(), lamp = useRef(), doors = useRef()
  const budget = useRef({ last:0, time:0, slow:0, sharp:false, moving:1.25 })
  const day = useMemo(() => new THREE.Color('#ffebcc'), [])
  const moon = useMemo(() => new THREE.Color('#a4c6ff'), [])
  const point = useMemo(() => new THREE.Vector3(), [])
  const lit = useMemo(() => {
    const fixtures = []
    model.traverse(mesh => { if (mesh.material?.name === 'glow') fixtures.push(mesh) })
    return fixtures
  }, [model])
  useEffect(() => { invalidate() }, [invalidate, dark, design, room, reduced, focus])
  useLayoutEffect(() => {
    const performanceBudget = budget.current
    const generator = new THREE.PMREMGenerator(gl)
    const studio = new RoomEnvironment()
    const reflection = generator.fromScene(studio, .04)
    scene.environment = reflection.texture
    scene.fog = new THREE.FogExp2('#ffe4c7',.007)
    studio.dispose()
    generator.dispose()
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
    progress.invalidate = invalidate
    // Link every program, including the mirror variants, off the main thread before the first frame.
    let dead = false
    gl.debug.checkShaderErrors = false
    const jobs = [gl.compileAsync(scene,camera)]
    const previous = gl.getRenderTarget()
    gl.setRenderTarget(floorMirror.target)
    jobs.push(gl.compileAsync(scene,camera))
    gl.setRenderTarget(previous)
    Promise.all(jobs).then(() => {
      if (dead) return
      setFrameloop('demand')
      invalidate()
    })
    return () => {
      dead = true
      floorMirror.dispose()
      scene.environment = null
      scene.fog = null
      doorGlass.dispose()
      probe.dispose()
      bloom.geometry.dispose()
      bloom.material.dispose()
      clearTimeout(performanceBudget.time)
      reflection.dispose()
      progress.invalidate = null
      model.traverse(mesh => { if (mesh.isMesh) mesh.material.dispose() })
    }
  }, [gl, scene, camera, setFrameloop, floorMirror, progress, invalidate, model, doorGlass, probe, bloom])

  useEffect(() => {
    // Preserve vertical framing on tall phones and reduce edge stretch on ultrawide screens.
    camera.fov = THREE.MathUtils.clamp(57 + Math.max(0,1.25-size.width/size.height)*26 - Math.max(0,size.width/size.height-1.85)*12, 48, 76)
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, size, invalidate])

  const [started,setStarted] = useState(false)
  const faces = useFaces(design, room, started, invalidate)
  const first = useRef(true)
  useFrame((state, delta) => {
    const t = progress.value
    const target = Number(dark)
    const step = Math.min(.25, delta)/1.25
    night.value = reduced ? target : THREE.MathUtils.clamp(target, night.value-step, night.value+step)
    const n = night.value
    if (n !== target) invalidate()
    if (!detailPose(camera, room.id, focus)) pose(camera, t)
    camera.updateMatrixWorld()
    // The door opens before crossing the sill and closes behind the visitor.
    const open = THREE.MathUtils.smoothstep(t,.055,.114) * (1 - THREE.MathUtils.smoothstep(t,.17,.235))
    doors.current.children.forEach((door, i) => { door.position.x = (i ? 1 : -1)*(.7+open*1.43) })
    hemi.current.intensity = 1.24 - 1.02*n
    sun.current.intensity = 2.82-2.56*n
    sun.current.color.copy(day).lerp(moon,n)
    lamp.current.intensity = 1+6*n
    scene.environmentIntensity = .41-.24*n
    scene.fog.color.setRGB(.82-.81*n,.75-.73*n,.63-.59*n)
    for (const mesh of lit) mesh.material.emissiveIntensity = .65+n*4.4
    // Advance water and leaves only while a frame is already needed.
    if (!reduced) uniforms.clockTime.value += Math.min(delta,.064)
    const perf = budget.current
    if (perf.last !== t && !reduced) {
      invalidate()
      perf.last = t
      if (perf.sharp) { perf.sharp = false; perf.slow = 0; state.setDpr(perf.moving) }
      else perf.slow = delta>.024 ? perf.slow+1 : 0
      // Weak GPUs lose the mirror first, then resolution. Neither comes back this visit.
      if (perf.slow>=6) {
        perf.slow = 0
        if (floorMirror.on.value) floorMirror.on.value = 0
        else if (perf.moving>1) { perf.moving = 1; state.setDpr(1) }
      }
    }
    if (!perf.sharp) {
      clearTimeout(perf.time)
      perf.time = setTimeout(() => {
        perf.sharp = true
        state.setDpr(Math.min(2,window.devicePixelRatio))
        invalidate()
      },160)
    }
    for (const [key, button] of Object.entries(pins.current)) {
      const location = markers[room.id]?.[key]
      if (!location || !button) continue
      point.set(...location).project(camera)
      button.hidden = Math.abs(t-room.stop)>.052 || Math.abs(point.x)>.91 || point.y>.87 || point.y<-.68 || Math.abs(point.z)>1
      if (!button.hidden) {
        const x = (point.x + 1)*size.width*.5, y = (1-point.y)*size.height*.5
        button.style.transform = 'translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%)'
      }
    }
    floorMirror.update(gl,scene,camera)
    if (t < .12 && !focus) probe.update(gl,scene,n,design)
    if (first.current) { first.current = false; ready(); setStarted(true) }
  })

  return <>
    <primitive object={model} />
    <Garden uniforms={uniforms} />
    <primitive object={bloom} />
    <hemisphereLight ref={hemi} color="#fff5ee" groundColor="#dbc1a1" />
    <directionalLight ref={sun} position={[15,6,10]} castShadow
      shadow-mapSize={[2048,2048]} shadow-bias={-.00024} shadow-normalBias={.024}
      shadow-camera-left={-19} shadow-camera-right={19} shadow-camera-top={17} shadow-camera-bottom={-17} />
    <pointLight ref={lamp} position={[5.15,5.81,3.59]} color="#ffcd91" distance={3} />
    {Object.entries(panels).flatMap(([id, entries]) =>
      Object.keys(entries).map(key => (
        <Panel key={id+key} finish={design[id][key]} mesh={receivers[id+'-'+key]} uniforms={uniforms}
          surface={key} textures={textures} faces={faces} outdoor={id==='approach' || id==='terrace'}
          onPick={id === room.id ? event => { event.stopPropagation(); edit(key) } : undefined} />
      )))}
    <Fixtures bath={design.bath} pick={key => { if (room.id === 'bath') edit(key) }} />
    <group position={[0,1.66,5.04]} ref={doors}>
      {[-1,1].map(sign => <group key={sign}>
        <mesh material={doorGlass}>
          <boxGeometry args={[1.41,3.32,.04]} />
        </mesh>
        {[-.69,.69].map(x => <mesh key={x} position={[x,0,0]}>
          <boxGeometry args={[.043,3.34,.082]} /><meshStandardMaterial color="#252523" />
        </mesh>)}
        <mesh position={[-sign*.54,-.37,.074]}>
          <cylinderGeometry args={[.021,.021,.92,12]} /><meshStandardMaterial color="#c58e52" metalness={.65} />
        </mesh>
      </group>)}
    </group>
  </>
}

export default function Villa(props) {
  return <Canvas frameloop="never" dpr={1.25} shadows="percentage"
    gl={{ antialias:true, powerPreference:'high-performance', toneMapping:THREE.NeutralToneMapping, toneMappingExposure:1.12 }}
    camera={{ near:.04, far:180, fov:57 }}
    onCreated={({ gl, scene }) => {
      scene.background = new THREE.Color('#192230')
      gl.domElement.addEventListener('webglcontextlost', props.failed, { once:true })
    }}>
    <Suspense fallback={null}><Resources {...props} /></Suspense>
  </Canvas>
}
