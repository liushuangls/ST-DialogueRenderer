import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { PNG } from 'pngjs';
import { appearancePlan } from "../src/appearance-review.js?v=2.44.2";
import { bindPortraitTags } from "../src/portrait-tags.js?v=2.44.2";
import { frameReference, portraitTop } from "../server/portrait-frame.mjs?v=2.44.2";
import { portraitReference, toWebP } from "../server/webp.mjs?v=2.44.2";

const original='dark brown hair, long hair, straight hair, wispy bangs, long bangs, brown eyes, tall, slender';
const observed='black hair, long hair, blunt bangs, brown eyes, mole, mole on neck, purple flower hair ornament, earrings, white dress, faint smile';

test('photo review adds a mark once, keeps unseen traits, excludes styling and requires a separate color choice',()=>{
  const plan=appearancePlan(original,observed);
  assert.deepEqual(plan.options.map(o=>[o.group,o.checked]),[['发色',false],['刘海',false],[undefined,true]]);
  assert.equal(plan.merged(),original+', mole on neck');
  assert.deepEqual(plan.excluded,['purple flower hair ornament','earrings','white dress','faint smile']);
  assert.deepEqual(plan.retained.map(t=>t.key),['straight hair','long bangs','tall','slender']);
  plan.options[0].checked=true;
  const newTags=plan.merged();
  assert.match(newTags,/black hair/);
  assert.doesNotMatch(newTags,/brown hair|blunt bangs/);
  assert.match(newTags,/wispy bangs, long bangs/);
  const weighted=appearancePlan('1.2::long brown hair, freckles::, {blue eyes}, tall','dark purple hair, blue_eyes, smile');
  assert.equal(weighted.merged(),'1.2::long brown hair, freckles::, {blue eyes}, tall');
  weighted.options[0].checked=true;
  assert.equal(weighted.merged(),'1.2::long hair, freckles::, {blue eyes}, tall, dark purple hair');
});

test('selection resets per candidate, independent conflicts never replace each other, additions can be declined',()=>{
  const dom=new JSDOM('<div></div>');
  const root=dom.window.document.querySelector('div');
  const review=bindPortraitTags(root);
  const profile={current:{tags:original,local:true}};
  const item={tags:observed};
  review.update(item,profile);
  const toggle=root.querySelector('[role=switch]');
  assert.equal(review.selected(),'');
  toggle.click();
  assert.equal(review.selected(),original+', mole on neck');
  const [hair,bangs,mark]=root.querySelectorAll('.bam-trait-choice input');
  mark.click();
  assert.equal(review.selected(),'');
  hair.click();
  review.update(item,profile);
  assert.match(review.selected(),/black hair/);
  assert.match(review.selected(),/wispy bangs/);
  assert.equal(bangs.checked,false);
  review.update({tags:'dark purple hair, black hair'},profile);
  assert.equal(toggle.checked,false);
  toggle.click();
  assert.equal(review.selected(),'');
  const [a,b]=root.querySelectorAll('.bam-trait-choice input');
  a.click(); b.click();
  assert.equal(a.checked,false);
  assert.match(review.selected(),/black hair/);
  assert.doesNotMatch(review.selected(),/purple hair|brown hair/);
  review.update({tags:'dark purple hair'},profile,true);
  assert.equal(toggle.disabled,true);
  assert.equal(review.selected(),'');
  dom.window.close();
});

function portrait(top,transparent=true) {
  const size=128,image=new PNG({width:size,height:size});
  image.data.fill(transparent?0:255);
  if (transparent) image.data[3]=255;
  for (let y=top;y<size;y++) {
    for (let x=40;x<90;x++) image.data.set([60,30,120,255],4*(y*size+x));
  }
  return image;
}

test('avatar references only add space to tight transparent frames without cropping any pixels',async()=>{
  for (const image of [portrait(0),portrait(3)]) {
    const png=PNG.sync.write(image);
    const before=Buffer.from(image.data);
    const result=PNG.sync.read(await portraitReference(png,'image/png'));
    assert.equal(result.width,result.height);
    assert.ok(portraitTop(result)/result.height>=0.05);
    const padded=result.height-image.height;
    for(let i=0;i<image.height;i++) {
      const start=((i+padded)*result.width+Math.floor(padded/2))*4;
      assert.deepEqual(result.data.subarray(start,start+image.width*4),before.subarray(i*image.width*4,(i+1)*image.width*4));
    }
    const webp=await toWebP(png,'image/png',98);
    const fromWebp=PNG.sync.read(await portraitReference(webp,'image/webp'));
    assert.equal(portraitTop(fromWebp),portraitTop(result));
    assert.deepEqual(image.data,before);
  }
  for(const image of [portrait(0,false),portrait(12),portrait(128)]) {
    assert.equal(frameReference(image),image);
    const png=PNG.sync.write(image);
    assert.equal(await portraitReference(png,'image/png'),png);
  }
});
