// Connection details are supplied exclusively by the account's server-side configuration.
export const openaiImages = {
  label:'OpenAI 兼容',
  async models({base,key,request},signal) {
    const response = await request(base+'/models',{headers:{Authorization:'Bearer '+key},redirect:'error',signal,size:4194304});
    if (!response.ok) throw new Error('模型列表请求失败',{cause:response.status});
    const data = await response.json();
    if (!Array.isArray(data?.data)) throw new Error('模型列表格式无效');
    return data.data.map(item=>item?.id);
  },
  async generate({base,key,model,request=fetch}, {participants,description,references,size}, signal) {
    const prompt = [
      ...references.map(({name},i)=>'参考图 '+(i+1)+' 对应「'+name+'」。保持此人的五官、脸型、发型和外貌特征，勿混淆不同人物。'),
      participants.length ? '出镜人物为'+participants.join('、')+'。' : '',
      description,
    ].filter(Boolean).join('\n');
    const headers = {Authorization:'Bearer '+key};
    let body;
    if (references.length) {
      body = new FormData();
      body.set('model',model);
      body.set('prompt',prompt);
      if (size) body.set('size',size);
      for (const [i,{bytes,mime}] of references.entries()) {
        body.append(references.length === 1 ? 'image' : 'image[]',new Blob([bytes],{type:mime}),'ref-'+i+'.'+mime.slice(6));
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({model,prompt,size});
    }
    const url = base + (references.length ? '/images/edits' : '/images/generations');
    const response = await request(url,{method:'POST',headers,body,signal,redirect:'error'});
    if (!response.ok) {
      await response.body?.cancel?.();
      response.body?.destroy?.();
      throw new Error('上游请求失败',{cause:response.status});
    }
    const data = await response.json();
    return Buffer.from(data?.data?.[0]?.b64_json || '','base64');
  },
};
