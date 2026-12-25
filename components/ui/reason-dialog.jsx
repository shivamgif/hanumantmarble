'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { FORM_ACTIONS_CLASS, FORM_INPUT_CLASS, PILL_BASE, PILL_BUTTON_CLASS, PILL_PRIMARY_BUTTON_CLASS } from '@/app/stock/lib/stock-utils';
import { DateInput } from '@/components/ui/date-input';
import { ignoreToasts } from '@/components/ui/sheet';
import { tr } from '@/lib/translations';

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
 * `extra(value)` draws something under the buttons, given what is typed so far.
 * `busyText` (a prop, so it can change while open) holds the button off and names the wait.
 */
export function ReasonDialog({ request, onClose, busyText = null }) {
  const [value, setValue] = useState('');

  useEffect(() => {
    setValue(request?.initialValue || '');
  }, [request]);

  if (!request) return null;

  const blocked = Boolean(busyText) || (Boolean(request.required) && !value.trim()) || (request.isValid ? !request.isValid(value) : false);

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
          className="fixed inset-x-0 top-[12vh] z-[9999] mx-auto w-[min(28rem,calc(100vw-2rem))] rounded-3xl border border-border bg-card p-6 text-card-foreground shadow-float animate-scale-in"
          onPointerDownOutside={ignoreToasts}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            e.currentTarget.querySelector('textarea, input, button[type="button"]')?.focus();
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
            {request.inputType === 'none' ? null : request.inputType === 'date' ? (
              <DateInput value={value} min={request.min} required={request.required} onChange={(e) => setValue(e.target.value)} aria-label={request.placeholder || request.title} className="mt-4" />
            ) : request.inputType === 'tel' ? (
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                aria-label={request.placeholder || request.title}
                className={`${FORM_INPUT_CLASS} mt-4`}
              />
            ) : (
              <textarea
                value={value}
                onChange={(e) => setValue(e.target.value)}
                rows={3}
                placeholder={request.placeholder}
                aria-label={request.placeholder || request.title}
                className={`${FORM_INPUT_CLASS} mt-4 resize-none`}
              />
            )}
            <div className={`${FORM_ACTIONS_CLASS} mt-6`}>
              <Dialog.Close asChild>
                <button type="button" className={`${PILL_BUTTON_CLASS} !px-4`}>{request.dismissText || tr('Go back')}</button>
              </Dialog.Close>
              <button
                type="submit"
                disabled={blocked}
                className={`${request.tone === 'rose' ? `${PILL_BASE} bg-rose-600 font-semibold text-white hover:bg-rose-700` : PILL_PRIMARY_BUTTON_CLASS} !px-4`}
              >
                {busyText || request.confirmText || tr('Confirm')}
              </button>
            </div>
            {request.extra?.(value)}
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
