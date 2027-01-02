import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, step } from '@/lib/testing-react';
import { useFileProject, type FileProjectOptions } from './useFileProject';

afterEach(() => vi.unstubAllGlobals());
const shop = { id: 4, name: 'Shop' }, general = { id: 9, name: 'general' };
const open = async (given: Partial<FileProjectOptions>) => {
  const options = { projects: [shop], defaultProjectId: null, onProjectCreate: vi.fn(async (): Promise<{ id: number } | null> => ({ id: 12 })), ...given };
  return { options, ...await run(() => useFileProject(options)) };
};

describe('the Project of a new file', () => {
  it('is the open one, also when its name comes in later than the dialog', async () => {
    const { options, result, render } = await open({ projects: [] });
    expect(result.current.value).toBe('none');
    Object.assign(options, { projects: [shop], defaultProjectId: '4' });
    await render();
    expect(result.current.value).toBe('4');
    expect(await result.current.resolve()).toBe('4');
  });

  it('is General without an open one, which is made only when a file needs it', async () => {
    const { options, result } = await open({});
    expect(result.current.items).toEqual([{ value: 'none', label: 'General' }, { value: '4', label: 'Shop' }]);
    expect(options.onProjectCreate).not.toHaveBeenCalled();
    expect(await result.current.resolve()).toBe('12');
    expect(options.onProjectCreate).toHaveBeenCalledWith('General');
  });

  it('is the General that is there', async () => {
    const { result } = await open({ projects: [shop, general] });
    expect(result.current).toMatchObject({ value: '9', items: [{ value: '4' }, { value: '9' }] });
  });

  it('stays the chosen one, and General can be chosen on the page of another Project', async () => {
    const { result } = await open({ defaultProjectId: '4' });
    await step(() => result.current.choose('none'));
    expect(result.current.value).toBe('none');
  });

  it('is not one that the user cannot add files to', async () => {
    const { result } = await open({ defaultProjectId: '77' });
    expect(result.current.value).toBe('none');
  });

  it('is missing when General could not be made', async () => {
    const { result } = await open({ onProjectCreate: vi.fn(async () => { throw new Error('offline'); }) });
    expect(await result.current.resolve()).toBeNull();
  });
});
