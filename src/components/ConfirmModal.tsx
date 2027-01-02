import { useEffect, useId, useState, type ReactNode } from 'react';
import { Loader2, TriangleAlert, type LucideIcon } from 'lucide-react';
import {
  AlertDialog, AlertDialogAction, AlertDialogBody, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogMedia, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertText } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';

export interface ConfirmItem { key: string; name: string; note?: string; icon?: LucideIcon; iconClass?: string }

interface ConfirmModalProps {
  isOpen: boolean;
  /** A question with the name of what it is about, such as "Delete Toko Online forever?" */
  title: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  /** With a promise the dialog stays open and busy until it is settled. `false`, a rejection or the reason as a text means that nothing happened. */
  onConfirm: () => unknown;
  onCancel: () => void;
  /** `danger` is for what cannot be taken back; only then the button is solid red. */
  variant?: 'danger' | 'warning' | 'info' | 'success';
  icon?: LucideIcon | null;
  /** The files that it concerns. */
  items?: ConfirmItem[];
  /** This text has to be typed first. */
  confirmWord?: string;
  /** The button while it runs, such as "Deleting…". */
  runningText?: string;
  /** What to say when it did not work. The dialog then stays open. */
  failure?: { title: string; description?: string };
  /** A third choice between the two, such as "Discard changes". */
  alternative?: { label: string; onSelect: () => void };
  /** Options that belong to the action. */
  children?: ReactNode;
}

const DEFAULT_ICON = { danger: TriangleAlert, warning: TriangleAlert, info: null, success: null } as const;
const MEDIA = {
  danger: 'bg-destructive/13 text-destructive', warning: 'bg-warning/13 text-warning', info: '', success: 'bg-success/13 text-success',
} as const;

/** The one question before something that Undo cannot bring back, or that other people notice. Everything else just happens, with Undo in its message. */
export default function ConfirmModal({
  isOpen, title, message, confirmText = 'Delete', cancelText = 'Cancel', onConfirm, onCancel, variant = 'danger', icon, items, confirmWord,
  runningText, failure = { title: 'Nothing was changed', description: 'The server did not answer. Try again.' }, alternative, children,
}: ConfirmModalProps) {
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<'idle' | 'running' | 'failed'>('idle');
  const [reason, setReason] = useState('');
  const wordId = useId();
  useEffect(() => { if (isOpen) { setTyped(''); setStatus('idle'); } }, [isOpen]);

  const isRunning = status === 'running';
  const isBlocked = isRunning || Boolean(confirmWord && typed !== confirmWord && typed.trim() !== confirmWord);
  const Icon = icon === undefined ? DEFAULT_ICON[variant] : icon;

  const confirm = async () => {
    if (isBlocked) return;
    const result = onConfirm();
    if (!(result instanceof Promise)) return;
    setStatus('running');
    const answer = await result.catch(() => false);
    setReason(typeof answer === 'string' ? answer : '');
    setStatus(answer === false || typeof answer === 'string' ? 'failed' : 'idle');
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={open => { if (!open && !isRunning) onCancel(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          {Icon && <AlertDialogMedia className={MEDIA[variant]}><Icon aria-hidden="true" /></AlertDialogMedia>}
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{message}</AlertDialogDescription>
        </AlertDialogHeader>
        {(items?.length || children || confirmWord || status === 'failed') && (
          <AlertDialogBody>
            {items && items.length > 0 && (
              <ul aria-label="Files" className="grid max-h-50 overflow-y-auto rounded-2xl bg-inset-surface p-1.5 text-sm ring-1 ring-border ring-inset">
                {items.map(({ key, name, note, icon: ItemIcon, iconClass }) => (
                  <li key={key} className="flex h-8 items-center gap-2 px-1.5">
                    {ItemIcon && <ItemIcon className={`size-4 shrink-0 ${iconClass ?? ''}`} aria-hidden="true" />}
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {note && <span className="text-xs text-muted-foreground">{note}</span>}
                  </li>
                ))}
              </ul>
            )}
            {children}
            {confirmWord && (
              <div className="grid gap-1.5">
                <label htmlFor={wordId} className="text-sm font-medium">Type <span className="font-mono break-all">{confirmWord}</span> to confirm</label>
                <Input id={wordId} autoComplete="off" spellCheck={false} disabled={isRunning} value={typed} onChange={event => setTyped(event.target.value)}
                  onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void confirm(); } }} />
              </div>
            )}
            {status === 'failed' && <Alert variant="destructive"><AlertText title={failure.title}>{reason || failure.description}</AlertText></Alert>}
          </AlertDialogBody>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isRunning}>{cancelText}</AlertDialogCancel>
          {alternative && <AlertDialogAction variant="destructive" disabled={isRunning} onClick={alternative.onSelect}>{alternative.label}</AlertDialogAction>}
          <AlertDialogAction isDestructive={variant === 'danger'} disabled={isBlocked} onClick={() => void confirm()}>
            {isRunning && <Loader2 className="animate-spin" aria-hidden="true" />}
            {isRunning ? runningText ?? confirmText : status === 'failed' ? 'Try again' : confirmText}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
