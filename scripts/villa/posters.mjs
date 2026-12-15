// Recapture the 36 loading stills. Build with NEXT_PUBLIC_STOREFRONT_HOSTS=127.0.0.1, start the site, then run from the repository root:
//   CHROME=/path/to/chrome node scripts/villa/posters.mjs http://127.0.0.1:3000/
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { rooms } from '../../components/showroom/catalog.mjs'

const site = process.argv[2] || 'http://127.0.0.1:3000/'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', '--remote-debugging-port=0', '--user-data-dir='+mkdtempSync(join(tmpdir(),'posters-')),
  '--hide-scrollbars', '--ignore-gpu-blocklist', 'about:blank'], { stdio:['ignore','ignore','pipe'] })
const endpoint = await new Promise(resolve => {
  let text = ''
  chrome.stderr.on('data', data => { text += data; const found = text.match(/ws:\/\/\S+/); if (found) resolve(found[0]) })
})
const pages = await (await fetch('http://127.0.0.1:'+new URL(endpoint).port+'/json')).json()
const socket = new WebSocket(pages.find(page => page.type === 'page').webSocketDebuggerUrl)
await new Promise(resolve => { socket.onopen = resolve })
let id = 0
const waiting = new Map()
socket.onmessage = event => { const message = JSON.parse(event.data); waiting.get(message.id)?.(message.result); waiting.delete(message.id) }
const send = (method, params={}) => new Promise(resolve => { waiting.set(++id,resolve); socket.send(JSON.stringify({ id, method, params })) })
const run = async expression => (await send('Runtime.evaluate',{ expression, awaitPromise:true, returnByValue:true })).result.value

for (const [shape,width,height,scale,quality] of [['',1440,900,1,74],['-tall',390,844,2,66]]) {
  for (const mode of ['day','night']) {
    await send('Emulation.setDeviceMetricsOverride',{ width, height, deviceScaleFactor:scale, mobile:width<700 })
    await send('Emulation.setEmulatedMedia',{ features:[{ name:'prefers-color-scheme', value:mode === 'day' ? 'light' : 'dark' }] })
    await send('Page.navigate',{ url:site })
    for (let i=0; i<300 && !await run(`!!document.querySelector('#showroom canvas') && !document.querySelector('[class*=poster]')`); i++) await sleep(100)
    await run(`document.head.insertAdjacentHTML('beforeend','<style>#showroom section>:not([class*=scene]),#showroom section::after{display:none!important}</style>')`)
    for (const room of rooms) {
      await run(`(()=>{const t=document.querySelector('#showroom');scrollTo({top:scrollY+t.getBoundingClientRect().top-80+${room.stop}*(t.offsetHeight+80-innerHeight),behavior:'instant'})})()`)
      await sleep(1500) // Full-resolution faces and the sharp still frame.
      const { data } = await send('Page.captureScreenshot',{ format:'png', clip:{ x:0, y:await run('scrollY')+80, width, height:height-80, scale:1 } })
      await sharp(Buffer.from(data,'base64')).webp({ quality }).toFile('public/showroom/'+room.id+'-'+mode+shape+'.webp')
    }
  }
}
chrome.kill()
process.exit(0)
