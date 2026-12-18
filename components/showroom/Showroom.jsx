'use client'

import dynamic from 'next/dynamic'
import Image from 'next/image'
import Link from 'next/link'
import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTheme } from 'next-themes'
import { ArrowUpRight, Check, ChevronDown, Heart, MessageCircle, Play, Plus, RotateCcw, ShoppingBag, SlidersHorizontal, Square, Trash2 } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useLanguage } from '@/contexts/LanguageContext'
import { catalogue, defaults, floors, grout, labels, options, patterns, product, rooms, specification, walls, withLook } from './catalog.mjs'
import { markers } from './surfaces.mjs'
import { useVilla } from './store'
import { useAutoplay } from './useAutoplay'
import styles from './showroom.module.css'

const Villa = dynamic(() => import('./Villa'), { ssr:false })

class SceneBoundary extends Component {
  state = { error: false }
  static getDerivedStateFromError() { return { error:true } }
  componentDidCatch() { this.props.failed() }
  render() { return this.state.error ? null : this.props.children }
}

function useTour() {
  const track = useRef(null)
  const progress = useRef({ value:0 })
  const [room, setRoom] = useState(rooms[0])
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    let disposed = false, tween
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const target = progress.current
    const update = () => {
      const nearest = rooms.reduce((best, r) => Math.abs(r.stop-target.raw) < Math.abs(best.stop-target.raw) ? r : best)
      setRoom(nearest)
      const next = motion.matches ? nearest.stop : target.raw
      if (target.value !== next) {
        target.value = next
        target.invalidate?.()
      }
    }
    const onMotion = () => {
      setReduced(motion.matches)
      tween?.scrollTrigger?.scrubDuration(motion.matches ? 0 : .28)
      update()
    }
    target.raw = target.value
    onMotion()
    motion.addEventListener('change', onMotion)
    Promise.all([import('gsap'),import('gsap/ScrollTrigger')]).then(([{ gsap }, { ScrollTrigger }]) => {
      if (disposed) return
      gsap.registerPlugin(ScrollTrigger)
      tween = gsap.fromTo(target, { raw:0 }, {
        raw:1, ease:'none', onUpdate:update,
        scrollTrigger:{ trigger:track.current, start:'top 80px', end:'bottom bottom', scrub:motion.matches ? true : .28 },
      })
    })
    return () => {
      disposed = true
      motion.removeEventListener('change', onMotion)
      tween?.scrollTrigger?.kill()
      tween?.kill()
    }
  }, [])
  return { track, room, progress: progress.current, reduced }
}

