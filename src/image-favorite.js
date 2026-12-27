import { button, icon } from "./story-cards.js?v=2.40.14";

export function showFavorite(star,active) {
  const title=active?'取消收藏':'收藏图片';
  star.title=title;
  star.setAttribute('aria-label',title);
  star.setAttribute('aria-pressed',String(!!active));
}

export function favoriteButton(doc,active=false) {
  const star=button(doc,'bd-image-favorite','收藏图片',icon(doc,'star'));
  showFavorite(star,active);
  return star;
}
