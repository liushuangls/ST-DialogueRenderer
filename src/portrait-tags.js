import { GLOBAL_CHAR_ID, getCurrentContext } from "./context.js?v=2.41.8";
import { appearanceBook, appearanceFor, appearanceScope, withAppearance } from "./appearance.js?v=2.41.8";
import { explicitAvatarAppearance, validAvatarAppearance } from "../server/nai-guidance.mjs?v=2.41.8";

export function galleryAppearance(item) {
  if (item?.type!=='avatar' || item.format!=='novelai') return;
  if (validAvatarAppearance(item.avatarAppearance)) return item.avatarAppearance;
  // Both absent and null metadata can accompany an explicit tag list. Only
  // read the original description, never the style-augmented generation prompt.
  return explicitAvatarAppearance(item.description) ?? null;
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
    <div class="bam-tags-current"><small class="bam-tags-title"></small><p class="bam-tags-old"></p></div>
    <div class="bam-tags-proposed"><small>建议标签</small><p class="bam-tags-new"></p></div>`;
  const toggle=root.querySelector('input');
  let previous,suggestion;
  function update(appearance,profile,dirty=false) {
    const {tags,locked,local}=profile.current;
    if (suggestion!==appearance || previous!==profile.current) toggle.checked=false;
    previous=profile.current;
    suggestion=appearance;
    // Undefined is not a NAI portrait. Null is a NAI portrait with no usable traits.
    root.hidden=appearance===undefined;
    if (root.hidden) return;
    const same=appearance?.tags===tags;
    toggle.disabled=!appearance || same || locked || dirty;
    if (toggle.disabled) toggle.checked=false;
    root.querySelector('.bam-tags-note').textContent=!appearance ? '提示词里没有可提取的固定特征。可在「NAI 英文标签」页根据头像生成。'
      : same ? '与当前档案的标签相同，无需更新。'
      : dirty ? '标签页有未保存的修改，本次只更换头像。'
      : locked ? '档案已锁定。请先在「NAI 英文标签」解锁并保存。'
      : appearance.summary || '从提示词中提取，可能不完整。请核对后再替换当前标签。';
    root.querySelector('.bam-tags-current').hidden=!appearance;
    root.querySelector('.bam-tags-proposed').hidden=!appearance || same;
    root.querySelector('.bam-tags-title').textContent=tags && !local ? '当前标签（沿用全局，更新仅在此处生效）' : '当前标签';
    root.querySelector('.bam-tags-old').textContent=tags || '未设置';
    root.querySelector('.bam-tags-new').textContent=appearance?.tags || '';
  }
  return {
    update,
    selected() {return !root.hidden && !toggle.disabled && toggle.checked ? suggestion.tags : '';},
  };
}
