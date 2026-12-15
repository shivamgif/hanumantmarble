import { BufferGeometry, Float32BufferAttribute } from 'three'

// Panel corner and axes: `a` runs along x (or z on side walls), `b` along z for floors and y for walls.
export function frame([[x,y,z],w,h,yaw]) {
  if (yaw === null) return { a:[x-w/2,x+w/2], b:[z-h/2,z+h/2], normal:[0,1,0], at:(a,b) => [a,y,b], flat:p => [p[0],p[2]] }
  const normal = [Math.round(Math.sin(yaw)),0,Math.round(Math.cos(yaw))], side = normal[0] !== 0
  return { a:side ? [z-w/2,z+w/2] : [x-w/2,x+w/2], b:[y-h/2,y+h/2], normal,
    at:side ? (a,b) => [x,b,a] : (a,b) => [a,b,z], flat:side ? p => [p[2],p[1]] : p => [p[0],p[1]] }
}

// Same grid as tileMaterial() in materials.js, clipped to the panel. `delay` runs from 0 to 1.
export function tiles(panel, pattern, eye, random=Math.random) {
  const { a,b,at } = frame(panel), floor = panel[3] === null
  const vertical = pattern === 'Vertical'
  const [sx,sy] = floor ? [1.2,.6] : [.6,.3]
  const [u,v] = vertical ? [b,a] : [a,b]
  const found = []
  for (let row=Math.floor(v[0]/sy); row*sy<v[1]; row++) {
    const shift = pattern === 'Staggered' ? .5*(((row%2)+2)%2) : 0
    for (let n=Math.floor(u[0]/sx+shift); (n-shift)*sx<u[1]; n++) {
      const us = [Math.max(u[0],(n-shift)*sx),Math.min(u[1],(n+1-shift)*sx)]
      const vs = [Math.max(v[0],row*sy),Math.min(v[1],(row+1)*sy)]
      if (us[1]-us[0]<.004 || vs[1]-vs[0]<.004) continue
      const [as,bs] = vertical ? [vs,us] : [us,vs]
      const centre = at((as[0]+as[1])/2,(bs[0]+bs[1])/2)
      // Floors fill from the far end towards the visitor. Walls fill from the top row down.
      const order = floor ? -Math.hypot(centre[0]-eye.x,centre[2]-eye.z)
        : -centre[1]+.12*Math.abs((as[0]+as[1])/2-(a[0]+a[1])/2)
      found.push({ a:as, b:bs, centre, order })
    }
  }
  const low = Math.min(...found.map(t => t.order)), range = Math.max(...found.map(t => t.order))-low || 1
  for (const tile of found) tile.delay = Math.min(1,(tile.order-low)/range*.93+random()*.07)
  return found
}

// Thicker than a real tile, so the edge can be seen from across the room. It sinks away on landing.
const THICK = .03

// One draw call of thin boxes. `light` maps panel coordinates to the baked light atlas.
export function layTiles(panel, choice, eye, light, blocked=[]) {
  const { at,normal } = frame(panel)
  const position=[], normals=[], uv=[], centre=[], loose=[], edge=[], index=[]
  const gap = choice.width/2000
  const lift = (p,d) => p.map((value,i) => value+normal[i]*d)
  for (const tile of tiles(panel,choice.pattern,eye)) {
    const [a0,a1] = [tile.a[0]+gap,tile.a[1]-gap], [b0,b1] = [tile.b[0]+gap,tile.b[1]-gap]
    const corners = [[a0,b0],[a1,b0],[a1,b1],[a0,b1]]
    const start = position.length/3
    const free = Number(!blocked.some(([x0,z0,x1,z1]) => tile.a[0]<x1+.2 && tile.a[1]>x0-.2 && tile.b[0]<z1+.2 && tile.b[1]>z0-.2))
    // Face, four sides and back. `edge` is 0 on the face and the clay brightness elsewhere.
    const quads = [[0,1,2,3],...[0,1,2,3].map(i => [i,(i+1)%4,(i+1)%4+4,i+4]),[4,5,6,7]]
    quads.forEach((quad,q) => {
      for (const i of quad) {
        const [a,b] = corners[i%4]
        position.push(...lift(at(a,b),i<4 ? .004 : .004-THICK))
        normals.push(...normal)
        uv.push(...light(a,b))
        centre.push(...tile.centre,tile.delay)
        loose.push(free)
        edge.push([0,.95,.75,.95,.75,.55][q])
      }
      index.push(...[0,1,2,0,2,3].map(i => start+q*4+i))
    })
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(position,3))
  geometry.setAttribute('normal',new Float32BufferAttribute(normals,3))
  geometry.setAttribute('uv',new Float32BufferAttribute(uv,2))
  geometry.setAttribute('tile',new Float32BufferAttribute(centre,4))
  geometry.setAttribute('loose',new Float32BufferAttribute(loose,1))
  geometry.setAttribute('edge',new Float32BufferAttribute(edge,1))
  // Wind every face outwards, whichever way the panel looks.
  const [p0,p1,p3] = [0,1,3].map(i => position.slice(i*3,i*3+3)), [e,f] = [p1,p3].map(p => p.map((v,i) => v-p0[i]))
  const facing = normal[0]*(e[1]*f[2]-e[2]*f[1])+normal[1]*(e[2]*f[0]-e[0]*f[2])+normal[2]*(e[0]*f[1]-e[1]*f[0])
  // Sides and back run the other way round from the face.
  for (let i=0;i<index.length;i+=3) if ((facing<0) !== (i%36>=6)) [index[i+1],index[i+2]] = [index[i+2],index[i+1]]
  geometry.setIndex(index)
  return geometry
}

// The panel is a flat rectangle, so three of its corners fix the whole light mapping.
export function lightMap(panel, points, uvs) {
  const { flat } = frame(panel), p = points.map(flat)
  let best = [0,1,2], area = 0
  for (let i=0;i<p.length;i++) for (let j=i+1;j<p.length;j++) for (let k=j+1;k<p.length;k++) {
    const size = Math.abs((p[j][0]-p[i][0])*(p[k][1]-p[i][1])-(p[k][0]-p[i][0])*(p[j][1]-p[i][1]))
    if (size>area) { area=size; best=[i,j,k] }
  }
  const [i,j,k] = best, [x0,y0] = p[i]
  const x1=p[j][0]-x0, y1=p[j][1]-y0, x2=p[k][0]-x0, y2=p[k][1]-y0, d=x1*y2-x2*y1
  return (a,b) => {
    const s = ((a-x0)*y2-x2*(b-y0))/d, t = (x1*(b-y0)-(a-x0)*y1)/d
    return [0,1].map(n => uvs[i][n]+s*(uvs[j][n]-uvs[i][n])+t*(uvs[k][n]-uvs[i][n]))
  }
}
