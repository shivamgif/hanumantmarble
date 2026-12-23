'use client';

// What the dispatch, purchase and estimate forms are built from: the form
// itself, its sections, product lines, optional parts and closing bar. The
// fields inside them are in stock-form-fields.js.
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, FileText, Pencil, Plus, X } from 'lucide-react';
import { useFormState, useWatch } from 'react-hook-form';
import { Form } from '@/components/ui/form';
import { collapseOut } from '@/components/ui/motion';
import { ListSkeleton } from '@/components/ui/skeleton';
import { FormSectionTitle, SaveKey, TextareaFormField } from './stock-form-fields';
import { ErrorBox } from './error-box';
import { FORM_FOOTER_CLASS, FORM_GRID_CLASS, FORM_SECTION_CLASS, SUBMIT_BUTTON_CLASS } from '../lib/stock-utils';

/**
 * `busy` locks the fields (saving, or an entry still loading). `blocked` only
 * stops the save: the ⌘↵ shortcut submits a form even when its button is off.
 */
export function StockForm({ form, onSubmit, onInvalid, busy = false, blocked = false, footer, children }) {
  return (
    <Form {...form}>
      <form className="mt-6" onSubmit={busy || blocked ? (event) => event.preventDefault() : form.handleSubmit(onSubmit, onInvalid)}>
        <fieldset disabled={busy} className="m-0 min-w-0 space-y-6 border-0 p-0">{children}</fieldset>
        {footer}
      </form>
    </Form>
  );
}

/** A titled part of a form. `grid` lays its fields three across, two on a tablet, one on a phone (short ones: `half`). */
export function FormSection({ icon, title, description, grid = true, children }) {
  return (
    <section className={FORM_SECTION_CLASS}>
      <FormSectionTitle icon={icon} title={title} description={description} />
      {grid ? <div className={FORM_GRID_CLASS}>{children}</div> : <div className="mt-4">{children}</div>}
    </section>
  );
}

