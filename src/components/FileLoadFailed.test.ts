import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FileLoadFailed } from './FileLoadFailed';

const show = (kind: 'DB Client' | 'flowchart', reason: 'missing' | 'failed') =>
  renderToStaticMarkup(createElement(FileLoadFailed, { kind, reason, onRetry: () => {} }));

it('names the kind of file and offers "Try again" only when it could not be loaded (BUG-204, BUG-227)', () => {
  expect(show('DB Client', 'failed')).toContain('Could not load this DB Client');
  expect(show('DB Client', 'failed')).toContain('Try again');
  expect(show('DB Client', 'missing')).toContain('DB Client not found');
  expect(show('DB Client', 'missing')).not.toContain('Try again');
  expect(show('flowchart', 'missing')).toContain('Flowchart not found');
});
