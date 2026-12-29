import { storyCardScope } from "./context.js?v=2.44.1";
import { appearanceBook, mergeAppearance } from "./appearance.js?v=2.44.1";
import { SETTINGS_KEY } from "./settings.js?v=2.44.1";
import { usesNai } from "./modules.js?v=2.44.1";

// Keep the account connection untouched. Only story requests can have a card override.
export function storyConfig(config,card) {
  const local=config.api?.cardRoutes?.[card];
  if (!local) return config;
  if (!local.default) return {...config,routes:local};
  const {format,styleId,model}=local.default;
  return {...config,routes:null,styleId,model,api:{...config.api,format}};
}

// Preserve the scene and temporary traits separately from the last render. Old
// pictures with only merged tags must keep them: guessing their origin loses edits.
export function storyDraft(service,item) {
  const {card,participants,description,frame,rating,edited,naiTags}=item;
  const draft={card,participants,description,frame,rating,edited,naiTags};
  if (edited || !Array.isArray(item.sourceTags)) return draft;
  draft.sourceTags=item.sourceTags;
  const context=service.getContext();
  if (!card || card!==storyCardScope(context) || !participants.length || !usesNai(storyConfig(service.config,card))) return draft;
  const book=appearanceBook(context,context.extensionSettings?.[SETTINGS_KEY]?.portraitRules,
    service.assets.settings?.style_globalAvatarFallback);
  const profiles=participants.map(name=>book.lookup(name)?.tags);
  const [scene,...actors]=item.sourceTags;
  draft.naiTags=profiles.some(Boolean) ? [scene || description,...profiles.map((tags,i)=>mergeAppearance(actors[i] || '',tags) || 'other')]
    : scene ? item.sourceTags : undefined;
  return draft;
}
