/** Copies text. False when the browser did not allow it, so the caller never says "copied" by mistake. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
