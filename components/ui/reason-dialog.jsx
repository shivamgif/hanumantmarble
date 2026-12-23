'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ignoreToasts } from '@/components/ui/sheet';

/**
 * Collects a short reason before an action runs. Replaces window.prompt, which
 * blocks the page, ignores the app's styling, and cannot say what is about to
 * happen or which button is destructive.
 *
 * Controlled by a single `request` object so a caller can keep one piece of
 * state per page: pass null to close.
 *   { title, description, placeholder, required, confirmText, tone, onSubmit }
 * `inputType: 'date'` asks for a date instead (with `initialValue` and `min`);
 * `inputType: 'tel'` asks for a phone number; `isValid(value)` keeps the
 * button off until it passes. `inputType: 'none'` only confirms. `dismissText` names the way out, so it
 * never reads like the action ("Cancel" next to "Cancel estimate"). `details` is shown
 * in a scrolling box under the description, for a list to check before confirming.
 */
export function ReasonDialog({ request, onClose }) {
  const [value, setValue] = useState('');

  useEffect(() => {
    setValue(request?.initialValue || '');
  }, [request]);

  if (!request) return null;

  const blocked = (Boolean(request.required) && !value.trim()) || (request.isValid ? !request.isValid(value) : false);

  function submit(event) {
    event.preventDefault();
    if (blocked) return;
    const reason = value.trim();
    onClose();
    request.onSubmit(reason);
  }

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9998] bg-black/50 animate-fade-in" />
        <Dialog.Content
          // Placed without translate: the scale-in animation sets transform too
          // and wiped the centring, pushing the dialog off a phone screen.
          // Near the top, so a phone keyboard never covers it.
          className="fixed inset-x-0 top-[12vh] z-[9999] mx-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-border bg-card p-6 text-card-foreground shadow-float animate-scale-in"
          onPointerDownOutside={ignoreToasts}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            e.currentTarget.querySelector('textarea, input')?.focus();
          }}
        >
          <Dialog.Title className="text-base font-bold tracking-tight">{request.title}</Dialog.Title>
          {request.description ? (
            <Dialog.Description className="mt-2 text-sm text-muted-foreground">
              {request.description}
            </Dialog.Description>
          ) : null}

          {request.details ? <div className="mt-4 max-h-[45vh] overflow-y-auto rounded-lg border border-border">{request.details}</div> : null}

          <form onSubmit={submit}>
            {request.inputType === 'none' ? null : request.inputType === 'date' || request.inputType === 'tel' ? (
              <input
                type={request.inputType}
                inputMode={request.inputType === 'tel' ? 'tel' : undefined}
                autoComplete={request.inputType === 'tel' ? 'tel' : undefined}
                value={value}
                min={request.min}
                onChange={(e) => setValue(e.target.value)}
                aria-label={request.placeholder || request.title}
                className="mt-4 w-full rounded-lg border border-border/60 bg-background px-4 py-2 text-sm outline-none transition focus:border-brand-primary/50 focus:ring-4 focus:ring-brand-primary/10"
              />
            ) : (
              <textarea
                value={value}
                onChange={(e) => setValue(e.target.value)}
                rows={3}
                placeholder={request.placeholder}
                aria-label={request.placeholder || request.title}
                className="mt-4 w-full resize-none rounded-lg border border-border/60 bg-background px-4 py-2 text-sm outline-none transition placeholder:text-muted-foreground focus:border-brand-primary/50 focus:ring-4 focus:ring-brand-primary/10"
              />
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Dialog.Close asChild>
                <button
                  type="button"
                  className="h-9 rounded-lg border border-border px-4 text-[13px] font-semibold transition-colors hover:bg-muted focus-ring"
                >
                  {request.dismissText || 'Go back'}
                </button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={blocked}
                className={`h-9 rounded-lg px-4 text-[13px] font-semibold transition-colors focus-ring disabled:cursor-not-allowed disabled:opacity-50 ${
                  request.tone === 'rose' ? 'bg-rose-600 text-white hover:bg-rose-700' : 'bg-primary text-primary-foreground hover:bg-primary/90'
                }`}
              >
                {request.confirmText || 'Confirm'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
