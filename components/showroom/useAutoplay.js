import { useCallback, useEffect, useRef, useState } from 'react'
import { randomLook, rooms, withLook } from './catalog.mjs'

const IDLE = 30000, PASSES = 4 // Twice there and back.
const smooth = t => t*t*(3-2*t)

// Plays the tour by scrolling the page, so rooms, titles and the camera follow as usual.
// `look` is the random design for this pass. `demo` holds the surfaces already shown from it.
export function useAutoplay({ track, progress, design, enabled, reduced }) {
  const [state, setState] = useState(null)
  const latest = useRef({})
  latest.current = { design, enabled, reduced }
  const declined = useRef(false), touched = useRef(0)
  const playing = !!state

  const stop = useCallback(() => {
    touched.current = performance.now()
    setState(null)
  }, [])
  const start = useCallback(() => setState({ look:randomLook(latest.current.design), demo:{} }), [])
  const toggle = useCallback(() => {
    declined.current = playing
    if (playing) stop()
    else start()
  }, [playing, start, stop])

  useEffect(() => {
    if (playing && !enabled) stop()
  }, [playing, enabled, stop])

  // Start by itself after 30 quiet seconds, only while the villa fills the screen.
  useEffect(() => {
    if (playing || !enabled || reduced) return
    touched.current = performance.now()
    const touch = () => { touched.current = performance.now() }
    const events = ['pointermove','pointerdown','wheel','touchstart','keydown','scroll']
    for (const name of events) window.addEventListener(name,touch,{ passive:true })
    document.addEventListener('visibilitychange',touch)
    const timer = setInterval(() => {
      if (declined.current || document.hidden || performance.now()-touched.current<IDLE) return
      if (document.activeElement?.matches('input,textarea,select') || document.querySelector('[role=dialog]')) return
      const box = track.current.getBoundingClientRect()
      if (box.top<=100 && box.bottom>=window.innerHeight-20) start()
    },1000)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange',touch)
      for (const name of events) window.removeEventListener(name,touch)
    }
  }, [playing, enabled, reduced, start, track])

  useEffect(() => {
    if (!playing) return
    const place = stopAt => {
      const top = window.scrollY+track.current.getBoundingClientRect().top-80
      const length = track.current.offsetHeight+80-window.innerHeight
      window.scrollTo({ top:top+stopAt*length, behavior:'instant' })
      return window.scrollY
    }
    const show = key => setState(s => s && s.look[room().id]?.[key]
      ? { ...s, demo:{ ...s.demo, [room().id]:{ ...s.demo[room().id], [key]:s.look[room().id][key] } } } : s)
    let raw = progress.raw ?? 0
    let at = rooms.reduce((best,r,i) => Math.abs(r.stop-raw)<Math.abs(rooms[best].stop-raw) ? i : best,0)
    let way = at === rooms.length-1 ? -1 : 1
    const room = () => rooms[at]
    let from = raw, phase = 'travel', clock = 0, last = performance.now(), pass = 1, shown = 0, expected = null, request
    const tick = now => {
      request = requestAnimationFrame(tick)
      const step = Math.min(.1,(now-last)/1000)
      last = now
      clock += step
      // A dragged scrollbar or any other outside scroll hands control back.
      if (expected !== null && Math.abs(window.scrollY-expected)>60) return stop()
      const surfaces = ['floor','wall'].filter(key => latest.current.design[room().id]?.[key])
      if (phase === 'travel') {
        const distance = Math.abs(room().stop-from)
        const length = latest.current.reduced ? .01 : Math.min(5.5,Math.max(.4,distance*36))
        const t = Math.min(1,clock/length)
        raw = from+(room().stop-from)*smooth(t)
        expected = place(raw)
        if (t === 1) { phase='dwell'; clock=0; shown=0 }
      } else if (phase === 'dwell') {
        if (shown<surfaces.length && clock>.5+shown*3.1) show(surfaces[shown++])
        if (clock > (surfaces.length ? 1.9+surfaces.length*2.7 : 3)) {
          clock = 0
          if (!rooms[at+way]) {
            if (pass++ === PASSES) { declined.current = true; return stop() }
            // Turn round and walk back, with fresh tiles over the ones already laid.
            way = -way
            setState(s => s && { ...s, look:randomLook(withLook(latest.current.design,s.look)) })
          }
          from = room().stop
          at += way
          phase = 'travel'
        }
      }
    }
    request = requestAnimationFrame(tick)
    const leave = event => {
      const own = event.target.closest?.('[data-tour]')
      if (event.key === 'Tab' || event.key === 'Shift' || (own && event.key !== 'Escape' && event.type !== 'wheel')) return
      stop()
    }
    const events = ['wheel','touchstart','pointerdown','keydown']
    for (const name of events) window.addEventListener(name,leave,{ passive:true, capture:true })
    return () => {
      cancelAnimationFrame(request)
      for (const name of events) window.removeEventListener(name,leave,{ capture:true })
    }
  }, [playing, progress, stop, track])

  return { playing, look:state?.look, demo:state?.demo, toggle }
}
