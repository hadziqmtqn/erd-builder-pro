/**
 * Cuts a name into two parts, so that a name that does not fit loses its middle and the last word stays readable:
 * `pelanggan_alamat_id` keeps `id`. The second part is empty for a short name, which is then cut at its end.
 */
export function nameParts(name: string): [start: string, end: string] {
  if (name.length < 15) return [name, ''];
  const separator = Math.max(name.lastIndexOf('_'), name.lastIndexOf('-'), name.lastIndexOf(' '));
  const lastWord = name.length - separator - 1;
  const cut = separator > 3 && lastWord > 0 && lastWord <= 12 ? separator + 1 : name.length - 8;
  return [name.slice(0, cut), name.slice(cut)];
}
