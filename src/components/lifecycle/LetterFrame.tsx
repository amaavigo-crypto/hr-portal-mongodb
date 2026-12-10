import React from 'react';
import { letterDocument } from '../../../shared/letterHtml';

/** Shows an HTML letter in a sandboxed frame: no scripts, no access to the app. */
export const LetterFrame: React.FC<{ html: string; refNo?: string; height?: number; title?: string }> = ({ html, refNo, height = 640, title = 'Letter preview' }) => (
  <iframe title={title} sandbox="" srcDoc={letterDocument(html, { ref: refNo })} className="w-full rounded-lg border border-slate-200 bg-white" style={{ height }} />
);
