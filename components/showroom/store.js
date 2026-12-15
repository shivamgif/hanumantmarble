'use client'

import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { defaults } from './catalog.mjs'

const useStore = create(persist((set, get) => ({
  design: defaults,
  saved: [],
  change: (room, key, patch) => set(({ design }) => ({
    design: { ...design, [room]: { ...design[room], [key]: { ...design[room][key], ...patch } } },
  })),
  copyFloor: room => set(({ design }) => {
    const indoor = ['foyer', 'living', 'kitchen', 'bedroom', 'bath']
    const targets = indoor.includes(room) ? indoor : ['approach', 'terrace']
    return { design: { ...design, ...Object.fromEntries(targets.map(id => [
      id, { ...design[id], floor: design[room].floor },
    ])) } }
  }),
  reset: id => set(({ design }) => ({ design: { ...design, [id]: defaults[id] } })),
  save: name => set(({ saved, design }) => ({
    saved: [{ id: Date.now(), name: name.trim() || 'Villa ' + (saved.length + 1), design }, ...saved],
  })),
  restore: entry => set({ design: entry.design }),
  forget: id => set({ saved: get().saved.filter(entry => entry.id !== id) }),
}), { name: 'hanumant-villa-v1', skipHydration: true }))

export function useVilla() {
  useEffect(() => {
    if (useStore.persist && !useStore.persist.hasHydrated()) useStore.persist.rehydrate()
  }, [])
  return useStore()
}
