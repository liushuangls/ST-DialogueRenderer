import { randomInt } from 'node:crypto';
import { RequestError } from './errors.mjs';
import { imageResponse } from './image-request.mjs';
import { defaultNegative, defaultSampling, samplingOf, separateWeightEnds } from './nai-metadata.mjs';
import { naiModels } from './nai-templates.mjs';
import { characterGuidance } from './nai-guidance.mjs';

const maxBytes=24*1024*1024;
async function decode(response) {
  const chunks=[];
  let length=0;
  for await (const part of response.body) {
    length+=part.length;
    if (length>maxBytes) throw new RequestError(502,'NAI 返回的文件过大');
    chunks.push(part);
  }
  const bytes=Buffer.concat(chunks);
  if (bytes.length>4 && bytes.readUInt32LE()===0x04034b50) {
    const {unzipSync}=await import('fflate');
    try {
      let found=false;
      const images=unzipSync(bytes,{filter:file=>{
        if (found || !/\.(png|jpe?g|webp)$/i.test(file.name)) return false;
        if (!file.originalSize || file.originalSize>maxBytes) throw new Error();
        found=true;
        return true;
      }});
      if (found) return Buffer.from(Object.values(images)[0]);
    } catch { throw new RequestError(502,'NAI 返回的图片压缩包损坏或过大'); }
    throw new RequestError(502,'NAI 返回的压缩包中没有图片');
  }
  if (bytes[0]===123) {
    const data=JSON.parse(bytes.toString('utf8'));
    if (!data?.error) throw new RequestError(502,'NAI 未返回图片，请检查接口地址和模型权限');
    return data;
  }
  return bytes;
}

function tags(input) {
  if (input.naiTags?.length) return input.naiTags;
  return [input.description];
}

function prompt(input,template) {
  const [scene]=tags(input);
  const {artists,style,model}=template;
  const v5=model.startsWith('nai-diffusion-5-');
  const portrait=input.transparent ? 'solo, portrait, head and shoulders, centered, '+
    (v5 ? '2.1::transparent background::, isolated, -2::border, circular frame, emblem::' : 'simple background, white background') : '';
  const framing=input.transparent || input.trial
    ? 'upper body, -1.8::cropped head, head out of frame, extreme close-up::'+
      (v5 ? '. Keep the whole head and both shoulders in frame. Leave the top 5% of the image empty above the head.' : ', headroom')
    : '';
  // Keep the author's weighting when a template already includes a default quality tag.
  const included=new Set([artists,style,scene].filter(Boolean).join(',').toLowerCase()
    .split(/::|[,\n]/).map(tag=>tag.replace(/[{}\[\]]/g,'').trim().replace(/[_\s]+/g,' ')));
  const defaults=[];
  const curated45=model==='nai-diffusion-4-5-curated';
  const has=(...tags)=>tags.some(t=>included.has(t));
  if (!v5 && !input.transparent && !has('location','simple background','transparent background')) defaults.push('location');
  if (!curated45 && !has('top aesthetic','very aesthetic','aesthetic')) defaults.push('very aesthetic');
  if (!has('masterpiece','best quality','amazing quality','great quality','good quality')) defaults.push('masterpiece');
  // NAI renders anything following Text: literally. Never append tags to those lines.
  const offset=scene.search(/\bText\s*:/i);
  if (offset<0 && !has('no text','text','english text','japanese text','chinese text','speech bubble')) defaults.push('no text');
  if (curated45) {
    if (!input.transparent && !has('feet','barefoot','full body','foot focus')) defaults.push('-0.8::feet::');
    if (![...included].some(t=>t.startsWith('rating:'))) defaults.push('rating:general');
  }
  const caption=offset<0 ? scene : scene.slice(0,offset).trimEnd();
  const content=[artists,style,portrait,caption,framing].filter(Boolean).join(', ');
  const suffix=defaults.length ? (/[.!?]$/.test(content) ? ' ' : ', ')+defaults.join(', ') : '';
  const body=separateWeightEnds(content+suffix);
  return offset<0 ? body : body+' '+scene.slice(offset);
}

function castFor(input,model) {
  const [scene,...actors]=tags(input);
  const cast=characterGuidance(actors.map(separateWeightEnds),input.participants,model,scene);
  if (cast.positive.some(c=>!c.char_caption)) throw new RequestError(400,'请在定位标记之外填写人物标签');
  return cast;
}

