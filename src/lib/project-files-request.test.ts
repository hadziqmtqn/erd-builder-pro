import { afterEach, expect, it, vi } from 'vitest';
import { onProjectFilesRequest, requestProjectFiles, useHasProjectFiles } from './project-files-request';
import { run, step } from './testing-react';

afterEach(() => { vi.unstubAllGlobals(); });

it('ERD-014.2 the phone menu knows whether the lists of a Project exist', async () => {
  const { result } = await run(useHasProjectFiles);
  expect(result.current).toBe(false);

  const show = vi.fn();
  let stop = () => {};
  await step(() => { stop = onProjectFilesRequest(show); });
  expect(result.current).toBe(true);
  requestProjectFiles('new');
  expect(show).toHaveBeenCalledWith('new');

  await step(stop);
  expect(result.current).toBe(false);
});
