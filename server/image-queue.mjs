import { randomUUID } from 'node:crypto';
import { publicError, RequestError } from './errors.mjs';

// Connections have already been resolved, including per-image template overrides.
// Only the gate is shared with the next job, never its output, error or credentials.
export function createImageQueue() {
  const queues=new Map();
  function enqueue(dir,{base,model},run) {
    const key=JSON.stringify([dir,base,model]);
    let queue=queues.get(key);
    if (!queue) {
      queue={tail:Promise.resolve(),submitted:0,finished:0};
      queues.set(key,queue);
    }
    const turn=queue.submitted++;
    const previous=queue.tail;
    let release;
    queue.tail=new Promise(resolve=>{release=resolve;});
    const done=previous.then(run).finally(()=>{
      if (++queue.finished===queue.submitted) queues.delete(key);
      release();
    });
    return {done,get ahead(){return Math.max(0,turn-queue.finished);}};
  }
  return enqueue;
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
