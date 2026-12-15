// Validate the actual triangles, including the stair climb and door clearances.
import fs from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { PerspectiveCamera, Raycaster } from 'three'
import { pose } from '../../components/showroom/path.mjs'

const data = gunzipSync(fs.readFileSync(process.argv[2] || 'public/showroom/villa.glb.bin'))
const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(
  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '')
scene.updateMatrixWorld()
const camera = new PerspectiveCamera()
const ray = new Raycaster()
pose(camera,0)
for(let i=1;i<=1000;i++){
  const start=camera.position.clone()
  pose(camera,i/1000)
  const direction=camera.position.clone().sub(start)
  if(direction.length() < .00001) continue
  ray.far=direction.length()+.13
  ray.set(start,direction.normalize())
  const hit=ray.intersectObject(scene)[0]
  if(hit) throw new Error('Camera hit '+hit.object.material.name+' at '+i/10+'%, '+hit.point.toArray())
}
console.log('Walkthrough clear across 1,000 samples.')
