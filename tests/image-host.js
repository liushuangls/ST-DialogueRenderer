// Mock the private, same-origin host route. The browser never gets an upstream URL or secret.
export function imageHost(context,generate) {
  const requests=[];
  const pictures=new Map();
  const settings={mode:'off',provider:'OpenAI 兼容',model:'gpt-image-2.6-sunburst',models:['gpt-image-2.6-sunburst'],references:true};
  context.getRequestHeaders=()=>({'Content-Type':'application/json','X-CSRF-Token':'test-csrf'});
  const previous=globalThis.fetch;
  globalThis.fetch=async (url,options)=>{
    if (!String(url).startsWith('/api/plugins/huijing-images/')) return previous(url,options);
    const body=JSON.parse(options.body);
    const id=body.id;
    if (url.endsWith('/settings')) return Response.json(Object.assign(settings,body.save));
    if (url.endsWith('/status')) return Response.json(pictures.get(id) || {state:'empty'});
    if (url.endsWith('/generate') || url.endsWith('/import')) {
      requests.push({url,options,body});
      const error=await generate?.(requests.length);
      if (error) return error;
      const ready={state:'ready',version:String(requests.length)};
      pictures.set(id,ready);
      return Response.json({...ready,imported:url.endsWith('/import')});
    }
    throw new Error('unknown image route');
  };
  return {requests,settings,pictures,restore:()=>{globalThis.fetch=previous;}};
}
