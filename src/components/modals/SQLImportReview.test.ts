import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SQLImportReview } from './SQLImportReview';

const render = (props: Pick<Parameters<typeof SQLImportReview>[0], 'updated' | 'added'>) => renderToStaticMarkup(
  createElement(SQLImportReview, { ...props, onCancel: vi.fn(), onApply: vi.fn() }),
).replace(/<svg[^>]*lucide-([a-z-]+)[\s\S]*?<\/svg>/g, '[$1]').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();

describe('SQL import review (BUG-144)', () => {
  it('shows what the SQL changes and adds in each table', () => {
    const text = render({
      updated: [{
        name: 'users',
        changes: [
          { name: 'status', before: "VARCHAR(20) NULL DEFAULT 'pending'", after: "VARCHAR(20) NULL DEFAULT 'active'" },
          { name: 'email_idx', after: 'UNIQUE INDEX (email)' },
        ],
      }],
      added: ['posts', 'tags'],
    });
    expect(text).toContain("users — 2 change(s) [arrow-up-down] status VARCHAR(20) NULL DEFAULT 'pending' [arrow-right] VARCHAR(20) NULL DEFAULT 'active' [plus] email_idx UNIQUE INDEX (email)");
    expect(text).toContain('New Tables — 2 brand new table(s) posts tags');
    expect(text).toMatch(/Cancel .*Apply Changes$/);
  });

  it('leaves out the new tables when there are none', () => {
    expect(render({ updated: [], added: [] })).not.toContain('New Tables');
  });
});