function Editor({ room, surface, select, hi, comparison, toggle }) {
  const { design, change, copyFloor, reset } = useVilla()
  const [copied, setCopied] = useState(false)
  const choice = design[room.id][surface]
  const item = product(surface, choice)
  function apply(patch) {
    toggle(false)
    setCopied(false)
    change(room.id, surface, patch)
  }
  return <>
    <div className={styles.tabs}>
      {Object.keys(design[room.id]).map(key => (
        <button key={key} aria-pressed={key === surface} onClick={() => select(key)}>{labels[key][+hi]}</button>
      ))}
    </div>
    <div className={styles.choice} aria-live="polite">
      <b className="font-display">{item.name}</b>
      <a href={catalogue(item)} target="_blank" rel="noreferrer">{item.brand} · {item.type === 'fixture' ? item.id : item.size} <ArrowUpRight size={15}/></a>
    </div>
    <div className={styles.samples}>
      {options[surface].map(sample => (
        <button key={sample.id} aria-pressed={sample.id === choice.id} onClick={() => apply({ id:sample.id })}>
          <span style={sample.image ? { backgroundImage:'url('+sample.image+')' } : { background:sample.color }}>
            {sample.type === 'fixture' && <span className="text-[#273141] text-xs">{sample.size || sample.id}</span>}
            {sample.id === choice.id && <Check size={17} />}
          </span>
          {sample.name}
        </button>
      ))}
    </div>
    {item.type !== 'fixture' && <>
      <div className={styles.fields}>
        <label>{hi ? 'बिछाने का तरीका' : 'Layout'}
          <select aria-label={hi ? 'बिछाने का तरीका' : 'Layout'} value={choice.pattern} onChange={e => apply({ pattern:e.target.value })}>
            {patterns.map(p => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label>{hi ? 'जोड़' : 'Joint width'}
          <select aria-label={hi ? 'जोड़' : 'Joint width'} value={choice.width} onChange={e => apply({ width:Number(e.target.value) })}>
            {[1,2,3,4,5].map(n => <option key={n} value={n}>{n} mm</option>)}
          </select>
        </label>
      </div>
      <p className="text-sm mt-4">{hi ? 'ग्राउट' : 'Grout'} · {choice.joint}</p>
      <div className={styles.colors}>
        {Object.entries(grout).map(([name, color]) => (
          <button key={name} aria-label={name} title={name} style={{ background:color }} aria-pressed={name === choice.joint}
            onClick={() => apply({ joint:name })} />
        ))}
      </div>
      {surface === 'floor' && <button className={styles.secondary} onClick={() => { copyFloor(room.id); setCopied(true); toggle(false) }}>
        {copied ? (hi ? 'लागू किया' : 'Applied') : ['approach','terrace'].includes(room.id)
          ? (hi ? 'दोनों बाहरी फ़र्श पर लगाएँ' : 'Apply to both outdoor floors')
          : (hi ? 'सभी अंदर के फ़र्श पर लगाएँ' : 'Apply to all indoor floors')}
      </button>}
    </>}
    <div className="flex gap-2 mt-3">
      <button className={styles.secondary} aria-pressed={comparison} onClick={() => toggle(!comparison)}>
        {comparison ? (hi ? 'मेरा डिज़ाइन' : 'My design') : (hi ? 'मूल डिज़ाइन' : 'View original')}
      </button>
      <button className={styles.secondary} onClick={() => { reset(room.id); setCopied(false); toggle(false) }}>
        <RotateCcw size={15}/>{hi ? 'रीसेट' : 'Reset room'}
      </button>
    </div>
  </>
}

export function SavedDesigns({ onRestore }) {
  const { saved, restore, forget } = useVilla()
  const hi = useLanguage().language === 'hi'
  if (!saved.length) return null
  return <div className="space-y-2 my-5">
    <h2 className="font-display text-2xl">{hi ? 'मेरे डिज़ाइन' : 'Saved villas'}</h2>
    {saved.map(entry => <div key={entry.id} className="flex items-center justify-between gap-2 border-b py-2">
      <Link className="flex-1 break-words" href="/#showroom" onClick={() => { restore(entry); onRestore?.() }}>{entry.name} ↗</Link>
      <button aria-label={'Delete '+entry.name} onClick={() => forget(entry.id)}><Trash2 size={16}/></button>
    </div>)}
  </div>
}

function Summary({ lang, close }) {
  const { design, save } = useVilla()
  const hi = lang === 'hi'
  const [name, setName] = useState('')
  const [saved, setSaved] = useState(false)
  const message = (hi ? 'कोटेशन और उपलब्धता बताएं।' : 'Please quote my villa and confirm availability and suitability.')+'\n\n'+specification(design,lang)
  return <>
    <p className="mt-3 text-sm text-muted-foreground">{hi ? 'डिज़ाइन इस ब्राउज़र में सहेजे जाते हैं।' : 'Designs are saved in this browser.'}</p>
    <div className="flex gap-2 my-5">
      <input aria-label="Design name" className="rounded-lg border min-w-0 flex-1 p-3 bg-transparent" maxLength={50}
        value={name} onChange={e => { setName(e.target.value);setSaved(false) }} placeholder={hi ? 'डिज़ाइन का नाम' : 'Design name'} />
      <button className="inline-flex items-center gap-2 px-3" disabled={saved}
        onClick={() => { save(name); setSaved(true) }}><Heart size={17}/>{saved ? (hi ? 'सहेजा' : 'Saved') : (hi ? 'सहेजें' : 'Save')}</button>
    </div>
    <div className="flex flex-col gap-2">
      <a className={styles.primary} href={'https://wa.me/919696103802?text='+encodeURIComponent(message)} target="_blank" rel="noreferrer">
        <MessageCircle size={18}/> {hi ? 'WhatsApp पर पूछें' : 'Request quote on WhatsApp'}
      </a>
      <Link className={styles.secondary} href="/quote?design=villa">{hi ? 'कोटेशन फ़ॉर्म' : 'Use quote form'}</Link>
    </div>
    <SavedDesigns onRestore={close}/>
    {rooms.filter(r => design[r.id]).map(r => (
      <div key={r.id} className="border-t pt-4 mt-5">
        <h3 className="font-display text-2xl">{r[lang]}</h3>
        {Object.entries(design[r.id]).map(([key, choice]) => {
          const item = product(key, choice)
          return <a key={key} href={catalogue(item)} target="_blank" rel="noreferrer" className="flex gap-3 items-center mt-3">
            <span className="w-12 h-12 shrink-0 bg-cover rounded-md border" style={item.image ? {backgroundImage:'url('+item.image+')'} : {background:item.color}}/>
            <div className="flex-1 text-sm">
              <strong>{labels[key][+hi]} · {item.name}</strong>
              <p>{item.brand} · {item.size || item.id}</p>
              <small>{choice.pattern ? [choice.pattern,choice.joint,choice.width+' mm'].join(' · ') : item.id}</small>
            </div>
            <ArrowUpRight size={16} />
          </a>
        })}
      </div>
    ))}
  </>
}

export default function Showroom() {
  const { track, room, progress, reduced } = useTour()
  const { resolvedTheme } = useTheme()
  const { language:lang } = useLanguage()
  const hi = lang === 'hi'
  const { design, change } = useVilla()
  const pins = useRef({})
  const [panel, setPanel] = useState(null)
  const [compare, setCompare] = useState(false)
  const [status, setStatus] = useState('checking')
  const [library, setLibrary] = useState('floor')
  const [destination, setDestination] = useState('living')
  const ready = useCallback(() => setStatus('ready'), [])
  const failed = useCallback(() => setStatus('fallback'), [])
  const scrollToRoom = useCallback(target => {
    const top = window.scrollY + track.current.getBoundingClientRect().top - 80
    const length = track.current.offsetHeight + 80 - window.innerHeight
    window.scrollTo({ top:top + target.stop*length, behavior:'instant' })
  }, [track])
  const edit = useCallback(key => {
    if (key && key !== 'summary') scrollToRoom(room)
    setCompare(false)
    setPanel(key)
  }, [room, scrollToRoom])
  useEffect(() => {
    // Data saver and very small phones keep the still pictures.
    if (navigator.connection?.saveData || navigator.deviceMemory <= 2) return setStatus('fallback')
    const gl = document.createElement('canvas').getContext('webgl2')
    setStatus(gl ? 'loading' : 'fallback')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }, [])
  useEffect(() => {
    if (status !== 'loading') return
    const timeout = setTimeout(failed, 25000)
    return () => clearTimeout(timeout)
  }, [status, failed])
  const choices = Object.keys(design[room.id] || {})
  const summary = panel === 'summary'
  const editing = choices.includes(panel)
  const tour = useAutoplay({ track, progress, design, reduced, enabled:status === 'ready' && !panel })
  const shown = useMemo(() => compare && editing ? { ...design, [room.id]:defaults[room.id] } : withLook(design,tour.demo),
    [compare, editing, design, room.id, tour.demo])
  const upcoming = useMemo(() => withLook(design,tour.look), [design, tour.look])
  // Original ↔ my design: the room dims for a moment and the swap happens in
  // the dip, so the change reads as one look giving way to the other.
  const scene = useRef(null)
  const compareTo = useCallback(next => {
    const el = scene.current
    if (reduced || !el?.animate) { setCompare(next); return }
    el.animate([{ opacity:1 }, { opacity:0.4, offset:0.4 }, { opacity:1 }], { duration:320, easing:'cubic-bezier(0.22, 1, 0.36, 1)' })
    setTimeout(() => setCompare(next), 120)
  }, [reduced])
  const laid = Object.entries(tour.demo?.[room.id] || {})
  const kept = laid.every(([key, choice]) => design[room.id][key].id === choice.id && design[room.id][key].pattern === choice.pattern)
  const index = rooms.indexOf(room)

  function tryFinish(tile) {
    const target = rooms.find(entry => entry.id === destination)
    change(target.id, tile.type, { id:tile.id })
    scrollToRoom(target)
    setPanel(null)
  }

  return <>
    <div ref={track} id="showroom" className={styles.track}>
      <section className={[styles.stage,editing && styles.preview].filter(Boolean).join(' ')} aria-label={hi ? 'विला का भ्रमण' : 'Villa walkthrough'}>
        <div ref={scene} className={styles.scene}>
          {status !== 'ready' && <div className={styles.poster} style={{
            '--day':'url(/showroom/'+room.id+'-day.webp)',
            '--night':'url(/showroom/'+room.id+'-night.webp)',
            '--day-tall':'url(/showroom/'+room.id+'-day-tall.webp)',
            '--night-tall':'url(/showroom/'+room.id+'-night-tall.webp)',
          }} />}
          {(status === 'loading' || status === 'ready') && <SceneBoundary failed={failed}>
            <Villa design={shown} look={upcoming} cascade={tour.playing && !reduced} dark={resolvedTheme === 'dark'} reduced={reduced} progress={progress}
              room={room} focus={editing ? panel : null} pins={pins} edit={edit} ready={ready} failed={failed} />
          </SceneBoundary>}
        </div>
        <div className={styles.title}>
          <p>Hanumant Marble</p>
          {index === 0
            ? <h1>{hi ? 'लखनऊ में टाइल्स, मार्बल और सैनिटरीवेयर' : 'Tiles, marble and sanitaryware in Lucknow'}</h1>
            : <h2>{room[lang]}</h2>}
          <span className={styles.links}>
            <a href="#finishes">{hi ? 'टाइल्स देखें' : 'Browse tiles'} <ArrowUpRight size={15}/></a>
            <Link href="/quote">{hi ? 'कोटेशन लें' : 'Get a quote'} <ArrowUpRight size={15}/></Link>
          </span>
          <div className={styles.finishes}>
            <label>{hi ? 'कमरा' : 'Room'}
              <select value={room.id} onChange={e => scrollToRoom(rooms.find(r => r.id === e.target.value))}>
                {rooms.map(r => <option key={r.id} value={r.id}>{r[lang]}</option>)}
              </select>
            </label>
            {choices.filter(key => key === 'floor' || key === 'wall').map(key => (
              <button key={key} onClick={() => edit(key)}>{labels[key][+hi]}: <b>{product(key, shown[room.id][key]).name}</b></button>
            ))}
          </div>
        </div>
        {status === 'ready' && !tour.playing && Object.keys(markers[room.id] || {}).map(key => (
          <button key={key} className={styles.pin} title={labels[key][+hi]} hidden
            ref={node => { pins.current[key]=node }} aria-label={labels[key][+hi]} onClick={() => edit(key)}><Plus size={18}/></button>
        ))}
        <div className={styles.bar}>
          {choices.length > 0 && <button className={styles.edit} onClick={() => edit(choices[0])}>
            <SlidersHorizontal size={17}/>{hi ? 'बदलें' : 'Customise'}
          </button>}
          {status === 'ready' && <div className={styles.tour} data-tour>
            {laid.length > 0 && <p className={styles.look}>
              <span>{laid.map(([key, choice]) => product(key, choice).name).join(' · ')}</span>
              <button disabled={kept} onClick={() => laid.forEach(([key, choice]) => change(room.id, key, choice))}>
                {kept ? <><Check size={14}/>{hi ? 'सहेजा' : 'Kept'}</> : hi ? 'यह डिज़ाइन रखें' : 'Keep this look'}
              </button>
            </p>}
            <button className={styles.hint} onClick={tour.toggle}>
              {tour.playing ? <><Square size={13} fill="currentColor"/>{hi ? 'टूर रोकें' : 'Stop tour'}</>
                : <><Play size={14} fill="currentColor"/>{hi ? 'टूर चलाएँ' : 'Play tour'}</>}
            </button>
          </div>}
          <button className={styles.shop} onClick={() => edit('summary')}><ShoppingBag size={18}/>{hi ? 'मेरी विला' : 'My villa'}</button>
        </div>
        {status==='fallback' && <span className={styles.fallback}>{hi ? 'स्थिर दृश्य' : 'Static view · selections saved to your list'}</span>}
      </section>
    </div>
    <Sheet open={!!panel} onOpenChange={open => { if (!open) edit(null) }}>
      <SheetContent overlayClassName={editing ? '!bg-transparent' : undefined}
        className={'storefront w-full sm:max-w-[415px] overflow-y-auto !bg-background ' + (editing ? styles.drawer : '')}>
        <SheetTitle className="font-display font-normal text-3xl mt-5">{summary ? (hi ? 'मेरी विला' : 'My villa') : room[lang]}</SheetTitle>
        <SheetDescription className={editing ? "sr-only" : "mt-2"}>
          {summary ? (hi ? 'फ़िनिश और उपलब्धता की पुष्टि करें।' : 'Illustrative finishes and fixtures. Confirm sizes, suitability and availability in store.')
            : (hi ? 'सतह चुनें और बदलें।' : 'Choose a surface and try a finish.')}
        </SheetDescription>
        {editing && <Editor room={room} surface={panel} hi={hi} select={edit} comparison={compare} toggle={compareTo} />}
        {editing && <Link className="block text-center text-sm underline mt-5 mb-2" href={'/quote?design=villa&room='+room.id}>
          {hi ? 'इस कमरे का कोटेशन' : 'Quote this room'}
        </Link>}
        {summary && <Summary lang={lang} close={() => edit(null)} />}
      </SheetContent>
    </Sheet>
    <section id="finishes" className="container px-5 py-16 md:py-24">
      <div className="flex flex-wrap items-end justify-between gap-5 mb-8">
        <div>
          <p className="text-sm text-primary mb-3">Kajaria · {hi ? 'कलेक्शन' : 'Collection'}</p>
          <h2 className="text-4xl md:text-5xl">{hi ? 'टाइल चुनें' : 'Find your finish'}</h2>
        </div>
        <div className="flex flex-wrap gap-3 items-center text-sm">
          {['floor','wall'].map((key, i) => <button key={key} className="rounded-full px-4 py-3 border aria-pressed:bg-foreground aria-pressed:text-background"
            onClick={() => setLibrary(key)} aria-pressed={library===key}>
            {(hi ? ['विट्रिफाइड फ़र्श','सिरेमिक दीवार'] : ['Vitrified floors','Ceramic walls'])[i]}
          </button>)}
          <label className="inline-flex items-center gap-2 border px-3 py-2.5 rounded-lg">
            {hi ? 'कमरा' : 'Try in'}
            <select className="bg-background appearance-none" value={destination} onChange={e => setDestination(e.target.value)}>
              {rooms.filter(r=>defaults[r.id]?.floor && defaults[r.id]?.wall).map(r=><option key={r.id} value={r.id}>{r[lang]}</option>)}
            </select><ChevronDown size={15}/>
          </label>
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-8">
        {(library === 'floor' ? floors : walls).map(tile => (
          <button className="group text-left" key={tile.id} onClick={() => tryFinish(tile)}>
            <div className="overflow-hidden rounded-lg aspect-[2/1]">
              <Image alt="" unoptimized width={380} height={190} src={tile.image} className="w-full h-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"/>
            </div>
            <div className="mt-3 flex items-center justify-between font-display text-xl">{tile.name} <ArrowUpRight size={17}/></div>
            <p className="text-muted-foreground text-sm">{tile.size}</p>
          </button>
        ))}
      </div>
    </section>
  </>
}
