/* NASA GIBS geographic WMTS. Matrix 0 uses 512 px tiles spanning 288 degrees.
   The last column and row are padded beyond the geographic domain. */
const SatelliteTiles=(()=>{
  const cache=new Map();
  function settings(product){
    const cloud=product==="MODIS_Aqua_Cloud_Fraction_Day";
    return {matrix:cloud?"2km":"250m",max:cloud?5:8,jpeg:product.endsWith("_TrueColor")};
  }
  async function tile(url,jpeg){
    const response=await fetch(url,{signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw Error("WMTS "+response.status);
    const image=await createImageBitmap(await response.blob());
    if(!jpeg)return image;
    const c=document.createElement("canvas");c.width=image.width;c.height=image.height;
    const ctx=c.getContext("2d");ctx.drawImage(image,0,0);image.close();
    const pixels=ctx.getImageData(0,0,c.width,c.height),d=pixels.data;
    // True-colour JPEGs encode background as black. Preserve all nonblack colours.
    for(let i=0;i<d.length;i+=4)if((d[i]|d[i+1]|d[i+2])===0)d[i+3]=0;
    ctx.putImageData(pixels,0,0);return c;
  }
  async function mosaic(product,date,west,east,south,north,width,onProgress){
    const {matrix,max,jpeg}=settings(product),span=east-west;
    const z=Math.max(0,Math.min(max,Math.ceil(Math.log2(288*width/(512*span)))));
    const step=288/(2**z),scale=width/span;
    const canvas=document.createElement("canvas");canvas.width=width;canvas.height=Math.max(1,Math.round((north-south)*scale));
    const ctx=canvas.getContext("2d"),jobs=[];
    let ready=0;
    const result={canvas,west,east,south,north,product,stamp:date,z,matrix};
    ctx.imageSmoothingEnabled=step*scale<=512;
    for(const shift of [-360,0,360]){
      const left=Math.max(-180,west-shift),right=Math.min(180,east-shift);
      if(left>=right)continue;
      for(let col=Math.floor((left+180)/step);col<Math.ceil((right+180)/step);col++){
        const x=-180+col*step;
        for(let row=Math.floor((90-north)/step);row<Math.ceil((90-south)/step);row++){
          const y=90-row*step;
          const url="https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/"+product+"/default/"+date+"/"+matrix+"/"+z+"/"+row+"/"+col+(jpeg?".jpg":".png");
          if(!cache.has(url)){
            const job=tile(url,jpeg).catch(error=>{cache.delete(url);throw error;});
            cache.set(url,job);
            if(cache.size>96)cache.delete(cache.keys().next().value);
          }
          jobs.push(cache.get(url).then(img=>{
            const tileW=Math.min(step,180-x),tileH=Math.min(step,y+90);
            const dx=Math.round((x+shift-west)*scale),dy=Math.round((north-y)*scale);
            const ex=Math.round((x+shift+tileW-west)*scale),ey=Math.round((north-y+tileH)*scale);
            ctx.drawImage(img,0,0,512*tileW/step,512*tileH/step,dx,dy,ex-dx,ey-dy);
            onProgress?.(result,++ready,jobs.length);
          }));
        }
      }
    }
    const outcomes=await Promise.allSettled(jobs);
    const failure=outcomes.find(job=>job.status==="rejected");
    if(failure)throw failure.reason;
    return result;
  }
  return {mosaic,settings,clear:()=>cache.clear()};
})();
