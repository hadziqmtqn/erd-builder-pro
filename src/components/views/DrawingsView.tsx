import React from 'react';
import { OpeningFile } from '@/components/OpeningFile';
import ExcalidrawEditor from '../ExcalidrawEditor';

interface DrawingsViewProps {
  activeDrawingId: number | string | null;
  activeDrawing: any;
  handleDrawingChange: (data: string) => void;
  deleteDrawing: (id: number | string) => Promise<void>;
  isReadOnly?: boolean;
  isLoading?: boolean;
  commentsEnabled?: boolean;
}

export const DrawingsView = React.memo(({
  activeDrawingId,
  activeDrawing,
  handleDrawingChange,
  deleteDrawing,
  isReadOnly = false,
  isLoading = false,
  commentsEnabled = false,
}: DrawingsViewProps) => {
  // Only show full loader if we are loading AND don't have the drawing data yet.
  const showLoader = isLoading && !activeDrawing;

  if (showLoader) {
    return (
      <OpeningFile name={activeDrawing?.title} />
    );
  }


  if (!activeDrawing) return null;

  return (
    <div className="file-page min-h-0 flex-1">
      <ExcalidrawEditor 
        key={activeDrawingId} 
        drawing={activeDrawing} 
        onChange={handleDrawingChange} 
        onDelete={deleteDrawing} 
        isReadOnly={isReadOnly}
        commentsEnabled={commentsEnabled}
      />
    </div>
  );
});
