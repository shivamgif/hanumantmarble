import { useEffect, useMemo } from 'react'
import { useLoader } from '@react-three/fiber'
import * as THREE from 'three'
import { skyMaterial, water } from './materials'

function ground(x,z) {
  const d = Math.hypot(Math.max(0,Math.abs(x)-10.55), Math.max(0,-z-13,z-16))
  const folds = Math.sin(x*.37+z*.22) + Math.sin(z*.39-x*.14)*.82 + Math.sin(x*.96+z*.73)*.21
  return -.122 - d*.32 + Math.min(1,d*.18)*folds*.83
}

function sculpt(uniforms) {
  const land = new THREE.PlaneGeometry(84,84,104,104)
  land.rotateX(-Math.PI/2)
  const position = land.attributes.position
  for (let i=0;i<position.count;i++) {
    position.setY(i,ground(position.getX(i),position.getZ(i)))
  }
  land.computeVertexNormals()
  const earth = new THREE.MeshStandardMaterial({roughness:.95})
  earth.onBeforeCompile = shader => {
    shader.uniforms.grain = uniforms.grain
    shader.vertexShader = 'varying vec3 soil;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nsoil = position;')
    shader.fragmentShader = 'varying vec3 soil; uniform sampler2D grain;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      float clumps = texture2D(grain,soil.xz*.079).g;
      float speckle = texture2D(grain,soil.xz*.66).g;
      float shore = smoothstep(-4.25,-3.45,soil.y+clumps*.4);
      float damp = smoothstep(-4.62,-4.34,soil.y);
      vec3 grass = mix(vec3(.028,.058,.015),vec3(.22,.235,.064),smoothstep(.28,.82,clumps));
      diffuseColor.rgb = mix(vec3(.32,.258,.157),grass,shore)*(.28+1.35*speckle)*(.5+.5*damp);
    `)
  }
  const mesh = new THREE.Mesh(land,earth)
  mesh.renderOrder = 1
  mesh.receiveShadow = true
  return mesh
}

function planting(uniforms,canopy,tuft) {
  let seed = 492
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const matrix = new THREE.Object3D()
  const trees = [], grasses = [], rocks = []
  function cluster(list,x,z,width,height,copies) {
    const pitch = random()*Math.PI
    for (let i=0;i<copies;i++) {
      matrix.position.set(x,ground(x,z)+height*.476,z)
      matrix.rotation.set(0,pitch+i*Math.PI/copies,0)
      matrix.scale.set(width*(.8+random()*.27),height*(.94+random()*.1),1)
      matrix.updateMatrix()
      list.push(matrix.matrix.clone())
    }
  }
  for (const sign of [-1,1]) {
    for (let i=0;i<12;i++) {
      const z = -14+i*2.59+random()
      const x = sign*(13.4+random()*6)
      const h = 3.6+random()*4.3
      if (z<11 || sign>0) cluster(trees,x,z,h*.92,h,3)
    }
    for (let i=0;i<196;i++) {
      const z = -19+random()*40
      const x = sign*(10.64+random()**2*6)
      cluster(grasses,x,z,.72+random()*1.32,.29+random()*.97,2)
    }
    for (let i=0;i<122;i++) {
      const x = sign*(random()*11)
      cluster(grasses,x,-13.15-random()**2*5,.7+random(),.32+random(),2)
    }
    for (let i=0;i<9;i++) {
      cluster(trees,sign*(2+i*.89),-9.6-random()*1.82,2.46,2.55+random()*.46,2)
    }
    for (let i=0;i<17;i++) {
      cluster(trees,sign*(.8+random()*13),-13.74-random()*4,1.43+random()*2,1.18+random()*1.6,2)
    }
  }
  for (let i=0;i<136;i++) {
    const a = random()*Math.PI*2
    let d = 12
    while (ground(Math.cos(a)*d,Math.sin(a)*d)>-4.27 && d<40) d+=.32
    const x = Math.cos(a)*d, z = Math.sin(a)*d
    matrix.position.set(x,ground(x,z),z)
    matrix.rotation.set(.25*random(),a,.27*random())
    matrix.scale.set(.36+random(),.23+random()*.61,.37+random())
    matrix.updateMatrix()
    rocks.push(matrix.matrix.clone())
  }
  function instances(list,geometry,material) {
    const batch = new THREE.InstancedMesh(geometry,material,list.length)
    list.forEach((m,i)=>{
      batch.setMatrixAt(i,m)
      batch.setColorAt(i,new THREE.Color().setHSL(.16+random()*.055,.11+random()*.19,.62+random()*.34))
    })
    batch.renderOrder = 2
    batch.castShadow = true
    batch.receiveShadow = true
    return batch
  }
  function foliage(list,map) {
    map.colorSpace = THREE.SRGBColorSpace
    const material = new THREE.MeshLambertMaterial({map,side:THREE.DoubleSide,alphaTest:.45})
    material.onBeforeCompile = shader => {
      shader.uniforms.night = uniforms.night
      shader.uniforms.clockTime = uniforms.clockTime
      shader.vertexShader = 'uniform float clockTime;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        transformed.x += uv.y*uv.y*.009*sin(clockTime*1.4+instanceMatrix[3].x*.7);
      `)
      shader.fragmentShader = 'uniform float night;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb,vec3(.3,.59,.11))),diffuseColor.rgb,.74);
        outgoingLight = mix(vec3(dot(outgoingLight,vec3(.3,.59,.11))),outgoingLight,.74);
        outgoingLight += diffuseColor.rgb * (.11 + .17*vMapUv.y) * (1.-.94*night);
        outgoingLight *= (1.-.7*night);
        #include <opaque_fragment>
      `)
    }
    return instances(list,new THREE.PlaneGeometry(),material)
  }
  return [
    foliage(trees,canopy),foliage(grasses,tuft),
    instances(rocks,new THREE.IcosahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:'#988677'})),
  ]
}

export function Garden({ uniforms }) {
  const [canopy,tuft] = useLoader(THREE.TextureLoader,['/showroom/canopy.webp','/showroom/tuft.webp'])
  const scenery = useMemo(() => {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(140,32,16),skyMaterial(uniforms))
    sky.frustumCulled = false
    sky.renderOrder = 4
    const lake = new THREE.Mesh(new THREE.CircleGeometry(119,64),water(uniforms,true))
    lake.renderOrder = 3
    lake.rotation.x = -Math.PI/2
    lake.position.y = -4.52
    return [sky,lake,sculpt(uniforms),...planting(uniforms,canopy,tuft)]
  },[uniforms,canopy,tuft])
  useEffect(()=>()=>scenery.forEach(mesh=>{
    mesh.geometry.dispose()
    mesh.material.dispose()
    if (mesh.isInstancedMesh) mesh.dispose()
  }),[scenery])
  return scenery.map(mesh=><primitive key={mesh.uuid} object={mesh}/>)
}
