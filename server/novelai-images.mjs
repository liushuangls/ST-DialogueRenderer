import { randomInt } from 'node:crypto';
import { RequestError } from './errors.mjs';
import { imageResponse } from './image-request.mjs';
import { defaultNegative, defaultSampling, samplingOf, separateWeightEnds } from './nai-metadata.mjs';
import { naiModels } from './nai-templates.mjs';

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
  const portrait=input.transparent ? 'solo, portrait, head and shoulders, centered, simple background, transparent background' : '';
  const {artists,style}=template;
  // Keep the author's weighting when a template already includes a default quality tag.
  const included=new Set([artists,style,scene].filter(Boolean).join(',').toLowerCase()
    .split(/::|[,\n]/).map(tag=>tag.replace(/[{}\[\]]/g,'').trim().replace(/[_\s]+/g,' ')));
  const defaults=['best quality','very aesthetic'].filter(tag=>!included.has(tag));
  return separateWeightEnds([artists,style,...defaults,portrait,scene].filter(Boolean).join(', '));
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
    return [prompt(input,style),...tags(input).slice(1).map(separateWeightEnds)].join('\n');
  },
  async generate({base,key,model,request=fetch,style,prepareReference},input,signal) {
    if (!style || style.model!==model) throw new RequestError(409,'NAI 模板与模型不一致，请刷新设置');
    const positive=prompt(input,style);
    const negative=separateWeightEnds(input.negative ?? style.negative ?? defaultNegative);
    const sampling=samplingOf(style.sampling,model);
    if (style.sampling!=null && !sampling) throw new RequestError(422,'画风模板的采样参数与当前模型不匹配，请重新编辑模板');
    const characters=tags(input).slice(1).map(separateWeightEnds);
    const char_captions=characters.map(char_caption=>({char_caption,centers:[{x:0.5,y:0.5}]}));
    const params={
      params_version:3,
      width:input.transparent || input.frame==='square'?1024:input.frame==='portrait'?832:1216,
      height:input.transparent || input.frame==='square'?1024:input.frame==='portrait'?1216:832,
      seed:input.seed ?? randomInt(0x100000000),n_samples:1,...defaultSampling,...sampling,
      qualityToggle:false,ucPreset:0,negative_prompt:negative,uncond_scale:1,prefer_brownian:true,
      legacy:false,legacy_v3_extend:false,deliberate_euler_ancestral_bug:false,use_coords:false,
      v4_prompt:{caption:{base_caption:positive,char_captions},use_coords:false,use_order:true},
      v4_negative_prompt:{caption:{base_caption:negative,char_captions:char_captions.map(item=>({...item,char_caption:''}))},legacy_uc:false},
    };
    // NAI blends several identities. Multi-person illustrations use ordered character prompts only.
    if (input.participants.length===1 && input.references.length===1) {
      let reference;
      try { reference=await prepareReference(input.references[0].bytes); }
      catch { throw new RequestError(422,'无法处理 NAI 人物参考图，请检查图片和酒馆版本'); }
      params.director_reference_images=[reference];
      params.director_reference_descriptions=[{caption:{base_caption:'character',char_captions:[]},legacy_uc:false}];
      params.director_reference_information_extracted=[1];
      params.director_reference_strength_values=[1];
      params.director_reference_secondary_strength_values=[0];
    }
    const body=JSON.stringify({action:'generate',input:positive,model,parameters:params});
    const headers={Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/zip'};
    return imageResponse(request,base+'/ai/generate-image',{headers,body,signal},!!params.director_reference_images,decode);
  },
};
