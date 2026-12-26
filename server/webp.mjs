import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';

const maxPixels = 16 * 1024 * 1024;

async function processImage(bytes,format,quality,inspect) {
  let image;
  if (format === 'image/png') {
    if (bytes.length < 24 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > maxPixels) throw new Error('PNG 尺寸无效');
    const {PNG} = await import('pngjs');
    image = PNG.sync.read(bytes);
  } else if (format === 'image/jpeg') {
    const {default:jpeg} = await import('jpeg-js');
    image = jpeg.decode(bytes,{maxResolutionInMP:maxPixels/1e6,maxMemoryUsageInMB:256,tolerantDecoding:false});
  } else if (inspect && format==='image/webp') {
    checkWebPSize(bytes);
    const {init,default:decode} = await import('@jsquash/webp/decode.js');
    const file = new URL(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm'));
    await init(await WebAssembly.compile(await readFile(file)));
    image = await decode(bytes);
  } else throw new Error('不支持的图片格式');
  if (inspect) {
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
function thumbnail(image) {
  const ratio=Math.min(1,640/Math.max(image.width,image.height));
  const width=Math.max(1,Math.round(image.width*ratio)), height=Math.max(1,Math.round(image.height*ratio));
  const data=new Uint8ClampedArray(width*height*4);
  for (let y=0;y<height;y++) {
    const y0=Math.floor(y*image.height/height),y1=Math.floor((y+1)*image.height/height);
    for (let x=0;x<width;x++) {
      const x0=Math.floor(x*image.width/width),x1=Math.floor((x+1)*image.width/width);
      let r=0,g=0,b=0;
      for (let j=y0;j<y1;j++) for (let i=x0;i<x1;i++) {
        const pos=(j*image.width+i)*4;
        const a=image.data[pos+3]/255;
        r+=255+(image.data[pos]-255)*a;
        g+=255+(image.data[pos+1]-255)*a;
        b+=255+(image.data[pos+2]-255)*a;
      }
      const count=(x1-x0)*(y1-y0),dest=(y*width+x)*4;
      data[dest]=r/count; data[dest+1]=g/count; data[dest+2]=b/count; data[dest+3]=255;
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
  const {bytes,format,quality,inspect}=workerData;
  const output=await processImage(Buffer.from(bytes),format,quality,inspect);
  parentPort.postMessage(output,inspect ? [] : [output]);
}

function convert(bytes,format,quality,inspect) {
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL(import.meta.url),{
      workerData:{huijingWebP:true,bytes,format,quality,inspect},execArgv:[],
    });
    const timer = setTimeout(()=>worker.terminate(),60000);
    worker.once('message',data=>resolve(inspect ? data : Buffer.from(data)));
    worker.once('error',reject);
    worker.once('exit',code=>{
      clearTimeout(timer);
      if (code !== 0) reject(new Error('WebP 转换中断'));
    });
  });
}

// Limit peak decoded pixel memory and keep synchronous codecs off the host event loop.
let queue = Promise.resolve();
export function toWebP(bytes,format,quality) {
  if (format === 'image/webp') return Promise.resolve(bytes);
  return enqueue(bytes,format,quality,false);
}

export function inspectTemplate(bytes,format) {
  return enqueue(bytes,format,87,true);
}

function enqueue(bytes,format,quality,inspect) {
  const task = queue.then(()=>convert(bytes,format,quality,inspect));
  queue = task.catch(()=>{});
  return task;
}
