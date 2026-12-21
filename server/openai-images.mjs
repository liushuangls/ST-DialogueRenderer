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
  prompt({participants,description,references}) {
    return [
      ...references.map(({name},i)=>'参考图 '+(i+1)+' 对应「'+name+'」，保持其五官、脸型和核心外貌特征一致。'),
      references.length ? '服装、发型、表情、姿态及场景以本次画面描述为准，避免照搬参考图的构图和背景。多人出镜时严格区分各自的外貌特征。' : '',
      participants.length ? '出镜人物为'+participants.join('、')+'。' : '',
      description,
    ].filter(Boolean).join('\n');
  },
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
