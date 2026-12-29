// Uploads are prepared in the browser before they go to an AI provider: HEIC photos (iPhone) become JPEG and big
// photos are scaled down, so every provider can read them and requests stay small.
const MAX_IMAGE_BYTES = 3_500_000;
const MAX_SIDE = 2600;
const READABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export interface PreparedFile {
  name: string;
  mediaType: string;
  data: Uint8Array;
}

export function guessType(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const types: Record<string, string> = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
  };
  return types[ext] ?? '';
}

export async function prepareFile(file: File): Promise<PreparedFile> {
  const type = file.type || guessType(file.name);
  if (type === 'application/pdf') return { name: file.name, mediaType: type, data: new Uint8Array(await file.arrayBuffer()) };
  if (READABLE.has(type) && file.size <= MAX_IMAGE_BYTES) return { name: file.name, mediaType: type, data: new Uint8Array(await file.arrayBuffer()) };
  if (!type.startsWith('image/')) throw new Error(`"${file.name}" is not a photo or PDF. Upload JPG, PNG, HEIC, WebP or PDF.`);

  let blob: Blob = file;
  if (type === 'image/heic' || type === 'image/heif') {
    const { heicTo } = await import('heic-to');
    blob = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.9 });
  }
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const jpg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  return { name: file.name.replace(/\.\w+$/, '.jpg'), mediaType: 'image/jpeg', data: new Uint8Array(await jpg.arrayBuffer()) };
}
