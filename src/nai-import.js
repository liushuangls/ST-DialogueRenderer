import { inspectStyle } from "../server/nai-metadata.mjs?v=2.33.0";

const maxPixels=16*1024*1024;

function typeOf(bytes) {
  const starts=(...values)=>values.every((value,i)=>bytes[i]===value);
  if (starts(137,80,78,71,13,10,26,10)) return 'image/png';
  if (starts(255,216,255)) return 'image/jpeg';
  if (starts(82,73,70,70) && String.fromCharCode(...bytes.subarray(8,12))==='WEBP') return 'image/webp';
  throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
}

// Read the original file locally. Upload only an opaque, re-encoded cover on explicit save.
export async function importTemplate(doc,file) {
  if (file.size>12*1024*1024) throw new Error('模板图片最大 12 MB，请重新选图。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const format=typeOf(bytes);
  const bitmap=await doc.defaultView.createImageBitmap(file);
  const canvas=doc.createElement('canvas');
  const {width,height}=bitmap;
  try {
    if (!width || !height || width*height>maxPixels) throw new Error('图片尺寸过大，请使用不超过 1600 万像素的图片。');
    const ctx=canvas.getContext('2d');
    if (!ctx) throw new Error('无法读取图片，浏览器无法创建画布。');
    const meta=await inspectStyle(bytes,format,()=>{
      canvas.width=width;
      canvas.height=height;
      ctx.drawImage(bitmap,0,0);
      return ctx.getImageData(0,0,width,height);
    });
    const ratio=Math.min(1,640/Math.max(width,height));
    canvas.width=Math.max(1,Math.round(width*ratio));
    canvas.height=Math.max(1,Math.round(height*ratio));
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    let url=canvas.toDataURL('image/webp',0.87);
    if (!url.startsWith('data:image/webp;')) url=canvas.toDataURL('image/jpeg',0.88);
    if (!/^data:image\/(webp|jpeg);base64,/.test(url)) throw new Error('无法制作模板预览图，请重新选图。');
    return {...meta,preview:url.split(',')[1],previewUrl:url};
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}
