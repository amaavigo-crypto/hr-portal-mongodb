import { apiJson } from './apiClient';

export interface AssistantSource { kind: 'data' | 'policy'; label: string }
export interface AssistantReply { success: boolean; id: string; answer: string; sources: AssistantSource[]; unsure: boolean; off?: boolean; limited?: boolean; error?: string }
export interface Nudge { id: string; date: string; title: string; count: number; sections: { heading: string; lines: string[] }[] }
/** Ask HR calls. Server side: api/_lib/assistantApi.ts. */
export const assistantService = {
  ask: (question: string, history: { role: 'user' | 'assistant'; content: string }[]) => apiJson<AssistantReply>('/api/assistant/ask', { question, history }),
  feedback: (id: string, helpful: boolean) => apiJson('/api/assistant/feedback', { id, helpful }),
  askHr: (question: string, id?: string) => apiJson<{ success: boolean; sent: boolean; message: string; error?: string }>('/api/assistant/ask-hr', { question, id }),
  /** The daily summary the watcher prepared for this person (today or yesterday), or null. */
  nudge: () => apiJson<{ success: boolean; nudge: Nudge | null }>('/api/assistant/nudge', {}),
  nudgeSeen: (id: string) => apiJson<{ success: boolean }>('/api/assistant/nudge-seen', { id }),
};
