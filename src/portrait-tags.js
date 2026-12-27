import { GLOBAL_CHAR_ID, getCurrentContext } from "./context.js?v=2.41.6";
import { appearanceBook, appearanceFor, appearanceScope, withAppearance } from "./appearance.js?v=2.41.6";
import { explicitAvatarAppearance, validAvatarAppearance } from "../server/nai-guidance.mjs?v=2.41.6";

export function galleryAppearance(item) {
  if (item?.type!=='avatar' || item.format!=='novelai') return;
  if (validAvatarAppearance(item.avatarAppearance)) return item.avatarAppearance;
  // Older records lack a separate suggestion. Never inspect the full style prompt.
  if (item.avatarAppearance===undefined && item.description) return explicitAvatarAppearance(item.description);
}

// Keep the comparison bound to the exact profile the user saw, including an
// inherited profile. A local adoption must never write to the global fallback.
export function editableProfile(panel,area,name) {
  const read=()=>{
    const rules=panel.getSettings().portraitRules;
    const local=appearanceFor(rules[area],name);
    const fallback=panel.getReadingSettings().style_globalAvatarFallback;
    const inherited=area!==GLOBAL_CHAR_ID && !local && appearanceBook(getCurrentContext(),rules,fallback).lookup(name);
    return {tags:local?.tags || inherited?.tags || '',local:!!local,locked:!!local?.locked};
  };
  let saved=read();
  function check() {
    if (area!==GLOBAL_CHAR_ID && appearanceScope(getCurrentContext())!==area) throw new Error('角色卡已切换，请重新打开设置。');
    const current=read();
    if (saved.tags!==current.tags || saved.locked!==current.locked || saved.local!==current.local) {
      throw new Error('档案已变更，请重新打开角色设置。');
    }
  }
  return {
    get current(){return saved;},
    check,
    async save(tags,locked) {
      check();
      const rules=panel.getSettings().portraitRules;
      await panel.updateSettings({portraitRules:{...rules,[area]:withAppearance(rules[area],name,tags,locked)}});
      saved=read();
      return saved.tags;
    },
  };
}

export function bindPortraitTags(root) {
  root.innerHTML=`
    <label class="bam-toggle"><strong>同时更新外貌标签</strong>
      <input type="checkbox" role="switch" aria-label="同时更新外貌标签">
    </label>
    <small class="bam-tags-note"></small>
    <div><small class="bam-tags-title"></small><p class="bam-tags-old"></p></div>
    <div><small>建议标签</small><p class="bam-tags-new"></p></div>`;
  const toggle=root.querySelector('input');
  let previous,suggestion;
  function update(appearance,profile,dirty=false) {
    const {tags,locked,local}=profile.current;
    if (suggestion!==appearance || previous!==profile.current) toggle.checked=false;
    previous=profile.current;
    suggestion=appearance;
    root.hidden=!appearance || appearance.tags===tags;
    if (root.hidden) return;
    toggle.disabled=locked || dirty;
    if (toggle.disabled) toggle.checked=false;
    root.querySelector('.bam-tags-note').textContent=dirty ? '标签页有未保存的修改，本次只更换头像。'
      : locked ? '档案已锁定。请先在「NAI 英文标签」解锁并保存。'
      : appearance.summary || '来自生图提示词，请核对后再选择是否更新。';
    root.querySelector('.bam-tags-title').textContent=tags && !local ? '当前标签（沿用全局，更新仅在此处生效）' : '当前标签';
    root.querySelector('.bam-tags-old').textContent=tags || '未设置';
    root.querySelector('.bam-tags-new').textContent=appearance.tags;
  }
  return {
    update,
    selected() {return !root.hidden && !toggle.disabled && toggle.checked ? suggestion.tags : '';},
  };
}
