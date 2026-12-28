// Ignore stray antialiasing and near-invisible metadata pixels. A solid
// background, a full-width edge or an empty image gives no reliable outline.
export function portraitTop({data,width,height}) {
  const minimum=Math.max(2,Math.ceil(width*.01));
  for (let y=0;y<height;y++) {
    let count=0,clear=0;
    for (let x=0;x<width;x++) {
      const alpha=data[(y*width+x)*4+3];
      if (alpha>=96) count++;
      if (alpha<32) clear++;
    }
    if (count>=minimum) return clear>=width*.15 ? y : null;
  }
  return null;
}

// Give a tightly framed reference some breathing room BEFORE generation.
// Anchor the shoulders at the bottom, keep the aspect ratio and never paint
// missing hair onto a result that has already been clipped by the model.
export function frameReference(image) {
  const {width,height,data}=image;
  if (width<64 || height<64 || width/height<0.8 || width/height>1.25) return image;
  const top=portraitTop(image);
  if (top===null || top>=height*.05) return image;
  const extra=Math.ceil((height*.065-top)/.935);
  const targetWidth=Math.round(width*(height+extra)/height);
  const left=Math.floor((targetWidth-width)/2);
  const pixels=new Uint8ClampedArray(targetWidth*(height+extra)*4);
  for (let y=0;y<height;y++) {
    pixels.set(data.subarray(y*width*4,(y+1)*width*4),((y+extra)*targetWidth+left)*4);
  }
  return {width:targetWidth,height:height+extra,data:pixels};
}
