"use client"

import Link from "next/link"
import { Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { useLanguage } from "@/contexts/LanguageContext"
import { getTranslation } from "@/lib/translations"
import { ProductForm } from "@/components/ui/product-form"
import { useVilla } from "@/components/showroom/store"
import { rooms, specification } from "@/components/showroom/catalog.mjs"

function QuoteForm() {
  const params = useSearchParams()
  const { language } = useLanguage()
  const { design } = useVilla()
  const hi = language === 'hi'
  const villa = params.get('design') === 'villa'
  const room = rooms.find(r => r.id === params.get('room') && design[r.id])
  const selection = room ? { [room.id]:design[room.id] } : design
  const selectionCount = rooms.reduce((sum, entry) => sum + Object.keys(selection[entry.id] || {}).length, 0)
  const spec = villa ? specification(selection, language) : ''
  return (
    <div className="rounded-xl border border-border bg-card p-5 sm:p-8">
      {villa && selectionCount > 0 && <details open className="mb-7 pb-5 border-b">
        <summary className="cursor-pointer font-display text-2xl">
          {room?.[language] || (hi ? 'मेरी विला' : 'My villa')} · {selectionCount} {hi ? 'चयन' : selectionCount === 1 ? 'selection' : 'selections'}
        </summary>
        <p className="mt-2 text-sm text-muted-foreground">
          {hi ? 'यह सूची आपके अनुरोध में शामिल होगी।' : 'Your request will include these selections.'}
        </p>
        <pre className="my-4 whitespace-pre-wrap font-sans text-sm [overflow-wrap:anywhere]">{spec}</pre>
        <Link className="underline text-sm" href="/quote">{hi ? 'सूची हटाएँ' : 'Remove selections'}</Link>
      </details>}
      <ProductForm key={params.toString()} villaSpec={spec} roomName={room?.en}/>
    </div>
  )
}

export default function Quote() {
  const { language } = useLanguage()
  return (
    <div className="container px-5 py-14 md:py-24 mx-auto grid gap-10 lg:grid-cols-[2fr_3fr] items-start">
      <div className="space-y-6">
        <Link href="/#showroom" className="text-sm text-primary">← {language === 'hi' ? 'ग्लास विला' : 'The Glass Villa'}</Link>
        <h1 className="text-4xl md:text-6xl">{getTranslation('quote.title', language)}</h1>
        <p className="text-lg text-muted-foreground leading-relaxed">{getTranslation('quote.subtitle', language)}</p>
        <ul className="space-y-3 border-t pt-6">
          {['quality','pricing','consultation'].map(key => <li key={key}>✓ {getTranslation('quote.badges.' + key, language)}</li>)}
        </ul>
      </div>
      <Suspense><QuoteForm /></Suspense>
    </div>
  )
}
