import type { ReactNode } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/** An info icon that shows a description on hover or focus, so settings pages stay short. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Info className="size-3.5" />
          </button>
        }
      />
      <TooltipContent className="block max-w-xs space-y-1.5 text-left leading-relaxed">{children}</TooltipContent>
    </Tooltip>
  );
}
