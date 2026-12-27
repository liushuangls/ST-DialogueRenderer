// The connection manager owns profile credentials and dispatch. No global preset switch.
export function connectionProfiles(context) {
  const request=context.ConnectionManagerRequestService;
  if (!request?.sendRequest || context.extensionSettings?.disabledExtensions?.includes('connection-manager')) return [];
  const profiles=context.extensionSettings?.connectionManager?.profiles || [];
  return profiles.filter(profile=>{
    if (!profile.id || !profile.name || !['cc','tc'].includes(profile.mode)) return false;
    try { return !request.isProfileSupported || request.isProfileSupported(profile); }
    catch { return false; }
  }).map(({id,name,model,mode})=>({id,name,model,mode}));
}

export function chosenProfile(context,settings) {
  const id=settings.aiProfileId || context.extensionSettings?.connectionManager?.selectedProfile;
  return connectionProfiles(context).find(p=>p.id===id);
}

export function readAnswer(content) {
  let result=content;
  if (typeof content==='string') {
    const raw=content.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'');
    try {result=JSON.parse(raw);}
    catch {throw new Error('AI 返回的内容格式不正确，请重试或更换连接。');}
  }
  if (typeof result?.question==='string' && result.question.trim()) throw new Error(result.question.slice(0,240));
  return result;
}

export async function ask(context,profileId,system,text,image,signal) {
  const profile=connectionProfiles(context).find(p=>p.id===profileId);
  if (!profile) throw new Error('请在「渲染模块 → 全局 AI 连接」选择可用的插头连接。');
  if (image && profile.mode!=='cc') throw new Error('看图需要支持图片的聊天补全连接。');
  const content=image ? [{type:'text',text},{type:'image_url',image_url:{url:image}}] : text;
  const messages=[{role:'system',content:system},{role:'user',content}];
  let response;
  try {
    response=await context.ConnectionManagerRequestService.sendRequest(profileId,messages,2048,
      {stream:false,extractData:true,includePreset:false,includeInstruct:false,signal});
  } catch {
    signal.throwIfAborted();
    throw new Error(image?'图片分析失败，请检查所选连接是否支持看图。':'请求失败，请检查插头中的连接或稍后重试。');
  }
  signal.throwIfAborted();
  return response?.content ?? response;
}
