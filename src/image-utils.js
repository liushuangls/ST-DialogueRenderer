import { STYLE_DEFAULTS } from "./config.js?v=2.44.1";

async function compressImage(blob, options = {}) {
  const {
    quality = STYLE_DEFAULTS.style_imageCompressQuality,
    skipBelowKB = 50,
    enabled = true
  } = options;
  if (!enabled) return blob;
  if (blob.size < skipBelowKB * 1024) return blob;
  if (blob.type === 'image/gif') return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const compressed = await canvas.convertToBlob({ type: 'image/webp', quality });
    if (compressed.size >= blob.size) return blob;
    return compressed;
  } catch (e) {
    console.warn('[compressImage] 压缩失败，使用原图:', e);
    return blob;
  }
}

// Keep the full-size source in its original location, and resize only the portrait copy.
export async function portraitCopy(blob,maxSide=1024) {
  if (blob.size <= 2097152) return blob;
  if (blob.type==='image/gif') throw new Error('GIF 头像不能超过 2 MB');
  const bitmap = await createImageBitmap(blob);
  try {
    if (!bitmap.width || !bitmap.height || bitmap.width*bitmap.height>32000000) throw new Error('图片尺寸无效或过大');
    const scale = Math.min(1,maxSide / Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    const small = await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.98));
    if (!small || !['image/webp','image/png'].includes(small.type) || small.size > 2097152) throw new Error('无法将图片缩小到 2 MB 以内');
    return small;
  } finally { bitmap.close(); }
}

async function getCompressOptions(db) {
  try {
    const enabled = await db.getConfig('style_imageCompressEnabled', STYLE_DEFAULTS.style_imageCompressEnabled);
    const quality = await db.getConfig('style_imageCompressQuality', STYLE_DEFAULTS.style_imageCompressQuality);
    return { enabled: enabled !== false && enabled !== 'false', quality: Number(quality) || 0.82 };
  } catch (_) {
    return { enabled: true, quality: 0.82 };
  }
}

export { compressImage, getCompressOptions };

export function imageMeta(file) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { resolve({ fileName: file.name, width: img.naturalWidth, height: img.naturalHeight }); URL.revokeObjectURL(img.src); };
    img.onerror = () => { URL.revokeObjectURL(img.src); resolve({ fileName: file.name, width: 0, height: 0 }); };
    img.src = URL.createObjectURL(file);
  });
}
