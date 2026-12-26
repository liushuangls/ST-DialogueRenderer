import { AVATAR_POOL_SCOPE, GLOBAL_CHAR_ID, getCurrentCharId, getCurrentContext } from "./context.js?v=2.39.0";
import { groupedAvatarPool, pickPoolAvatar } from "./avatar-pool.js?v=2.39.0";
import { conversationNames, canonicalName, namesForScope, nameKey, updateAliases } from "./role-rules.js?v=2.39.0";
import { escapeText, icon } from "./panel-view.js?v=2.39.0";
import { appearanceBook, appearanceFor, appearanceScope, withAppearance } from "./appearance.js?v=2.39.0";
import { openAppearanceTool } from "./appearance-tool.js?v=2.39.0";

export async function assignFromGroup(db, scope, group, names, useGlobal, progress) {
  if (!group?.items.length) throw new Error('这个分组没有可用头像');
  let remaining = [...group.items];
  for (const name of names) {
    if (scope !== GLOBAL_CHAR_ID && getCurrentCharId() !== scope) throw new Error('当前角色卡已切换，请重新打开设置');
    if (await db.get(scope,name) || (useGlobal && await db.get(GLOBAL_CHAR_ID,name))) continue;
    if (!remaining.length) remaining = [...group.items];
    const item = pickPoolAvatar(remaining,scope,name);
    remaining = remaining.filter(candidate => candidate.id !== item.id);
    let meta;
    if (item.file) {
      meta = { builtinFile:item.file, fileName:item.file, mimeType:item.file.endsWith('.png') ? 'image/png' : 'image/webp' };
    } else {
      const record = await db.get(AVATAR_POOL_SCOPE,item.uploadKey);
      if (!record) throw new Error('头像已从头像池移除，请重新选择');
      const {sourceId, syncedUrl, fileName, fileSize, mimeType, width, height} = record;
      meta = {sourceId, syncedUrl, fileName, fileSize, mimeType, width, height, requirePoolKey:item.uploadKey};
    }
    // Use the same source reference as the individual picker, never copy uploaded bytes.
    await db.add(scope,name,null,meta);
    progress(name);
  }
}

