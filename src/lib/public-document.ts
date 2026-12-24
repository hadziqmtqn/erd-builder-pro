import { apiFetch } from './api';
import type { SharePathInfo } from './urlUtils';

export interface ForbiddenDoc {
  title?: string;
  message?: string;
  status: number;
}

export type PublicDocumentResult = { data: any } | { forbidden: ForbiddenDoc };

const API_FEATURE: Record<string, string> = { erd: 'diagrams', notes: 'notes', drawings: 'drawings', flowchart: 'flowcharts' };

/** A 401 from these requests asks for the link's access token; it says nothing about the visitor's own session. */
export const isPublicDocumentRequest = (url: string): boolean => /^[^?#]*\/api\/[a-z]+\/public\//.test(url);

export async function loadPublicDocument({ type, uid }: SharePathInfo, token?: string): Promise<PublicDocumentResult> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['x-share-token'] = token;

  const res = await apiFetch(`/api/${API_FEATURE[type]}/public/${uid}`, { headers, credentials: 'include' });
  if (res.ok) return { data: await res.json().catch(() => { throw new Error('Received invalid response from server'); }) };

  const body = await res.json().catch(() => ({}));
  // Without a title and message, ForbiddenView asks for the access token; a wrong one is reported next to the field.
  if (res.status === 401) return { forbidden: { status: 401 } };
  const message = body.error || 'Document not found or access denied';
  if (res.status !== 403 && res.status !== 404) throw new Error(message);
  return { forbidden: { title: res.status === 404 ? 'Not Found' : 'Access Denied', message, status: res.status } };
}
