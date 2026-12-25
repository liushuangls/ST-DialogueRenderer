import { RequestError } from './errors.mjs';
import { imagePrompt, imageResponse } from './image-request.mjs';

// Connection details are supplied exclusively by the account's server-side configuration.
export const openaiImages = {
  label:'OpenAI 兼容',
  base:'https://api.openai.com/v1',
  defaults:['gpt-image-2.6-sunburst','gpt-image-2.6','gpt-image-2.6-flare'],
  isImageModel:id=>/image|dall-e|flux|sdxl|imagen|nano[-_]?banana/i.test(id),
  async models({base,key,request},signal) {
    const response = await request(base+'/models',{headers:{Authorization:'Bearer '+key},redirect:'error',signal,size:4194304});
    if (!response.ok) throw new Error('模型列表请求失败',{cause:response.status});
    const data = await response.json();
    if (!Array.isArray(data?.data)) throw new Error('模型列表格式无效');
    return data.data.map(item=>item?.id);
  },
  prompt:imagePrompt,
  async generate({base,key,model,request=fetch}, input, signal) {
    const {references,size,transparent} = input;
    const prompt = this.prompt(input);
    const headers = {Authorization:'Bearer '+key};
    const fields = {model,prompt};
    if (size) fields.size = size;
    // Request lossless alpha before the server's single WebP encoding pass.
    if (transparent) {
      fields.background = 'transparent';
      fields.output_format = 'png';
    }
    let body;
    if (references.length) {
      body = new FormData();
      for (const [field,value] of Object.entries(fields)) body.set(field,value);
      for (const [i,{bytes,mime}] of references.entries()) {
        body.append(references.length === 1 ? 'image' : 'image[]',new Blob([bytes],{type:mime}),'ref-'+i+'.'+mime.slice(6));
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(fields);
    }
    const url = base + (references.length ? '/images/edits' : '/images/generations');
    const data = await imageResponse(request,url,{headers,body,signal},references.length>0);
    const encoded = data?.data?.[0]?.b64_json;
    if (typeof encoded!=='string' || !encoded.trim()) throw new RequestError(502,'生图服务未返回图片数据，请检查接口兼容性');
    return Buffer.from(encoded,'base64');
  },
};
