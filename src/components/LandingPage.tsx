/** The public page shown to signed-out visitors at "/". */
import React from 'react';
import { BellRing, CheckCircle2, FileClock, GitCompare, ShieldCheck, Users } from 'lucide-react';
import { AmaavigoLogo } from './AmaavigoLogo';

const FEATURES = [
  { icon: FileClock, title: 'Every version kept', text: 'Draft, review, publish and retire policies, with the full history of each one.' },
  { icon: GitCompare, title: 'See what changed', text: 'Approvers compare a new version with the published one before deciding.' },
  { icon: CheckCircle2, title: 'Review and approval', text: 'Nothing reaches employees until an approver publishes it.' },
  { icon: Users, title: 'Acknowledgements', text: 'Track who has read and accepted each published policy.' },
  { icon: BellRing, title: 'Review reminders', text: 'Policies due for re-review are flagged before the date passes.' },
  { icon: ShieldCheck, title: 'Audit trail', text: 'A record of who did what, and when, for your company only.' },
];

export const LandingPage: React.FC = () => (
  <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
    <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
      <AmaavigoLogo size="md" />
      <a href="/login" className="rounded-xl bg-[#6050D0] px-4 py-2 text-sm font-bold text-white hover:bg-[#5243BE]">Sign in</a>
    </header>
    <main className="mx-auto max-w-5xl px-5 pb-20">
      <section className="py-14 text-center">
        <h1 className="mx-auto max-w-3xl text-4xl font-black tracking-tight sm:text-5xl">Document Version Control for company policies</h1>
        <p className="mx-auto mt-4 max-w-2xl text-base text-slate-600">Write, review, publish and track acknowledgement of every policy in one place.</p>
        <a href="/login" className="mt-8 inline-block rounded-xl bg-[#6050D0] px-6 py-3 text-sm font-bold text-white hover:bg-[#5243BE]">Sign in or register your company</a>
      </section>
      <section aria-label="Features" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title} className="rounded-2xl border border-slate-200 bg-white p-5">
            <Icon className="h-5 w-5 text-[#6050D0]" aria-hidden />
            <h2 className="mt-3 text-sm font-black">{title}</h2>
            <p className="mt-1 text-sm text-slate-500">{text}</p>
          </div>
        ))}
      </section>
    </main>
  </div>
);

export default LandingPage;
