// Version pools are only selectable for story routing, never as template IDs.
export const naiStyleGroups=[
  {version:'v5',name:'V5 随机画风',models:['nai-diffusion-5-full','nai-diffusion-5-curated']},
  {version:'v4.5',name:'V4.5 随机画风',models:['nai-diffusion-4-5-full','nai-diffusion-4-5-curated']},
];
export const naiStyleGroup=version=>naiStyleGroups.find(group=>group.version===version);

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

// In "2::year 2026::" the year can be read as a new numeric weight. Preserve
// the boundary even when filtering or trimming removes a source tag or space.
export function separateWeightEnds(text) {
  if (!text?.includes('::')) return text;
  const parts=text.split('::');
  let inside=false;
  for (let i=0;i<parts.length-1;i++) {
    const part=parts[i];
    if (inside && /\d$/.test(part)) {
      const last=part.slice(Math.max(part.lastIndexOf(','),part.lastIndexOf('\n'))+1);
      // Bare weights such as ", -1.2::" and ", 3::" must stay attached.
      if (/\p{L}/u.test(last)) parts[i]+=' ';
    }
    inside=!inside;
  }
  return parts.join('::');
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
  return separateWeightEnds(tags.join(', '));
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
  'canvas (medium)','blender (medium)','clean lineart','sharp lineart','delicate lineart','ultra fine lineart',
  'clean delicate lineart','delicate linework','detailed linework','variable line weight','soft brush strokes',
  'digital illustration','anime illustration','cinematic illustration','novel illustration','comic style',
  'low complexity','medium complexity','high complexity','ultra complexity','meta:novel era','meta:golden era',
  'intricate details','ultra-detailed','refined rendering','extremely detailed cg',
  'anime coloring','cel shading','flat color','lineart','sketch','pixel art','monochrome','greyscale',
  'flat colors','soft shading','detailed shading','crosshatching','halftone','screentones','film grain',
  'gentle shading','soft cel shading','subtle grain','color grading','film color grading','desaturated',
  'cinematic lighting','painterly cinematic lighting','dramatic lighting','soft lighting','rim light',
  'rim lighting','soft rim light','strong rim light','backlighting','reflected light','volumetric lighting',
  'anime style','anime screenshot','anime screencap','illustration','manga','realistic','semi-realistic',
  'semi-realistic anime','photorealistic','3d','visual novel art','visual novel cg','visual novel bg',
  'pastel colors','vibrant colors','limited palette','muted colors','high contrast','low contrast',
  'masterpiece','best quality','amazing quality','great quality','good quality','very aesthetic',
  'top aesthetic','aesthetic','absurdres','highres','incredibly absurdres','highly detailed','very detailed','depthness',
]);
function isStyle(tag) {
  const key=tag.toLowerCase().replace(/[_\s]+/g,' ');
  return styles.has(key) || /^year (19|20)\d{2}$/.test(key);
}
export function styleTags(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return '';
  return weightedTags(prompt.replace(/<\/?(?:artist|style)>/gi,','),isStyle);
}

// Only suggest short style-like tags from the base prompt. Never expose the
// rest of an imported scene or send unselected candidates to the server.
function possibleStyles(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return [];
  const found=new Set();
  const source=prompt.split(/\bText\s*:/i,1)[0].replace(/<\/?(?:artist|style)>/gi,',');
  weightedTags(source,tag=>{
    const key=tag.toLowerCase().replace(/[_\s]+/g,' ');
    if (found.size<16 && !isStyle(tag) && /^[a-z][a-z -]{0,48} (?:style|shading|lighting|rendering|linework|lineart|coloring|palette|brushwork|illustration|painting|\(medium\))$/.test(key)) found.add(tag);
    return false;
  });
  return [...found].map(value=>weightedTags(source,tag=>tag===value)).filter(s=>s && s.length<=128);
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

export const defaultNegative='lowres, bad anatomy, bad hands, extra digits, missing fingers, text, signature, watermark, worst quality, bad quality, jpeg artifacts';
export const negativeLimit=16000;
export const defaultSampling=Object.freeze({
  sampler:'k_euler_ancestral',noise_schedule:'karras',steps:28,scale:5,cfg_rescale:0,
});
export const samplers=Object.freeze({
  k_euler_ancestral:'Euler Ancestral', k_euler:'Euler', k_dpmpp_2m:'DPM++ 2M',
  k_dpmpp_2s_ancestral:'DPM++ 2S Ancestral', k_dpmpp_2m_sde:'DPM++ 2M SDE', k_dpmpp_sde:'DPM++ SDE',
});
export const schedulesFor=model=>model?.startsWith('nai-diffusion-5-')
  ? ['karras'] : ['karras','exponential','polyexponential'];
export const samplingRanges={steps:[1,50],scale:[1,10],cfg_rescale:[0,1]};

// Keep valid fields from partial source metadata. Reject unsupported values on save.
// The allowlist also excludes seed, size, sample count and reference images.
export function samplingOf(value,model,{importing=false}={}) {
  if (!value || typeof value!=='object' || Array.isArray(value)) return null;
  const picked={};
  for (const key of Object.keys(defaultSampling)) {
    const v=value[key];
    if (v===undefined) continue;
    let valid;
    if (key==='sampler') valid=typeof v==='string' && Object.hasOwn(samplers,v);
    else if (key==='noise_schedule') valid=schedulesFor(model).includes(v);
    else {
      const [min,max]=samplingRanges[key];
      valid=Number.isFinite(v) && v>=min && v<=max && (key!=='steps' || Number.isInteger(v));
    }
    if (valid) picked[key]=v;
    else if (!importing) return null;
  }
  return Object.keys(picked).length ? picked : null;
}

export async function inspectStyle(bytes,format,image,options) {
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
  return styleFromMetadata(meta,options);
}

// Explore returns the same metadata as an embedded PNG or WebP comment.
export function styleFromMetadata(value,{suggest=false}={}) {
  const meta=json(value) ?? {};
  const detail=json(meta.Comment);
  const source = String(meta.Source || detail?.model_name || '');
  const hash=String(detail?.model_hash || source.split(' ').at(-1)).toUpperCase();
  const variant=/V(4\.5|5) (Full|Curated)\b/i.exec(source);
  const model=modelHashes[hash] || (variant ? 'nai-diffusion-'+variant[1].replace('.','-')+'-'+variant[2].toLowerCase() : '');
  const prompt=detail?.v4_prompt?.caption?.base_caption || detail?.prompt || meta.Description;
  const artists=artistTags(prompt);
  const nai=!!model || /NovelAI/i.test(source+' '+(meta.Software || '')) || !!detail?.v4_prompt?.caption;
  const sampling=nai && samplingOf(detail,model,{importing:true});
  // An explicitly empty UC is valid. Never copy a character's negative prompt into the whole scene.
  const uc=detail?.v4_negative_prompt?.caption?.base_caption ?? detail?.uc ?? detail?.negative_prompt;
  const negative=nai && typeof uc==='string' && uc.length<=negativeLimit ? uc : undefined;
  const style=nai && styleTags(prompt);
  const suggestions=nai && suggest ? possibleStyles(prompt) : [];
  const issue=!nai ? 'missing' : !model ? 'version' : !artists && !style ? 'tags' : '';
  return {model,artists,...(style && {style}),...(suggestions.length && {suggestions}),...(sampling && {sampling}),
    ...(negative!==undefined && {negative}),...(issue && {issue})};
}
