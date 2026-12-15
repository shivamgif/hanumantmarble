import * as THREE from 'three'

// Reuse one orthographic elevation for both entrance pools. Never render a
// mirror camera per frame. Only refresh after the finishes or theme settle.
export function facadeProbe() {
  const camera = new THREE.OrthographicCamera(-11,11,7.4,0,.02,16.4)
  camera.position.set(0,0,5.58)
  const target = new THREE.WebGLRenderTarget(384,128)
  let theme, finishes
  return {
    texture: target.texture,
    dispose: () => target.dispose(),
    update(gl,scene,night,design) {
      if ((night !== 0 && night !== 1) || (theme === night && finishes === design)) return
      const previous = gl.getRenderTarget()
      const hidden = []
      scene.traverse(mesh => {
        if (mesh.visible && (mesh.material?.name==='water' || mesh.material?.name==='lake')) {
          mesh.visible = false
          hidden.push(mesh)
        }
      })
      try {
        gl.setRenderTarget(target)
        gl.render(scene,camera)
        theme = night
        finishes = design
      } finally {
        gl.setRenderTarget(previous)
        for (const mesh of hidden) mesh.visible = true
      }
    },
  }
}

// Depth-tested haloes for the luminous parts only. Alpha is zero at the rim.
// A single batch keeps this effect independent of viewport resolution.
export function lampGlow(night) {
  const sources = []
  const light = (x,y,z,size) => sources.push(x,y,z,size)
  for (let i=0;i<13;i++) light(.84*Math.sin(i*2.4),4.05+i*.17,2.89+.79*Math.cos(i*2.4),1.48)
  for (let i=0;i<3;i++) {
    light(-7.8+i*.32,2.11+i*.33,-3.64,1.25)
    light(4.86+i*1.14,2.09,-.82,1.68)
  }
  for (let i=0;i<2;i++) light(3.94+i*.24,5.42+i*.38,4.09,1.2)
  for (const s of [-1,1]) {
    light(-6+2.13*s,4.96,3.72,1.72)
    for (let i=0;i<8;i++) light(1.84*s,.29,6+i*2.3,.88)
  }
  const quad = new THREE.PlaneGeometry(1,1)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.attributes = quad.attributes
  geometry.setAttribute('bulb',new THREE.InstancedBufferAttribute(new Float32Array(sources),4))
  geometry.instanceCount = sources.length/4
  const material = new THREE.ShaderMaterial({
    uniforms:{night}, transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    vertexShader:`
      attribute vec4 bulb;
      varying vec2 coord;
      void main(){
        coord=position.xy*2.;
        vec4 eye=viewMatrix*vec4(bulb.xyz,1.);
        eye.xy+=position.xy*bulb.w;
        eye.z+=bulb.w*.119;
        gl_Position=projectionMatrix*eye;
      }
    `,
    fragmentShader:`
      varying vec2 coord;
      uniform float night;
      void main(){
        float halo=pow(max(0.,1.-length(coord)),3.);
        gl_FragColor=vec4(1.,.62,.24,halo*(.17+night*.55));
      }
    `,
  })
  const mesh = new THREE.Mesh(geometry,material)
  mesh.frustumCulled = false
  mesh.renderOrder = 4
  return mesh
}
