import { randomUUID } from 'node:crypto';
import { publicError, RequestError } from './errors.mjs';

// Each lane owns its pending work. Only the head may start or contact a provider.
// Keep compact task summaries separate from inputs, references and credentials.
export function createImageQueue() {
  const lanes=new Map(),history=new Map();
  function record(job,state,error) {
    const {dir,info}=job;
    const past=history.get(dir) || [];
    past.unshift({...info,state,error,finished:Date.now()});
    history.set(dir,past.slice(0,30));
    if (history.size>64) history.delete(history.keys().next().value);
  }
  async function drain(key,lane) {
    while (lane.length) {
      const job=lane[0];
      try {
        const result=await job.run();
        record(job,'done');
        job.resolve(result);
      } catch (error) {
        record(job,'failed',publicError(error).message);
        job.reject(error);
      }
      lane.shift();
    }
    lanes.delete(key);
  }
  function enqueue(dir,{base,model,style},run,{type,card,participants}={}) {
    const key=JSON.stringify([dir,base,model]);
    const lane=lanes.get(key) || [];
    const info={id:randomUUID(),model,styleName:style?.name,type,card,participants,time:Date.now()};
    const job={dir,info,run,get ahead(){return Math.max(0,lane.indexOf(job));}};
    const done=new Promise((resolve,reject)=>Object.assign(job,{resolve,reject}));
    lane.push(job);
    if (lane.length===1) {
      lanes.set(key,lane);
      queueMicrotask(()=>drain(key,lane));
    }
    return {done,get ahead(){return job.ahead;}};
  }
  enqueue.list=dir=>{
    const active=[];
    for (const lane of lanes.values()) {
      if (lane[0].dir!==dir) continue;
      lane.forEach(({info},ahead)=>active.push({...info,state:ahead?'queued':'running',ahead}));
    }
    return active.sort((a,b)=>a.ahead-b.ahead || a.time-b.time)
      .concat((history.get(dir) || []).filter(t=>t.finished>Date.now()-1800000));
  };
  enqueue.cancel=(dir,id)=>{
    for (const lane of lanes.values()) {
      if (lane[0].dir!==dir) continue;
      const index=lane.findIndex(job=>job.info.id===id);
      if (index<1) continue;
      const [job]=lane.splice(index,1);
      record(job,'cancelled');
      job.reject(new RequestError(409,'已取消排队，未向生图接口发送请求'));
      return;
    }
    throw new RequestError(409,'任务已开始或已经结束，无法取消');
  };
  return enqueue;
}

export function registerImageTasks(route,enqueue) {
  route('post','/tasks',async({dir},req,res)=>res.json({items:enqueue.list(dir)}));
  route('post','/cancel-task',async({dir},req,res)=>{
    enqueue.cancel(dir,req.body?.id);
    res.json({cancelled:true});
  });
}

function sendImage(res,{bytes,id,version}) {
  if (id) {
    res.set('X-Huijing-Image-Id',id);
    res.set('X-Huijing-Image-Version',version);
  }
  res.set('X-Content-Type-Options','nosniff');
  res.type('image/webp').send(bytes);
}

// Portraits and temporary appearance trials normally return binary data.
// Polling clients can wait without holding a connection across other renders.
export function registerImageResults(route) {
  const results=new Map();
  route('post','/image-result',async({dir},req,res)=>{
    const ticket=req.body?.ticket;
    const entry=results.get(ticket);
    if (!entry || entry.dir!==dir) throw new RequestError(410,'预览已过期或服务已重启，生成头像请先检查图库');
    if (entry.job) return res.status(202).json({state:'pending',ahead:entry.job.ahead});
    results.delete(ticket);
    clearTimeout(entry.timer);
    if (entry.error) throw entry.error;
    sendImage(res,entry.output);
  });
  return async function deliver(dir,job,poll,res) {
    if (poll!==true) return sendImage(res,await job.done);
    const ticket=randomUUID();
    const entry={dir,job};
    results.set(ticket,entry);
    const finish=data=>{
      entry.job=null;
      Object.assign(entry,data);
      entry.timer=setTimeout(()=>results.delete(ticket),300000);
      entry.timer.unref();
    };
    job.done.then(output=>finish({output}),error=>finish({error:publicError(error)}));
    res.status(202).json({state:'pending',ticket,ahead:job.ahead});
  };
}
