import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { loadPublicDocument, type ForbiddenDoc } from '../lib/public-document';
import type { SharePathInfo } from '../lib/urlUtils';

/** Loads the file behind a public link once, before the workspace mounts (BUG-142). */
export function usePublicDocument(shareInfo: SharePathInfo | null) {
  const [publicData, setPublicData] = useState<any>(null);
  const [forbiddenDoc, setForbiddenDoc] = useState<ForbiddenDoc | null>(null);
  const type = shareInfo?.type;
  const uid = shareInfo?.uid;

  const open = useCallback(async (token?: string): Promise<boolean> => {
    if (!type || !uid) return false;
    const result = await loadPublicDocument({ type, uid }, token);
    if ('forbidden' in result) {
      setForbiddenDoc(result.forbidden);
      return false;
    }
    setPublicData(result.data);
    setForbiddenDoc(null);
    return true;
  }, [type, uid]);

  useEffect(() => {
    if (!uid) return;
    open(sessionStorage.getItem(`share_token_${uid}`) || undefined).catch((error: Error) => {
      toast.error(error.message || 'Failed to load shared document');
      setTimeout(() => { window.location.href = '/'; }, 3000);
    });
  }, [open, uid]);

  const unlock = useCallback(async (token: string) => {
    if (!await open(token)) throw new Error('Invalid token');
    sessionStorage.setItem(`share_token_${uid}`, token);
  }, [open, uid]);

  return { publicData, forbiddenDoc, unlock };
}
