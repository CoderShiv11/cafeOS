const ACCEPTED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_DIMENSION = 1200;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

export interface OptimizedImageResult {
  file: File;
  previewUrl: string;
  originalBytes: number;
  optimizedBytes: number;
  width: number;
  height: number;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode image file"));
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export async function optimizeFoodImage(file: File): Promise<OptimizedImageResult> {
  if (!ACCEPTED_TYPES.has(file.type)) {
    throw new Error("Please select a JPEG, PNG, or WebP image.");
  }

  if (file.size > 15 * 1024 * 1024) {
    throw new Error("Source image is too large (max 15 MB before compression).");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    if (!srcW || !srcH) {
      throw new Error("Invalid image dimensions.");
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Browser image processor unavailable.");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer WebP; fall back to JPEG if browser lacks WebP encoder
    let outMime = "image/webp";
    let blob = await canvasToBlob(canvas, outMime, 0.82);
    if (!blob || blob.type !== "image/webp") {
      outMime = "image/jpeg";
      blob = await canvasToBlob(canvas, outMime, 0.82);
    }

    if (blob && blob.size > MAX_UPLOAD_BYTES) {
      blob = await canvasToBlob(canvas, outMime, 0.65);
    }

    if (!blob || blob.size > MAX_UPLOAD_BYTES) {
      throw new Error("Image could not be compressed under 2 MB. Please choose a smaller image.");
    }

    const ext = outMime === "image/webp" ? "webp" : "jpg";
    const baseName = file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "food";
    const optimizedFile = new File([blob], `${baseName}.${ext}`, {
      type: outMime,
    });
    const previewUrl = URL.createObjectURL(optimizedFile);

    return {
      file: optimizedFile,
      previewUrl,
      originalBytes: file.size,
      optimizedBytes: optimizedFile.size,
      width: targetW,
      height: targetH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
