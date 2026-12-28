import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { frameReference } from './portrait-frame.mjs';

const maxPixels = 16 * 1024 * 1024;

async function processImage(bytes,format,quality,operation) {
  let image;
  if (format === 'image/png') {
    if (bytes.length < 24 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > maxPixels) throw new Error('PNG 尺寸无效');
    const {PNG} = await import('pngjs');
    image = PNG.sync.read(bytes);
  } else if (format === 'image/jpeg') {
    const {default:jpeg} = await import('jpeg-js');
    image = jpeg.decode(bytes,{maxResolutionInMP:maxPixels/1e6,maxMemoryUsageInMB:256,tolerantDecoding:false});
  } else if (format==='image/webp') {
    checkWebPSize(bytes);
    const {init,default:decode} = await import('@jsquash/webp/decode.js');
    const file = new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm'));
    await init(await WebAssembly.compile(await readFile(file)));
    image = await decode(bytes);
  } else throw new Error('不支持的图片格式');
  if (operation==='tile') return encode(thumbnail(image,416,false),quality);
  if (operation==='portrait-reference') {
    const framed=frameReference(image);
    if (framed===image) return null;
    const {PNG}=await import('pngjs');
    return PNG.sync.write({...framed,data:Buffer.from(framed.data.buffer)});
  }
  if (operation==='nai-avatar') {
    const {nativePortraitSettings}=await import('./nai-metadata.mjs');
    const native=await nativePortraitSettings(bytes,image);
    return {image:await encode(image,quality),native};
  }
  if (operation==='inspect') {
    if (image.width*image.height>maxPixels) throw new Error('图片尺寸无效');
    const {inspectStyle}=await import('./nai-metadata.mjs');
    const meta=await inspectStyle(bytes,format,image);
    const preview=await encode(thumbnail(image),quality);
    return {...meta,preview:Buffer.from(preview).toString('base64')};
  }
  return encode(image,quality);
}

function checkWebPSize(bytes) {
  for (let start=12;start+8<=bytes.length;) {
    const type=bytes.toString('ascii',start,start+4);
    const length=bytes.readUInt32LE(start+4);
    start+=8;
    if (start+length>bytes.length || type==='ANIM') break;
    let pixels;
    if (type==='VP8X') pixels=(1+bytes.readUIntLE(start+4,3))*(1+bytes.readUIntLE(start+7,3));
    if (type==='VP8 ') pixels=(bytes.readUInt16LE(start+6)&16383)*(bytes.readUInt16LE(start+8)&16383);
    if (type==='VP8L') {
      const bits=bytes.readUInt32LE(start+1);
      pixels=(1+(bits&16383))*(1+((bits>>>14)&16383));
    }
    if (pixels>maxPixels) break;
    if (pixels && type!=='VP8X') return;
    start+=length+(length&1);
  }
  throw new Error('WebP 尺寸或格式无效');
}

// Average each footprint and flatten onto a light backdrop. Even a small original can
// contain a full generation prompt encoded in otherwise invisible alpha bits.
function thumbnail(image,limit=640,flatten=true) {
  const ratio=Math.min(1,limit/Math.max(image.width,image.height));
  const width=Math.max(1,Math.round(image.width*ratio)), height=Math.max(1,Math.round(image.height*ratio));
  const data=new Uint8ClampedArray(width*height*4);
  for (let y=0;y<height;y++) {
    const y0=Math.floor(y*image.height/height),y1=Math.floor((y+1)*image.height/height);
    for (let x=0;x<width;x++) {
      const x0=Math.floor(x*image.width/width),x1=Math.floor((x+1)*image.width/width);
      let r=0,g=0,b=0,alpha=0;
      for (let j=y0;j<y1;j++) for (let i=x0;i<x1;i++) {
        const pos=(j*image.width+i)*4;
        const a=image.data[pos+3]/255;
        const background=flatten ? 255*(1-a) : 0;
        r+=background+image.data[pos]*a;
        g+=background+image.data[pos+1]*a;
        b+=background+image.data[pos+2]*a;
        alpha+=a;
      }
      const count=(x1-x0)*(y1-y0),dest=(y*width+x)*4;
      const divisor=flatten ? count : alpha || 1;
      data[dest]=r/divisor; data[dest+1]=g/divisor; data[dest+2]=b/divisor;
      data[dest+3]=flatten ? 255 : 255*alpha/count;
    }
  }
  return {data,width,height};
}

