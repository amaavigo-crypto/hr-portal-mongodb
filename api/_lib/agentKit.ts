/**
 * Shared kit for the Ask HR assistant.
 *
 *  - Run: one question's state (who is asking and the facts the model was given)
 *  - give(): returns a tool result to the model and records it as a fact (numbers in answers must come from facts)
 */
import { adminDb } from './firebaseAdmin.js';
import { type AuthContext } from './authContext.js';

export type Result = { status: number; json: any };
export const db = () => adminDb();
export const str = (v: unknown, max = 500) => (v === undefined || v === null ? '' : String(v)).trim().slice(0, max);
/** The Ask HR panel shows plain text, so markdown the model slips in (bold, headings, code ticks, "* " bullets) is removed. */
export const plainText = (s: string) => s
  .replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1').replace(/`([^`\n]+)`/g, '$1')
  .replace(/^\s{0,3}#{1,6}\s+/gm, '').replace(/^(\s*)[*•]\s+/gm, '$1- ').replace(/\*\*/g, '');

export interface Source { kind: 'data' | 'policy'; label: string }

export interface Run {
  ctx: AuthContext;
  cid: string;
  sources: Map<string, Source>;
  facts: string[];
  tools: string[];
}

export const give = (r: Run, tool: string, source: Source | null, data: any) => {
  r.tools.push(tool);
  if (source) r.sources.set(`${source.kind}:${source.label}`, source);
  const text = JSON.stringify(data);
  r.facts.push(text);
  return text.length > 7000 ? text.slice(0, 7000) : text;
};
