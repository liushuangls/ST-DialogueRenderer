import { AVATAR_POOL_SCOPE, GLOBAL_CHAR_ID, getCurrentCharId, getCurrentContext } from "./context.js?v=2.40.13";
import { groupedAvatarPool, pickPoolAvatar } from "./avatar-pool.js?v=2.40.13";
import { conversationNames, canonicalName, namesForScope, nameKey, updateAliases } from "./role-rules.js?v=2.40.13";
import { escapeText, icon } from "./panel-view.js?v=2.40.13";
import { appearanceBook, appearanceFor, appearanceScope, withAppearance } from "./appearance.js?v=2.40.13";
import { openAppearanceTool } from "./appearance-tool.js?v=2.40.13";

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
  function setScope(nextScope) {
    if (scope===nextScope) return;
    revision++;
    scope=nextScope;
    close();
    selected.clear();
    message='';
    root.replaceChildren();
  }
  function open(name,initial='avatar',area=scope) {
    const role=canonicalName(getRules()[scope],name.trim());
    if (!role || role.length>128 || /[|<>\r\n]/.test(role)) {
      doc.defaultView.alert('请填写有效的角色姓名，最多 128 字。');
      return;
    }
    const destination=scope;
    const current=()=>appearanceFor(getRules()[area],role);
    const inherited=()=>area!==GLOBAL_CHAR_ID && !current()
      ? appearanceBook(getCurrentContext(),getRules(),fallback).lookup(role) : null;
    let saved=current();
    const check=()=>{
      if (!root.isConnected || scope!==destination || panel._getActiveCharId()!==destination ||
          (area!==GLOBAL_CHAR_ID && appearanceScope(getCurrentContext())!==area)) {
        throw new Error('角色卡已切换，请重新打开形象设计。');
      }
    };
    close();
    openAppearanceTool(panel,{name:role,scope,scopeLabel:area===GLOBAL_CHAR_ID?'全局':area.startsWith('group:')?'本群':'本卡',
      initial,check,existing:saved?.tags || inherited()?.tags || '',locked:!!saved?.locked,local:!!saved,
      async apply(tags,locked) {
        check();
        if (saved?.tags!==current()?.tags || saved?.locked!==current()?.locked) throw new Error('档案已变更，请重新打开角色设置。');
        await persist(area,withAppearance(getRules()[area],role,tags,locked));
        saved=current();
        await panel._refreshList();
        return saved?.tags || inherited()?.tags || '';
      },
    });
  }
  function aliases(name) {
    const rule = getRules()[scope];
    target = canonicalName(rule,name);
    const row = rule?.aliases?.find(r=>nameKey(r.name) === nameKey(target));
    editor.hidden = false;
    editor.innerHTML = `<div class="bam-line"><strong class="bam-grow"></strong><button type="button" aria-label="关闭别名设置">${icon('x')}</button></div>
      <form class="bam-line"><input type="text" placeholder="别名，用顿号分隔" aria-label="角色别名">
        <button type="submit">保存别名</button></form><small role="status"></small>`;
    editor.querySelector('strong').textContent = '「' + target + '」的别名';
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
    setScope(nextScope);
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
    const names = isGlobal ? [] : namesForScope(conversationNames(getCurrentContext()),rules,scope,fallback);
    for (const row of [...(rules[scope]?.aliases || []),...(rules[scope]?.appearances || [])]) {
      if (!names.some(name=>nameKey(name) === nameKey(row.name))) names.push(row.name);
    }
    const book=isGlobal ? null : appearanceBook(getCurrentContext(),rules,fallback);
    const hasProfile=name=>!!(isGlobal?appearanceFor(rules[scope],name):book.lookup(name));
    const local=new Set(assigned.map(nameKey));
    const extra=names.filter(name=>!local.has(nameKey(name))).map(displayName=>({
      displayName,shared:mapped.has(nameKey(displayName)),profile:hasProfile(displayName),
    }));
    // Storage keys are lowercase. Retain the spelling from the conversation for display.
    const spelling=new Map(names.map(name=>[name.toLowerCase(),name]));
    const directory={extra,hasProfile,display:name=>spelling.get(name.toLowerCase()) ?? name};
    const opened = root.querySelector('details')?.open;
    const previous = root.querySelector('.bam-batch-pool')?.value;
    const pool = rules[scope]?.pool || 'simple';
    const available = groups.filter(group => group.items.length);
    const options = groups.map(g=>`<option value="${escapeText(g.id)}" ${g.items.length ? '' : 'disabled'}>${escapeText(g.name)} · ${g.items.length}</option>`).join('');
    const count = names.filter(name => !mapped.has(nameKey(name))).length;
    root.innerHTML = `
      ${isGlobal ? '' : `<label class="bam-line bam-default-group">本卡默认头像池<select aria-label="本卡默认头像池">${options}</select></label>`}
      <details class="bam-options" ${opened ? 'open' : ''}>
        <summary>批量分配头像 <small>${count} 人待分配</small></summary>
        <small>${count ? '勾选角色并选择头像池分组，保留已有头像。' : '暂无需要分配头像的角色。'}</small>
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
      if (mapped.has(nameKey(name))) continue;
      const person = doc.createElement('label');
      person.className = 'bam-line';
      person.innerHTML = `<span class="bam-grow">${escapeText(name)}</span><input type="checkbox" aria-label="选择${escapeText(name)}">`;
      const box = person.querySelector('input');
      box.checked = selected.has(name);
      box.value = name;
      box.onchange = () => { if (box.checked) selected.add(name); else selected.delete(name); updateSelection(); };
      checks.push(box);
      root.querySelector('.bam-persons').append(person);
    }
    if (!batch) return directory;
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
    return directory;
  }
  return {
    setScope, refresh, open, close, aliases,
    // Group avatars use shared storage, but a speaker opened from chat has a group-specific profile.
    openSpeaker:name=>open(name,'avatar',appearanceScope(getCurrentContext()) || scope),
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
