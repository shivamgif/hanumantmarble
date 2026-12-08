'use client';

import { SelectField } from '@/components/ui/select';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Store, Undo2, Replace } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { showroomSplit } from '@/lib/stock-showroom';
import { pickGodown } from '@/lib/location-stock.mjs';
import {
  FORM_INPUT_CLASS, FORM_LABEL_CLASS, formatDateTime,
  SHOWROOM_ACTIONS, showroomActionOf, formatShowroomQty, invalidateShipmentCache,
} from '../lib/stock-utils';

export const WRITE_ROLES = ['admin', 'manager', 'stock_maintainer'];

// Two moves, not three. Whether display stock is on a cassette or stuck down as
// flooring is a STATE, picked with a radio and changeable afterwards, so it is
// not its own button — see lib/stock-showroom.js.
const ACTIONS = [
  { action: 'to_showroom', label: 'Send to showroom', icon: Store },
  { action: 'to_warehouse', label: 'Bring back', icon: Undo2 },
  { action: 'reclassify', label: 'Change state', icon: Replace },
];

const STATE_LABELS = {
  cassette: { title: 'On a cassette', hint: 'On display, can be brought back and sold.' },
  installed: { title: 'Installed as flooring', hint: 'Stuck down. Not sellable until re-marked.' },
};

function StateRadio({ value, onChange, name, disabledStates = [] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {Object.entries(STATE_LABELS).map(([state, { title, hint }]) => {
        const disabled = disabledStates.includes(state);
        return (
          <label
            key={state}
            className={`flex items-start gap-2 rounded-lg border p-4 transition-colors ${
              disabled
                ? 'cursor-not-allowed border-border/40 opacity-40'
                : value === state
                  ? 'cursor-pointer border-border bg-muted'
                  : 'cursor-pointer border-border/60 hover:bg-muted/40'
            }`}
          >
            <input
              type="radio"
              name={name}
              value={state}
              checked={value === state}
              disabled={disabled}
              onChange={() => onChange(state)}
              className="mt-1 h-4 w-4 shrink-0 accent-slate-900 dark:accent-slate-100"
            />
            <div className="space-y-1">
              <div className="text-xs font-medium text-foreground/80">{title}</div>
              <p className="text-[11px] font-medium text-muted-foreground">{hint}</p>
            </div>
          </label>
        );
      })}
    </div>
  );
}

/**
 * Move an item between the warehouse and the showroom, set or correct whether
 * showroom stock is on a cassette or installed, and show that item's history.
 * Lives inside the stock item preview sheet, which already opens on a row click
 * — so the item is implicit and this is a quantity + state form.
 */
