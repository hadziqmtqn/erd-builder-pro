import { apiFetch } from './api';

function toDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The image could not be read.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Stores an already compressed note image and returns the address for its `src`. A guest has no server storage, so the
 * image stays inside the note (ERD-012.1).
 */
export async function storeNoteImage(file: File, documentUid?: string | null): Promise<string> {
  if (sessionStorage.getItem('auth_mode') === 'guest') return toDataUrl(file);

  const formData = new FormData();
  formData.append('image', file);
  formData.append('feature', 'notes');
  if (documentUid) formData.append('document', documentUid);

  const response = await apiFetch('/api/upload', { method: 'POST', body: formData, credentials: 'include' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Upload failed');
  if (!data.url) throw new Error('Upload did not return an image URL');
  // Older servers can return the URL with escaped newlines.
  return data.url.replace(/\\n/g, '').replace(/\\r/g, '').trim();
}
