import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { PerspectiveCamera, Vector3 } from 'three'
import { defaults, options, patterns, catalogue, product, rooms, specification } from '../components/showroom/catalog.mjs'
import { nearestRoom, pose } from '../components/showroom/path.mjs'
import { markers, panels } from '../components/showroom/surfaces.mjs'

test('all preview tiles are local Kajaria samples with source catalogue pages', () => {
  const samples = [...options.floor, ...options.wall]
  assert.equal(new Set(samples.map(t => t.id)).size, 18)
  for (const tile of samples) {
    assert.match(tile.brand, /^Kajaria /)
    assert.ok(existsSync('public' + tile.image))
  }
  for (const item of Object.values(options).flat()) {
    assert.ok(existsSync('public' + catalogue(item)))
  }
})

test('all stops have stills and all interactive surfaces have a selectable default', () => {
  for (const room of rooms) {
    assert.equal(nearestRoom(room.stop), room)
    for (const mode of ['day', 'night']) {
      for (const shape of ['', '-tall']) assert.ok(existsSync('public/showroom/' + room.id + '-' + mode + shape + '.webp'))
    }
    for (const [key, choice] of Object.entries(defaults[room.id] || {})) {
      const selected = product(key, choice)
      assert.ok(selected)
      if (selected.type === 'fixture') {
        assert.equal(room.id, 'bath')
        assert.equal(selected.brand, 'CERA Senator')
      } else {
        assert.ok(panels[room.id][key])
        assert.ok(markers[room.id][key])
        assert.ok(patterns.includes(choice.pattern))
      }
    }
  }
})

test('camera path is continuous and reversible, turns into both wings and climbs the stairs', () => {
  const camera = new PerspectiveCamera()
  const samples = []
  for (let i=0; i<=1000; i++) {
    pose(camera, i/1000)
    if (i) {
      assert.ok(camera.position.distanceTo(samples[i-1].p) < .6)
      assert.ok(camera.quaternion.angleTo(samples[i-1].q) < .19)
    }
    samples.push({ p: camera.position.clone(), q: camera.quaternion.clone() })
  }
  assert.ok(samples[288].p.x < -3)
  assert.ok(samples[412].p.x > 3)
  assert.ok(samples[662].p.y - samples[510].p.y > 3)
  assert.ok(new Vector3(0,0,-1).applyQuaternion(samples[662].q).z > .85)
  for (let i=1000; i>=0; i--) {
    pose(camera,i/1000)
    assert.ok(camera.position.equals(samples[i].p))
    assert.ok(camera.quaternion.equals(samples[i].q))
  }
})

test('room quote keeps selected grout, layout, sizes and CERA codes and excludes other rooms', () => {
  const bath = structuredClone(defaults.bath)
  bath.floor = { ...bath.floor, joint:'Graphite', width:4, pattern:'Staggered' }
  bath.mixer.id = 'G1020101RG'
  const text = specification({ bath })
  assert.match(text,/600 × 1200 mm · Staggered, Graphite, 4 mm grout/)
  assert.match(text,/G1020101RG/)
  assert.doesNotMatch(text,/Kitchen/)
  assert.match(specification(defaults,'hi'),/रसोई/)
})

test('every editor has a fixed detail view within its room', async () => {
  const { detailPose } = await import('../components/showroom/path.mjs')
  const camera = new PerspectiveCamera()
  for (const [room, surfaces] of Object.entries(defaults)) {
    for (const key of Object.keys(surfaces)) {
      assert.ok(detailPose(camera, room, key))
      assert.ok(Number.isFinite(camera.position.length()))
      assert.equal(camera.quaternion.length().toFixed(3), '1.000')
    }
  }
})

test('villa stays within the initial asset and model budgets', async () => {
  const { readFileSync, statSync } = await import('node:fs')
  const dir = 'public/showroom/'
  const packed = readFileSync(dir+'villa.glb.bin')
  const model = (await import('node:zlib')).gunzipSync(packed)
  const gltf = JSON.parse(model.subarray(20,20+model.readUInt32LE(12)))
  const meshes = gltf.meshes.flatMap(mesh => mesh.primitives)
  const triangles = meshes.reduce((n,mesh)=>n+gltf.accessors[mesh.indices].count/3,0)
  assert.ok(model.length<=1_600_000)
  assert.ok(triangles<=100_000) // Reserve 40k for runtime landscape, effects and fixtures.
  const assets = ['light.webp','lake.webp','canopy.webp','tuft.webp','surfaces.webp']
  const bytes = [...options.floor,...options.wall].reduce((n,tile)=>n+statSync('public'+tile.image).size,packed.length)
  assert.ok(assets.reduce((n,file)=>n+statSync(dir+file).size,bytes)<=1_100_000)
  // Full tile faces load one room at a time.
  for (const tile of [...options.floor, ...options.wall]) assert.ok(statSync('public'+tile.face).size<=200_000)
  for (const [room, surfaces] of Object.entries(panels)) {
    for (const key of Object.keys(surfaces)) {
      const receiver = meshes.find(mesh=>gltf.materials[mesh.material].name===room+'-'+key)
      assert.ok(receiver && receiver.attributes.TEXCOORD_0 !== undefined)
    }
  }
})
