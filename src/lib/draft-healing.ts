import { DraftType } from '../types';

/** Repairs image addresses in a Drawing draft that older versions stored with line breaks. */
export function healDraftData(draftData: string, type: DraftType): string {
  if (!draftData) return draftData;

  try {
    if (type === DraftType.DRAWINGS) {
      let parsed;
      try {
        parsed = JSON.parse(draftData);
      } catch (e) {
        return draftData;
      }

      const isNewFormat = parsed && typeof parsed === 'object' && 'data' in parsed;
      if (isNewFormat && typeof parsed.data === 'string') {
        try {
          const drawingData = JSON.parse(parsed.data);
          if (drawingData.files) {
            let hasCorruption = false;
            const sanitizedFiles = { ...drawingData.files };

            Object.keys(sanitizedFiles).forEach(id => {
              const file = sanitizedFiles[id];
              if (file && typeof file.dataURL === 'string') {
                const cleanUrl = file.dataURL.replace(/\\n/g, '').replace(/\\r/g, '').trim();
                const isDataURL = cleanUrl.startsWith('data:');
                const isValidHttpUrl = cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://');

                if (isValidHttpUrl && cleanUrl !== file.dataURL) {
                  sanitizedFiles[id] = { ...file, dataURL: cleanUrl };
                  hasCorruption = true;
                } else if (!isDataURL && !isValidHttpUrl) {
                  delete sanitizedFiles[id];
                  hasCorruption = true;
                }
              }
            });

            if (hasCorruption) {
              console.warn(`Healing corrupted files map in Drawing draft`);
              parsed.data = JSON.stringify({ ...drawingData, files: sanitizedFiles });
              return JSON.stringify(parsed);
            }
          }
        } catch (e) {
        }
      }
    }
  } catch (err) {
    console.error("Error during draft healing:", err);
  }
  return draftData;
}
