import { RequestError } from './errors.mjs';
import { imagePrompt, imageResponse } from './image-request.mjs';

const modelId = name=>typeof name==='string' ? name.replace(/^models\//,'') : '';
const blocked = new Set(['SAFETY','IMAGE_SAFETY','PROHIBITED_CONTENT','IMAGE_PROHIBITED_CONTENT','BLOCKLIST','SPII','RECITATION','IMAGE_RECITATION']);

function imageBytes(data,withReference) {
  const reason = data?.promptFeedback?.blockReason;
  if (reason && reason!=='BLOCK_REASON_UNSPECIFIED') {
    throw new RequestError(502,withReference ? '输入审核未通过，提示词或参考图被拦截' : '输入审核未通过，提示词被拦截');
  }
  const candidate = data?.candidates?.[0];
  if (blocked.has(candidate?.finishReason)) throw new RequestError(502,'输出审核未通过，生成的图片被拦截');
  if (candidate?.finishReason==='MAX_TOKENS') throw new RequestError(502,'生图输出超出长度限制，未能完成图片');
  // Thought parts can also be images. Only save the final, visible output.
  const parts = candidate?.content?.parts;
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (part?.thought) continue;
      const inline = part?.inlineData ?? part?.inline_data;
      const mime = inline?.mimeType ?? inline?.mime_type;
      if (mime && !/^image\//i.test(mime)) continue;
      if (typeof inline?.data==='string' && inline.data.trim()) return Buffer.from(inline.data,'base64');
    }
  }
  throw new RequestError(502,'Gemini 未返回图片，请检查模型是否支持生图或调整提示词');
}

export const geminiImages = {
  label:'Google Gemini（Nano Banana）',
  base:'https://generativelanguage.googleapis.com/v1beta',
  defaults:['gemini-nano-banana-3','gemini-nano-banana-2.1','gemini-3.1-flash-image','gemini-3-pro-image','gemini-3.1-flash-lite-image','gemini-2.5-flash-image'],
  modelId,
  // A Gemini model is part of the request path. Allow proxy namespaces, never dot segments or actions.
  validModel:id=>id.split('/').every(segment=>/^[\w-][\w.-]*$/.test(segment)),
  isImageModel:id=>/nano[-_]?banana|gemini[^/]*image/i.test(id),
  async models({base,key,request},signal) {
    const models = [];
    let token;
    for (let page=0;page<8;page++) {
      const url = new URL(base+'/models');
      url.searchParams.set('pageSize','1000');
      if (token) url.searchParams.set('pageToken',token);
      const response = await request(url.href,{headers:{'x-goog-api-key':key},redirect:'error',signal,size:4194304});
      if (!response.ok) throw new Error('模型列表请求失败',{cause:response.status});
      const data = await response.json();
      if (!Array.isArray(data?.models)) throw new Error('模型列表格式无效');
      for (const item of data.models) {
        const methods = item?.supportedGenerationMethods;
        if (!methods?.length || methods.includes('generateContent')) models.push(modelId(item?.name ?? item?.id));
      }
      token = data.nextPageToken;
      if (!token) return models;
    }
    throw new Error('模型列表分页过多');
  },
  prompt:imagePrompt,
  async generate({base,key,model,request=fetch},input,signal) {
    const {references,transparent} = input;
    if (references.length>14) throw new RequestError(400,'Gemini 最多支持 14 张参考图，请减少出镜人物或关闭参考图');
    const parts = references.map(({bytes,mime})=>({inlineData:{mimeType:mime,data:bytes.toString('base64')}}));
    parts.push({text:this.prompt(input)});
    const generationConfig = {responseModalities:['IMAGE']};
    if (input.sheetLayout==='seven') generationConfig.imageConfig={aspectRatio:'16:9'};
    else if (input.frame) generationConfig.imageConfig={aspectRatio:{portrait:'2:3',square:'1:1',landscape:'3:2'}[input.frame]};
    if (transparent) {
      const imageConfig = {aspectRatio:'1:1'};
      if (!/gemini-2\.5-flash-image/i.test(model)) imageConfig.imageSize = '1K';
      if (/\bnano[-_]?banana-3(?:$|-)/i.test(model)) imageConfig.background = 'TRANSPARENT';
      generationConfig.imageConfig = imageConfig;
    }
    const body = JSON.stringify({contents:[{role:'user',parts}],generationConfig});
    const headers = {'Content-Type':'application/json','x-goog-api-key':key};
    const data = await imageResponse(request,base+'/models/'+model+':generateContent',{headers,body,signal},references.length>0);
    return imageBytes(data,references.length>0);
  },
};
