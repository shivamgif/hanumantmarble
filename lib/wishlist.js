'use client'

import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// ponytail: kept in this browser like the saved villa designs; a server copy needs a table (migration).
const useStore = create(persist((set, get) => ({
  ids: [],
  toggle: id => set({ ids: get().ids.includes(id) ? get().ids.filter(x => x !== id) : [id, ...get().ids] }),
  remove: id => set({ ids: get().ids.filter(x => x !== id) }),
}), { name: 'hanumant-wishlist-v1', skipHydration: true }))

export function useWishlist() {
  useEffect(() => {
    if (useStore.persist && !useStore.persist.hasHydrated()) useStore.persist.rehydrate()
  }, [])
  return useStore()
}
