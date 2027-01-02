import { Pin, PinOff } from 'lucide-react';
import { fileKey, type ListedFile } from '@/lib/listed-file';
import { notify } from '@/lib/notify';
import { setPinned, usePinnedFiles } from '@/lib/pinned-files';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { useIsMobile } from './use-mobile';
import type { FileAction } from './useFileActions';

/** "Pin to sidebar" or "Unpin" for a file, in every menu of a file; null where files cannot be pinned. */
export function usePinAction() {
  const pins = usePinnedFiles();
  const isPhone = useIsMobile();
  const { isGuest, isOnline } = useWorkspace();
  return (file: ListedFile): FileAction | null => {
    if (!pins) return null;
    const isPinned = pins.some(pin => fileKey(pin) === fileKey(file));
    // The sidebar of a phone is closed, so only there a message has to say that it worked.
    const change = async () => { if (await setPinned(file, !isPinned) && isPhone) notify.success(isPinned ? 'Unpinned' : 'Pinned to sidebar', { id: `pin:${fileKey(file)}` }); };
    return { key: 'pin', label: isPinned ? 'Unpin' : 'Pin to sidebar', icon: isPinned ? PinOff : Pin, disabled: !isOnline && !isGuest, onSelect: () => void change() };
  };
}