async function encode(image,quality) {
  const {init,default:encodeWebP} = await import('@jsquash/webp/encode.js');
  const file = new URL(import.meta.resolve('@jsquash/webp/codec/enc/webp_enc.wasm'));
  await init(await WebAssembly.compile(await readFile(file)));
  return encodeWebP(image,{quality,method:5,alpha_quality:100,use_sharp_yuv:1});
}

if (!isMainThread && workerData?.huijingWebP) {
  const {bytes,format,quality,operation}=workerData;
  const output=await processImage(Buffer.from(bytes),format,quality,operation);
  parentPort.postMessage(output,operation==='inspect' || operation==='portrait-reference' ? [] : [operation==='nai-avatar'?output.image:output]);
}

function convert(bytes,format,quality,operation) {
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL(import.meta.url),{
      workerData:{huijingWebP:true,bytes,format,quality,operation},execArgv:[],
    });
    const timer = setTimeout(()=>worker.terminate(),60000);
    worker.once('message',data=>resolve(operation==='full' || operation==='tile' ? Buffer.from(data) : data));
    worker.once('error',reject);
    worker.once('exit',code=>{
      clearTimeout(timer);
      if (code !== 0) reject(new Error('WebP 转换中断'));
    });
  });
}

// Limit peak decoded pixel memory and keep synchronous codecs off the host event loop.
let queue = Promise.resolve();
export async function portraitReference(bytes,format) {
  if (format==='image/jpeg') return bytes;
  const framed=await enqueue(bytes,format,undefined,'portrait-reference');
  return framed ? Buffer.from(framed) : bytes;
}

export async function toWebP(bytes,format,quality,naiPortrait) {
  if (format === 'image/webp') return Promise.resolve(bytes);
  if (naiPortrait && format==='image/png') {
    const {image,native}=await enqueue(bytes,format,quality,'nai-avatar');
    if (native) naiPortrait.native=native;
    return Buffer.from(image);
  }
  return enqueue(bytes,format,quality,'full');
}

export function inspectTemplate(bytes,format) {
  return enqueue(bytes,format,87,'inspect');
}

// Thumbnail callers limit concurrency separately so scrolling never blocks a new render.
export function galleryThumbnail(bytes) {
  return convert(bytes,'image/webp',82,'tile');
}

// Export only the generation recipe. In particular, omit the account, card,
// participant names, image IDs, reference records and connection configuration.
function portraitComment(item) {
  const {format,model,description,prompt,trial,width,height,time,styleName,negative,seed}=item;
  const n=item.naiSettings;
  const appearance=item.avatarAppearance;
  const info={version:1,format,model,description,prompt,trial,width,height,time,styleName,
    referenceCount:item.references?.length,
    avatarAppearance:appearance && {tags:appearance.tags,summary:appearance.summary}};
  const detail={...n?.native,prompt:n?.positive?.caption?.base_caption ?? prompt,model_name:n?.native?.model_name ?? model,uc:negative,seed,width,height,
    sampler:n?.sampler,noise_schedule:n?.schedule,steps:n?.steps,scale:n?.cfg,cfg_rescale:n?.rescale,
    v4_prompt:n?.positive,v4_negative_prompt:n?.negativePrompt,
    huijing:{...info,artists:n?.artists,style:n?.style,referenceStrength:n?.strength,referenceMode:n?.outfit}};
  // EXIF UserComment supports ASCII. JSON escapes preserve non-ASCII text.
  const json=JSON.stringify({Software:'Huijing',Source:model,Comment:JSON.stringify(detail)})
    .replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  const text=Buffer.from('ASCII\0\0\0'+json+'\0','ascii');
  // Little-endian TIFF, IFD0 -> ExifIFD -> UserComment (undefined, 0x9286).
  const tiff=Buffer.alloc(44);
  tiff.write('II'); tiff.writeUInt16LE(42,2); tiff.writeUInt32LE(8,4);
  tiff.writeUInt16LE(1,8); tiff.writeUInt16LE(0x8769,10); tiff.writeUInt16LE(4,12);
  tiff.writeUInt32LE(1,14); tiff.writeUInt32LE(26,18);
  tiff.writeUInt16LE(1,26); tiff.writeUInt16LE(0x9286,28); tiff.writeUInt16LE(7,30);
  tiff.writeUInt32LE(text.length,32); tiff.writeUInt32LE(tiff.length,36);
  return Buffer.concat([tiff,text]);
}