export function ShowroomSection({ item, userRole, onChanged }) {
  const canWrite = WRITE_ROLES.includes(userRole);
  const isStone = item?.unit_of_measure === 'sqft';
  const split = useMemo(() => showroomSplit(item), [item]);

  // Which showroom this move is for, plus this item's balance at each. With one
  // showroom the picker hides itself and everything behaves exactly as before.
  const [branches, setBranches] = useState([]);
  const [locationId, setLocationId] = useState('');
  // The godown it leaves from or goes back to: this person's own unless picked.
  const [godowns, setGodowns] = useState([]);
  const [godownId, setGodownId] = useState('');
  const [openAction, setOpenAction] = useState(null);
  const [qty, setQty] = useState('');
  const [notes, setNotes] = useState('');
  const [state, setState] = useState('cassette');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(true);

  const itemId = item?.id;

  const loadHistory = useCallback(async () => {
    if (!itemId) return;
    setHistoryLoading(true);
    try {
      const response = await fetch(`/api/stock/movements?itemId=${itemId}&limit=10`);
      const json = await response.json();
      setHistory(response.ok ? (json.movements || []) : []);
    } catch {
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [itemId]);

  useEffect(() => { loadHistory(); }, [loadHistory]);

  const loadBranches = useCallback(async () => {
    if (!itemId) return;
    try {
      const response = await fetch(`/api/stock/movements/showrooms?itemId=${itemId}`, { cache: 'no-store' });
      const json = await response.json();
      if (!response.ok) return;
      setBranches(json.showrooms || []);
      setGodowns(json.godowns || []);
      // The person's own godown (Adhar Khera for most), unless this item has none there.
      const godownList = json.godowns || [];
      const here = { by_location: Object.fromEntries(godownList.map((g) => [g.id, [g.have]])) };
      setGodownId((current) => current || String(json.myGodownId == null ? '' : pickGodown(json.myGodownId, godownList.map((g) => g.id), [here])));
      // Default to the branch that already holds this item, so the common case
      // (move it back, or mark it installed) needs no thought. Otherwise the
      // first showroom.
      setLocationId((current) => {
        if (current) return current;
        const holding = (json.showrooms || []).find((b) => b.total > 0);
        return String(holding?.id ?? json.showrooms?.[0]?.id ?? '');
      });
    } catch {
      setBranches([]);
    }
  }, [itemId]);

  useEffect(() => { loadBranches(); }, [loadBranches]);

  const reset = useCallback(() => {
    setOpenAction(null);
    setQty('');
    setNotes('');
    setState('cassette');
    setError(null);
  }, []);

  const submit = useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/stock/movements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, action: openAction, state, qty, notes, locationId: locationId || undefined, warehouseLocationId: godownId || undefined }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Failed to record the move.');
      reset();
      // The stock counters just changed, so the cached item list is stale.
      invalidateShipmentCache();
      await Promise.all([loadHistory(), loadBranches()]);
      onChanged?.();
    } catch (submitError) {
      setError(submitError.message);
    } finally {
      setSubmitting(false);
    }
  }, [itemId, openAction, state, qty, notes, locationId, godownId, reset, loadHistory, loadBranches, onChanged]);

  const onSubmitClick = useCallback(() => {
    // Marking stock installed takes it out of sale until someone re-marks it,
    // so confirm — but it is reversible, unlike the old write-off.
    if (state === 'installed' && openAction !== 'to_warehouse') setConfirm(true);
    else submit();
  }, [state, openAction, submit]);

  const fmt = (n) => (isStone ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : n);
  const fmtHave = (n) => `${fmt(n)} ${isStone ? 'sqft' : item?.unit_of_measure === 'bag' ? 'bags' : 'boxes'}`;

  return (
    <div className="space-y-6">
      {canWrite && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {ACTIONS.map(({ action, label, icon: Icon }) => (
              <button
                key={action}
                type="button"
                disabled={action !== 'to_showroom' && split.total <= 0}
                title={action !== 'to_showroom' && split.total <= 0 ? 'Nothing at the showroom yet' : undefined}
                onClick={() => {
                  if (openAction === action) return reset();
                  reset();
                  setOpenAction(action);
                  // Reclassify defaults to the state the stock is NOT in, since
                  // that is the only reason to open it.
                  if (action === 'reclassify') setState(split.installed > 0 && split.cassette <= 0 ? 'cassette' : 'installed');
                }}
                className={`inline-flex h-9 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${openAction === action ? 'border-slate-400 bg-muted text-slate-900 dark:border-slate-500 dark:text-slate-50' : 'border-border bg-card text-slate-700 hover:bg-border dark:text-slate-200'}`}
              >
                <Icon className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                {label}
              </button>
            ))}
          </div>

          {openAction && (
            <div className="rounded-lg border border-border p-4 space-y-4">
              {/* Only worth asking when there is more than one showroom. With a
                  single branch this stays hidden and the request omits
                  locationId, which the API resolves to that one showroom. */}
              {branches.length > 1 && (
                <div>
                  <label className={FORM_LABEL_CLASS} htmlFor="showroom-branch">Showroom</label>
                  <SelectField
                    id="showroom-branch"
                    value={locationId}
                    onChange={(event) => setLocationId(event.target.value)}
                    className={FORM_INPUT_CLASS}
                  >
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                        {branch.total > 0
                          ? ` — ${branch.cassette} on cassette${branch.installed > 0 ? `, ${branch.installed} installed` : ''}`
                          : ' — nothing on display'}
                      </option>
                    ))}
                  </SelectField>
                </div>
              )}
              {openAction !== 'reclassify' && godowns.length > 1 && (
                <div>
                  <label className={FORM_LABEL_CLASS} htmlFor="showroom-godown">{openAction === 'to_warehouse' ? 'Back to godown' : 'From godown'}</label>
                  <SelectField id="showroom-godown" value={godownId} onChange={(event) => setGodownId(event.target.value)} className={FORM_INPUT_CLASS}>
                    {godowns.map((g) => (
                      <option key={g.id} value={g.id}>{g.name} — {fmtHave(g.have)} in stock</option>
                    ))}
                  </SelectField>
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className={FORM_LABEL_CLASS} htmlFor="showroom-qty">
                    {isStone ? 'Quantity (sqft)' : item?.unit_of_measure === 'bag' ? 'Quantity (bags)' : 'Quantity (boxes)'}
                  </label>
                  <input
                    id="showroom-qty"
                    type="number"
                    min="0"
                    step={isStone ? '0.001' : '1'}
                    value={qty}
                    onChange={(event) => setQty(event.target.value)}
                    className={FORM_INPUT_CLASS}
                    placeholder="0"
                    autoFocus
                  />
                </div>
                <div>
                  <label className={FORM_LABEL_CLASS} htmlFor="showroom-notes">Notes</label>
                  <input
                    id="showroom-notes"
                    type="text"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    className={FORM_INPUT_CLASS}
                    placeholder={state === 'installed' ? 'Where was it laid?' : 'Cassette / display spot'}
                  />
                </div>
              </div>

              {openAction !== 'to_warehouse' && (
                <div className="space-y-2">
                  <span className={FORM_LABEL_CLASS}>
                    {openAction === 'reclassify' ? 'Change state to' : 'Goes to the showroom as'}
                  </span>
                  <StateRadio
                    name="showroom-state"
                    value={state}
                    onChange={setState}
                    // Nothing to move into a state it is already entirely in.
                    disabledStates={openAction === 'reclassify'
                      ? [split.cassette <= 0 ? 'installed' : null, split.installed <= 0 ? 'cassette' : null].filter(Boolean)
                      : []}
                  />
                </div>
              )}

              {openAction === 'to_warehouse' && split.installed > 0 && (
                <p className="text-[11px] font-medium text-muted-foreground">
                  Only the {fmt(split.cassette)} {split.unit} on a cassette can come back.
                  Re-mark installed stock as “on a cassette” first if it was logged by mistake.
                </p>
              )}

              {error && (
                <div className="rounded-lg border border-border bg-muted px-4 py-2 text-xs font-bold text-rose-500">
                  {error}
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting || !qty}
                  onClick={onSubmitClick}
                  className="inline-flex h-9 items-center gap-2 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-semibold transition-colors hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm
                </button>
                <button type="button" onClick={reset} className="h-9 px-4 text-sm font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Showroom activity</div>
        {historyLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
          </div>
        ) : history.length === 0 ? (
          <div className="text-sm text-slate-500 dark:text-slate-400">No showroom activity yet.</div>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border overflow-hidden">
            {history.map((movement) => {
              const action = showroomActionOf(movement);
              return (
                <li key={movement.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-2 text-xs">
                  <span className="tabular-nums text-slate-500 w-20 shrink-0">{formatDateTime(movement.created_at)}</span>
                  <span className={`font-semibold text-xs ${action ? SHOWROOM_ACTIONS[action].tone : 'text-slate-500'}`}>
                    {action ? SHOWROOM_ACTIONS[action].short : movement.movement_type}
                  </span>
                  <span className="tabular-nums font-semibold text-slate-900 dark:text-white">{formatShowroomQty(movement)}</span>
                  <span className="font-bold text-slate-400 truncate">{movement.created_by}</span>
                  {movement.notes && <span className="text-slate-500 italic truncate">{movement.notes}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark as installed?</AlertDialogTitle>
            <AlertDialogDescription>
              {qty || 0} {isStone ? 'sqft' : `${split.unit}`} of {item?.sku} will be recorded as laid as
              flooring, and will not count as sellable stock. You can change it back to “on a cassette”
              later if it turns out to be wrong.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirm(false); submit(); }}>
              Mark installed
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default ShowroomSection;
