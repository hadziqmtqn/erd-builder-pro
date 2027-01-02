import React, { useState, useMemo } from 'react';
import { useReactFlow, Node } from '@xyflow/react';
import { Search, MapPin, ChevronDown } from 'lucide-react';
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuGroup,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface JumpToNodeProps {
  nodes: Node[];
  className?: string;
  label?: string;
  iconOnly?: boolean;
}

export function JumpToNode({ nodes, className, label = 'Symbol', iconOnly = false }: JumpToNodeProps) {
  const { fitView } = useReactFlow();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Focus input when dropdown opens
  React.useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [open]);

  // Handle escape or other keys if needed
  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    // Prevent dropdown from intercepting keys (especially space and arrows)
    e.stopPropagation();
    if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const filteredNodes = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return nodes;
    
    return nodes.filter(node => {
      const data = node.data as Record<string, any>;
      const name = ((data.name || data.label) || '').toLowerCase();
      // Simple fuzzy match: starts with or includes
      return name.includes(s);
    });
  }, [nodes, search]);

  const handleJump = (node: Node) => {
    setOpen(false);
    setSearch('');

    // Use fitView with a tiny timeout to ensure the UI has updated (dropdown closed)
    // and the viewport is ready for manipulation.
    const x = node.position.x + (node.measured?.width ?? 200) / 2;
    const y = node.position.y + (node.measured?.height ?? 100) / 2;

    setTimeout(() => {
      fitView({ 
        nodes: [{ id: node.id }], 
        duration: 0, // Instant as requested
        padding: 1.5,
        minZoom: 1.2,
        maxZoom: 1.2
      });
    }, 100);
  };

  const trigger = <DropdownMenuTrigger render={
        <Button 
          variant="outline" 
          size={iconOnly ? 'icon' : 'sm'}
          aria-label={`Jump to ${label}`}
          className={cn(
            'rounded-full',
            !iconOnly && "h-8.5 px-3 text-xs font-bold border-border bg-muted/50 hover:bg-muted text-muted-foreground transition-colors",
            className
          )}
        >
          <MapPin className={cn('size-3.5', !iconOnly && 'mr-2')} />
          {!iconOnly && <>
            <span className="hidden sm:inline">Jump to {label}</span>
            <span className="sm:hidden">Jump</span>
            <ChevronDown className="size-3 ml-2 opacity-50" />
          </>}
        </Button>
      } />;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {iconOnly ? <Tooltip>
        <TooltipTrigger render={trigger} />
        <TooltipContent side="right">Jump to {label}</TooltipContent>
      </Tooltip> : trigger}
      <DropdownMenuContent align="start" side={iconOnly ? 'right' : 'bottom'} className="w-[280px] p-0 shadow-float border-border bg-popover">
        <div className="p-3 pb-2" onPointerDown={(e) => e.stopPropagation()}>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <Input aria-label={`Search ${label.toLowerCase()}`} 
              ref={inputRef}
              placeholder={`Search ${label.toLowerCase()}s...`} 
              className="h-8 pl-8 text-xs bg-muted/50 border-none focus-visible:ring-1 focus-visible:ring-primary/50"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleInputKeyDown}
              autoComplete="off"
            />
          </div>
        </div>
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-3 pt-1 text-xs font-bold uppercase text-muted-foreground">
            Showing {filteredNodes.length} of {nodes.length} {label.toLowerCase()}s
          </DropdownMenuLabel>
          <ScrollArea className="h-[250px] px-1 pb-1">
            {filteredNodes.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground italic">
                No matching items found
              </div>
            ) : (
              filteredNodes.map((node) => {
                const d = node.data as Record<string, any>;
                const name = d.name || d.label || 'Unnamed component';
                return (
                  <DropdownMenuItem 
                    key={node.id} 
                    onClick={() => handleJump(node)}
                    className="flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors focus:bg-accent focus:text-accent-foreground rounded-lg mx-1"
                  >
                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: (node.data as Record<string, any>).color || 'var(--muted-foreground)' }} />
                    <span className="text-[13px] font-medium truncate tracking-tight">{name}</span>
                  </DropdownMenuItem>
                );
              })
            )}
          </ScrollArea>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