export function bindRoles(panel) {
  const doc = panel.document;
  const root = doc.getElementById('bam-role-list');
  const editor = doc.getElementById('bam-role-editor');
  const tab = doc.getElementById('bam-tab-avatar');
  const getRules = () => panel.getSettings().portraitRules;
  const persist = (scope,rule) => panel.updateSettings({portraitRules:{...getRules(),[scope]:rule}});
  let scope;
  let revision = 0;
  let assigned = [];
  let target;
  let fallback;
  let busy = false;
  let message = '';
  const selected = new Set();
  const close = () => { editor.hidden = true; target = null; editor.replaceChildren(); };
  const profileScope=()=>{
    const active=appearanceScope(getCurrentContext());
    return active.startsWith('group:') ? active : scope;
  };
  function open(name,expand=false) {
    const rule = getRules()[scope];
    target = canonicalName(rule,name);
    const row = rule?.aliases?.find(r=>nameKey(r.name) === nameKey(target));
    editor.hidden = false;
    editor.innerHTML = `<div class="bam-line"><strong class="bam-grow"></strong><button type="button" aria-label="取消指定">${icon('x')}</button></div>
      <small>下方选图或上传时会自动填写这个名字。</small>
      <form class="bam-line"><input type="text" placeholder="别名，用顿号分隔" aria-label="角色别名">
        <button type="submit">保存别名</button></form><small role="status"></small>
      <details class="bam-options bam-appearance">
        <summary>外貌档案 <small></small></summary>
        <button type="button" class="bam-design-open">${icon('sparkle')}AI 形象设计</button>
        <small>用中文描述或选图，查看优化建议和试画。当前角色卡的档案优先于全局档案。</small>
        <details class="bam-options bam-profile-tags">
          <summary>高级 · 手动编辑英文标签</summary>
          <textarea aria-label="固定外貌标签" rows="3" maxlength="600" spellcheck="false" placeholder="例如 black hair, brown eyes, long hair"></textarea>
          <small>用英文逗号分隔。临时造型写在当张图片里。</small>
        </details>
        <label class="bam-toggle"><span class="bam-grow">锁定档案，阻止 AI 改写</span><input type="checkbox" role="switch"></label>
        <div class="bam-line"><button type="button" class="bam-danger">删除档案</button>
          <small class="bam-grow" role="status"></small><button type="button" class="bam-primary">保存档案</button></div>
      </details>`;
    const area=profileScope(),role=target;
    const section=editor.querySelector('.bam-appearance');
    const box=section.querySelector('textarea'),lock=section.querySelector('input');
    const status=section.querySelector('[role=status]'),remove=section.querySelector('.bam-danger');
    const title=section.querySelector('summary small');
    const scopeLabel=area===GLOBAL_CHAR_ID?'全局':area.startsWith('group:')?'本群':'本卡';
    function showProfile() {
      const current=appearanceFor(getRules()[area],role);
      box.value=current?.tags || '';
      lock.checked=!!current?.locked;
      title.textContent=scopeLabel+' · '+(current?(current.locked?'已锁定':'已保存'):'未设置');
      remove.hidden=!current;
    }
    showProfile();
    section.open=expand;
    section.querySelector('.bam-design-open').onclick=()=>{
      const current=()=>appearanceFor(getRules()[area],role);
      const saved=current();
      const existing=box.value.trim() || (!saved && area!==GLOBAL_CHAR_ID &&
        appearanceBook(getCurrentContext(),getRules(),fallback).lookup(role)?.tags) || '';
      const check=()=>{
        if (!section.isConnected || profileScope()!==area || (area!==GLOBAL_CHAR_ID && appearanceScope(getCurrentContext())!==area)) {
          throw new Error('角色卡已切换，请重新打开形象设计。');
        }
        if (saved?.tags!==current()?.tags || saved?.locked!==current()?.locked) throw new Error('档案已变更，请重新打开角色设置。');
      };
      openAppearanceTool(panel,{name:role,scope,scopeLabel,existing,locked:lock.checked,check,
        async apply(tags,locked) {
          check();
          await persist(area,withAppearance(getRules()[area],role,tags,locked));
          showProfile();
          status.textContent='已采用新档案';
          await panel._refreshList();
        },
      });
    };
    async function save(deleting) {
      if (profileScope()!==area || (area!==GLOBAL_CHAR_ID && appearanceScope(getCurrentContext())!==area)) {
        status.textContent='请重新打开当前角色';return;
      }
      const tags=deleting?'':box.value.trim().replace(/[\r\n，]+/g,', ');
      if (!deleting && (!tags || tags.length>600 || /[|;；<>@]/.test(tags))) {
        status.textContent='请填写英文标签，用逗号分隔';return;
      }
      if (deleting && !doc.defaultView.confirm('删除「'+role+'」的外貌档案？下次出镜时可以重新建立。')) return;
      section.inert=true;
      try {
        await persist(area,withAppearance(getRules()[area],role,tags,lock.checked));
        showProfile();
        status.textContent=deleting?'已删除':'已保存';
        await panel._refreshList();
      } catch (error) {status.textContent=error.message;}
      finally {section.inert=false;}
    }
    remove.onclick=()=>save(true);
    section.querySelector('.bam-primary').onclick=()=>save(false);
    editor.querySelector('strong').textContent = '为「' + target + '」设置头像';
    const input = editor.querySelector('input');
    input.value = row?.aliases.join('、') || '';
    editor.querySelector('button').onclick = close;
    editor.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const status = editor.querySelector('[role=status]');
      try {
        const updated = updateAliases(getRules()[scope],target,input.value,assigned);
        await persist(scope,updated);
        await panel._refreshList();
        status.textContent = '别名已保存';
      } catch (error) { status.textContent = error.message; }
    };
    tab.scrollTop = 0;
  }
  async function refresh(nextScope, avatars) {
    if (scope !== nextScope) {
      scope = nextScope; close(); selected.clear(); message = ''; root.replaceChildren();
    }
    const current = ++revision;
    const isGlobal = scope === GLOBAL_CHAR_ID;
    fallback = !isGlobal && doc.getElementById('bam-chk-global-avatar-fallback').checked;
    const [groups,shared] = await Promise.all([
      groupedAvatarPool(panel.db), fallback ? panel.db.list(GLOBAL_CHAR_ID) : [],
    ]);
    if (revision !== current || !root.isConnected || scope !== panel._getActiveCharId()) return;
    const rules = getRules();
    assigned = avatars.map(avatar => avatar.displayName);
    const mapped = new Set([...assigned, ...shared.map(a=>a.displayName)].map(nameKey));
    const names = namesForScope(conversationNames(getCurrentContext()),rules,scope,fallback);
    for (const row of [...(rules[scope]?.aliases || []),...(rules[profileScope()]?.appearances || [])]) {
      if (!names.some(name=>nameKey(name) === nameKey(row.name))) names.push(row.name);
    }
    const opened = root.querySelector('details')?.open;
    const previous = root.querySelector('.bam-batch-pool')?.value;
    const pool = rules[scope]?.pool || 'simple';
    const available = groups.filter(group => group.items.length);
    const options = groups.map(g=>`<option value="${escapeText(g.id)}" ${g.items.length ? '' : 'disabled'}>${escapeText(g.name)} · ${g.items.length}</option>`).join('');
    const count = names.filter(name => !mapped.has(nameKey(name))).length;
    root.innerHTML = `
      ${isGlobal ? '' : `<label class="bam-line bam-default-group">本卡默认头像池<select aria-label="本卡默认头像池">${options}</select></label>`}
      <details class="bam-options" ${opened ? 'open' : ''}>
        <summary>聊天人物与批量分配 <small>${names.length} 人</small></summary>
        <small>${names.length ? '点姓名单独设置，勾选后批量分配。保留已有指定头像。' : '聊天中出现带姓名的台词、消息或动态后，会在这里列出人物。'}</small>
        <div class="bam-persons"></div>
        ${count ? `<div class="bam-batch"><button type="button" class="bam-select-free">全选</button>
        <select class="bam-batch-pool" aria-label="批量分配来源">${options}</select>
        <button type="button" class="bam-primary bam-assign">批量分配</button></div>` : ''}
        <small role="status"></small>
      </details>`;
    const status = root.querySelector('[role=status]');
    status.textContent = message;
    const defaultGroup = root.querySelector('.bam-default-group select');
    if (defaultGroup) {
      const actual = groups.find(group=>group.id===pool) ?? groups.find(group=>group.id==='simple');
      if (!actual) defaultGroup.add(new doc.defaultView.Option('默认小人',''));
      defaultGroup.value = actual?.id || '';
      defaultGroup.onchange = async () => {
        defaultGroup.disabled = true;
        try { await persist(scope,{...getRules()[scope],pool:defaultGroup.value}); }
        catch (error) { defaultGroup.value = actual?.id || ''; doc.defaultView.alert(error.message); }
        finally { defaultGroup.disabled = false; }
      };
    }
    const batch = root.querySelector('.bam-batch-pool');
    const apply = root.querySelector('.bam-assign');
    const all = root.querySelector('.bam-select-free');
    const checks = [];
    function updateSelection() {
      if (!apply) return;
      const total = checks.filter(el=>el.checked).length;
      all.textContent = total === count ? '取消全选' : '全选';
      apply.textContent = total ? '分配 ' + total + ' 人' : '批量分配';
      apply.disabled = busy || !total || !available.length;
    }
    for (const name of names) {
      const used = mapped.has(nameKey(name));
      const person = doc.createElement('div');
      person.className = 'bam-line';
      person.innerHTML = `<button type="button" class="bam-grow">${escapeText(name)}</button>
        ${used ? '<small>已指定</small>' : '<input type="checkbox" aria-label="选择' + escapeText(name) + '">'}`;
      person.querySelector('button').onclick = () => open(name,true);
      if (!used) {
        const box = person.querySelector('input');
        box.checked = selected.has(name);
        box.value = name;
        box.onchange = () => { if (box.checked) selected.add(name); else selected.delete(name); updateSelection(); };
        checks.push(box);
      }
      root.querySelector('.bam-persons').append(person);
    }
    if (!batch) return;
    batch.value = available.find(g=>g.id === previous)?.id || available.find(g=>g.id === pool)?.id || available[0]?.id || '';
    updateSelection();
    all.onclick = () => {
      const pick = checks.some(el=>!el.checked);
      for (const el of checks) {
        el.checked = pick;
        if (pick) selected.add(el.value); else selected.delete(el.value);
      }
      updateSelection();
    };
    apply.onclick = async () => {
      if (busy) return;
      const group = groups.find(g=>g.id === batch.value);
      const list = checks.filter(box=>box.checked).map(box=>box.value);
      if (!doc.defaultView.confirm('为 ' + list.length + ' 人从「' + group.name + '」分配头像？已有指定头像会保留。')) return;
      busy = true; updateSelection();
      let done = 0;
      const destination = scope;
      try {
        await assignFromGroup(panel.db,destination,group,list,fallback,name=>{ done++; selected.delete(name); });
        message = '已分配 ' + done + ' 人';
      } catch (error) { message = '已分配 ' + done + ' 人。' + error.message; }
      finally {
        busy = false;
        await panel.onRefresh().catch(panel.onError);
        if (scope === destination && root.isConnected) await panel._refreshList().catch(panel.onError);
      }
    };
  }
  return {
    refresh, open, close,
    current: () => target,
    canonical: name => canonicalName(getRules()[scope],name),
    async rename(oldName,next) {
      const id = scope;
      const rule = getRules()[id];
      const aliases = rule?.aliases || [];
      const key = nameKey(oldName);
      if (aliases.some(r => nameKey(r.name) !== key && [r.name,...r.aliases].some(n=>nameKey(n)===nameKey(next)))) {
        throw new Error('新名字已属于其他角色');
      }
      const profile=appearanceFor(rule,oldName);
      if (profile && nameKey(next)!==key && appearanceFor(rule,next)) throw new Error('新名字已有外貌档案');
      await panel.db.rename(id,oldName,next);
      if (aliases.some(r=>nameKey(r.name)===key) || profile) {
        await persist(id,{...rule,aliases:aliases.map(r=>nameKey(r.name)===key
          ? { name:next,aliases:r.aliases.filter(item=>nameKey(item)!==nameKey(next)) } : r),
          appearances:rule.appearances?.map(a=>a===profile?{...a,name:next}:a)});
      }
      close();
    },
  };
}
