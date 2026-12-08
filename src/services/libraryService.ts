/** Browser calls for the File Library (api/_lib/libraryApi.ts). */
import { apiJson, authHeaders } from './apiClient';
import type { LibraryAccess } from '../../shared/libraryRules';

export interface LibraryEntry {
  id: string;
  parentId: string | null;
  ownerId: string;
  ownerName: string;
  kind: 'folder' | 'file';
  name: string;
  createdAt: string;
  /** May this person rename, move, delete or share it. */
  canEdit: boolean;
  size?: number;
  copies?: number;
  access?: LibraryAccess;
  departmentId?: string | null;
  deletedAt?: string;
}

export interface LibraryData {
  entries: LibraryEntry[];
  trash: LibraryEntry[];
  departments: { id: string; name: string }[];
  me: string;
  maxBytes: number;
  trashDays: number;
}

const post = <T,>(action: string, body: Record<string, unknown> = {}) => apiJson<T>(`/api/library/${action}`, body);

export const library = {
  list: () => post<LibraryData>('list'),
  createFolder: (name: string, parentId: string | null) => post('folder', { name, parentId }),
  rename: (id: string, name: string) => post('rename', { id, name }),
  move: (ids: string[], parentId: string | null) => post('move', { ids, parentId }),
  remove: (ids: string[]) => post('delete', { ids }),
  restore: (ids: string[]) => post('restore', { ids }),
  purge: (ids: string[]) => post('purge', { ids }),
  share: (id: string, access: LibraryAccess, departmentId?: string) => post('access', { id, access, departmentId }),
  /** A link that opens the file for an hour, as long as this person may still see it. */
  link: async (id: string) => (await post<{ url: string }>('link', { id })).url,

  async fileData(id: string): Promise<Blob> {
    const res = await fetch(await library.link(id), { cache: 'no-store' });
    if (!res.ok) throw new Error('The file could not be opened.');
    return res.blob();
  },

  async download(id: string): Promise<void> {
    const a = document.createElement('a');
    a.href = `${await library.link(id)}&download=1`;
    a.click();
  },

  async upload(file: File, parentId: string | null, onProgress: (fraction: number) => void): Promise<{ id: string; name: string; duplicates: string[] }> {
    const headers = await authHeaders({ 'Content-Type': 'application/octet-stream' });
    const query = new URLSearchParams({ name: file.name, parentId: parentId || '' });
    // XMLHttpRequest rather than fetch: it reports upload progress.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/library/upload?${query}`);
      Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let json: any = null;
        try { json = JSON.parse(xhr.responseText); } catch { /* a proxy may answer with a page */ }
        if (xhr.status < 300 && json?.success) resolve(json);
        else reject(new Error(json?.error || (xhr.status === 413 ? 'The file is too large for this server.' : `Upload failed (${xhr.status}).`)));
      };
      xhr.onerror = () => reject(new Error('Upload failed. Check your connection.'));
      xhr.send(file);
    });
  },
};
