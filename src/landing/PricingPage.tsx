import React from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { cycleLabel, featureLabel, inr, type PublicPlan } from '../../shared/billing';
import { Rich, usePlans, useT } from './content';
import { PageHero, goToLogin } from './Layout';

const limits = (p: PublicPlan) => [
  p.limits.users ? `Up to ${p.limits.users} users` : '',
  p.limits.organisations ? `${p.limits.organisations} organisation${p.limits.organisations === 1 ? '' : 's'}` : '',
  p.limits.aiCallsPerMonth ? `${p.limits.aiCallsPerMonth} AI calls a month` : '',
  p.limits.storageGb ? `${p.limits.storageGb} GB file storage` : '',
].filter(Boolean);

/** The plans published by the platform administrator (Platform administration > Plans & billing). */
export const PricingPage: React.FC = () => {
  const t = useT();
  const plans = usePlans() || [];
  return (
    <>
      <PageHero kicker={t('pricing.hero.kicker')} title={<Rich text={t('pricing.hero.title')} />} text={t('pricing.hero.text')} />
      <section className="lp-section">
        <div className="lp-plans">
          {plans.map((p) => (
            <article key={p.id} className={`lp-plan ${p.popular ? 'is-popular' : ''}`}>
              {p.popular && <span className="lp-plan-tag">{t('pricing.popular')}</span>}
              <h2>{p.name}</h2>
              {p.description && <p className="lp-plan-about">{p.description}</p>}
              <div className="lp-plan-price"><b>{inr(p.pricePerUser)}</b> <span>{t('pricing.per')}</span></div>
              <ul className="lp-plan-terms">
                {p.cycles.map((c) => <li key={c.key}>{cycleLabel(c.key)}{c.discountPct ? `: ${c.discountPct}% off` : ''}</li>)}
                {p.minimumCharge > 0 && <li>Minimum {inr(p.minimumCharge)} a month</li>}
                {p.setupFee > 0 && <li>One-time setup fee {inr(p.setupFee)}</li>}
                {p.trialDays > 0 && <li>{p.trialDays} day free trial</li>}
              </ul>
              <button type="button" className="lp-btn lp-btn-primary" onClick={goToLogin}>{t('pricing.button')} <ArrowRight size={16} /></button>
              <ul className="lp-plan-list">
                {[...p.features.map(featureLabel), ...limits(p), ...p.highlights].map((x) => <li key={x}><Check size={14} /> {x}</li>)}
              </ul>
            </article>
          ))}
        </div>
        <p className="lp-plan-note">{t('pricing.note')}</p>
      </section>
    </>
  );
};
