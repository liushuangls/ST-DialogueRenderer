// Version pools are only selectable for story routing, never as template IDs.
export const naiStyleGroups=[
  {version:'v5',name:'V5 随机画风',models:['nai-diffusion-5-full','nai-diffusion-5-curated']},
  {version:'v4.5',name:'V4.5 随机画风',models:['nai-diffusion-4-5-full','nai-diffusion-4-5-curated']},
];
export const naiStyleGroup=version=>naiStyleGroups.find(group=>group.version===version);
const isNaiModel=id=>naiStyleGroups.some(group=>group.models.includes(id));

// Keep a public work ID or a basename. Never retain a pasted URL, its query, or a filesystem path.
export function templateSource(input) {
  if (input?.kind==='explore' && typeof input.id==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(input.id)) {
    return {kind:'explore',id:input.id.toLowerCase()};
  }
  if (input?.kind==='file' && typeof input.name==='string' && input.name.trim() && input.name.length<=512 &&
      !/[/\\\u0000-\u001f\u007f]/.test(input.name)) {
    return {kind:'file',name:input.name};
  }
  return null;
}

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
export function weightedTags(prompt,accept) {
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
  // Media and illustration techniques. Do not infer a subject from a medium.
  'photo (medium)','photography','digital painting','digital drawing','digital art','traditional art',
  'acrylic painting','gouache','pen (medium)','ballpoint pen (medium)','fountain pen (medium)',
  'graphite (medium)','charcoal (medium)','crayon (medium)','chalk (medium)','oil pastel (medium)',
  'watercolor pencil (medium)','watercolor painting','watercolor wash','ink drawing','ink painting',
  'pencil drawing','colored pencil drawing','pencil sketch','rough sketch','charcoal drawing',
  'airbrush (medium)','airbrush','impasto','dry brush','visible brush strokes','textured brush strokes',
  'thick brush strokes','loose brushwork','expressive brushwork','painterly brushwork',
  'paper texture','canvas texture','watercolor texture','textured paper','digital watercolor',
  // Linework, outlines, shadows and rendering.
  'line art','fine lineart','fine linework','loose lineart','precise linework','clean linework',
  'thin lineart','thick lineart','crisp lineart','rough lineart','smooth lineart','refined delicate lineart',
  'fine lines','bold lines','delicate lines','clean lines','sharp lines','colored outlines',
  'fine colored outlines','thin outlines','thick outlines','lineless','color trace','hatching',
  'cross hatching','stippling','pointillism','screen tones','cel shaded','cell shading','hard shading',
  'smooth shading','painterly shading','soft painterly shading','semi-painterly cel shading',
  'layered shading','gradient shading','subtle shading','expert shading','intricate multi-layered shading',
  'soft shadows','hard shadows','soft edges','hard edges','ambient occlusion','soft rendering',
  'clean rendering','detailed rendering','smooth rendering','painterly rendering','polished rendering',
  // Palette and optical effects without a fixed time, setting or camera position.
  'soft colors','soft color palette','pastel palette','pastel color palette','limited color palette',
  'muted palette','muted color palette','vibrant color palette','rich colors','vivid colors','vivid',
  'blended colors','color gradients','rich color gradients','rich color grading','gradient color',
  'desaturated colors','low saturation','high saturation','high color saturation','saturated colors',
  'analog film','chromatic aberration','bloom','soft glow','light diffusion','soft light','volumetric light',
  'diffuse lighting','diffused lighting','natural lighting','bright natural lighting','even lighting',
  'realistic lighting','dynamic lighting','subtle rim lighting','high key lighting','low key lighting',
  'depth of field','shallow depth of field','cinematic depth of field','sharp focus','soft focus',
  // Reusable production styles, finish and quality. Avoid named characters and body parts.
  'artist collaboration','official art','official style','concept art','key visual','character illustration',
  'game cg','game illustration','light novel illustration','book illustration','cover illustration',
  'best illustration','very detailed illustration','anime artwork','anime art','anime rendering',
  'semi-realism','realism','stylized','stylized realism','2d','2d art','3d render','vector art',
  'flat design','manga style','comic art','illustration style','pixiv style','art nouveau',
  'art deco','impressionism','expressionism','minimalism','surrealism','photorealism',
  'detailed','high detail','fine details','extremely detailed','ultra detailed','intricate detailed',
  'intricate illustration details','detailed texture','highly detailed texture','realistic material texture',
  'high resolution','high quality','ultra high resolution','super fine illustration',
]);
function styleKey(tag) {
  return tag.toLowerCase().replace(/[_\s]+/g,' ').replace(/\s*\(medium\)$/, ' (medium)')
    .replace(/\bcolour/g,'color').replace(/\bwatercolour/g,'watercolor');
}
function isStyle(tag) {
  const key=styleKey(tag);
  return styles.has(key) || /^year (19|20)\d{2}$/.test(key);
}
export function styleTags(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return '';
  return weightedTags(prompt.replace(/<\/?(?:artist|style)>/gi,','),isStyle);
}

