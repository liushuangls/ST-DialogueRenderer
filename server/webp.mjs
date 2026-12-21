import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';

const maxPixels = 16 * 1024 * 1024;

async function encode(bytes,format,quality) {
  let image;
  if (format === 'image/png') {
    if (bytes.length < 24 || bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > maxPixels) throw new Error('PNG 尺寸无效');
    const {PNG} = await import('pngjs');
    image = PNG.sync.read(bytes);
  } else if (format === 'image/jpeg') {
    const {default:jpeg} = await import('jpeg-js');
    image = jpeg.decode(bytes,{maxResolutionInMP:maxPixels/1e6,maxMemoryUsageInMB:256,tolerantDecoding:false});
  } else throw new Error('不支持的图片格式');
  const {init,default:encodeWebP} = await import('@jsquash/webp/encode.js');
  const file = new URL(import.meta.resolve('@jsquash/webp/codec/enc/webp_enc.wasm'));
  await init(await WebAssembly.compile(await readFile(file)));
  return encodeWebP(image,{quality,method:5,alpha_quality:100,use_sharp_yuv:1});
}

if (!isMainThread && workerData?.huijingWebP) {
  const buffer = await encode(Buffer.from(workerData.bytes),workerData.format,workerData.quality);
  parentPort.postMessage(buffer,[buffer]);
}

function convert(bytes,format,quality) {
  return new Promise((resolve,reject)=>{
    const worker = new Worker(new URL(import.meta.url),{
      workerData:{huijingWebP:true,bytes,format,quality},execArgv:[],
    });
    const timer = setTimeout(()=>worker.terminate(),60000);
    worker.once('message',data=>resolve(Buffer.from(data)));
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
  const task = queue.then(()=>convert(bytes,format,quality));
  queue = task.catch(()=>{});
  return task;
}
