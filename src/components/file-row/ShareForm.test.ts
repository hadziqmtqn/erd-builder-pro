import { afterEach, describe, expect, it, vi } from 'vitest';
import { elements, run, step } from '@/lib/testing-react';
import { ShareForm } from './ShareForm';

const saved = { isPublic: true, code: '', days: '' };
async function submit(draft: typeof saved) {
  const save = vi.fn(async () => true);
  const onClose = vi.fn();
  const settings = { saved, draft, link: 'https://erd.example/view/note/n1', isSaving: false, hasChanges: true, save, change: vi.fn(), reset: vi.fn() };
  const { result } = await run(() => ShareForm({ name: 'Plan', settings, isOnline: true, onClose }));
  await step(() => elements(result.current).find(({ type }) => type === 'form')!.props.onSubmit({ preventDefault() {} }));
  return { save, onClose };
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('ERD-014.2 Share form', () => {
  it('turns a link off, whatever its hidden Duration holds', async () => {
    const { save, onClose } = await submit({ ...saved, isPublic: false, days: 'abc' });
    expect(save).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not save a public link with an invalid Duration', async () => {
    expect((await submit({ ...saved, days: 'abc' })).save).not.toHaveBeenCalled();
  });
});
