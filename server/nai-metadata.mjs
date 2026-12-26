// The browser and the legacy inspection route read the same bounded metadata formats.
const limit = 1024*1024;
const utf8=new TextDecoder();
const uint32=(bytes,offset)=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(offset);
async function decompress(bytes,format,maxBytes) {
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts=[];
  let size=0;
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>maxBytes) throw new Error('图片参数超过读取上限');
      parts.push(value);
    }
  } finally { await reader.cancel().catch(()=>{}); }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
const modelHashes = {
  '0ADF9AB7':'nai-diffusion-5-full', DB276663:'nai-diffusion-5-curated',
  '4BDE2A90':'nai-diffusion-4-5-full',
};

// One bracket pair can enclose several tags. Close it in each filtered list,
// even if the opening or closing tag was discarded.
function selectedTags(value,accept) {
  const groups=[{tags:[]}];
  for (const raw of value.split(/([{}\[\]])|[,\n]/)) {
    const tag=raw?.trim();
    if (!tag) continue;
    const current=groups.at(-1);
    if (tag==='{' || tag==='[') {
      if (groups.length>32) return [];
      groups.push({open:tag,tags:[]});
    } else if (tag==='}' || tag===']') {
      if (current.open!==(tag==='}'?'{':'[')) continue;
      groups.pop();
      if (current.tags.length) groups.at(-1).tags.push(current.open+current.tags.join(', ')+tag);
    } else if (accept(tag)) current.tags.push(tag);
  }
  return groups[0].tags;
}

// Keep the weight on each retained subset, never the numeric prefix on its own.
function weightedTags(prompt,accept) {
  const tags = [];
  const chunks = prompt.split('::');
  for (let i=0;i<chunks.length;i++) {
    const chunk=chunks[i].trimEnd();
    const prefix=i+2<chunks.length && /(?:^|[,\n])\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))?$/.exec(chunk);
    tags.push(...selectedTags(prefix ? chunk.slice(0,prefix.index) : chunk,accept));
    if (prefix) {
      const group=selectedTags(chunks[++i],accept);
      if (group.length) tags.push((prefix[1] ?? '')+'::'+group.join(', ')+'::');
    }
  }
  return tags.join(', ');
}

export function artistTags(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return '';
  const explicit = /<artist>([\s\S]*?)<\/artist>/i.exec(prompt);
  if (explicit) return weightedTags(explicit[1],tag=>!isStyle(tag));
  return weightedTags(prompt,tag=>/^artist\s*:\s*[^:]/i.test(tag));
}

// Use a positive list so subject, clothing, location and action tags stay out of templates.
const styles = new Set([
  'mixed media','traditional media','digital media','painting (medium)','watercolor (medium)',
  'oil painting (medium)','acrylic paint (medium)','pencil (medium)','ink (medium)',
  'colored pencil (medium)','marker (medium)','pastel (medium)','gouache (medium)','watercolor',
  'oil painting','ink wash painting','painterly','brushwork','thick lines','thin lines','colored lineart',
  'anime coloring','cel shading','flat color','lineart','sketch','pixel art','monochrome','greyscale',
  'flat colors','soft shading','detailed shading','crosshatching','halftone','screentones','film grain',
  'anime style','anime screenshot','anime screencap','illustration','manga','realistic','semi-realistic',
  'semi-realistic anime','photorealistic','3d','visual novel art','visual novel cg','visual novel bg',
  'pastel colors','vibrant colors','limited palette','muted colors','high contrast','low contrast',
  'masterpiece','best quality','amazing quality','great quality','good quality','very aesthetic',
  'aesthetic','absurdres','highres','incredibly absurdres','highly detailed','very detailed','depthness',
]);
function isStyle(tag) {
  const key=tag.toLowerCase().replace(/[_\s]+/g,' ');
  return styles.has(key) || /^year (19|20)\d{2}$/.test(key);
}
export function styleTags(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return '';
  return weightedTags(prompt.replace(/<\/?artist>/gi,','),isStyle);
}

function json(text) {
  if (typeof text!=='string') return text;
  try { return JSON.parse(text); } catch { return null; }
}

function exif(bytes) {
  const text = utf8.decode(bytes);
  const source = /NovelAI Diffusion V[45](?:\.5)? [A-F0-9]{8}/i.exec(text)?.[0];
  // WebP and JPEG exports can wrap Comment in a JSON string inside EXIF UserComment.
  const nested = /"Comment"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(text);
  const comment = nested && json(nested[1]);
  if (comment) return {Source:source,Comment:comment};
  const direct = text.indexOf('{"prompt"');
  return {Source:source,Comment:direct<0 ? null : json(text.slice(direct).split('\0')[0])};
}