function candidate(key) {
  return /^[a-z][a-z -]{0,48} (?:style|shading|lighting|rendering|linework|lineart|coloring|palette|brushwork|illustration|painting|brush strokes|outlines|color grading|hatching|\(medium\))$/.test(key);
}

// Keep only short style-like phrases. The source preserves weight groups, not the scene.
function possibleStyles(prompt) {
  if (typeof prompt!=='string' || prompt.length>65536) return {};
  const found=new Set();
  const source=prompt.split(/\bText\s*:/i,1)[0].replace(/<artist>[\s\S]*?(?:<\/artist>|$)/gi,',').replace(/<\/?style>/gi,',');
  weightedTags(source,tag=>{
    const key=styleKey(tag);
    if (found.size<16 && !isStyle(tag) && candidate(key)) found.add(key);
    return false;
  });
  const suggestions=[...found].map(value=>weightedTags(source,tag=>styleKey(tag)===value)).filter(s=>s && s.length<=128);
  if (!suggestions.length) return {};
  // Only keep recognized and candidate tags for local reconstruction of the original groups.
  const kept=styleKeys(suggestions.join(', '));
  const styleSource=weightedTags(source,tag=>isStyle(tag) || kept.has(styleKey(tag)));
  return {suggestions,styleSource};
}

function styleKeys(text) {
  const out=new Set();
  weightedTags(text,tag=>{out.add(styleKey(tag));return false;});
  return out;
}

// Persist the original option set, including selected tags, so removing one can
// make it available again. Never infer membership from a substring match.
export function styleChoiceState(style,words) {
  const active=styleKeys(style);
  return words.map(word=>{
    const [key]=styleKeys(word);
    return {word,selected:active.has(key),uncertain:!isStyle(key)};
  });
}

export function removeStyleChoice(style,word) {
  const keys=styleKeys(word);
  const cleaned=weightedTags(style,tag=>!keys.has(styleKey(tag)));
  const remaining=styleKeys(cleaned);
  if ([...styleKeys(style)].some(key=>!keys.has(key) && !remaining.has(key))) {
    throw new Error('标签分组不完整，请先检查权重和括号。');
  }
  return cleaned;
}

// Validate the projection, not arbitrary fields from an imported file. A word
// must be one complete group projection, with its exact original weight.
export function validateStyleOptions(options,active='') {
  const {source,words}=options || {};
  if (typeof source!=='string' || source.length>8192 || !Array.isArray(words) || !words.length || words.length>16) return null;
  const keys=new Set();
  for (const word of words) {
    if (typeof word!=='string' || !word || word.length>128) return null;
    const parts=styleKeys(word);
    const [key]=parts;
    if (parts.size!==1 || keys.has(key) || (!candidate(key) && !isStyle(key))) return null;
    if (weightedTags(source,tag=>styleKey(tag)===key)!==word) return null;
    keys.add(key);
  }
  // Previously confirmed custom terms may share a weight group with a choice.
  const confirmed=styleKeys(active);
  if (weightedTags(source,tag=>isStyle(tag) || keys.has(styleKey(tag)) || confirmed.has(styleKey(tag)))!==source) return null;
  return {source,words};
}

