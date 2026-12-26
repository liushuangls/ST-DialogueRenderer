import { gunzipSync, inflateSync } from 'node:zlib';

const limit = 1024*1024;
const modelHashes = {
  '0ADF9AB7':'nai-diffusion-5-full', DB276663:'nai-diffusion-5-curated',
  '4BDE2A90':'nai-diffusion-4-5-full',
};

// Read only the prompt's artist groups. A weighted group can contain several names.
export function artistTags(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return '';
  const explicit = /<artist>([\s\S]*?)<\/artist>/i.exec(prompt);
  if (explicit) return explicit[1].trim();
  const names=value=>value.split(/[,\n]/).map(s=>s.trim()).filter(s=>/^[\[{]*artist\s*:\s*[^:]/i.test(s));
  const tags = [];
  const chunks = prompt.split('::');
  for (let i=0;i<chunks.length;i++) {
    const chunk=chunks[i];
    const weight=/(?:^|[,\n])\s*(-?\d+(?:\.\d+)?)\s*$/.exec(chunk)?.[1];
    for (const name of names(chunk)) tags.push(name);
    const bare=/(?:^|[,\n])\s*$/.test(chunk);
    if ((weight || bare) && i+2<chunks.length) {
      const group=names(chunks[++i]);
      if (group.length) tags.push((weight ?? '')+'::'+group.join(', ')+'::');
    }
  }
  return tags.join(', ');
}

function json(text) {
  if (typeof text!=='string') return text;
  try { return JSON.parse(text); } catch { return null; }
}

function exif(bytes) {
  const text = bytes.toString('utf8');
  const source = /NovelAI Diffusion V[45](?:\.5)? [A-F0-9]{8}/i.exec(text)?.[0];
  // WebP and JPEG exports can wrap Comment in a JSON string inside EXIF UserComment.
  const nested = /"Comment"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text);
  const comment = nested && json(nested[1]);
  if (comment) return {Source:source,Comment:comment};
  const direct = text.indexOf('{"prompt"');
  return {Source:source,Comment:direct<0 ? null : json(text.slice(direct).split('\0')[0])};
}

function pngText(bytes) {
  const fields = {};
  let remaining = limit;
  for (let offset=8;offset+12<=bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const kind = bytes.toString('ascii',offset+4,offset+8);
    const chunk = bytes.subarray(offset+8,offset+8+size);
    offset += size+12;
    if (!['tEXt','iTXt','zTXt','eXIf'].includes(kind) || size>remaining) continue;
    if (kind==='eXIf') {
      remaining-=size;
      const meta=exif(chunk);
      if (meta.Comment) Object.assign(fields,meta);
      continue;
    }
    let start=chunk.indexOf(0)+1;
    if (!start) continue;
    const key=chunk.toString('ascii',0,start-1);
    if (!['Software','Description','Comment','Source'].includes(key)) continue;
    const compressed = kind==='zTXt' || (kind==='iTXt' && chunk[start]===1);
    if (kind==='iTXt') {
      start=chunk.indexOf(0,start+2)+1;
      if (!start) continue;
      start=chunk.indexOf(0,start)+1;
      if (!start) continue;
    } else if (kind==='zTXt') start++;
    const value=compressed ? inflateSync(chunk.subarray(start),{maxOutputLength:remaining}) : chunk.subarray(start);
    remaining-=value.length;
    fields[key]=value.toString('utf8');
  }
  return fields;
}

// NAI writes a column-major, bit-length-prefixed GZip stream into alpha's low bit.
function hidden({width,height,data}) {
  const capacity=Math.floor(width*height/8);
  const read=(start,size)=>{
    const buf=Buffer.alloc(size);
    for (let i=0;i<size*8;i++) {
      const pos=start*8+i;
      const pixel=(pos%height)*width+Math.floor(pos/height);
      buf[i>>3]|=(data[pixel*4+3]&1)<<(7-i%8);
    }
    return buf;
  };
  if (capacity<19) return null;
  const header=read(0,19);
  if (header.toString('ascii',0,15)!=='stealth_pngcomp') return null;
  const size=header.readUInt32BE(15)/8;
  if (!Number.isInteger(size) || size>limit || size>capacity-19) return null;
  return json(gunzipSync(read(19,size),{maxOutputLength:limit}).toString('utf8'));
}

// Copy only bounded rendering settings. In particular, never replay the source seed,
// sample count, size, or reference images from an imported file.
export function samplingOf(value) {
  const {steps,scale,cfg_rescale}=value ?? {};
  if (!Number.isInteger(steps) || steps<1 || steps>28 || !Number.isFinite(scale) || scale<1 || scale>10 ||
      !Number.isFinite(cfg_rescale) || cfg_rescale<0 || cfg_rescale>1) return null;
  return {steps,scale,cfg_rescale};
}

export function inspectStyle(bytes,format,image) {
  let meta;
  try { meta = format==='image/png' ? pngText(bytes) : exif(bytes); }
  catch { meta={}; }
  if (!meta.Comment && !meta.Description && format==='image/png') {
    try { meta=hidden(image) ?? meta; } catch { return {model:'',artists:''}; }
  }
  const detail=json(meta.Comment);
  const source = String(meta.Source || detail?.model_name || '');
  const hash=String(detail?.model_hash || source.split(' ').at(-1)).toUpperCase();
  const variant=/V(4\.5|5) (Full|Curated)\b/i.exec(source);
  const model=modelHashes[hash] || (variant ? 'nai-diffusion-'+variant[1].replace('.','-')+'-'+variant[2].toLowerCase() : '');
  const prompt=detail?.v4_prompt?.caption?.base_caption || detail?.prompt || meta.Description;
  const sampling=detail?.sampler==='k_euler_ancestral' && detail.noise_schedule==='karras' && samplingOf(detail);
  return {model,artists:artistTags(prompt),...(sampling && {sampling})};
}
