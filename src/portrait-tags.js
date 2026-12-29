import { GLOBAL_CHAR_ID, getCurrentContext } from "./context.js?v=2.44.2";
import { appearanceBook, appearanceFor, appearanceScope, withAppearance } from "./appearance.js?v=2.44.2";
import { explicitAvatarAppearance, validAvatarAppearance } from "../server/nai-guidance.mjs?v=2.44.2";
import { appearancePlan, reviewTraits } from "./appearance-review.js?v=2.44.2";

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
    <div class="bam-traits" hidden></div>
    <details class="bam-compare-tags"><summary>查看 NAI 英文标签</summary>
      <div class="bam-tags-current"><small class="bam-tags-title"></small><p class="bam-tags-old"></p></div>
      <div class="bam-tags-proposed"><small>模型建议</small><p class="bam-tags-new"></p></div>
      <div class="bam-tags-final"><small>将保存的标签</small><p></p></div>
    </details>`;
  const toggle=root.querySelector('input');
  const choices=root.querySelector('.bam-traits'),final=root.querySelector('.bam-tags-final p');
  const note=root.querySelector('.bam-tags-note');
  let previous,suggestion,plan;
  function display() {
    choices.hidden=!toggle.checked || toggle.disabled;
    final.parentElement.hidden=choices.hidden;
    final.textContent=plan?.merged() || '不更新';
    note.hidden=!choices.hidden;
  }
  toggle.onchange=display;
  function update(appearance,profile,dirty=false) {
    const {tags,locked,local}=profile.current;
    if (suggestion!==appearance || previous!==profile.current) {
      toggle.checked=false;
      plan=appearance ? appearancePlan(tags,appearance.tags) : null;
      choices.replaceChildren();
      if (plan) reviewTraits(choices,plan,display);
    }
    previous=profile.current;
    suggestion=appearance;
    // Undefined means no suggestion. Null is an NAI portrait without reusable traits.
    root.hidden=appearance===undefined;
    if (root.hidden) return;
    const same=plan && !plan.options.length;
    const conflicts=plan?.options.filter(o=>o.kind==='conflict').length;
    toggle.disabled=!appearance || same || locked || dirty;
    if (toggle.disabled) toggle.checked=false;
    display();
    note.textContent=!appearance ? '没有可提取的固定特征。可从头像识别外貌。'
      : same ? (plan.retained.length || plan.excluded.length ? '没有新增的固定特征，未识别的原档案会保留。':'与当前档案的标签相同，无需更新。')
      : dirty ? '标签页有未保存的修改，本次只更换头像。'
      : locked ? '档案已锁定。请先在「外貌档案」解锁并保存。'
      : conflicts ? '有 '+conflicts+' 项差异，默认保留原值。开启后可逐项选择。'
      : appearance.summary || '开启后可逐项选择。未识别的原有特征会保留。';
    root.querySelector('.bam-compare-tags').hidden=!appearance;
    root.querySelector('.bam-tags-current').hidden=!appearance;
    root.querySelector('.bam-tags-proposed').hidden=!appearance || same;
    root.querySelector('.bam-tags-title').textContent=tags && !local ? '当前标签（沿用全局，更新仅在此处生效）' : '当前标签';
    root.querySelector('.bam-tags-old').textContent=tags || '未设置';
    root.querySelector('.bam-tags-new').textContent=appearance?.tags || '';
  }
  return {
    update,
    selected() {
      if (root.hidden || toggle.disabled || !toggle.checked) return '';
      const tags=plan.merged();
      if (tags===previous.tags) return '';
      if (tags.length>600) throw new Error('合并后超过 600 字符，请减少勾选的特征。');
      return tags;
    },
  };
}
