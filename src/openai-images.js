function imageBase(value) {
  let url;
  try { url = new URL(value.trim()); }
  catch { throw new Error('请填写完整的图片接口地址'); }
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('请使用 HTTPS 或本机接口');
  }
  if (url.username || url.password || url.search || url.hash) throw new Error('地址不能包含密钥、查询参数或片段');
  const path = url.pathname.replace(/\/+$/, '').replace(/\/images\/(generations|edits)$/, '');
  return url.origin + (path || '/v1');
}

function decodeImage(data) {
  if (typeof data !== 'string' || !data) throw new Error('接口未返回图片，请检查模型是否支持 b64_json');
  let binary;
  try { binary = atob(data); }
  catch { throw new Error('接口返回的图片编码无效'); }
  const type = binary.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' : binary.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : binary.startsWith('RIFF') && binary.slice(8,12) === 'WEBP' ? 'image/webp' : '';
  if (!type) throw new Error('接口返回的图片格式无效');
  const bytes = new Uint8Array(binary.length);
  for (let i=0;i<binary.length;i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes],{type});
}

async function generate(config,{description,participants:names,references:refs},signal) {
  const prompt = [
    ...refs.map(({name},i)=>'参考图 '+(i+1)+' 对应「'+name+'」。保持此人的五官、脸型、发型和外貌特征，勿混淆不同人物。'),
    names.length ? '出镜人物为'+names.join('、')+'。' : '',
    description,
  ].filter(Boolean).join('\n');
  const headers = {};
  if (config.key) headers.Authorization = 'Bearer '+config.key;
  const fields = {model:config.model,prompt};
  let body;
  if (refs.length) {
    body = new FormData();
    for (const [key,value] of Object.entries(fields)) body.append(key,value);
    for (const [i,{name,blob}] of refs.entries()) {
      if (!/^image\/(png|jpeg|webp)$/.test(blob.type)) throw new Error('「'+name+'」的参考图需为 JPG、PNG 或 WebP');
      body.append(refs.length === 1 ? 'image' : 'image[]',blob,'ref-'+i+'.'+blob.type.slice(6));
    }
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(fields);
  }
  const url = config.base + (refs.length ? '/images/edits' : '/images/generations');
  const result = await fetch(url,{method:'POST',headers,body,signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  if (!result.ok) {
    const reason = ({401:'请检查密钥',403:'无访问权限',404:'请检查地址和模型',429:'额度不足或请求过于频繁'})[result.status];
    throw new Error('生图失败（'+result.status+'）'+(reason || '请检查服务和模型设置'));
  }
  let json;
  try { json = await result.json(); }
  catch (error) {
    if (signal.aborted) throw error;
    throw new Error('接口未返回 JSON，请检查图片接口地址');
  }
  return decodeImage(json?.data?.[0]?.b64_json);
}

export const openaiImages = {
  id:'openai', label:'OpenAI 兼容', defaultModel:'gpt-image-2.6-sunburst',
  baseHint:'https://example.com/v1', normalizeBase:imageBase, generate,
};
