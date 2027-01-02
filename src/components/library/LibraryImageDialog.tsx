import { ArrowRight, Trash2 } from 'lucide-react';
import { FileTypeIcon } from '@/components/FileTypeIcon';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { addedBy, addedTo, dayText, RESTORE_DAYS, typeText, whyKept, type LibraryFile, type LibraryItem } from '@/lib/library';
import { formatBytes } from '@/lib/storage-size';
import { LibraryPicture } from './LibraryPicture';

interface LibraryImageDialogProps {
  item: LibraryItem | null;
  onClose: () => void;
  onOpenFile: (file: LibraryFile) => void;
  onDelete: (item: LibraryItem) => void;
}

/** One image: which files use it, and Delete only when it can really be deleted. */
export function LibraryImageDialog({ item, onClose, ...actions }: LibraryImageDialogProps) {
  return (
    <Dialog open={item !== null} onOpenChange={open => { if (!open) onClose(); }}>
      {item && <DialogContent size="4xl" className="md:h-140 md:flex-row"><ImageDetails item={item} {...actions} /></DialogContent>}
    </Dialog>
  );
}

const titleOf = ({ status, files }: LibraryItem) => files.length ? `Image in ${files[0].title}` : status === 'unused' ? 'Unused image' : 'Image in use';
const ROW = 'flex h-9 w-full items-center gap-2 rounded-md px-2 text-left pointer-coarse:h-11';

function ImageDetails({ item, onOpenFile, onDelete }: { item: LibraryItem } & Pick<LibraryImageDialogProps, 'onOpenFile' | 'onDelete'>) {
  const reason = whyKept(item);
  const facts = [['Size', formatBytes(item.bytes)], ['Type', typeText(item.mime_type)], ['Added by', addedBy(item)], ['Added on', dayText(item.created_at)]];
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center bg-muted/40 p-6 max-md:h-52 max-md:flex-none max-md:px-14 max-md:py-4">
        <LibraryPicture item={item} alt="Preview" className="size-auto max-h-full max-w-full rounded-lg object-contain ring-1 ring-foreground/10" />
      </div>
      <div className="flex min-h-0 flex-col border-border max-md:border-t md:w-80 md:shrink-0 md:border-l">
        <DialogTitle className="p-4 pr-14 pb-3 leading-snug font-semibold break-words">{titleOf(item)}</DialogTitle>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          {item.files.length > 0 && (
            <section aria-labelledby="library-used-in" className="grid grid-cols-1 gap-1.5">
              <h3 id="library-used-in" className="text-xs font-medium text-muted-foreground">Used in {item.files.length === 1 ? '1 file' : `${item.files.length} files`}</h3>
              <ul className="-mx-2 grid grid-cols-1">
                {item.files.map(file => (
                  <li key={`${file.type}:${file.uid}`}>
                    {file.is_deleted ? (
                      <span className={ROW}><FileTypeIcon type={file.type} /><span className="min-w-0 flex-1 truncate" title={file.title}>{file.title}</span><span className="text-xs text-muted-foreground">In Trash</span></span>
                    ) : (
                      <button type="button" title={file.title} onClick={() => onOpenFile(file)} className={`${ROW} cursor-pointer outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/55`}>
                        <FileTypeIcon type={file.type} /><span className="min-w-0 flex-1 truncate">{file.title}</span><ArrowRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {item.status === 'unused' && <p className="text-muted-foreground">It was added to <span className="font-medium break-words text-foreground">{addedTo(item)}</span>, but no file shows it anymore.</p>}
          <dl className="grid gap-2.5 border-t border-border pt-4">
            {facts.map(([name, value]) => <div key={name} className="flex justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{name}</dt><dd className="min-w-0 truncate" title={value}>{value}</dd></div>)}
          </dl>
        </div>
        <div className="p-4 pt-0">
          {reason ? <p className="text-muted-foreground">{reason}</p> : <>
            <Button variant="outline" className="w-full text-destructive" onClick={() => onDelete(item)}><Trash2 aria-hidden="true" />Delete image</Button>
            <p className="mt-2 text-center text-[13px] text-muted-foreground">You can restore it for {RESTORE_DAYS} days.</p>
          </>}
        </div>
      </div>
    </>
  );
}
