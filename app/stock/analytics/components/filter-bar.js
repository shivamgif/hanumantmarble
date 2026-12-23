'use client';
import { X } from 'lucide-react';
import { SelectField } from '@/components/ui/select';
import { useLanguage } from '@/contexts/LanguageContext';
import { getTranslation } from '@/lib/translations';
import { CHIP_ROW_CLASS } from '../../lib/stock-utils';

/** Branch / division / salesperson, next to the date range. Native selects. */
export function FilterBar({ options, value, onChange }) {
  const { language } = useLanguage();
  const t = (key) => getTranslation(`stock.analytics.${key}`, language);
  const fields = [
    { key: 'branch', label: t('dim_branch'), list: options?.branches },
    { key: 'division', label: t('dim_division'), list: options?.divisions },
    { key: 'salesperson', label: t('dim_salesperson'), list: options?.salespeople },
  ];
  const active = fields.some((f) => value[f.key]);
  return (
    <div className={CHIP_ROW_CLASS}>
      {fields.map((f) => (
        <label key={f.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="sr-only">{f.label}</span>
          <SelectField
            value={value[f.key] || ''}
            onChange={(e) => onChange({ ...value, [f.key]: e.target.value })}
            aria-label={f.label}
            className={`w-auto max-w-[12rem] px-3 text-[13px] ${value[f.key] ? 'border-primary' : 'text-muted-foreground'}`}
          >
            <option value="">{`${f.label}: ${t('all')}`}</option>
            {/* A value from the URL that is not in this range still shows as chosen. */}
            {[...new Set([...(f.list || []), value[f.key]].filter(Boolean))].map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </SelectField>
        </label>
      ))}
      {active ? (
        <button type="button" onClick={() => onChange({})} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-ring">
          <X className="h-3.5 w-3.5" />
          {t('clearFilters')}
        </button>
      ) : null}
      {active ? <span className="text-xs text-muted-foreground">{t('filterScope')}</span> : null}
    </div>
  );
}
