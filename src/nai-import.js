import { inspectStyle, styleFromMetadata, templateSource } from "../server/nai-metadata.mjs?v=2.41.4";

const maxPixels=16*1024*1024;
const maxBytes=12*1024*1024;
const exploreLink=/^https:\/\/(?:(?:www\.)?novelai\.net\/explore\/image|explore\.novelai\.net\/post(?:\/blob)?)\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\/?(?:[?#].*)?$/i;

// Only the UUID is used. Do not send a referrer, session cookies or the image API token.
async function readExplore(path,signal,image=false) {
  const limit=image ? maxBytes : 1024*1024;
  const tooBig=image ? '模板图片最大 12 MB，请换一张作品。' : '作品参数过大，请改用原图导入。';
  try {
    const response=await fetch('https://explore.novelai.net/post/'+path,{
      signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',
    });
    if ([401,403,404,410].includes(response.status)) throw new Error('找不到公开作品，请检查链接或改用原图导入。');
    if (response.status===429) throw new Error('NovelAI Explore 请求频繁，请稍后重试。');
    if (!response.ok || !response.body) throw new Error('读取 NovelAI Explore 失败（'+response.status+'），请稍后重试。');
    const reader=response.body.getReader();
    const parts=[];
    let size=0;
    try {
      if (Number(response.headers.get('content-length'))>limit) throw new Error(tooBig);
      while (true) {
        const {done,value}=await reader.read();
        if (done) break;
        size+=value.byteLength;
        if (size>limit) throw new Error(tooBig);
        parts.push(value);
      }
    } finally { await reader.cancel().catch(()=>{}); }
    return new Blob(parts,{type:response.headers.get('content-type') || ''});
  } catch (error) {
    if (signal.aborted) throw new Error('读取链接超时，请重试或改用原图导入。');
    if (error instanceof TypeError) throw new Error('无法连接 NovelAI Explore，请检查网络或改用原图导入。');
    throw error;
  }
}

export function exploreURL(source) {
  const origin=templateSource(source);
  if (origin?.kind!=='explore') throw new Error('没有有效的 Explore 来源');
  return 'https://novelai.net/explore/image/'+origin.id;
}

export async function importExplore(doc,url,{checkOnly=false}={}) {
  const id=exploreLink.exec(url.trim())?.[1].toLowerCase();
  if (!id) throw new Error('请粘贴 NovelAI Explore 的作品链接，格式为 https://novelai.net/explore/image/作品编号');
  const signal=AbortSignal.timeout(20000);
  const info=await readExplore(id,signal);
  let post;
  try { post=JSON.parse(await info.text()); }
  catch { throw new Error('无法读取作品信息，请改用原图导入。'); }
  if (post?.id!==id || post.deleted || !post.image) throw new Error('作品已删除或不可用，请检查链接。');
  const meta=styleFromMetadata(post.image.nai_metadata,{suggest:true});
  if (checkOnly && meta.issue!=='missing') return meta;
  const file=await readExplore('blob/'+id,signal,true);
  const name=typeof post.title==='string' && post.title.trim() || 'Explore · '+id.slice(0,8);
  try {
    const row=await importTemplate(doc,file,meta.issue==='missing' ? undefined : meta);
    return {...row,name:name.slice(0,64),importSource:{kind:'explore',id}};
  } catch (error) {
    if (error.name==='Error') throw error;
    throw new Error('无法解码作品预览图，请改用原图导入。');
  }
}

function typeOf(bytes) {
  const starts=(...values)=>values.every((value,i)=>bytes[i]===value);
  if (starts(137,80,78,71,13,10,26,10)) return 'image/png';
  if (starts(255,216,255)) return 'image/jpeg';
  if (starts(82,73,70,70) && String.fromCharCode(...bytes.subarray(8,12))==='WEBP') return 'image/webp';
  throw new Error('请选择 PNG、JPEG 或 WebP 图片。');
}

// Read the original file locally. Upload only an opaque, re-encoded cover on explicit save.
export async function importTemplate(doc,file,metadata) {
  if (file.size>maxBytes) throw new Error('模板图片最大 12 MB，请重新选图。');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const format=typeOf(bytes);
  const bitmap=await doc.defaultView.createImageBitmap(file);
  const canvas=doc.createElement('canvas');
  const {width,height}=bitmap;
  try {
    if (!width || !height || width*height>maxPixels) throw new Error('图片尺寸过大，请使用不超过 1600 万像素的图片。');
    const ctx=canvas.getContext('2d');
    if (!ctx) throw new Error('无法读取图片，浏览器无法创建画布。');
    const meta=metadata ?? await inspectStyle(bytes,format,()=>{
      canvas.width=width;
      canvas.height=height;
      ctx.drawImage(bitmap,0,0);
      return ctx.getImageData(0,0,width,height);
    },{suggest:true});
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
    const name=file.name?.split(/[/\\]/).pop();
    const importSource=name && templateSource({kind:'file',name});
    if (file.name && !importSource) throw new Error('无法记录原文件名，请检查文件名后重试。');
    return {...meta,...(importSource && {importSource}),preview:url.split(',')[1],previewUrl:url};
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}
