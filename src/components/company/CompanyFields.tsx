/** Form fields for company details, shared by registration, Administration > Company details and the platform admin. */
import React, { useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, Trash2 } from 'lucide-react';
import { INDIAN_STATES, countries, countryByCode, type Address, type Branch, type Phone, type Problems } from '../../../shared/companyProfile';

export const box = (bad?: boolean) =>
  `w-full rounded-xl border bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 disabled:bg-slate-50 disabled:text-slate-500 ${bad ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-200' : 'border-slate-200 focus:border-[#6050D0] focus:ring-[#6050D0]/20'}`;

export const Labelled: React.FC<{ label: string; required?: boolean; error?: string; hint?: string; children: (id: string) => React.ReactNode }> = ({ label, required, error, hint, children }) => {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-bold text-slate-700">
        {label}{required && <span className="text-rose-600" aria-hidden> *</span>}
      </label>
      {children(id)}
      {error ? <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{error}</p> : hint ? <p className="mt-1 text-[11px] text-slate-400">{hint}</p> : null}
    </div>
  );
};

/** A drop-down with a search box, for the long lists of countries and country codes. */
export const SearchSelect: React.FC<{
  id?: string; value: string; options: { value: string; label: string; short?: string }[]; onChange: (v: string) => void;
  placeholder?: string; bad?: boolean; disabled?: boolean; wide?: boolean;
}> = ({ id, value, options, onChange, placeholder = 'Choose…', bad, disabled, wide }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const current = options.find((o) => o.value === value);
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? options.filter((o) => o.label.toLowerCase().includes(s)) : options;
  }, [q, options]);
  const close = () => { setOpen(false); setQ(''); setAt(0); };
  const pick = (v: string) => { onChange(v); close(); button.current?.focus(); };
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) close(); }}>
      <button ref={button} id={id} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))} className={`${box(bad)} flex items-center justify-between gap-1 text-left`}>
        <span className={`truncate ${current ? '' : 'text-slate-400'}`}>{current ? current.short || current.label : placeholder}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>
      {open && (
        <div className={`absolute z-30 mt-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ${wide ? 'w-72' : 'w-full min-w-[14rem]'}`}>
          <input autoFocus value={q} placeholder="Type to search" aria-label="Search the list" className={box()}
            onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((n) => Math.min(n + 1, found.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => Math.max(n - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); if (found[at]) pick(found[at].value); }
              else if (e.key === 'Escape') { close(); button.current?.focus(); }
            }} />
          <ul role="listbox" className="mt-1 max-h-52 overflow-y-auto">
            {found.map((o, i) => (
              <li key={o.value} role="option" aria-selected={o.value === value}>
                <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.value)}
                  ref={(el) => { if (i === at && el) el.scrollIntoView({ block: 'nearest' }); }}
                  className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-sm ${i === at ? 'bg-[#6050D0]/10' : 'hover:bg-slate-50'} ${o.value === value ? 'font-bold text-[#6050D0]' : 'text-slate-700'}`}>
                  {o.label}
                </button>
              </li>
            ))}
            {!found.length && <li className="px-2.5 py-2 text-sm text-slate-400">Nothing matches.</li>}
          </ul>
        </div>
      )}
    </div>
  );
};

const countryOptions = () => countries().map((c) => ({ value: c.code, label: c.name }));
const dialOptions = () => countries().map((c) => ({ value: c.code, label: `${c.name} (${c.dial})`, short: `${c.code} ${c.dial}` }));

export const PhoneField: React.FC<{ label: string; required?: boolean; value: Phone; onChange: (p: Phone) => void; error?: string; disabled?: boolean }> = ({ label, required, value, onChange, error, disabled }) => {
  const options = useMemo(dialOptions, []);
  return (
    <Labelled label={label} required={required} error={error}>
      {(id) => (
        <div className="flex gap-2">
          <div className="w-28 shrink-0" aria-label="Country code">
            <SearchSelect wide value={value.country} options={options} disabled={disabled} onChange={(country) => onChange({ ...value, country })} />
          </div>
          <input id={id} className={box(!!error)} inputMode="numeric" autoComplete="tel-national" disabled={disabled}
            placeholder={countryByCode(value.country)?.code === 'IN' ? '10 digit number' : 'Number'} value={value.number}
            onChange={(e) => onChange({ ...value, number: e.target.value.replace(/\D/g, '').slice(0, 15) })} />
        </div>
      )}
    </Labelled>
  );
};

/** `bare` leaves out the wrapper, so the fields can share a two-column grid with other fields. */
export const AddressFields: React.FC<{ value: Address; onChange: (a: Address) => void; problems: Problems; prefix: string; disabled?: boolean; bare?: boolean }> = ({ value, onChange, problems, prefix, disabled, bare }) => {
  const options = useMemo(countryOptions, []);
  const e = (k: string) => problems[`${prefix}.${k}`];
  const set = (patch: Partial<Address>) => onChange({ ...value, ...patch });
  const india = value.country === 'IN';
  const fields = (
    <>
      <div className={bare ? 'min-w-0' : 'sm:col-span-2'}>
        <Labelled label="Address" required error={e('address')}>
          {(id) => <input id={id} className={box(!!e('address'))} disabled={disabled} autoComplete="street-address" placeholder="Building, street, area" value={value.address} onChange={(x) => set({ address: x.target.value })} />}
        </Labelled>
      </div>
        <Labelled label="City" required error={e('city')}>
          {(id) => <input id={id} className={box(!!e('city'))} disabled={disabled} autoComplete="address-level2" value={value.city} onChange={(x) => set({ city: x.target.value })} />}
        </Labelled>
        <Labelled label="State" required error={e('state')}>
          {(id) => india
            ? <SearchSelect id={id} bad={!!e('state')} disabled={disabled} value={value.state} placeholder="Choose the state" options={INDIAN_STATES.map((s) => ({ value: s.name, label: s.name }))} onChange={(state) => set({ state })} />
            : <input id={id} className={box(!!e('state'))} disabled={disabled} autoComplete="address-level1" placeholder="State or province" value={value.state} onChange={(x) => set({ state: x.target.value })} />}
        </Labelled>
        <Labelled label="Country" required error={e('country')}>
          {(id) => <SearchSelect id={id} bad={!!e('country')} disabled={disabled} value={value.country} options={options}
            onChange={(country) => set({ country, state: country === value.country ? value.state : '' })} />}
        </Labelled>
        <Labelled label="Pincode" required error={e('pincode')}>
          {(id) => <input id={id} className={box(!!e('pincode'))} disabled={disabled} inputMode={india ? 'numeric' : 'text'} autoComplete="postal-code" value={value.pincode} onChange={(x) => set({ pincode: x.target.value.slice(0, 12) })} />}
        </Labelled>
    </>
  );
  return bare ? fields : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{fields}</div>;
};

let counter = 0;
export const blankBranch = (country: string): Branch => ({
  id: `new${Date.now().toString(36)}${counter++}`, name: '', address: '', city: '', state: '', country: country || 'IN', pincode: '',
});
export const branchHasData = (b: Branch) => !!(b.name || b.address || b.city || b.state || b.pincode || b.phone?.number || b.email);

export const BranchCard: React.FC<{
  index: number; value: Branch; onChange: (b: Branch) => void; onRemove: () => void; problems: Problems; disabled?: boolean; footer?: React.ReactNode;
}> = ({ index, value, onChange, onRemove, problems, disabled, footer }) => {
  const e = (k: string) => problems[`branches.${index}.${k}`];
  return (
    <fieldset className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex items-center justify-between">
        <legend className="float-left text-sm font-black text-slate-900">Branch {index + 1}</legend>
        {!disabled && (
          <button type="button" onClick={() => { if (!branchHasData(value) || window.confirm(`Remove Branch ${index + 1}${value.name ? ` (${value.name})` : ''}? What you typed for it will be lost.`)) onRemove(); }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50">
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
      <Labelled label="Branch name" required error={e('name')}>
        {(id) => <input id={id} data-branch-name className={box(!!e('name'))} disabled={disabled} placeholder="For example, Navi Mumbai" value={value.name} onChange={(x) => onChange({ ...value, name: x.target.value })} />}
      </Labelled>
      <AddressFields bare value={value} prefix={`branches.${index}`} problems={problems} disabled={disabled} onChange={(a) => onChange({ ...value, ...a })} />
      <PhoneField label="Branch contact number" disabled={disabled} error={e('phone')} value={value.phone || { country: value.country, number: '' }} onChange={(phone) => onChange({ ...value, phone })} />
      <Labelled label="Branch email" error={e('email')}>
        {(id) => <input id={id} type="email" className={box(!!e('email'))} disabled={disabled} value={value.email || ''} onChange={(x) => onChange({ ...value, email: x.target.value })} />}
      </Labelled>
      </div>
      {footer}
    </fieldset>
  );
};
