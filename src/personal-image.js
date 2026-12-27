import { BANNER_SCOPE } from "./context.js?v=2.40.15";
import { imageMeta } from "./image-utils.js?v=2.40.15";
import { button, icon, node } from "./story-cards.js?v=2.40.15";

// A custom cover is a normal shared image source in its own synchronization scope.
export function bindPicture(surface, db, key, alive, changed, updates, participant = '') {
  const label = participant ? participant+'的通话图片' : '主页横幅';
  const doc = surface.ownerDocument;
  const input = node(doc,'input','bd-profile-file');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp,image/gif';
  input.hidden = true;
  const upload = button(doc,'bd-profile-upload','上传'+label,icon(doc,'camera'));
  upload.title = '上传'+label+'，最大 2 MB';
  const reset = button(doc,'bd-profile-reset',participant ? '恢复'+participant+'的头像' : '恢复默认横幅',participant ? icon(doc,'close') : '恢复默认');
  reset.hidden = true;
  const status = node(doc,'div','bd-profile-error');
  status.setAttribute('role','status');
  surface.append(upload,reset,input);
  surface.after(status);
  let revision = 0;
  const report = error => { if (alive()) status.textContent = label+'：' + error.message; };
  async function refresh() {
    const current = ++revision;
    const url = await db.getBlobUrl(BANNER_SCOPE,key);
    if (!alive() || current !== revision) return;
    const old = surface.querySelector('.bd-profile-cover');
    reset.hidden = !url;
    if (!url) { old?.remove(); return; }
    if (old?.getAttribute('src') === url) return;
    const img = node(doc,'img','bd-profile-cover');
    img.alt = '';
    img.onerror = () => {
      if (img.parentNode === surface) {
        img.remove();
        report(new Error('请检查图片或恢复默认'));
      }
    };
    img.src = url;
    old?.remove();
    surface.prepend(img);
  }
  const update = () => refresh().catch(report);
  updates.push(update);
  update();
  async function save(file) {
    upload.disabled = reset.disabled = true;
    status.textContent = '';
    try {
      if (file) {
        if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type) || file.size>2097152) throw new Error('请使用 2 MB 以内的 JPG、PNG、WebP 或 GIF');
        const meta = await imageMeta(file);
        if (!meta.width) throw new Error('无法解码图片');
        const previous = await db.get(BANNER_SCOPE,key);
        if (!alive()) return;
        if (previous) await db.update(BANNER_SCOPE,key,file,meta);
        else await db.add(BANNER_SCOPE,key,file,meta);
      } else await db.delete(BANNER_SCOPE,key);
      changed();
    } catch (error) { report(error); }
    finally { upload.disabled = reset.disabled = false; }
  }
  upload.addEventListener('click',()=>input.click());
  input.addEventListener('change',()=>{
    const file = input.files[0];
    input.value = '';
    if (file) void save(file);
  });
  reset.addEventListener('click',()=>{
    if (doc.defaultView.confirm(participant ? '移除通话图片，恢复使用头像？' : '移除这张横幅，恢复默认渐变？')) void save(null);
  });
}
