// Mock the private, same-origin host route. Test connections without using a real server credential.
export function imageHost(context,generate) {
  const requests=[];
  const pictures=new Map();
  const portraits=new Map();
  const checks=[];
  const galleryRequests=[];
  const formats=[
    {id:'openai',label:'OpenAI 兼容',base:'http://cli-proxy-api:8317/v1',models:['gpt-image-2.6-sunburst','gemini-nano-banana-3'],host:true},
    {id:'gemini',label:'Google Gemini（Nano Banana）',base:'http://cli-proxy-api:8317/v1beta',models:['gemini-nano-banana-3'],host:true},
  ];
  const preset={format:'openai',formats,base:formats[0].base,source:'host',hasKey:true,revision:'abc',canRestore:false};
  const settings={api:{...preset},mode:'off',provider:'OpenAI 兼容',model:'gpt-image-2.6-sunburst',models:['gpt-image-2.6-sunburst'],references:true};
  context.getRequestHeaders=()=>({'Content-Type':'application/json','X-CSRF-Token':'test-csrf'});
  const previous=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    if (!String(url).startsWith('/api/plugins/huijing-images/')) return previous(url,options);
    if (url.includes('/file/')) {
      const blob=portraits.get(url.split('/file/')[1].split('?')[0]);
      return blob ? new Response(blob) : previous('/assets/portraits/anime03.webp');
    }
    const body=JSON.parse(options.body);
    const id=body.id;
    if (url.endsWith('/test')) {
      checks.push(body);
      if (body.format==='gemini') return Response.json({models:formats[1].models});
      return Response.json({models:['gpt-image-2.6-sunburst','gpt-image-2.6-flare']});
    }
    if (url.endsWith('/settings')) {
      const {api,restore,revision,...prefs}=body.save || {};
      if (api) {
        settings.models=api.models;
        settings.provider=formats.find(f=>f.id===api.format).label;
        settings.api={formats,format:api.format,base:api.base,source:api.key?'custom':'host',hasKey:true,revision:'def',canRestore:true};
      }
      if (restore) settings.api={...preset};
      return Response.json(Object.assign(settings,prefs));
    }
    if (url.endsWith('/avatar')) {
      requests.push({url,options,body});
      const version=String(requests.length);
      const response=await generate?.(requests.length) ?? await previous('/assets/portraits/anime03.webp');
      if (!response.ok) return response;
      const blob=await response.blob();
      const imageId=version.padStart(64,'0');
      portraits.set(imageId,blob);
      pictures.set(imageId,{id:imageId,type:'avatar',version,fileSize:blob.size,card:body.card,time:Date.now(),model:settings.model,
        description:body.description,participants:body.participants,prompt:body.description});
      return new Response(blob,{headers:{'X-Huijing-Image-Id':imageId}});
    }
    if (url.endsWith('/gallery')) {
      galleryRequests.push(body);
      const {type,card,actor,limit,cursor}=body;
      const all=[...pictures.values()].sort((a,b)=>b.time-a.time || b.id.localeCompare(a.id));
      const scoped=all.filter(i=>!card || (i.card || '-')===card);
      const filtered=scoped.filter(i=>(type==='all' || (i.type || 'story')===type) && (!actor || i.participants.includes(actor)));
      const start=cursor ? filtered.findIndex(i=>i.id===cursor)+1 : 0;
      const items=filtered.slice(start,start+limit);
      const options=cursor ? {} : {cards:[...new Set(all.map(i=>i.card || '-'))],actors:[...new Set(scoped.flatMap(i=>i.participants))]};
      return Response.json({items,total:filtered.length,nextCursor:start+limit<filtered.length ? items.at(-1).id : null,...options});
    }
    if (url.endsWith('/delete')) {
      portraits.delete(id);
      pictures.delete(id);
      return Response.json({deleted:true});
    }
    if (url.endsWith('/status')) return Response.json(pictures.get(id) || {state:'empty'});
    if (url.endsWith('/generate') || url.endsWith('/import')) {
      requests.push({url,options,body});
      const error=await generate?.(requests.length);
      if (error) return error;
      const ready={state:'ready',type:'story',version:String(requests.length),fileSize:requests.length*524288,id,card:body.card || '',time:Date.now(),model:settings.model,
        description:body.description,participants:body.participants,prompt:body.description};
      pictures.set(id,ready);
      return Response.json({...ready,imported:url.endsWith('/import')});
    }
    throw new Error('unknown image route');
  };
  return {requests,checks,settings,pictures,galleryRequests,restore:()=>{globalThis.fetch=previous;}};
}
