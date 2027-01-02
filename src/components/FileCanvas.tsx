import type { ReactNode } from 'react';

/** What a canvas file puts in its `FileBox`. `src/index.css` paints it behind the file row and the top bar. */
export function FileCanvas({ children }: { children: ReactNode }) {
  return <div className="file-canvas relative flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>;
}
