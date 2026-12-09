export function stripDataUriPrefix(input: string): string {
  const commaIdx = input.indexOf(',');
  if (input.startsWith('data:') && commaIdx !== -1) {
    return input.slice(commaIdx + 1);
  }
  return input;
}

export function toImageSrc(rawOrDataUri?: string | null): string | undefined {
  if (!rawOrDataUri || typeof rawOrDataUri !== 'string') return undefined;
  const trimmed = rawOrDataUri.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('data:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('iVBOR')) {
    return `data:image/png;base64,${trimmed}`;
  }
  if (trimmed.startsWith('UklGR')) {
    return `data:image/webp;base64,${trimmed}`;
  }
  if (trimmed.startsWith('R0lGOD')) {
    return `data:image/gif;base64,${trimmed}`;
  }
  return `data:image/jpeg;base64,${trimmed}`;
}

export function isLikelyVideoBase64(rawOrDataUri?: string | null): boolean {
  if (!rawOrDataUri) return false;
  if (rawOrDataUri.startsWith('data:video/')) return true;
  const raw = stripDataUriPrefix(rawOrDataUri);
  // MP4 ftyp header often starts with AAAA...ftyp, WebM starts with GkXf
  return raw.startsWith('AAAA') || raw.startsWith('GkXf');
}

export function toVideoSrc(rawOrDataUri?: string | null): string | undefined {
  if (!rawOrDataUri || typeof rawOrDataUri !== 'string') return undefined;
  const trimmed = rawOrDataUri.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('data:') || trimmed.startsWith('http')) return trimmed;
  if (trimmed.startsWith('GkXf')) {
    return `data:video/webm;base64,${trimmed}`;
  }
  return `data:video/mp4;base64,${trimmed}`;
}

export function toAudioSrc(rawOrDataUri?: string | null): string | undefined {
  if (!rawOrDataUri || typeof rawOrDataUri !== 'string') return undefined;
  const trimmed = rawOrDataUri.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('data:') || trimmed.startsWith('http')) return trimmed;
  if (trimmed.startsWith('GkXf')) {
    return `data:audio/webm;base64,${trimmed}`;
  }
  if (trimmed.startsWith('OggS')) {
    return `data:audio/ogg;base64,${trimmed}`;
  }
  if (trimmed.startsWith('SUQz') || trimmed.startsWith('//uQ') || trimmed.startsWith('/+MY')) {
    return `data:audio/mpeg;base64,${trimmed}`;
  }
  if (trimmed.startsWith('UklGR')) {
    return `data:audio/wav;base64,${trimmed}`;
  }
  if (trimmed.startsWith('AAAA')) {
    return `data:audio/mp4;base64,${trimmed}`;
  }
  // Android MediaRecorder outputs AAC in MP4/3GP; web records webm/mp4
  return `data:audio/mp4;base64,${trimmed}`;
}

export async function compressImageToRawBase64(
  file: File,
  maxBase64Chars: number,
  maxDimension = 1024,
): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid image file.'));
    image.src = dataUrl;
  });

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing canvas is unavailable.');
  }

  let currentWidth = width;
  let currentHeight = height;

  for (let scalePass = 0; scalePass < 4; scalePass++) {
    canvas.width = currentWidth;
    canvas.height = currentHeight;
    ctx.clearRect(0, 0, currentWidth, currentHeight);
    ctx.drawImage(img, 0, 0, currentWidth, currentHeight);

    for (let quality = 0.85; quality >= 0.35; quality -= 0.12) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      const raw = stripDataUriPrefix(encoded);
      if (raw.length <= maxBase64Chars) {
        return raw;
      }
    }

    currentWidth = Math.max(120, Math.round(currentWidth * 0.72));
    currentHeight = Math.max(120, Math.round(currentHeight * 0.72));
  }

  throw new Error('Image is still too large after compression. Please pick a smaller image.');
}

export async function blobToRawBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to encode media file.'));
    reader.readAsDataURL(blob);
  });
  return stripDataUriPrefix(dataUrl);
}

export async function captureVideoThumbnailRawBase64(
  file: File,
  maxBase64Chars: number,
): Promise<{ thumbnailRawBase64: string; durationMs: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Unable to load video file.'));
    });

    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
    if (video.duration > 0.5) {
      video.currentTime = Math.min(0.8, video.duration / 3);
      await new Promise<void>((resolve) => {
        video.onseeked = () => resolve();
        setTimeout(resolve, 400);
      });
    }

    const maxDim = 720;
    let width = video.videoWidth || 640;
    let height = video.videoHeight || 360;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for video thumbnail.');
    ctx.drawImage(video, 0, 0, width, height);

    for (let quality = 0.82; quality >= 0.35; quality -= 0.15) {
      const raw = stripDataUriPrefix(canvas.toDataURL('image/jpeg', quality));
      if (raw.length <= maxBase64Chars) {
        return { thumbnailRawBase64: raw, durationMs };
      }
    }
    throw new Error('Could not compress video thumbnail under size limit.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function getAudioDurationMs(file: File): Promise<number> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = objectUrl;
    await new Promise<void>((resolve) => {
      audio.onloadedmetadata = () => resolve();
      audio.onerror = () => resolve();
      setTimeout(resolve, 1000);
    });
    return Number.isFinite(audio.duration) ? Math.round(audio.duration * 1000) : 0;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