export const novelaiImages={
  label:'NovelAI（NAI）',base:'https://image.novelai.net',defaults:naiModels,
  validModel:id=>naiModels.includes(id),
  isImageModel:id=>naiModels.includes(id),
  async models({base,key,request},signal) {
    const response=await request(base+'/user/subscription',{headers:{Authorization:'Bearer '+key},redirect:'error',signal,size:1048576});
    if (!response.ok) throw new Error('验证订阅失败',{cause:response.status});
    const data=await response.json();
    if (!data || (data.tier==null && data.active==null && !data.trainingStepsLeft)) throw new Error('订阅信息无效');
    return naiModels;
  },
  prompt(input,style) {
    return [prompt(input,style),...castFor(input,style.model).positive.map(c=>c.char_caption)].join('\n');
  },
  async generate({base,key,model,request=fetch,style,prepareReference,naiStrength='balanced',naiSameOutfit=false},input,signal) {
    if (!style || style.model!==model) throw new RequestError(409,'NAI 模板与模型不一致，请刷新设置');
    const positive=prompt(input,style);
    const negative=separateWeightEnds(input.negative ?? style.negative ?? defaultNegative);
    const sampling=samplingOf(style.sampling,model);
    if (style.sampling!=null && !sampling) throw new RequestError(422,'画风模板的采样参数与当前模型不匹配，请重新编辑模板');
    const cast=castFor(input,model);
    // Keep the wider sheet on NAI's 64 px grid within the same pixel budget.
    const [width,height]=input.sheetLayout==='seven' ? [1344,768]
      : input.transparent || input.frame==='square' ? [1024,1024]
      : input.frame==='portrait' ? [832,1216] : [1216,832];
    const params={
      params_version:3,width,height,
      seed:input.seed ?? randomInt(0x100000000),n_samples:1,...defaultSampling,...sampling,
      qualityToggle:false,ucPreset:0,negative_prompt:negative,uncond_scale:1,prefer_brownian:true,
      legacy:false,legacy_v3_extend:false,deliberate_euler_ancestral_bug:false,use_coords:cast.useCoords,
      v4_prompt:{caption:{base_caption:positive,char_captions:cast.positive},use_coords:cast.useCoords,use_order:true},
      v4_negative_prompt:{caption:{base_caption:negative,char_captions:cast.negative},legacy_uc:false},
    };
    // NAI blends several identities. Multi-person illustrations use ordered character prompts only.
    if (input.participants.length===1 && input.references.length===1) {
      let reference;
      try { reference=await prepareReference(input.references[0].bytes,!!input.transparent); }
      catch { throw new RequestError(422,'无法处理 NAI 人物参考图，请检查图片和酒馆版本'); }
      const v5=model.startsWith('nai-diffusion-5-');
      const strength=v5 ? {free:0.6,balanced:1,strict:1.5} : {free:0.6,balanced:0.85,strict:1};
      const kind=v5 && naiSameOutfit ? 'character_mainoutfit' : 'character';
      params.director_reference_images=[reference];
      params.director_reference_descriptions=[{caption:{base_caption:kind,char_captions:[]},legacy_uc:false}];
      params.director_reference_information_extracted=[1];
      params.director_reference_strength_values=[strength[naiStrength]];
      params.director_reference_secondary_strength_values=[0];
    }
    // Archive only the actual generation parameters. Never persist the request or reference bytes.
    input.naiSettings={
      seed:params.seed,negative:params.negative_prompt,size:params.width+' × '+params.height,
      sampler:params.sampler,schedule:params.noise_schedule,steps:params.steps,cfg:params.scale,rescale:params.cfg_rescale,
      strength:params.director_reference_strength_values?.[0],outfit:params.director_reference_descriptions?.[0].caption.base_caption,
      coordinates:cast.useCoords,
    };
    // Keep the exact captions and style before future template edits. Do not
    // spread params here: it can include encoded reference photos.
    if (input.transparent || input.trial) {
      input.naiSettings.artists=style.artists || '';
      input.naiSettings.style=style.style || '';
      input.naiSettings.positive=params.v4_prompt;
      input.naiSettings.negativePrompt=params.v4_negative_prompt;
    }
    const body=JSON.stringify({action:'generate',input:positive,model,parameters:params});
    const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/zip'};
    return imageResponse(request,base+'/ai/generate-image',{headers,body,signal},!!params.director_reference_images,decode);
  },
};
