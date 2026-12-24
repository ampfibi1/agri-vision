/** Draw a video frame or picture at most `maxWidth` wide and return it as a JPEG data URL. */
export function toJpegDataUrl(
  source: HTMLVideoElement | HTMLImageElement,
  maxWidth: number,
  quality: number
): string | null {
  const isVideo = source instanceof HTMLVideoElement;
  if (isVideo && source.readyState < 2) return null;
  const width = isVideo ? source.videoWidth : source.naturalWidth;
  const height = isVideo ? source.videoHeight : source.naturalHeight;
  if (!width || !height) return null;

  const canvas = document.createElement('canvas');
  canvas.width = Math.min(maxWidth, width);
  canvas.height = Math.max(1, Math.round((height / width) * canvas.width));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/** Load a picture and shrink it. Rejects when the file is not a readable image. */
export async function resizeImage(src: string, maxWidth: number, quality: number): Promise<string> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const out = toJpegDataUrl(img, maxWidth, quality);
  if (!out) throw new Error('Could not read the image');
  return out;
}
