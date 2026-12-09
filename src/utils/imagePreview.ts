export interface ProcessedImageResult {
  file: File;
  previewUrl: string;
  wasConverted?: boolean;
  unsupportedPreview?: boolean;
  error?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/avif',
  tif: 'image/tiff',
  tiff: 'image/tiff'
};

async function detectImageMime(file: File): Promise<string> {
  try {
    const buffer = await file.slice(0, 64).arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
    if (
      bytes.length >= 6 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    ) {
      return 'image/gif';
    }
    if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return 'image/bmp';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (
      bytes.length >= 12 &&
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (brand === 'avif' || brand === 'avis') {
        return 'image/avif';
      }
      if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heis', 'heim', 'hevm'].includes(brand)) {
        return 'image/heic';
      }
    }
    if (
      bytes.length >= 4 &&
      ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
        (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a))
    ) {
      return 'image/tiff';
    }
  } catch {
    // Ignore header inspection failure and fall back to metadata/extension
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext && MIME_BY_EXT[ext]) {
    return MIME_BY_EXT[ext];
  }

  if (file.type && file.type.startsWith('image/')) {
    return file.type;
  }

  return 'image/jpeg';
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string' && reader.result) {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data URL'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(blob);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('Image decoded with zero dimensions'));
      }
    };
    img.onerror = () => reject(new Error('Browser could not decode image'));
    img.src = src;
  });
}

function renderDrawableToDataUrl(
  source: CanvasImageSource,
  width: number,
  height: number,
  preferPng: boolean
): string {
  const maxDim = 1600;
  const scale = Math.min(1, maxDim / Math.max(width || 1, height || 1));
  const targetW = Math.max(1, Math.round(width * scale));
  const targetH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);

  return preferPng
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.88);
}

/**
 * Normalizes uploaded image files (including HEIC/HEIF or files with missing MIME types),
 * converts HEIC/HEIF to JPEG for full browser & Google Drive compatibility, and generates
 * a guaranteed renderable preview Data URL.
 */
export async function processUploadedImageFile(originalFile: File): Promise<ProcessedImageResult> {
  let workingFile = originalFile;
  let wasConverted = false;

  const detectedMime = await detectImageMime(originalFile);
  const ext = (originalFile.name.split('.').pop() || '').toLowerCase();
  const isHeic =
    detectedMime === 'image/heic' ||
    detectedMime === 'image/heif' ||
    originalFile.type === 'image/heic' ||
    originalFile.type === 'image/heif' ||
    ext === 'heic' ||
    ext === 'heif';

  // 1. Convert HEIC/HEIF photos (e.g. iPhone field photos) to standard JPEG
  if (isHeic) {
    try {
      const heic2anyModule = await import('heic2any');
      const heic2any = heic2anyModule.default || (heic2anyModule as any);
      const converted = await heic2any({
        blob: originalFile,
        toType: 'image/jpeg',
        quality: 0.9
      });
      const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
      if (jpegBlob instanceof Blob) {
        const baseName = originalFile.name.replace(/\.(heic|heif)$/i, '') || 'photo';
        workingFile = new File([jpegBlob], `${baseName}.jpg`, {
          type: 'image/jpeg',
          lastModified: originalFile.lastModified || Date.now()
        });
        wasConverted = true;
      }
    } catch (heicErr) {
      console.warn('HEIC conversion fallback notice:', heicErr);
    }
  } else if (!originalFile.type || originalFile.type === 'application/octet-stream') {
    // 2. Repair missing/generic MIME type so Data URL & Drive upload have proper image MIME
    workingFile = new File([originalFile], originalFile.name, {
      type: detectedMime,
      lastModified: originalFile.lastModified || Date.now()
    });
  }

  const effectiveMime = workingFile.type || detectedMime;

  // Preserve SVG/GIF vectors/animations directly if browser decodes them
  if (effectiveMime === 'image/svg+xml' || (effectiveMime === 'image/gif' && workingFile.size <= 4 * 1024 * 1024)) {
    try {
      const dataUrl = await readAsDataUrl(workingFile);
      await loadHtmlImage(dataUrl);
      return { file: workingFile, previewUrl: dataUrl, wasConverted };
    } catch {
      // Fall through to canvas/bitmap path
    }
  }

  // 3. Try decoding via Object URL -> HTMLImageElement -> normalized canvas preview
  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(workingFile);
    const imgEl = await loadHtmlImage(objectUrl);
    const preferPng = effectiveMime === 'image/png' && workingFile.size <= 3 * 1024 * 1024;
    const previewUrl = renderDrawableToDataUrl(imgEl, imgEl.naturalWidth, imgEl.naturalHeight, preferPng);
    return { file: workingFile, previewUrl, wasConverted };
  } catch {
    // 4. Fallback: try createImageBitmap (handles some formats/codecs Image() rejects)
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(workingFile);
        const previewUrl = renderDrawableToDataUrl(bitmap, bitmap.width, bitmap.height, false);
        bitmap.close();
        return { file: workingFile, previewUrl, wasConverted };
      } catch {
        // Fall through to unsupported preview fallback
      }
    }
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // 5. Last resort: if browser cannot decode the image (e.g. RAW/TIFF), keep file for upload without broken <img>
  return {
    file: workingFile,
    previewUrl: '',
    wasConverted,
    unsupportedPreview: true,
    error: `Browser preview is not supported for ${workingFile.name}, but the file is attached for upload.`
  };
}
