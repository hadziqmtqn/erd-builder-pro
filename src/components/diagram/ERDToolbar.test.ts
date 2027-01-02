import { ReactFlowProvider } from '@xyflow/react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const installed = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/api', async original => ({ ...await original<typeof import('@/lib/api')>(), isInstalledApp: () => installed.value }));
vi.mock('@/hooks/useRightPanelInset', () => ({ useRightPanelInset: () => ({ ref: () => {}, inset: 0 }) }));

import { ERDToolbar } from './ERDToolbar';

const noop = () => {};
const labels = (props: Record<string, unknown> = {}) => {
  const html = renderToStaticMarkup(h(ReactFlowProvider, null, h(ERDToolbar, {
    isReadOnly: false, isProductionDb: false, isPhone: false, tableCount: 3, onOpenTables: noop, addEntity: noop, isLinking: false, onLinkTables: noop, onImportSQL: noop, onAutoLayout: noop,
    isTextOpen: false, onOpenDBML: noop, onOpenRepository: noop, handleSync: noop, isSyncing: false, handleExportImage: noop,
    zoom: { zoomIn: noop, zoomOut: noop, fitView: noop }, ...props,
  } as Parameters<typeof ERDToolbar>[0])));
  return [...html.matchAll(/<button[^>]*?(?:aria-label="([^"]*)"[^>]*)?>(.*?)<\/button>/gs)]
    .map(([, label, content]) => label ?? content.replace(/<[^>]*>/g, '')).map(label => label.replace(/ \((Ctrl|⌘|⇧).*/, ''));
};
const ZOOM = ['Zoom Out', 'Zoom In', 'Fit View'];

describe('ERD-014.3 toolbar at the bottom of the canvas', () => {
  it('has the tools of a file, and the repository only in the installed app', () => {
    expect(labels()).toEqual(['Add table', 'Link tables', 'Import SQL', 'Edit as text (DBML)', 'Auto Layout', 'Undo', 'Redo', ...ZOOM]);
    installed.value = true;
    expect(labels()).toContain('Repository');
    installed.value = false;
  });

  it('only zooms in a file that cannot be changed', () => {
    expect(labels({ isReadOnly: true })).toEqual(ZOOM);
  });

  it('has the tools of a database', () => {
    expect(labels({ isReadOnly: true, isProductionDb: true })).toEqual(['Sync', 'Auto Layout', 'Export SVG', ...ZOOM]);
  });

  it('has at most four buttons and the sheet with the others on a phone', () => {
    expect(labels({ isPhone: true })).toEqual(['Add table', 'Link tables', 'Undo', 'Fit View', 'More tools']);
    expect(labels({ isPhone: true, isReadOnly: true, onAutoLayout: undefined })).toEqual(['Tables 3', 'Fit View']);
  });
});
