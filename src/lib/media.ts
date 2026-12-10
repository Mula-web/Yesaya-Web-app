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
  if (trimmed.startsWith('Zkxh')) {
    return `data:audio/flac;base64,${trimmed}`;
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
  if (file.size === 0) {
    throw new Error('Selected image file is empty.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const timeoutId = window.setTimeout(() => {
        image.onload = null;
        image.onerror = null;
        reject(new Error('Timed out while loading image.'));
      }, 10_000);

      image.onload = () => {
        window.clearTimeout(timeoutId);
        resolve(image);
      };
      image.onerror = () => {
        window.clearTimeout(timeoutId);
        reject(new Error('Unsupported or invalid image file.'));
      };
      image.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width;
    const naturalH = img.naturalHeight || img.height;
    if (naturalW <= 0 || naturalH <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }

    let width = naturalW;
    let height = naturalH;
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

    for (let scalePass = 0; scalePass < 6; scalePass++) {
      canvas.width = currentWidth;
      canvas.height = currentHeight;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, currentWidth, currentHeight);
      ctx.drawImage(img, 0, 0, currentWidth, currentHeight);

      for (let quality = 0.85; quality >= 0.32; quality -= 0.12) {
        const encoded = canvas.toDataURL('image/jpeg', quality);
        const raw = stripDataUriPrefix(encoded);
        if (raw && raw.length <= maxBase64Chars) {
          return raw;
        }
      }

      currentWidth = Math.max(96, Math.round(currentWidth * 0.72));
      currentHeight = Math.max(96, Math.round(currentHeight * 0.72));
    }

    throw new Error('Image is still too large after compression. Please pick a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function blobToRawBase64(blob: Blob): Promise<string> {
  if (!blob || blob.size === 0) {
    throw new Error('Selected media file is empty.');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to encode media file.'));
    reader.readAsDataURL(blob);
  });
  const raw = stripDataUriPrefix(dataUrl);
  if (!raw) {
    throw new Error('Failed to read media bytes.');
  }
  return raw;
}

export async function captureVideoThumbnailRawBase64(
  file: File,
  maxBase64Chars: number,
): Promise<{ thumbnailRawBase64: string; durationMs: number }> {
  if (file.size === 0) {
    throw new Error('Selected video file is empty.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        video.onloadeddata = null;
        video.oncanplay = null;
        video.onerror = null;
      };
      const timeoutId = window.setTimeout(() => {
        cleanup();
        reject(new Error('Timed out while reading video preview.'));
      }, 8000);

      video.onloadeddata = () => {
        cleanup();
        resolve();
      };
      video.oncanplay = () => {
        cleanup();
        resolve();
      };
      video.onerror = () => {
        cleanup();
        reject(new Error('Unable to decode video file in this browser.'));
      };
    });

    const durationMs =
      Number.isFinite(video.duration) && video.duration > 0
        ? Math.round(video.duration * 1000)
        : 0;

    if (Number.isFinite(video.duration) && video.duration > 0.5) {
      video.currentTime = Math.min(0.8, video.duration / 3);
      await new Promise<void>((resolve) => {
        const done = () => {
          video.onseeked = null;
          resolve();
        };
        video.onseeked = done;
        window.setTimeout(done, 500);
      });
    }

    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('Video frame preview is unavailable.');
    }

    const maxDim = 720;
    let width = video.videoWidth;
    let height = video.videoHeight;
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
    ctx.fillStyle = '#141414';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(video, 0, 0, width, height);

    for (let quality = 0.82; quality >= 0.35; quality -= 0.15) {
      const raw = stripDataUriPrefix(canvas.toDataURL('image/jpeg', quality));
      if (raw && raw.length <= maxBase64Chars) {
        return { thumbnailRawBase64: raw, durationMs };
      }
    }
    throw new Error('Could not compress video thumbnail under size limit.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function getAudioDurationMs(file: Blob): Promise<number> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    audio.src = objectUrl;
    await new Promise<void>((resolve) => {
      const done = () => {
        audio.onloadedmetadata = null;
        audio.onerror = null;
        resolve();
      };
      audio.onloadedmetadata = done;
      audio.onerror = done;
      window.setTimeout(done, 1200);
    });
    return Number.isFinite(audio.duration) && audio.duration > 0
      ? Math.round(audio.duration * 1000)
      : 0;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function toDocumentSrc(rawOrDataUri?: string | null, mimeType?: string): string | undefined {
  if (!rawOrDataUri || typeof rawOrDataUri !== 'string') return undefined;
  const trimmed = rawOrDataUri.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('data:') || trimmed.startsWith('http')) return trimmed;
  const safeMime = mimeType && mimeType.includes('/') ? mimeType : 'application/octet-stream';
  return `data:${safeMime};base64,${trimmed}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'Document';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

