export interface TextStats { words: number; sentences: number; paragraphs: number; characters: number }

const plainText = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&[^;]+;/g, ' ').trim();

/** Counts the text of a Note. Spaces are no characters here. */
export function textStats(html?: string): TextStats {
  const text = html ? plainText(html) : '';
  if (!html || !text) return { words: 0, sentences: 0, paragraphs: 0, characters: 0 };
  return {
    words: text.split(/\s+/).filter(Boolean).length,
    sentences: text.split(/[.!?]+(?:\s|$)/).filter(part => part.trim().length > 0).length,
    paragraphs: (html.match(/<p[^>]*>[\s\S]*?<\/p>/g) || []).length || text.split(/\n\s*\n/).filter(Boolean).length,
    characters: text.replace(/\s/g, '').length,
  };
}
