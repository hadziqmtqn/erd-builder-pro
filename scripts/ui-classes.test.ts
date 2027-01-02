// Keeps the interface on the design system: see docs/agents/ui.md.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface Rule {
  name: string;
  pattern: RegExp;
  /** What to use instead, shown when the check fails. */
  instead: string;
  /** How often a file may still use it. A file that is not listed may not use it at all. */
  allowed?: Record<string, number>;
  /** Only these files are checked. Without it: every component, route and style sheet. */
  files?: RegExp;
}

const UTILITY =
  'bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|from|to|via|divide|outline|shadow|inset-shadow|inset-ring|accent|caret|decoration|placeholder';
const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const COLOR_NAME = new RegExp(`(?<![\\w-])(?:${UTILITY})-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?![\\w-])`, 'g');

const RULES: Rule[] = [
  {
    name: 'raw Tailwind color',
    pattern: COLOR_NAME,
    instead: 'a token of src/index.css, such as text-success, text-destructive or bg-muted',
  },
  {
    name: 'color value in a class',
    pattern: /-\[(?:#|rgb|hsl|oklch|oklab)[^\]]*\]/g,
    instead: 'a token of src/index.css',
  },
  {
    name: 'hex color in a component',
    pattern: /#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?=['"`])/g,
    instead: 'a CSS variable of src/index.css, such as var(--info)',
    files: /^src\/(?:components|routes)\/.*\.tsx$/,
    allowed: {
      // Colors the user picks, and the colors that are stored with an element.
      'src/components/editor/menus/TextBubbleMenu.tsx': 7,
      'src/components/notes/NotesCompanionPane.tsx': 1,
      'src/components/views/FlowchartView.tsx': 5,
      // The picture that is exported.
      'src/components/flowchart/FlowchartExportModal.tsx': 4,
    },
  },
  {
    name: 'text smaller than 12 px',
    pattern: /(?<![\w-])text-\[(?:\d(?:\.\d+)?|1[01](?:\.\d+)?)px\]|(?<![\w-])text-\[0?\.[0-6]\d*rem\]/g,
    instead: 'text-xs (12 px). Only the type of a column may be text-[11.5px]',
    allowed: {
      'src/components/diagram/EntityNode.tsx': 1,
      'src/components/diagram/table-editor/ColumnTypePicker.tsx': 1,
      'src/components/diagram/table-editor/column-row.tsx': 1,
    },
  },
  {
    name: 'corner outside the tokens',
    pattern: /(?<![\w-])rounded(?:-[a-z]{1,2})?-(?:\[[^\]]+\]|xs(?![\w-])|4xl(?![\w-]))|(?<![\w-])rounded(?:-(?:[trblse]|t[lr]|b[lr]))?(?=[\s"'`])/g,
    instead: 'rounded-sm, md, lg, tile, menu, bubble, xl, 2xl, 3xl or full',
    files: /\.tsx$/,
    // Takes the corner of the element around it.
    allowed: { 'src/components/ui/scroll-area.tsx': 1 },
  },
  {
    name: 'shadow outside the tokens',
    pattern: /(?<![\w-])shadow(?:-(?:2xs|xs|sm|md|lg|xl|2xl|inner|\[[^\]]+\])(?![\w-])|(?=[\s"'`]))/g,
    instead: 'shadow-pane, shadow-card, shadow-float or shadow-segment',
    files: /\.tsx$/,
  },
  {
    name: 'transition-all',
    pattern: /(?<![\w-])transition-all(?![\w-])/g,
    instead: 'the property that changes, such as transition-colors or transition-opacity',
  },
  {
    name: 'backdrop-blur',
    pattern: /(?<![\w-])backdrop-blur(?![\w-]*-none)/g,
    instead: 'a solid background, such as bg-pane. Only menus, lists of choices, notifications and comment cards may blur',
    allowed: {
      'src/components/ui/context-menu.tsx': 1,
      'src/components/ui/dropdown-menu.tsx': 2,
      'src/components/ui/select.tsx': 1,
      // Takes the blur away again (Reduce effects).
      'src/index.css': 2,
    },
  },
  {
    name: 'see-through sticky element',
    pattern: /(?<![\w-])sticky(?![\w-])[^"'`]*?\sbg-(?:muted|secondary|accent|[\w-]+\/\d+)(?![\w-])/g,
    instead: 'bg-pane, bg-card or bg-popover, or a color mixed with one of them, because the content scrolls behind it',
  },
  {
    name: 'tap area of its own',
    pattern: /(?<![\w-])(?:before|after):-inset(?:-[xy])?-[\w.[\]]+/g,
    instead: 'nothing: src/index.css enlarges the tap area of every button, and a second one moves it beside the button',
  },
  {
    name: 'native select',
    pattern: /<select[\s>]/g,
    instead: 'Select of src/components/ui/select.tsx',
  },
  {
    name: 'muted text with an opacity',
    pattern: /(?<![\w-])text-muted-foreground\/\d+/g,
    instead: 'text-muted-foreground, because a lighter gray is hard to read',
  },
  {
    name: 'Radix import',
    pattern: /from ['"](?:@radix-ui\/[\w-]+|radix-ui)['"]/g,
    instead: 'Base UI, through src/components/ui',
    allowed: {
      'src/components/diagram/ERDComments.tsx': 1,
      'src/components/editor/menus/TableBubbleMenu.tsx': 1,
      'src/components/editor/menus/TextBubbleMenu.tsx': 1,
      'src/components/ui/hover-card.tsx': 1,
    },
  },
];

interface SourceFile {
  path: string;
  lines: string[];
}

const readSources = (folder: string): SourceFile[] =>
  readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : readSources(path);
    if (!/\.(tsx?|css)$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
    return [{ path, lines: readFileSync(join(ROOT, path), 'utf8').split('\n') }];
  });

/** The uses in each file that has more of them than the rule allows, as `file:line match`. */
function findTooMany({ pattern, files, allowed = {} }: Rule, sources: SourceFile[]): string[] {
  return sources.flatMap(({ path, lines }) => {
    if (files && !files.test(path)) return [];
    const uses = lines.flatMap((line, index) => (line.match(pattern) ?? []).map((use) => `${path}:${index + 1} ${use}`));
    return uses.length > (allowed[path] ?? 0) ? uses : [];
  });
}

describe('classes of the interface', () => {
  const sources = readSources('src');

  it.each(RULES)('$name is not used more than allowed', (rule) => {
    expect(findTooMany(rule, sources), `Use ${rule.instead}. See docs/agents/ui.md.`).toEqual([]);
  });

  it.each(RULES.filter((rule) => rule.allowed))('the exceptions of $name still exist', (rule) => {
    const known = new Set(sources.map(({ path }) => path));
    expect(Object.keys(rule.allowed ?? {}).filter((path) => !known.has(path))).toEqual([]);
  });

  it.each([
    ['raw Tailwind color', '<p className="dark:hover:text-amber-500/80">'],
    ['raw Tailwind color', '<p className="bg-white">'],
    ['color value in a class', '<p className="bg-[#fff]">'],
    ['hex color in a component', "style={{ color: '#123abc' }}"],
    ['text smaller than 12 px', '<p className="text-[11px]">'],
    ['corner outside the tokens', '<p className="rounded-t-[9px]">'],
    ['corner outside the tokens', '<p className="rounded border">'],
    ['shadow outside the tokens', '<p className="hover:shadow-lg">'],
    ['transition-all', '<p className="transition-all">'],
    ['backdrop-blur', '<p className="backdrop-blur-sm">'],
    ['see-through sticky element', '<p className="sticky top-0 bg-success/10">'],
    ['see-through sticky element', '<p className="sticky top-0 bg-muted border-b">'],
    ['tap area of its own', '<button className="after:absolute after:-inset-2">'],
    ['native select', '<select value={value}>'],
    ['muted text with an opacity', '<p className="text-muted-foreground/60">'],
    ['Radix import', "import * as Menu from '@radix-ui/react-menu';"],
  ])('finds a %s in %s', (name, line) => {
    const rule = RULES.find((candidate) => candidate.name === name)!;
    expect(findTooMany(rule, [{ path: 'src/components/Example.tsx', lines: [line] }])).toHaveLength(1);
  });

  it('accepts the classes of the design system', () => {
    const line = '<p className="rounded-tile rounded-t-xl text-xs text-muted-foreground bg-muted/50 shadow-card transition-colors">';
    expect(RULES.flatMap((rule) => findTooMany(rule, [{ path: 'src/components/Example.tsx', lines: [line] }]))).toEqual([]);
  });
});
