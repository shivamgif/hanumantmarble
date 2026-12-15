import * as THREE from 'three'

// One half-resolution mirror pass for whichever storey the camera is on.
// Floor panels sample it at their own screen position. Villa.jsx skips it on weak GPUs while the camera moves.
export function mirror() {
  const target = new THREE.WebGLRenderTarget(16,16,{ generateMipmaps:true, minFilter:THREE.LinearMipmapLinearFilter, type:THREE.HalfFloatType })
  const eye = new THREE.PerspectiveCamera()
  const on = { value:1 }, res = { value:new THREE.Vector2() }
  const size = new THREE.Vector2(), plane = new THREE.Plane()
  const clip = new THREE.Vector4(), q = new THREE.Vector4()
  return {
    target, on, res,
    dispose: () => target.dispose(),
    update(gl,scene,camera) {
      if (!on.value) return
      const y = camera.position.y > 3.62 ? 3.61 : .012
      gl.getDrawingBufferSize(size)
      res.value.set(1/size.x,1/size.y)
      const w = Math.min(960,size.x>>1), h = Math.round(w*size.y/size.x)
      if (target.width !== w || target.height !== h) target.setSize(w,h)
      // Reflect the camera pose about y: position mirrored, pitch and roll negated.
      eye.position.copy(camera.position); eye.position.y = 2*y-camera.position.y
      const { x,y:qy,z,w:qw } = camera.quaternion
      eye.quaternion.set(-x,qy,-z,qw)
      eye.projectionMatrix.copy(camera.projectionMatrix)
      eye.updateMatrixWorld()
      // Oblique near plane so nothing below the floor is drawn.
      plane.set(new THREE.Vector3(0,1,0),-y-.004).applyMatrix4(eye.matrixWorldInverse)
      const p = eye.projectionMatrix.elements
      clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant)
      q.set((Math.sign(clip.x)+p[8])/p[0],(Math.sign(clip.y)+p[9])/p[5],-1,(1+p[10])/p[14])
      clip.multiplyScalar(2/clip.dot(q))
      p[2]=clip.x; p[6]=clip.y; p[10]=clip.z+1; p[14]=clip.w
      eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()
      const hidden = []
      scene.traverse(o => { if (o.visible && o.userData.floor) { o.visible=false; hidden.push(o) } })
      const previous = gl.getRenderTarget()
      gl.setRenderTarget(target); gl.render(scene,eye); gl.setRenderTarget(previous)
      for (const o of hidden) o.visible = true
    },
  }
}