function riffChunk(name,body) {
  const chunk=Buffer.alloc(8+body.length+(body.length&1));
  chunk.write(name,0,'ascii');
  chunk.writeUInt32LE(body.length,4);
  body.copy(chunk,8);
  return chunk;
}

// Mux a download on demand without decoding, re-encoding or changing the
// archived WebP. Preserve the compressed pixels, alpha (including NAI data)
// and all other chunks. A WebP may contain at most one EXIF chunk.
export function portraitDownload(bytes,item) {
  const dimensions=webpDimensions(bytes);
  if (!dimensions || bytes.readUInt32LE(4)!==bytes.length-8) throw new Error('Invalid portrait WebP');
  const chunks=[];
  let extended;
  for (let offset=12;offset<bytes.length;) {
    const type=bytes.toString('ascii',offset,offset+4);
    const size=bytes.readUInt32LE(offset+4);
    const end=offset+8+size+(size&1);
    if (end>bytes.length) throw new Error('Truncated portrait WebP');
    if (type==='VP8X') extended=Buffer.from(bytes.subarray(offset+8,offset+8+size));
    else if (type!=='EXIF') chunks.push(bytes.subarray(offset,end));
    offset=end;
  }
  if (!extended) {
    extended=Buffer.alloc(10);
    if (bytes.toString('ascii',12,16)==='VP8L' && (bytes[24]&16)) extended[0]|=0x10;
    extended.writeUIntLE(dimensions.width-1,4,3);
    extended.writeUIntLE(dimensions.height-1,7,3);
  }
  extended[0]|=0x08;
  const exif=riffChunk('EXIF',portraitComment({...item,...dimensions}));
  const xmp=chunks.findIndex(c=>c.toString('ascii',0,4)==='XMP ');
  chunks.splice(xmp<0 ? chunks.length : xmp,0,exif);
  const output=Buffer.concat([bytes.subarray(0,12),riffChunk('VP8X',extended),...chunks]);
  output.writeUInt32LE(output.length-8,4);
  return output;
}

// WebP canvas dimensions are in the first chunk. Only a short prefix is needed for old files.
export function webpDimensions(bytes) {
  if (bytes.length<30 || bytes.toString('ascii',8,12)!=='WEBP') return null;
  const type=bytes.toString('ascii',12,16);
  if (type==='VP8X') return {width:bytes.readUIntLE(24,3)+1,height:bytes.readUIntLE(27,3)+1};
  if (type==='VP8 ') return {width:bytes.readUInt16LE(26)&16383,height:bytes.readUInt16LE(28)&16383};
  if (type==='VP8L') {
    const bits=bytes.readUInt32LE(21);
    return {width:(bits&16383)+1,height:((bits>>>14)&16383)+1};
  }
  return null;
}

function enqueue(bytes,format,quality,operation) {
  const task = queue.then(()=>convert(bytes,format,quality,operation));
  queue = task.catch(()=>{});
  return task;
}
