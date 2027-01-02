import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export const PAGE_SIZES = [10, 20, 50, 100];
export const DEFAULT_PAGE_SIZE = 20;

interface ProjectFilesPaginationProps {
  page: number;
  perPage: number;
  total: number;
  onPage: (page: number) => void;
  onPerPage: (perPage: number) => void;
}

/** Left out while everything fits on one page. */
export function ProjectFilesPagination({ page, perPage, total, onPage, onPerPage }: ProjectFilesPaginationProps) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (total <= Math.min(perPage, DEFAULT_PAGE_SIZE) && page === 1) return null;
  return (
    <nav aria-label="Pages" className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-1 text-[13px] text-muted-foreground">
      <div className="flex items-center gap-2">
        <span id="rows-per-page-label">Files per page</span>
        <Select value={String(perPage)} onValueChange={value => value && onPerPage(Number(value))}>
          <SelectTrigger aria-labelledby="rows-per-page-label" className="w-19"><SelectValue>{perPage}</SelectValue></SelectTrigger>
          <SelectContent>{PAGE_SIZES.map(size => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular-nums">Page {Math.min(page, pages)} of {pages}</span>
        <Button variant="outline" size="icon" className="pointer-coarse:size-11" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(Math.min(page, pages + 1) - 1)}><ChevronLeft className="size-4" /></Button>
        <Button variant="outline" size="icon" className="pointer-coarse:size-11" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight className="size-4" /></Button>
      </div>
    </nav>
  );
}
