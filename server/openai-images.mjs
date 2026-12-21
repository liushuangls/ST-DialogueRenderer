// Connection details are supplied exclusively by the account's server-side configuration.
export const openaiImages = {
  label:'OpenAI 兼容',
  async generate({base,key,model}, {participants,description,references}, signal) {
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
      for (const [i,{bytes,mime}] of references.entries()) {
        body.append(references.length === 1 ? 'image' : 'image[]',new Blob([bytes],{type:mime}),'ref-'+i+'.'+mime.slice(6));
      }
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({model,prompt});
    }
    const url = base + (references.length ? '/images/edits' : '/images/generations');
    const response = await fetch(url,{method:'POST',headers,body,signal,redirect:'error'});
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('上游请求失败',{cause:response.status});
    }
    const data = await response.json();
    return Buffer.from(data?.data?.[0]?.b64_json || '','base64');
  },
};