// Model responses are indices into suggestions, never replacement text. Reconstruct the
// original weight groups when possible, and preserve manual edits verbatim otherwise.
export function mergeStyleChoices(current,source,choices) {
  if (!choices.length) return current;
  const selected=styleKeys(choices.join(', '));
  const existing=styleKeys(current);
  if (current===weightedTags(source,tag=>existing.has(styleKey(tag)))) {
    return weightedTags(source,tag=>existing.has(styleKey(tag)) || selected.has(styleKey(tag)));
  }
  const extra=weightedTags(source,tag=>selected.has(styleKey(tag)) && !existing.has(styleKey(tag)));
  return [current,extra].filter(Boolean).join(', ');
}

// A newer dictionary can recognize additional tags. Keep old choices, including
// deselected ones. Never replace custom text or adopt new terms during a check.
export function newStyleChoices(current,previous,fresh) {
  const parsed=fresh.styleSource || fresh.style || '';
  const oldKeys=styleKeys(previous?.source || '');
  const active=styleKeys(current);
  const additions=[...styleKeys(parsed)].filter(k=>!oldKeys.has(k) && !active.has(k));
  if (!additions.length) return null;
  const original=weightedTags(parsed,tag=>oldKeys.has(styleKey(tag)));
  const source=!previous || original===previous.source ? parsed :
    previous.source+', '+weightedTags(parsed,tag=>additions.includes(styleKey(tag)));
  const words=[...(previous?.words || []),...additions.map(key=>weightedTags(source,tag=>styleKey(tag)===key))];
  if (words.length>16) throw new Error('合并后超过 16 个备选标签，已保留原设置。可另行导入新模板。');
  const options=validateStyleOptions({source,words},current);
  if (!options) throw new Error('无法完整保留原有权重分组，未修改模板。');
  return {options,count:additions.length};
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

// Only inspect the EXIF chunk for our own portable avatar records. Never
// interpret text from compressed pixels or an unrelated XMP block as a profile.
export function portraitParameters(bytes) {
  if (utf8.decode(bytes.subarray(0,4))!=='RIFF' || utf8.decode(bytes.subarray(8,12))!=='WEBP') return;
  for (let p=12;p+8<=bytes.length;) {
    const size=new DataView(bytes.buffer,bytes.byteOffset+p+4,4).getUint32(0,true);
    const start=p+8;
    if (start+size>bytes.length) return;
    if (size<=limit && utf8.decode(bytes.subarray(p,p+4))==='EXIF') {
      const text=utf8.decode(bytes.subarray(start,start+size));
      const offset=text.indexOf('{"Software":"Huijing",');
      if (offset<0) return;
      const meta=json(text.slice(offset).split('\0',1)[0]);
      const detail=json(meta?.Comment);
      if (detail?.huijing?.version===1) return detail;
      return;
    }
    p=start+size+(size&1);
  }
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

async function imageMetadata(bytes,format,image) {
  let meta;
  try { meta=format==='image/png' ? await pngText(bytes) : exif(bytes); }
  catch { meta={}; }
  if ((format==='image/png' || format==='image/webp') && image && (!meta.Source || (!meta.Comment && !meta.Description))) {
    // WebP with lossless alpha can still carry the original hidden PNG data.
    const embedded=await hidden(typeof image==='function' ? image() : image);
    if (embedded) {
      for (const key of ['Source','Software','Description','Comment']) {
        if (!meta[key] && embedded[key]) meta[key]=embedded[key];
      }
    }
  }
  return meta;
}

// Keep provider-reported generation options that aren't in the request. Never
// copy arbitrary upstream fields, reference blobs or a signature for the old PNG.
export async function nativePortraitSettings(bytes,image) {
  let meta;
  try { meta=await imageMetadata(bytes,'image/png',image); }
  catch { return {unreadable:true}; }
  const details=json(meta.Comment);
  if (!details || typeof details!=='object') return;
  const out={};
  for (const key of ['version','model_name','model_hash','request_type','uncond_scale','n_samples',
    'legacy_v3_extend','upscale','straight_alpha','quality_boost','dynamic_thresholding',
    'dynamic_thresholding_percentile','dynamic_thresholding_mimic_scale','sm','sm_dyn','skip_cfg_above_sigma',
    'skip_cfg_below_sigma','deliberate_euler_ancestral_bug','prefer_brownian','cfg_sched_eligibility',
    'explike_fine_detail','minimize_sigma_inf','tag_hint_transparent_background','tag_hint_uc_preset',
    'tag_hint_qt','pure_t2i']) {
    const v=details[key];
    if (typeof v==='boolean' || Number.isFinite(v) || (typeof v==='string' && v.length<=128)) out[key]=v;
  }
  return Object.keys(out).length ? out : undefined;
}

export async function inspectStyle(bytes,format,image,options) {
  if (format==='image/webp') {
    const detail=portraitParameters(bytes);
    if (detail) {
      const {format:provider,model,artists,style}=detail.huijing;
      if (provider!=='novelai' || !isNaiModel(model)) return {model:'',artists:'',issue:'missing'};
      // Reuse the original template instead of guessing style from the subject.
      if (typeof artists==='string' && typeof style==='string' && artists.length<=4000 && style.length<=4000 && (artists || style)) {
        const sampling=samplingOf(detail,model,{importing:true});
        const negative=typeof detail.uc==='string' && detail.uc.length<=negativeLimit ? detail.uc : undefined;
        return {model,artists,style,...(sampling && {sampling}),...(negative!==undefined && {negative})};
      }
      return styleFromMetadata({Source:model,Comment:detail},options);
    }
  }
  let meta;
  try { meta=await imageMetadata(bytes,format,image); }
  catch { return {model:'',artists:'',issue:'unreadable'}; }
  return styleFromMetadata(meta,options);
}

// Explore returns the same metadata as an embedded PNG or WebP comment.
export function styleFromMetadata(value,{suggest=false}={}) {
  const meta=json(value) ?? {};
  const detail=json(meta.Comment);
  const source = String(meta.Source || detail?.model_name || '');
  const hash=String(detail?.model_hash || source.split(' ').at(-1)).toUpperCase();
  const variant=/V(4\.5|5) (Full|Curated)\b/i.exec(source);
  const model=modelHashes[hash] || (isNaiModel(source) ? source : variant ? 'nai-diffusion-'+variant[1].replace('.','-')+'-'+variant[2].toLowerCase() : '');
  const prompt=detail?.v4_prompt?.caption?.base_caption || detail?.prompt || meta.Description;
  const artists=artistTags(prompt);
  const nai=!!model || /NovelAI/i.test(source+' '+(meta.Software || '')) || !!detail?.v4_prompt?.caption;
  const sampling=nai && samplingOf(detail,model,{importing:true});
  // An explicitly empty UC is valid. Never copy a character's negative prompt into the whole scene.
  const uc=detail?.v4_negative_prompt?.caption?.base_caption ?? detail?.uc ?? detail?.negative_prompt;
  const negative=nai && typeof uc==='string' && uc.length<=negativeLimit ? uc : undefined;
  const style=nai && styleTags(prompt);
  const review=nai && suggest ? possibleStyles(prompt) : {};
  const issue=!nai ? 'missing' : !model ? 'version' : !artists && !style ? 'tags' : '';
  return {model,artists,...(style && {style}),...review,...(sampling && {sampling}),
    ...(negative!==undefined && {negative}),...(issue && {issue})};
}
