import React, { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { pmService } from '../../services/pmService';
import { Loading, useLoad } from '../common/loadUi';
import { Card, btnGhost, useRunner } from '../leave/ui';
import { Empty, GuardedButton, Intro, ResultNote } from './common';
import { SopLine, type SopDetail } from './SopSection';
import type { SopResult } from '../../../shared/pmEngine';

/** A process owner answers only the SOP lines of their own process. They see no ratings. */
export const SopCheckScreen: React.FC<{ id: string; back: () => void }> = ({ id, back }) => {
  const { data, error, loading } = useLoad(() => pmService.get('sop-checks'), []);
  const item = data?.items.find((x: any) => x.id === id);
  return (
    <div className="space-y-4">
      <button className={btnGhost} onClick={back}><ArrowLeft className="w-4 h-4" />Back</button>
      {!data ? <Loading error={error} loading={loading} /> : !item ? <Card><Empty text="This check is closed." /></Card> : <Form item={item} back={back} />}
    </div>
  );
};

const Form: React.FC<{ item: any; back: () => void }> = ({ item, back }) => {
  const [results, setResults] = useState<Record<string, SopResult>>(() => Object.fromEntries(item.items.filter((i: any) => i.result).map((i: any) => [i.key, i.result])));
  const [detail, setDetail] = useState<Record<string, SopDetail>>(() => Object.fromEntries(item.items.map((i: any) => [i.key, { severity: i.severity, action: i.action, note: i.note }])));
  const { busy, note, run } = useRunner();
  const missing = item.items.filter((i: any) => !results[i.key] || (results[i.key] === 'N' && !(detail[i.key]?.severity && (detail[i.key]?.action || '').trim().length >= 5))).map((i: any) => `"${i.text}"`);
  return (
    <>
      <Intro title={`SOP check: ${item.name}`} what={`${item.cycleName}. You own these processes. Your answers go into the review.`} />
      <Card>
        <div className="space-y-3">
          {item.items.map((i: any) => (
            <div key={i.key}>
              <div className="text-xs font-bold text-slate-500">{i.sopTitle}</div>
              <SopLine item={{ key: i.key, sopId: '', sopTitle: i.sopTitle, text: i.text, critical: i.critical, processOwnerUid: '' }} result={results[i.key]} detail={detail[i.key]}
                onResult={(v) => setResults({ ...results, [i.key]: v })} onDetail={(d) => setDetail({ ...detail, [i.key]: d })} />
            </div>
          ))}
        </div>
      </Card>
      <ResultNote note={note} />
      <GuardedButton busy={busy} missing={missing} onClick={() => run(async () => { await pmService.post('review-sop', { id: item.id, sops: results, sopDetail: detail }); back(); }, 'Saved.')}>Save my answers</GuardedButton>
    </>
  );
};