async function pngText(bytes) {
  const fields = {};
  let remaining = limit;
  for (let offset=8;offset+12<=bytes.length;) {
    const size = uint32(bytes,offset);
    const kind = utf8.decode(bytes.subarray(offset+4,offset+8));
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
    const key=utf8.decode(chunk.subarray(0,start-1));
    if (!['Software','Description','Comment','Source'].includes(key)) continue;
    const compressed = kind==='zTXt' || (kind==='iTXt' && chunk[start]===1);
    if (kind==='iTXt') {
      start=chunk.indexOf(0,start+2)+1;
      if (!start) continue;
      start=chunk.indexOf(0,start)+1;
      if (!start) continue;
    } else if (kind==='zTXt') start++;
    const value=compressed ? await decompress(chunk.subarray(start),'deflate',remaining) : chunk.subarray(start);
    remaining-=value.length;
    fields[key]=utf8.decode(value);
  }
  return fields;
}

// NAI writes a column-major, bit-length-prefixed GZip stream into alpha's low bit.
async function hidden({width,height,data}) {
  const capacity=Math.floor(width*height/8);
  const read=(start,size)=>{
    const buf=new Uint8Array(size);
    for (let i=0;i<size*8;i++) {
      const pos=start*8+i;
      const pixel=(pos%height)*width+Math.floor(pos/height);
      buf[i>>3]|=(data[pixel*4+3]&1)<<(7-i%8);
    }
    return buf;
  };
  if (capacity<19) return null;
  const header=read(0,19);
  if (utf8.decode(header.subarray(0,15))!=='stealth_pngcomp') return null;
  const size=uint32(header,15)/8;
  if (!Number.isInteger(size) || size>limit || size>capacity-19) return null;
  return json(utf8.decode(await decompress(read(19,size),'gzip',limit)));
}

// Copy only bounded rendering settings. In particular, never replay the source seed,
// sample count, size, or reference images from an imported file.
export function samplingOf(value) {
  const {steps,scale,cfg_rescale}=value ?? {};
  if (!Number.isInteger(steps) || steps<1 || steps>28 || !Number.isFinite(scale) || scale<1 || scale>10 ||
      !Number.isFinite(cfg_rescale) || cfg_rescale<0 || cfg_rescale>1) return null;
  return {steps,scale,cfg_rescale};
}

export async function inspectStyle(bytes,format,image) {
  let meta;
  try { meta = format==='image/png' ? await pngText(bytes) : exif(bytes); }
  catch { meta={}; }
  if (format==='image/png' && image && (!meta.Source || (!meta.Comment && !meta.Description))) {
    try {
      // Skip the full-resolution pixel read for PNGs with ordinary text metadata.
      const embedded=await hidden(typeof image==='function' ? image() : image);
      if (embedded) meta={...embedded,...meta};
    } catch { return {model:'',artists:'',issue:'unreadable'}; }
  }
  return styleFromMetadata(meta);
}

// Explore returns the same metadata as an embedded PNG or WebP comment.
export function styleFromMetadata(value) {
  const meta=json(value) ?? {};
  const detail=json(meta.Comment);
  const source = String(meta.Source || detail?.model_name || '');
  const hash=String(detail?.model_hash || source.split(' ').at(-1)).toUpperCase();
  const variant=/V(4\.5|5) (Full|Curated)\b/i.exec(source);
  const model=modelHashes[hash] || (variant ? 'nai-diffusion-'+variant[1].replace('.','-')+'-'+variant[2].toLowerCase() : '');
  const prompt=detail?.v4_prompt?.caption?.base_caption || detail?.prompt || meta.Description;
  const sampling=detail?.sampler==='k_euler_ancestral' && detail.noise_schedule==='karras' && samplingOf(detail);
  const artists=artistTags(prompt);
  const nai=!!model || /NovelAI/i.test(source+' '+(meta.Software || '')) || !!detail?.v4_prompt?.caption;
  const style=nai && styleTags(prompt);
  const issue=!nai ? 'missing' : !model ? 'version' : !artists && !style ? 'tags' : '';
  return {model,artists,...(style && {style}),...(sampling && {sampling}),...(issue && {issue})};
}
