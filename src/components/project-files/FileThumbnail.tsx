import type { FileTypeKey } from '@/lib/file-types';
import { cn } from '@/lib/utils';

const LINE = 'fill-foreground/25';
const SOFT = 'fill-foreground/15';

/** A table of an ERD: a header with a dot, and its columns. */
function Table({ x, y, rows, dot }: { x: number; y: number; rows: number; dot: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width="58" height={16 + rows * 7.5} rx="4" className="fill-card stroke-border" />
      <rect x="6" y="5" width="5.5" height="5.5" rx="1.5" className={dot} />
      <rect x="15" y="6" width="27" height="3.5" rx="1.75" className="fill-foreground/55" />
      {Array.from({ length: rows }, (_, row) => (
        <g key={row}><rect x="6" y={15 + row * 7.5} width={18 - (row % 3) * 2} height="3" rx="1.5" className={LINE} /><rect x="42" y={15 + row * 7.5} width="10" height="3" rx="1.5" className={SOFT} /></g>
      ))}
    </g>
  );
}

const Diagram = () => (
  <g>
    <path d="M75 46h12v-4h13M75 102h12V57h13M158 41h25M241 47h8v47h-8" className="fill-none stroke-foreground/40" />
    <Table x={17} y={28} rows={4} dot="fill-feature-erd" />
    <Table x={17} y={84} rows={3} dot="fill-feature-erd" />
    <Table x={100} y={21} rows={5} dot="fill-warning" />
    <Table x={183} y={29} rows={4} dot="fill-success" />
    <Table x={183} y={79} rows={4} dot="fill-success" />
  </g>
);

const Note = () => (
  <g>
    <rect x="52" y="23" width="156" height="130" rx="6" className="fill-card stroke-border" />
    <rect x="67" y="36" width="78" height="6" rx="3" className="fill-feature-notes" />
    {[122, 112, 122].map((width, index) => <rect key={index} x="67" y={52 + index * 7.5} width={width} height="3" rx="1.5" className={LINE} />)}
    {[84, 74, 91].map((width, index) => (
      <g key={index}><rect x="67" y={80 + index * 12} width="7.5" height="7.5" rx="2" className="fill-none stroke-border" /><rect x="80" y={82 + index * 12} width={width} height="3" rx="1.5" className={LINE} /></g>
    ))}
  </g>
);

const Flow = () => (
  <g className="fill-feature-flowchart/6 stroke-feature-flowchart">
    <path d="M130 36v12M72 64h30M158 64h30M130 80v15" className="stroke-foreground/40" />
    <rect x="102" y="20" width="56" height="16" rx="8" />
    <path d="M130 48l28 16-28 16-28-16z" />
    <rect x="21" y="55" width="51" height="18" rx="3" /><rect x="188" y="55" width="51" height="18" rx="3" /><rect x="102" y="95" width="56" height="17" rx="3" />
  </g>
);

const Sketch = () => (
  <g className="fill-none stroke-feature-drawing" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M58 29c48-3 96 2 145 1 2 24-2 47 0 71-49 2-97-2-145 1-3-25 2-48 0-73z" />
    <path d="M57 48c49 2 97-2 146 0M135 48c1 18-1 35 0 54M72 62c16-2 33 1 49 0M72 75c12 2 23-1 35 0M72 88c11-1 22 1 33 0" />
    <path d="M150 63c12 1 23-1 35 0v16c-12 1-23-1-35 0z" />
  </g>
);

const DbClient = () => (
  <g>
    <rect x="34" y="22" width="192" height="130" rx="6" className="fill-card stroke-border" />
    <path d="M34 40h192M82 22v130M130 22v130M178 22v130" className="fill-none stroke-border" />
    {[0, 1, 2, 3].map(column => <rect key={column} x={43 + column * 48} y="29.5" width="24" height="3.5" rx="1.75" className="fill-feature-db-client" />)}
    {Array.from({ length: 24 }, (_, cell) => <rect key={cell} x={43 + (cell % 4) * 48} y={49 + Math.floor(cell / 4) * 13} width={[30, 22, 27, 18][(cell + Math.floor(cell / 4)) % 4]} height="3" rx="1.5" className={LINE} />)}
  </g>
);

const PICTURES: Record<FileTypeKey, () => React.JSX.Element> = { erd: Diagram, notes: Note, flowchart: Flow, drawings: Sketch, 'db-client': DbClient };

/** A drawing of what a file of this type looks like. It is not a picture of the file itself. */
export function FileThumbnail({ type, className }: { type: FileTypeKey; className?: string }) {
  const Picture = PICTURES[type];
  return (
    <span aria-hidden="true" className={cn('block overflow-hidden bg-muted/60 ring-1 ring-border ring-inset', className)}>
      <svg viewBox="0 0 260 128" preserveAspectRatio="xMidYMid slice" className="size-full"><Picture /></svg>
    </span>
  );
}
