import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { FileTypeIcon } from '@/components/FileTypeIcon';

export interface FileMentionOption {
  name: string;
  type: 'note' | 'diagram' | 'flowchart' | 'drawing';
  uid: string;
  href: string;
  workspaceName?: string | null;
}

export interface FileMentionMenuProps {
  items: FileMentionOption[];
  query: string;
  command: (item: FileMentionOption) => void;
}

export interface FileMentionMenuRef {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

export const FileMentionMenu = forwardRef<FileMentionMenuRef, FileMentionMenuProps>(function FileMentionMenu(
  { items, query, command },
  ref,
) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useImperativeHandle(ref, () => ({
    onKeyDown: (event) => {
      if (!items.length) return false;

      if (event.key === 'ArrowDown') {
        setSelectedIndex(index => Math.min(index + 1, items.length - 1));
        return true;
      }

      if (event.key === 'ArrowUp') {
        setSelectedIndex(index => Math.max(index - 1, 0));
        return true;
      }

      if (event.key === 'Enter') {
        const item = items[selectedIndex];
        if (!item) return false;
        command(item);
        return true;
      }

      return false;
    },
  }), [command, items, selectedIndex]);

  if (!items.length) return null;

  return (
    <div
      data-file-mention-menu
      className="z-9999 w-72 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-float"
    >
      {items.map((option, index) => {
        return (
          <button
            key={`${option.type}-${option.uid}`}
            type="button"
            data-index={index}
            onPointerDown={(event) => event.preventDefault()}
            onMouseEnter={() => setSelectedIndex(index)}
            onClick={() => command(option)}
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm ${
              index === selectedIndex ? 'bg-accent text-accent-foreground' : 'text-foreground/80 hover:bg-accent'
            }`}
          >
            <FileTypeIcon type={option.type} />
            <span className="min-w-0 truncate">
              <span className="block truncate">{option.name}</span>
              {option.workspaceName && <span className="block truncate text-xs text-muted-foreground">{option.workspaceName}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
});
