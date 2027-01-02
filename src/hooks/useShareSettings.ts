import { useEffect, useState } from 'react';
import type { PaneFile } from '@/lib/file-panes';
import { copyText } from '@/lib/clipboard';
import { notify } from '@/lib/notify';
import { publicLink, readShare, sameShare, saveShare, type ShareDraft, type StoredShare } from '@/lib/share-settings';

interface SharedFile { type: PaneFile['type']; id: string | number; uid: string; stored: StoredShare | null | undefined; onSaved: () => void }

/**
 * The Share form of one open file. Its draft lives with the file row, so a click outside the panel keeps what was filled
 * in; Cancel drops it.
 */
export function useShareSettings({ type, id, uid, stored, onSaved }: SharedFile) {
  const fromServer = [Boolean(stored?.is_public), stored?.share_token ?? '', stored?.expiry_date ?? ''].join('|');
  const [saved, setSaved] = useState(() => readShare(stored));
  const [draft, setDraft] = useState(saved);
  const [isSaving, setIsSaving] = useState(false);
  // Another file, or settings that someone else changed.
  useEffect(() => {
    const next = readShare(stored);
    setSaved(next);
    setDraft(next);
  }, [type, uid, fromServer]);

  const link = publicLink(type, uid);
  const save = async (): Promise<boolean> => {
    setIsSaving(true);
    try {
      const next = readShare(await saveShare(type, id, draft));
      const isNewLink = next.isPublic && !saved.isPublic;
      setSaved(next);
      setDraft(next);
      onSaved();
      if (isNewLink && await copyText(link)) notify.success('Public link copied');
      else notify.success(next.isPublic ? 'Share settings saved' : 'Public access is off');
      return true;
    } catch (error) {
      console.warn('[Share]', error);
      notify.error('Share settings were not saved', { description: 'The server did not answer. Nothing was changed.', action: { label: 'Try again', onClick: () => { void save(); } } });
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  return {
    saved, draft, link, isSaving, save,
    hasChanges: !sameShare(saved, draft),
    change: (fields: Partial<ShareDraft>) => setDraft(current => ({ ...current, ...fields })),
    reset: () => setDraft(saved),
  };
}

export type ShareSettings = ReturnType<typeof useShareSettings>;
