import { useStore } from '@xyflow/react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { Capsule, CapsuleButton } from '@/components/ui/capsule';

export interface ERDZoom { zoomIn: () => void; zoomOut: () => void; fitView: () => void }

/** The zoom of a canvas. On a narrow one only Fit View is left. */
export function ERDZoomBar({ zoom: { zoomIn, zoomOut, fitView } }: { zoom: ERDZoom }) {
  const percentage = useStore(state => Math.round(state.transform[2] * 100));
  return (
    <Capsule role="toolbar" aria-label="Zoom">
      <span className="contents @max-[34rem]/tools:hidden">
        <CapsuleButton size="bar-icon" aria-label="Zoom Out" title="Zoom Out" onClick={zoomOut}><Minus /></CapsuleButton>
        <span className="w-10 text-center text-xs tabular-nums" aria-label={`Zoom ${percentage}%`}>{percentage}%</span>
        <CapsuleButton size="bar-icon" aria-label="Zoom In" title="Zoom In" onClick={zoomIn}><Plus /></CapsuleButton>
      </span>
      <CapsuleButton size="bar-icon" aria-label="Fit View" title="Fit View" onClick={fitView}><Maximize /></CapsuleButton>
    </Capsule>
  );
}