/** An optional part, folded to its title until wanted. `open`: it holds something, or has a mistake to fix. */
export function FormFold({ open, icon, title, description, children }) {
  const [opened, setOpened] = useState(false);
  return (
    <details open={open || opened} onToggle={(e) => setOpened(e.currentTarget.open)} className={`group ${FORM_SECTION_CLASS}`}>
      <summary className="flex cursor-pointer list-none items-start justify-between gap-2 rounded-lg focus-ring max-sm:min-h-11 [&::-webkit-details-marker]:hidden">
        <FormSectionTitle icon={icon} title={title} description={description} />
        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

export function NotesFold({ form, label, title = label, required = false }) {
  const notes = useWatch({ control: form.control, name: 'notes' });
  const { errors } = useFormState({ control: form.control, name: 'notes' });
  return (
    <FormFold open={required || Boolean(String(notes || '').trim()) || Boolean(errors.notes)} icon={FileText} title={title}>
      <div className="mt-4"><TextareaFormField control={form.control} name="notes" label={label} rows={3} /></div>
    </FormFold>
  );
}

export function AddRowButton({ onClick, children }) {
  return (
    <button type="button" onClick={onClick} className="mt-4 inline-flex min-h-9 items-center gap-2 rounded-lg bg-muted px-4 text-[13px] font-semibold text-foreground transition hover:bg-border active:scale-[0.96] max-sm:min-h-11 [&>svg]:text-brand-primary">
      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      {children}
    </button>
  );
}

function RemoveButton({ onClick, label, className = '' }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-muted dark:text-red-400 ${className}`}>
      <X className="h-4 w-4" />
    </button>
  );
}

/** One product line, open for typing. `tag`: a word on what kind of line it is. */
export function ItemCard({ title, tag, tagClass = 'text-muted-foreground', onRemove, removeLabel, children }) {
  return (
    <div className="rounded-lg border border-border">
      <div className="flex min-h-9 items-center gap-2 border-b border-border px-4">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        {tag ? <span className={`text-xs font-medium ${tagClass}`}>{tag}</span> : null}
        {onRemove ? <RemoveButton onClick={onRemove} label={removeLabel} className="-my-1 -mr-4 ml-auto" /> : null}
      </div>
      <div className="space-y-4 p-4">{children}</div>
    </div>
  );
}

/** A finished product line, folded to one row: what, how much, for how much. A tap opens it again. */
function LineSummary({ title, detail, amount, onOpen, onRemove, removeLabel }) {
  return (
    <div className="flex items-center rounded-lg border border-border">
      <button type="button" onClick={onOpen} aria-expanded="false" className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg px-4 py-2 text-left transition-colors duration-80 active:bg-muted focus-ring">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{title}</span>
          <span className="block text-xs tabular-nums text-muted-foreground">{detail}</span>
        </span>
        {amount > 0 ? <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">₹{amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> : null}
        <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {onRemove ? <RemoveButton onClick={onRemove} label={removeLabel} className="mr-1" /> : null}
    </div>
  );
}

/**
 * Takes a row out after it has folded shut. `arrays`: { name: useFieldArray(…) }.
 * During the fold the form still holds the row, so saving waits (`removing`),
 * and the row is looked up again by id: a draft may have been restored meanwhile.
 */
export function useRowRemoval(arrays) {
  const latest = useRef(null);
  const [removing, setRemoving] = useState(false);
  useLayoutEffect(() => {
    latest.current = arrays;
    return () => { latest.current = null; };
  });
  const removeRow = async (name, id, element) => {
    if (removing || !id) return;
    setRemoving(true);
    await collapseOut(element);
    const array = latest.current?.[name];
    if (!array) return;
    const at = array.fields.findIndex((field) => field.id === id);
    if (at >= 0) array.remove(at);
    setRemoving(false);
  };
  return { removing, removeRow };
}

/**
 * The product lines of a form. Adding a line folds the finished ones above it;
 * a line being typed in, or with a mistake, stays open.
 * `summary(row)`: { title, detail, amount, done }. `renderRow(index, fieldRow, onRemove, row)`.
 * `waiting`: the products are still on their way, so there is nothing to pick from yet.
 */
export function ItemLines({ form, array, removeRow, summary, renderRow, onAdd, addLabel, lineLabel, removeLabel, waiting = false, error = null, onRetry }) {
  const rows = useWatch({ control: form.control, name: 'items' });
  const { errors } = useFormState({ control: form.control });
  const lines = useRef(null);
  const [openLines, setOpenLines] = useState(() => new Set());
  const firstLines = useRef(null); // lines added after the form opened rise in
  if (!firstLines.current) firstLines.current = new Set(array.fields.map((f) => f.id));
  if (waiting) return error ? <ErrorBox error={error} onRetry={onRetry} /> : <ListSkeleton rows={2} />;

  const lastId = array.fields.at(-1)?.id;
  const open = (id) => setOpenLines((all) => (all.has(id) ? all : new Set(all).add(id)));
  const remove = (id) => removeRow('items', id, lines.current?.querySelector(`[data-line="${id}"]`));
  return (
    <>
      <div ref={lines} className="space-y-4">
        {array.fields.map((fieldRow, index) => {
          const line = summary(rows?.[index]);
          const folded = line.done && fieldRow.id !== lastId && !openLines.has(fieldRow.id) && !errors.items?.[index];
          const onRemove = array.fields.length > 1 ? () => remove(fieldRow.id) : null;
          return (
            <div key={fieldRow.id} data-line={fieldRow.id} onFocusCapture={folded ? undefined : () => open(fieldRow.id)} className={firstLines.current.has(fieldRow.id) ? '' : 'animate-rise'}>
              {folded
                ? <LineSummary title={line.title} detail={`${lineLabel} ${index + 1} · ${line.detail}`} amount={line.amount} onOpen={() => open(fieldRow.id)} onRemove={onRemove} removeLabel={removeLabel} />
                : renderRow(index, fieldRow, onRemove, rows?.[index])}
            </div>
          );
        })}
      </div>
      <AddRowButton onClick={() => { setOpenLines(new Set()); onAdd(); }}>{addLabel}</AddRowButton>
    </>
  );
}

/** The bar that closes a form and stays in reach while it scrolls. `children`: what stands left of the save button. */
export function FormFooter({ icon: Icon, label, disabled, children }) {
  return (
    <div className={`${FORM_FOOTER_CLASS} flex-col gap-2 sm:flex-row sm:items-center`}>
      {children}
      <button type="submit" disabled={disabled} className={`${SUBMIT_BUTTON_CLASS} max-sm:h-11 sm:w-auto sm:min-w-48`}>
        <Icon aria-hidden="true" />
        {label}
        <SaveKey />
      </button>
    </div>
  );
}
