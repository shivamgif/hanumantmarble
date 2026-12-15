// Build repeatable vegetation and material masks.
import sharp from 'sharp'
let seed = 293
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
const destination = 'public/showroom/'
const pieces = []
function branch(x, y, angle, length, level) {
  const endX = x + length * Math.sin(angle)
  const endY = y - length * Math.cos(angle)
  pieces.push(`<path d="M${x} ${y} L${endX} ${endY}" stroke="#544332" stroke-linecap="round" stroke-width="${level**2*.43+.6}"/>`)
  if (level > 0) {
    for (const sign of [-1,0,1]) {
      if (!sign && random() < .34) continue
      branch(endX,endY,angle*.83+sign*(.33+random()*.7),length*(.55+random()*.32),level-1)
    }
  }
  if (level <= 2) {
    for (let i=0;i<58;i++) {
      const r = Math.sqrt(random()) * 42
      const a = random()*Math.PI*2
      const px = Math.round(endX + r*Math.cos(a))
      const py = Math.round(endY + r*Math.sin(a)*.66)
      const value = Math.max(.22,1.12-py/960+random()*.52)
      const rgb = [90,109,47].map(c=>Math.round(c*value))
      pieces.push(`<ellipse cx="${px}" cy="${py}" rx="${3+Math.round(random()*6)}" ry="3" fill="rgb(${rgb})" transform="rotate(${Math.round(170*random())} ${px} ${py})"/>`)
    }
  }
}
branch(506,1028,-.034,287,6)
branch(503,862,.65,198,5)
branch(501,809,-.74,181,5)
async function card(name,size) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-64 -128 1152 1152">${pieces.join('')}</svg>`
  await sharp(Buffer.from(svg)).webp({quality:size>512 ? 70 : 85,alphaQuality:size>512 ? 80 : 90}).toFile(destination+name+'.webp')
  pieces.length = 0
}
await card('canopy',1024)
for (let i=0;i<170;i++) {
  const x = 256+random()*512
  const dx = (random()-.5)*480, y = 40+random()*740
  const color = ['#5a7433','#748a42','#506432','#a3a458','#485b2b'][i%5]
  pieces.push(`<path d="M${x} 1024 Q${x} ${y+10} ${x+dx} ${y} Q${x+32} ${y+84} ${x+16} 1024Z" fill="${color}"/>`)
}
await card('tuft',256)

// Periodic, multi-scale value noise for plaster. Packed as R = timber, G = plaster, B = weave.
const size = 512, pixels = Buffer.alloc(size*size*3)
function noise(width,height=width) {
  const values = Array.from({length:width*height}, random)
  const mix = (a,b,u) => a + (b-a)*u*u*(3-2*u)
  const at = (i,j) => values[(i%width)+(j%height)*width]
  return (x,y) => {
    const u = x*width/size, v = y*height/size
    const i = Math.floor(u), j = Math.floor(v)
    return mix(mix(at(i,j),at(i+1,j),u-i),mix(at(i,j+1),at(i+1,j+1),u-i),v-j)
  }
}
const octaves = [4,8,16,32,64,128,256].map(s => noise(s))
for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
  const i = (y*size+x)*3
  pixels[i+1] = 255*octaves.reduce((sum,fn)=>sum+fn(x,y),0)/octaves.length
}
// Real timber and weave from ambientCG (CC0) replace the R and B noise. Plaster stays procedural.
const full = 1024
const plaster = await sharp(pixels,{raw:{width:size,height:size,channels:3}}).extractChannel(1).resize(full,full).raw().toBuffer()
const [timber,weave] = await Promise.all(['wood049','fabric030'].map(name =>
  sharp('scripts/villa/'+name+'.webp').extractChannel(0).raw().toBuffer()))
const packed = Buffer.alloc(full*full*3)
for (let i=0;i<full*full;i++) packed.set([timber[i],plaster[i],weave[i]],i*3)
await sharp(packed,{raw:{width:full,height:full,channels:3}}).webp({quality:70,smartSubsample:true}).toFile(destination+'surfaces.webp')
