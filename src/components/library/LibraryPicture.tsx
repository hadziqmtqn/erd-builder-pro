import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { getApiBaseUrl } from '@/lib/api';
import type { LibraryItem } from '@/lib/library';
import { cn } from '@/lib/utils';

/** The image itself, or an icon when the browser cannot show it. */
export function LibraryPicture({ item, alt = '', className }: { item: LibraryItem; alt?: string; className?: string }) {
  const [hasFailed, setHasFailed] = useState(false);
  const src = item.status === 'deleted' ? item.preview_url : `${getApiBaseUrl()}/api/serve/${item.key}`;
  if (!src || hasFailed) return <span className="flex size-full items-center justify-center text-muted-foreground"><ImageOff aria-hidden="true" className="size-5" />{alt && <span className="sr-only">The image did not load</span>}</span>;
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setHasFailed(true)} className={cn('block size-full object-cover', item.status === 'deleted' && 'opacity-60', className)} />;
}
