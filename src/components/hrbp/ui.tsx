import React from 'react';
import type { ComponentProps } from 'react';
import { Card as BaseCard } from '../leave/ui';
import { Panel as BasePanel } from '../leave/kit';
export { EmptyState,Field,Notice,useRunner,ConfirmButton,btnDanger } from '../leave/ui';
export { dmy,Pill } from '../leave/kit';
export const input='w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100 disabled:bg-slate-50';
export const field='h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-orange-500 focus:ring-2 focus:ring-orange-100';
export const btnPrimary='inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-700 disabled:opacity-50 transition-colors';
export const btnViolet=btnPrimary;
export const btnGhost='inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors';
export function Card(props:ComponentProps<typeof BaseCard>){return <BaseCard {...props} className={'min-w-0 shadow-sm '+(props.className||'')}/>;}
export function Panel(props:ComponentProps<typeof BasePanel>){return <BasePanel {...props} className={'min-w-0 shadow-sm '+(props.className||'')}/>;}
