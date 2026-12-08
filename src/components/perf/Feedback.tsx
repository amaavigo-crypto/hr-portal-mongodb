import React, { useState } from 'react';
import { Heart, Lock, MessageSquare, Send, StickyNote } from 'lucide-react';
import { Card, EmptyState, Field, Notice, Segmented, btnGhost, btnPrimary, input, useRunner } from '../leave/ui';
import { PageHead, Pill, dmy } from '../leave/kit';
import { Loading, useLoad } from '../common/loadUi';
import { Avatar, perf } from './kit';

type Mode = 'praise' | 'feedback' | 'request' | 'note';

export const Feedback: React.FC = () => {
  const [about, setAbout] = useState('');
  const { data, error, loading, reload } = useLoad(() => perf.get('feedback', { uid: about || undefined }), [about]);
  const [mode, setMode] = useState<Mode>('praise');
  const [f, setF] = useState({ toUid: '', category: '', message: '', visibility: 'PUBLIC', requestId: '' });
  const { busy, note, run } = useRunner();
  if (!data) return <Loading error={error} loading={loading} />;
  const cats: string[] = data.categories;
  const send = () => run(async () => {
    if (mode === 'praise') await perf.post('praise', { toUid: f.toUid, category: f.category || cats[0], message: f.message, visibility: f.visibility });
    else if (mode === 'feedback') await perf.post('feedback-give', { toUid: f.toUid, message: f.message, requestId: f.requestId });
    else if (mode === 'request') await perf.post('feedback-request', { askedUid: f.toUid, message: f.message });
    else await perf.post('note', { aboutUid: f.toUid, message: f.message });
    setF({ toUid: '', category: '', message: '', visibility: 'PUBLIC', requestId: '' });
    reload();
  }, mode === 'praise' ? 'Praise sent' : mode === 'request' ? 'Request sent' : mode === 'note' ? 'Note saved' : 'Feedback sent');
  const people = mode === 'note' ? data.reports : data.people;
  const kindPill = (k: string) => k === 'NOTE' ? <Pill tone="amber">Internal note · managers + HR</Pill> : k === 'FEEDBACK' ? <Pill>Private feedback</Pill> : <Pill tone="green">Praise</Pill>;
  return (
    <div className="space-y-5">
      <PageHead title="Continuous feedback" subtitle="Say it now, not once a year. Praise is public, feedback is private, internal notes are only for managers and HR. All of it shows up in the review." />
      {data.requests.length > 0 && (
        <Notice tone="info">
          <div className="font-bold mb-1">Feedback asked of you</div>
          {data.requests.map((r: any) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2 py-1"><span>About <strong>{r.aboutName}</strong>{r.message ? ` — “${r.message}”` : ''}</span>
              <button className={btnGhost} onClick={() => { setMode('feedback'); setF({ ...f, toUid: r.aboutUid, requestId: r.id }); }}>Answer</button></div>
          ))}
        </Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <h2 className="text-lg font-bold text-slate-900">Praise wall</h2>
          {data.wall.length === 0 ? <Card><EmptyState icon={Heart} title="No praise yet" text="Be the first to recognise someone." /></Card> : data.wall.map((p: any) => (
            <Card key={p.id}>
              <div className="flex flex-wrap items-center gap-3"><Avatar name={p.fromName} /><div className="min-w-0 flex-1"><div className="text-sm"><strong>{p.fromName}</strong> praised <strong>{p.toName}</strong></div><div className="text-xs text-slate-500">{dmy(p.at)} · {p.visibility === 'TEAM' ? 'Their team' : 'Everyone'}</div></div><Pill tone="violet">{p.category}</Pill></div>
              <p className="mt-3 text-sm text-slate-800">“{p.message}”</p>
              <button className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-rose-600" onClick={() => run(async () => { await perf.post('like', { id: p.id }); reload(); })}><Heart className="w-3.5 h-3.5" />{(p.likes || []).length || ''} Like</button>
            </Card>
          ))}
        </div>
        <div className="space-y-5 lg:col-span-2">
          <Card title="Give or ask">
            <div className="space-y-3">
              <Segmented size="sm" value={mode} onChange={(v) => setMode(v)} options={[{ value: 'praise', label: 'Praise' }, { value: 'feedback', label: 'Feedback' }, { value: 'request', label: 'Ask' }, ...(data.reports.length ? [{ value: 'note' as const, label: 'Note' }] : [])]} />
              <p className="text-xs text-slate-500">{mode === 'praise' ? 'Public recognition with a badge. They get an email.' : mode === 'feedback' ? 'Private: only they, their manager and HR see it.' : mode === 'request' ? 'Ask someone for feedback about you.' : 'Internal note about someone in your team. They never see it.'}</p>
              <Field label={mode === 'request' ? 'Ask' : mode === 'note' ? 'About' : 'To'}>
                <select className={input} value={f.toUid} onChange={(e) => setF({ ...f, toUid: e.target.value })}><option value="">Choose a person</option>{people.map((p: any) => <option key={p.uid} value={p.uid}>{p.name}{p.department ? ` · ${p.department}` : ''}</option>)}</select>
              </Field>
              {mode === 'praise' && (
                <Field label="Badge"><div className="flex flex-wrap gap-1.5">{cats.map((c) => <button key={c} type="button" onClick={() => setF({ ...f, category: c })} className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${(f.category || cats[0]) === c ? 'bg-violet-100 border-violet-300 text-violet-800' : 'bg-white border-slate-200 text-slate-600'}`}>{c}</button>)}</div></Field>
              )}
              <Field label="Message"><textarea className={input} rows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
              {mode === 'praise' && <Field label="Who can see it"><select className={input} value={f.visibility} onChange={(e) => setF({ ...f, visibility: e.target.value })}><option value="PUBLIC">Everyone</option><option value="TEAM">Only their department</option></select></Field>}
              {note && <Notice tone={note.tone === 'error' ? 'error' : 'ok'}>{note.text}</Notice>}
              <button className={`${btnPrimary} w-full`} disabled={busy || !f.toUid} onClick={send}><Send className="w-4 h-4" />{mode === 'praise' ? 'Send praise' : mode === 'request' ? 'Send request' : mode === 'note' ? 'Save note' : 'Send feedback'}</button>
            </div>
          </Card>
          <Card title={<span className="inline-flex items-center gap-2"><Lock className="w-4 h-4 text-slate-500" />Private to you</span>} subtitle="Feedback you received.">
            {data.mine.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
              <ul className="divide-y divide-slate-100">{data.mine.map((x: any) => <li key={x.id} className="py-2.5"><div className="flex flex-wrap gap-2 items-center">{kindPill(x.kind)}<span className="text-xs text-slate-500">{x.fromName} · {dmy(x.at)}</span></div><div className="text-sm mt-1">{x.message}</div></li>)}</ul>
            )}
          </Card>
          {data.reports.length > 0 && (
            <Card title={<span className="inline-flex items-center gap-2"><StickyNote className="w-4 h-4 text-slate-500" />About someone in your team</span>}>
              <select aria-label="Team member" className={`${input} mb-3`} value={about} onChange={(e) => setAbout(e.target.value)}><option value="">Choose a person</option>{data.reports.map((p: any) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select>
              {about && (data.about.length === 0 ? <p className="text-sm text-slate-500">No private feedback or notes.</p> : (
                <ul className="divide-y divide-slate-100">{data.about.map((x: any) => <li key={x.id} className="py-2.5"><div className="flex flex-wrap gap-2 items-center">{kindPill(x.kind)}<span className="text-xs text-slate-500">{x.fromName} · {dmy(x.at)}</span></div><div className="text-sm mt-1">{x.message}</div></li>)}</ul>
              ))}
            </Card>
          )}
          <Card title={<span className="inline-flex items-center gap-2"><MessageSquare className="w-4 h-4 text-slate-500" />Given by you</span>}>
            {data.given.length === 0 ? <p className="text-sm text-slate-500">Nothing yet.</p> : <ul className="divide-y divide-slate-100">{data.given.slice(0, 8).map((x: any) => <li key={x.id} className="py-2 text-sm"><div className="flex gap-2 items-center">{kindPill(x.kind)}<span className="text-xs text-slate-500">to {x.toName} · {dmy(x.at)}</span></div><div className="text-slate-700 mt-0.5">{x.message}</div></li>)}</ul>}
          </Card>
        </div>
      </div>
    </div>
  );
};
