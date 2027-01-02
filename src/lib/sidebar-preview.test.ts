import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarPreview } from './sidebar-preview';

describe('SidebarPreview', () => {
  let isMenuOpen = false;
  let preview: SidebarPreview;
  beforeEach(() => { vi.useFakeTimers(); isMenuOpen = false; preview = new SidebarPreview(() => isMenuOpen); });
  afterEach(() => vi.useRealTimers());
  const show = () => { preview.enterIcon(); vi.advanceTimersByTime(90); };

  it('opens only when the pointer stays on the icon', () => {
    preview.enterIcon();
    vi.advanceTimersByTime(60);
    preview.leave();
    vi.advanceTimersByTime(500);
    expect(preview.get()).toBe('closed');
    show();
    expect(preview.get()).toBe('hover');
  });

  it('gives the pointer time to reach the sidebar', () => {
    show();
    preview.leave();
    vi.advanceTimersByTime(200);
    preview.enterSidebar();
    vi.advanceTimersByTime(1_000);
    expect(preview.get()).toBe('hover');
    preview.leave();
    vi.advanceTimersByTime(240);
    expect(preview.get()).toBe('closed');
  });

  it('stays while a menu of the sidebar is open', () => {
    show();
    isMenuOpen = true;
    preview.leave();
    vi.advanceTimersByTime(2_000);
    expect(preview.get()).toBe('hover');
    isMenuOpen = false;
    vi.advanceTimersByTime(240);
    expect(preview.get()).toBe('closed');
  });

  it('keeps a sidebar that was opened by a tap until it is closed', () => {
    preview.hold();
    preview.leave();
    vi.advanceTimersByTime(1_000);
    expect(preview.get()).toBe('held');
    preview.close();
    expect(preview.get()).toBe('closed');
  });

  it('tells its followers about a change once', () => {
    const changed = vi.fn();
    preview.subscribe(changed);
    show();
    show();
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
