// Mock the private, same-origin host route. Test connections without using a real server credential.
export function imageHost(context,generate) {
  const requests=[],tasks=[];
  const pictures=new Map();
  const portraits=new Map();
  const checks=[];
  const templateRequests=[];
  const batchRequests=[];
  const galleryRequests=[];
  const styleKey=i=>i.styleId || (i.styleName ? 'name:'+i.styleName : '-');
  const styles=[
    {id:'1',name:'酒吧暖光',artists:'artist:one',model:'nai-diffusion-5-full',revision:'a'},
    {id:'2',name:'东京街拍',artists:'artist:two',model:'nai-diffusion-5-full',revision:'a'},
    {id:'3',name:'盛夏海边',artists:'artist:three',model:'nai-diffusion-5-curated',revision:'a'},
    {id:'4',name:'人物特写',artists:'artist:four',model:'nai-diffusion-5-full',revision:'a'},
    {id:'5',name:'多人日常',artists:'artist:five',model:'nai-diffusion-5-full',revision:'a'},
    {id:'6',name:'暖光人物',artists:'artist:six',model:'nai-diffusion-4-5-full',revision:'a'},
  ];
  const formats=[
    {id:'openai',label:'OpenAI 兼容',base:'http://cli-proxy-api:8317/v1',models:['gpt-image-2.6-sunburst','gemini-nano-banana-3'],host:true},
    {id:'gemini',label:'Google Gemini（Nano Banana）',base:'http://cli-proxy-api:8317/v1beta',models:['gemini-nano-banana-3'],host:true},
    {id:'novelai',label:'NovelAI（NAI）',base:'https://image.novelai.net',models:['nai-diffusion-5-full','nai-diffusion-5-curated','nai-diffusion-4-5-full','nai-diffusion-4-5-curated'],host:false},
  ];
  const preset={format:'openai',formats,base:formats[0].base,source:'host',hasKey:true,revision:'abc',canRestore:false,imageFavorites:true,randomNaiStyle:true,trialGallery:true,trialPortrait:true,characterSheets:true,sheetLayouts:['seven','four']};
  const settings={api:{...preset},mode:'off',provider:'OpenAI 兼容',model:'gpt-image-2.6-sunburst',models:['gpt-image-2.6-sunburst'],references:true,naiStrength:'balanced',naiSameOutfit:false,naiUseSheet:true};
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
    if (url.endsWith('/nai-templates')) {
      const items=styles.filter(s=>body.includeDisabled || !s.disabled)
        .map(s=>({...s,imageCount:[...pictures.values()].filter(i=>styleKey(i)===s.id).length}));
      return Response.json({items:items.sort((a,b)=>b.imageCount-a.imageCount),separateStyle:true,advancedSettings:true,canDisable:true,canPool:true,canKeepOptions:true,canKeepSource:true});
    }
    if (url.endsWith('/nai-status')) {
      templateRequests.push({url,body});
      const row=styles.find(s=>s.id===id);
      if (!row || row.revision!==body.revision) return Response.json({error:'模板已变更，请刷新'},{status:409});
      if (body.inPool!==undefined) row.randomEligible=body.inPool;
      else row.disabled=body.disabled;
      row.revision+='1';
      return Response.json(row);
    }
    if (url.endsWith('/nai-inspect') || url.endsWith('/nai-save')) templateRequests.push({url,body});
    if (url.endsWith('/nai-save')) {
      const item={...body,id:body.id || String(styles.length+1)};
      const i=styles.findIndex(row=>row.id===item.id);
      if (i<0) styles.push(item);
      else { item.importSource ??=styles[i].importSource; item.styleOptions ??= styles[i].styleOptions; item.disabled=styles[i].disabled; item.randomEligible=styles[i].randomEligible; styles[i]=item; }
      return Response.json(item);
    }
    if (url.endsWith('/nai-delete')) {
      templateRequests.push({url,body});
      styles.splice(styles.findIndex(row=>row.id===body.id),1);
      return Response.json({deleted:true});
    }
    if (url.endsWith('/tasks')) return Response.json({items:tasks});
    if (url.endsWith('/cancel-task')) {
      const row=tasks.find(t=>t.id===id && t.state==='queued');
      if (!row) return Response.json({error:'任务已开始'},{status:409});
      row.state='cancelled';row.ahead=0;
      return Response.json({cancelled:true});
    }
    if (url.endsWith('/test')) {
      checks.push(body);
      if (body.format==='novelai') return Response.json({models:formats[2].models});
      if (body.format==='gemini') return Response.json({models:formats[1].models});
      return Response.json({models:['gpt-image-2.6-sunburst','gpt-image-2.6-flare']});
    }
    if (url.endsWith('/settings')) {
      const {api,restore,revision,cardRouting,...prefs}=body.save || {};
      if (api) {
        settings.models=api.models;
        settings.provider=formats.find(f=>f.id===api.format).label;
        settings.api={...preset,formats,format:api.format,base:api.base,source:api.key?'custom':'host',hasKey:true,revision:'def',canRestore:true};
      }
      if (restore) settings.api={...preset};
      if (cardRouting) {
        const {card,selection}=cardRouting;
        settings.api.cardRoutes ||= {};
        if (selection) settings.api.cardRoutes[card]=selection;
        else delete settings.api.cardRoutes[card];
      }
      Object.assign(settings,prefs);
      for (const route of Object.values(settings.routes || {})) {
        if (route.followStyle) route.styleId=settings.api.format==='novelai' ? settings.styleId : formats[2].styleId;
      }
      return Response.json(settings);
    }
    if (url.endsWith('/appearance-preview')) {
      requests.push({url,options,body});
      const version=String(requests.length),imageId=version.padStart(64,'0');
      const blob=new Blob(['trial'],{type:'image/webp'});
      portraits.set(imageId,blob);
      pictures.set(imageId,{id:imageId,type:'avatar',version,fileSize:blob.size,card:body.card,time:Date.now(),
        trial:body.trial,description:body.tags,participants:[body.name],format:'novelai',avatarAppearance:{tags:body.tags},
        seed:body.seed,styleId:body.styleId,model:styles.find(t=>t.id===body.styleId)?.model});
      return new Response(blob,{headers:{'X-Huijing-Image-Id':imageId,'X-Huijing-Image-Version':version}});
    }
    if (url.endsWith('/avatar') || url.endsWith('/character-sheet')) {
      const sheet=url.endsWith('/character-sheet');
      requests.push({url,options,body});
      const version=String(requests.length);
      const response=await generate?.(requests.length) ?? await previous('/assets/portraits/anime03.webp');
      if (!response.ok) return response;
      const blob=await response.blob();
      const imageId=version.padStart(64,'0');
      portraits.set(imageId,blob);
      pictures.set(imageId,{id:imageId,type:sheet?'sheet':'avatar',version,fileSize:blob.size,card:body.card,time:Date.now(),sheetLayout:body.sheetLayout,model:body.sheetRoute?.model || settings.model,
        description:body.description,participants:sheet?[body.name]:body.participants,prompt:body.description,
        format:body.sheetRoute?.format ?? body.avatarRoute?.format ?? settings.api.format,avatarAppearance:body.avatarAppearance});
      return new Response(blob,{headers:{'X-Huijing-Image-Id':imageId,'X-Huijing-Image-Version':version}});
    }
    if (url.endsWith('/favorite')) {
      const item=pictures.get(id);
      if (!item || item.version!==body.version) return Response.json({error:'图片已变化'},{status:409});
      item.favorite=body.favorite;
      return Response.json({favorite:item.favorite});
    }
    if (url.endsWith('/gallery')) {
      galleryRequests.push(body);
      const {type,card,actor,model,styleId,limit,cursor}=body;
      const all=[...pictures.values()].sort((a,b)=>b.time-a.time || b.id.localeCompare(a.id));
      const scoped=all.filter(i=>!card || (i.card || '-')===card);
      const filtered=scoped.filter(i=>(!model || (i.model || '-')===model) && (!styleId || styleKey(i)===styleId)
        && (!body.favorite || i.favorite) && (type==='all' || (i.type || 'story')===type) && (!actor || i.participants.includes(actor)));
      const start=cursor ? filtered.findIndex(i=>i.id===cursor)+1 : 0;
      const items=filtered.slice(start,start+limit);
      const options=cursor ? {} : {cards:[...new Set(all.map(i=>i.card || '-'))],actors:[...new Set(scoped.flatMap(i=>i.participants))]};
      if (!cursor) {
        options.models=[...new Set(all.map(i=>i.model || '-'))];
        options.styles=[...new Set(all.map(styleKey))].map(id=>{
          const matches=all.filter(i=>styleKey(i)===id);
          const name=styles.find(s=>s.id===id)?.name ?? matches[0].styleName;
          return {id,name,count:matches.length,models:[...new Set(matches.map(i=>i.model || '-'))]};
        });
      }
      return Response.json({items,total:filtered.length,nextCursor:start+limit<filtered.length ? items.at(-1).id : null,...options});
    }
    if (url.endsWith('/delete-many')) {
      batchRequests.push(body);
      const result={changed:0,busy:0,failed:0,deleted:0};
      for (const {id,version} of body.items) {
        if (pictures.get(id)?.version!==version) {result.changed++;continue;}
        pictures.delete(id);
        portraits.delete(id);
        result.deleted++;
      }
      return Response.json(result);
    }
    if (url.endsWith('/delete')) {
      portraits.delete(id);
      pictures.delete(id);
      return Response.json({deleted:true});
    }
    if (url.endsWith('/status')) {
      const item=pictures.get(id);
      return Response.json(item?{...item,...(body.details && {item})}:{state:'empty'});
    }
    if (url.endsWith('/generate') || url.endsWith('/import')) {
      requests.push({url,options,body});
      const error=await generate?.(requests.length);
      if (error) return error;
      const ready={state:'ready',type:'story',version:String(requests.length),fileSize:requests.length*524288,id,card:body.card || '',time:Date.now(),model:settings.model,
        description:body.description,participants:body.participants,prompt:body.description,styleId:body.styleId||settings.styleId,
        frame:body.frame,seed:body.seed??123,negative:body.negative,edited:body.edited,naiTags:body.naiTags,sourceTags:body.edited ? undefined : body.sourceTags,rating:body.rating};
      pictures.set(id,ready);
      return Response.json({...ready,imported:url.endsWith('/import')});
    }
    throw new Error('unknown image route');
  };
  return {requests,tasks,checks,settings,pictures,galleryRequests,templateRequests,batchRequests,restore:()=>{globalThis.fetch=previous;}};
}
