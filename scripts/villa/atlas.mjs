// Stack two monochrome maps, avoiding chroma bleeding between day and night.
import { readFileSync } from 'node:fs'
import sharp from 'sharp'
const dir = process.argv[2]
const sources = ['day','night'].map(mode => {
  const bytes = readFileSync(dir+'.'+mode+'.f32')
  return new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
})
const width = Math.sqrt(sources[0].length)
const pixels = Buffer.alloc(2*width*width)
sources.forEach((values,half) => {
  for (let i=0;i<values.length;i++)
    pixels[half*values.length+i] = Math.round(255*Math.sqrt(Math.min(1,values[i]/(half ? .85 : 1.35))))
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
const local = mean(pixels,3)
const squared = mean(Float32Array.from(pixels,v=>v*v),3)
const weight = local.map((m,i)=>{
  const variance = Math.max(0,squared[i]-m*m)
  return variance/(variance+520)
})
const gain = mean(weight,3)
const offset = mean(local.map((value,i)=>value*(1-weight[i])),3)
for (let i=0;i<pixels.length;i++) pixels[i] = Math.round(gain[i]*pixels[i]+offset[i])
const image = sharp(pixels,{raw:{width,height:2*width,channels:1}}).blur(.89)
await image.clone().webp({quality:88}).toFile('public/showroom/light.webp')
await image.png().toFile(dir+'.png')
