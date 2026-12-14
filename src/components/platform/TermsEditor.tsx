/** Price, billing cycles, modules, limits, trial and inclusions: used for a plan and for one company's own terms. */
import React from 'react';
import { CYCLES, FEATURES, type CycleKey, type PlanTerms } from '../../../shared/billing';
import { Labelled, box } from '../company/CompanyFields';
import { Check } from './ui';

export const emptyTerms = (): PlanTerms => ({
  name: '', description: '', pricePerUser: 0, minimumCharge: 0, setupFee: 0, cycles: [{ key: 'MONTHLY', discountPct: 0 }],
  features: FEATURES.map((f) => f.key), limits: { users: 0, organisations: 1, aiCallsPerMonth: 0, storageGb: 0 },
  trialDays: 0, trialFeatures: [], highlights: [],
});

const NumberBox: React.FC<{ label: string; value: number; onChange: (n: number) => void; hint?: string; decimals?: boolean }> = ({ label, value, onChange, hint, decimals }) => {
  // Keeps what is being typed (such as "12.") and shows an empty box for zero.
  const [text, setText] = React.useState(value ? String(value) : '');
  React.useEffect(() => { if ((Number(text) || 0) !== value) setText(value ? String(value) : ''); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Labelled label={label} hint={hint}>
      {(id) => <input id={id} className={box()} inputMode={decimals ? 'decimal' : 'numeric'} placeholder="0" value={text}
        onChange={(e) => {
          const t = e.target.value.replace(decimals ? /[^\d.]/g : /\D/g, '');
          setText(t);
          onChange(Number(t) || 0);
        }} />}
    </Labelled>
  );
};

const Section: React.FC<{ title: string; note?: string; children: React.ReactNode }> = ({ title, note, children }) => (
  <section className="space-y-3 rounded-2xl border border-slate-200 p-3">
    <div><h3 className="text-sm font-black text-slate-900">{title}</h3>{note && <p className="text-xs text-slate-500">{note}</p>}</div>
    {children}
  </section>
);

export const TermsEditor: React.FC<{ value: PlanTerms; onChange: (t: PlanTerms) => void; forCompany?: boolean }> = ({ value, onChange, forCompany }) => {
  const set = (patch: Partial<PlanTerms>) => onChange({ ...value, ...patch });
  const limit = (k: keyof PlanTerms['limits']) => (n: number) => set({ limits: { ...value.limits, [k]: n } });
  const toggle = (list: string[], key: string, on: boolean) => FEATURES.map((f) => f.key as string).filter((k) => (k === key ? on : list.includes(k)));
  const cycle = (key: CycleKey) => value.cycles.find((c) => c.key === key);
  const [highlights, setHighlights] = React.useState(value.highlights.join('\n'));
  return (
    <div className="space-y-3">
      <Section title="Pricing" note="In Indian rupees (INR), before GST. GST is added on the invoice.">
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberBox decimals label="Price per user per month" value={value.pricePerUser} onChange={(n) => set({ pricePerUser: n })} />
          <NumberBox decimals label="Minimum charge per month" value={value.minimumCharge} onChange={(n) => set({ minimumCharge: n })} hint="0 = none" />
          <NumberBox decimals label="One-time setup fee" value={value.setupFee} onChange={(n) => set({ setupFee: n })} hint="0 = none" />
        </div>
      </Section>
      <Section title="Billing cycles" note="Switch on the cycles you offer. Each can have its own discount.">
        {CYCLES.map((c) => {
          const found = cycle(c.key);
          return (
            <div key={c.key} className="flex flex-wrap items-center gap-3">
              <div className="w-32"><Check checked={!!found} label={c.label} onChange={(on) => set({ cycles: CYCLES.flatMap((x) => (x.key === c.key ? (on ? [{ key: x.key, discountPct: 0 }] : []) : cycle(x.key) ? [cycle(x.key)!] : [])) })} /></div>
              {found && (
                <label className="flex items-center gap-2 text-xs text-slate-600">Discount
                  <input className={`${box()} !w-20`} inputMode="decimal" aria-label={`${c.label} discount percent`} value={found.discountPct || ''} placeholder="0"
                    onChange={(e) => set({ cycles: value.cycles.map((x) => (x.key === c.key ? { ...x, discountPct: Math.min(100, Number(e.target.value.replace(/\D/g, '')) || 0) } : x)) })} />%
                </label>
              )}
            </div>
          );
        })}
      </Section>
      <Section title="Modules" note="A module that is switched off is hidden from the company and blocked on the server.">
        <div className="grid gap-2 sm:grid-cols-2">
          {FEATURES.map((f) => <Check key={f.key} checked={value.features.includes(f.key)} label={f.label} hint={f.about} onChange={(on) => set({ features: toggle(value.features, f.key, on) })} />)}
        </div>
      </Section>
      <Section title="Limits">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberBox label="Most users a company can buy" value={value.limits.users} onChange={limit('users')} hint="0 = no limit" />
          <NumberBox label="Organisations" value={value.limits.organisations} onChange={limit('organisations')} hint="0 = no limit" />
          <NumberBox label="AI calls per month, per organisation" value={value.limits.aiCallsPerMonth} onChange={limit('aiCallsPerMonth')} hint="0 = the server's standard limit (500 unless changed), not unlimited. Every AI feature counts, including the project planner." />
          <NumberBox label="File storage (GB)" value={value.limits.storageGb} onChange={limit('storageGb')} hint="0 = no limit" />
        </div>
      </Section>
      {!forCompany && (
        <Section title="Trial">
          <NumberBox label="Trial days" value={value.trialDays} onChange={(n) => set({ trialDays: n })} hint="0 = no trial" />
        </Section>
      )}
      <Section title="Modules during a trial" note="Leave all unticked to give a trial the same modules as the paid plan.">
        <div className="grid gap-2 sm:grid-cols-2">
          {FEATURES.map((f) => <Check key={f.key} checked={value.trialFeatures.includes(f.key)} label={f.label} onChange={(on) => set({ trialFeatures: toggle(value.trialFeatures, f.key, on) })} />)}
        </div>
      </Section>
      <Section title="Other inclusions" note="One point on each line, such as “Email support”. Shown on the pricing page and in Product info.">
        <textarea className={box()} rows={4} aria-label="Other inclusions" value={highlights}
          onChange={(e) => { setHighlights(e.target.value); set({ highlights: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) }); }} />
      </Section>
    </div>
  );
};
