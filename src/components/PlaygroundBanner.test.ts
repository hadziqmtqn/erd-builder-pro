import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ isPlayground: true }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => auth }));

import { PlaygroundBanner } from './PlaygroundBanner';
import { KeymapTab } from './settings/KeymapTab';

beforeEach(() => { auth.isPlayground = true; });

describe('Playground banner (ERD-012.1)', () => {
  const html = renderToStaticMarkup(createElement(PlaygroundBanner));

  it('says where the files are and that they can be lost', () => {
    expect(html).toContain('Your files stay in this browser only.');
    expect(html).toContain('Clearing its site data deletes them');
  });

  it('offers the export and the sign-up page in a new tab', () => {
    expect(html).toMatch(/<button[^>]*>.*?Export<\/button>/);
    expect(html).toMatch(/<a [^>]*href="https:\/\/www\.erdbuilderpro\.com\/beta"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
  });
});

describe('Keyboard shortcuts in the Playground (ERD-012.1)', () => {
  it.each([[true, false], [false, true]])('lists the AI Assistant shortcut only outside the Playground (playground: %s)', (isPlayground, listed) => {
    auth.isPlayground = isPlayground;
    const html = renderToStaticMarkup(createElement(KeymapTab, {} as any));
    expect(html.includes('AI Assistant')).toBe(listed);
    expect(html).toContain('<kbd');
  });
});
