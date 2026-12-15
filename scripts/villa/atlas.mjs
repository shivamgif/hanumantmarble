// Stack two monochrome maps, avoiding chroma bleeding between day and night.
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
const dir = process.argv[2]
const sources = ['day','night'].map(mode => {
  const bytes = readFileSync(dir+'.'+mode+'.f32')
  return new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
})
const width = Math.sqrt(sources[0].length)
const pixels = new Float32Array(2*width*width)
const real = new Float32Array(pixels.length) // 1 where a surface was baked, 0 in the gaps.
sources.forEach((values,half) => {
  for (let i=0;i<values.length;i++) {
    const at = half*values.length+i
    real[at] = Number(values[i]>=0)
    pixels[at] = 255*Math.sqrt(Math.min(1,Math.max(0,values[i])/(half ? .85 : 1.35)))
  }
})
// Smooth indirect Monte Carlo noise, keeping sun patches and island boundaries sharp.
// A guided filter uses local variance to reduce the blur near large light changes.
function mean(data, radius) {
  const step = width+1
  const sums = new Float64Array(step*(2*width+1))
  for (let y=0;y<2*width;y++) {
    let row = 0
    for (let x=0;x<width;x++) {
      row += data[y*width+x]
      sums[(y+1)*step+x+1] = sums[y*step+x+1]+row
    }
  }
  return Float32Array.from(data,(_,i)=>{
    const x=i%width, y=Math.floor(i/width), half=y<width ? 0 : width
    const a=Math.max(0,x-radius), b=Math.min(width,x+radius+1)
    const c=Math.max(half,y-radius), d=Math.min(half+width,y+radius+1)
    return (sums[d*step+b]-sums[c*step+b]-sums[d*step+a]+sums[c*step+a])/((b-a)*(d-c))
  })
}
// Average real pixels only. Gaps between islands are wider than the radius, so light never
// leaks from one piece of furniture to another.
const cover = mean(real,2)
const inside = data => mean(data.map((v,i)=>v*real[i]),2).map((v,i)=>real[i] ? v/cover[i] : 0)
const local = inside(pixels)
const squared = inside(pixels.map(v=>v*v))
const weight = local.map((m,i)=>{
  const variance = Math.max(0,squared[i]-m*m)
  return variance/(variance+120)
})
const gain = inside(weight)
const offset = inside(local.map((value,i)=>value*(1-weight[i])))
for (let i=0;i<pixels.length;i++) pixels[i] = gain[i]*pixels[i]+offset[i]
// Grow each island outward so texture filtering never reads an empty gap.
for (let pass=0;pass<8;pass++) {
  const sum = mean(pixels.map((v,i)=>v*real[i]),1), near = mean(real,1)
  for (let i=0;i<pixels.length;i++) if (!real[i] && near[i]>.01) { pixels[i]=sum[i]/near[i]; real[i]=1 }
}
const image = sharp(Buffer.from(pixels.map(Math.round)),{raw:{width,height:2*width,channels:1}})
await image.webp({quality:60,effort:6}).toFile('public/showroom/light.webp')
