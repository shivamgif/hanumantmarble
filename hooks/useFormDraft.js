import { useCallback, useEffect, useRef, useState } from 'react';
import { DRAFT_PREFIX, packDraft, unpackDraft } from '@/lib/form-draft.mjs';

/**
 * Keeps a new entry's unsaved form on this device and brings it back the next
 * time the form opens. `active`: the form is open for a NEW entry and already
 * reset to blank (never while editing a saved one). `userId` is the staff row,
 * so drafts never cross people or companies. Call `clear()` once it is saved.
 */
export function useFormDraft(form, name, { userId, active }) {
  const [restored, setRestored] = useState(false);
  // Only what someone typed is worth keeping, not the form filling its own defaults.
  const typed = useRef(false);
  const key = userId ? `${DRAFT_PREFIX}${name}:${userId}` : '';

  const read = useCallback(() => {
    try { return key ? unpackDraft(localStorage.getItem(key)) : null; } catch { return null; }
  }, [key]);

  useEffect(() => {
    if (!active || !key) return undefined;
    const saved = read();
    // Blank stays the form's default, so "Start fresh" is a plain reset.
    if (saved) form.reset({ ...form.getValues(), ...saved }, { keepDefaultValues: true });
    typed.current = Boolean(saved);
    setRestored(Boolean(saved));

    const subscription = form.watch((values, { name: field, type }) => {
      if (type === 'change') typed.current = true;
      if (!typed.current || !field) return; // no field name: a reset, not an edit
      try { localStorage.setItem(key, packDraft(values)); } catch { /* full or blocked: the form still works */ }
    });
    return () => subscription.unsubscribe();
  }, [active, key, form, read]);

  const clear = useCallback(() => {
    typed.current = false;
    setRestored(false);
    try { localStorage.removeItem(key); } catch { /* storage blocked */ }
  }, [key]);

  const startFresh = useCallback(() => {
    clear();
    form.reset();
  }, [clear, form]);

  return { restored: active && restored, read, clear, startFresh };
}
