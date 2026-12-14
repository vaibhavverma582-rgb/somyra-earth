// Share the same depth scale across the globe, zoom detail and regional raster.
function snowPalette(layer,rgb){
  const max=layer[2].at(-1),steps=4096;
  const ramp=Array.from({length:steps+1},(_,i)=>rgb("snow",i*max/steps));
  return depth=>Number.isFinite(depth)&&depth>0?ramp[Math.min(steps,Math.round(depth*steps/max))]:null;
}
/* Draw a CF field in the map's equirectangular projection; one shared GPU context. */
const ForecastRaster=(()=>{
  let gl,program,texture,initialized=false;
  const canvas=document.createElement("canvas");
  function setup(){
    initialized=true;
    gl=canvas.getContext("webgl2",{antialias:false,preserveDrawingBuffer:true,premultipliedAlpha:false});
    if(!gl)return;
    function shader(type,source){
      const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
      return s;
    }
    program=gl.createProgram();
    gl.attachShader(program,shader(gl.VERTEX_SHADER,`#version 300 es
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`));
    gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;uniform highp sampler2D field;uniform vec4 axes;
    uniform vec2 viewport;uniform int mode,count;uniform float stops[10];uniform vec3 colors[10];
    out vec4 result;
    void main(){
      vec2 p=gl_FragCoord.xy/viewport;
      vec2 coord=vec2(82.5+(p.x*760.-380.)/12.8,39.-(1.-p.y)*475./14.);
      vec2 uv=(coord-axes.xy)/axes.zw;ivec2 size=textureSize(field,0);
      if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(size-1))))discard;
      ivec2 a=min(ivec2(floor(uv)),size-2);vec2 f=uv-vec2(a);
      vec2 v=mix(mix(texelFetch(field,a,0).rg,texelFetch(field,a+ivec2(1,0),0).rg,f.x),
                 mix(texelFetch(field,a+ivec2(0,1),0).rg,texelFetch(field,a+1,0).rg,f.x),f.y);
      float n=mode==0?length(v)*3.6:mode==1?v.x-273.15:mode==2?v.x*3600.:v.x;
      if(isnan(n)||isinf(n)||(mode==2&&n<0.01))discard;
      vec3 c=colors[0];
      for(int i=1;i<10;i++){if(i>=count)break;c=mix(c,colors[i],clamp((n-stops[i-1])/(stops[i]-stops[i-1]),0.,1.));}
      result=vec4(c,mode==3?clamp(n*.01,0.,1.):mode==2?clamp(n/.35,0.,.92):.84);
    }`));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("Map shader link failed");
    gl.useProgram(program);texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
    for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);
  }
  return function(frame,k,layer,rgb,mobile,view){
    if(k==="snow"){
      // Use the native sampler's missing-cell mask instead of mixing NaNs in the shader.
      const raster=document.createElement("canvas"),scale=mobile?1.5:2;
      const area=view||{x:0,y:0,width:760,height:475};
      const w=raster.width=760*scale,h=raster.height=Math.round(475*scale);
      const ctx=raster.getContext("2d"),img=ctx.createImageData(w,h),color=snowPalette(layer,rgb);
      const mask={coverage:1};
      for(let j=0;j<h;j++){
        const lat=39-(area.y+(j+.5)*area.height/h)/14;
        for(let i=0;i<w;i++){
          const lon=82.5+(area.x+(i+.5)*area.width/w-380)/12.8;
          const c=color(frame.sample("snow",lat,lon,mask));
          if(!c)continue;
          // Feather only the valid side of a masked grid edge. Never paint
          // a missing cell, and leave the physical point reading unchanged.
          const t=Math.max(0,Math.min(1,(mask.coverage-.5)*2));
          const offset=4*(j*w+i);
          img.data.set(c,offset);img.data[offset+3]=209*t*t*(3-2*t);
        }
      }
      ctx.putImageData(img,0,0);
      return raster.toDataURL();
    }
    const width=k==="cloud"?(mobile?1140:2280):k==="rain"?(mobile?950:1900):mobile?570:950,height=Math.round(width*475/760);
    try{
      if(!initialized)setup();
      if(gl&&!gl.isContextLost()){
        canvas.width=width;canvas.height=height;gl.viewport(0,0,width,height);
        const a=frame.fields[k==="wind"?"u":k],b=frame.fields.v;
        const data=new Float32Array(a.length*2);
        for(let i=0;i<a.length;i++){data[i*2]=a[i];data[i*2+1]=b?b[i]:0;}
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,frame.lon.length,frame.lat.length,0,gl.RG,gl.FLOAT,data);
        const loc=n=>gl.getUniformLocation(program,n);
        gl.uniform4f(loc("axes"),frame.lon[0],frame.lat[0],frame.dxGrid,frame.dyGrid);
        gl.uniform2f(loc("viewport"),width,height);
        gl.uniform1i(loc("mode"),["wind","temp","rain","cloud","sst"].indexOf(k));
        gl.uniform1i(loc("count"),layer[2].length);gl.uniform1fv(loc("stops[0]"),layer[2]);
        gl.uniform3fv(loc("colors[0]"),layer[2].flatMap(n=>rgb(k,n).map(c=>c/255)));
        gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.drawArrays(gl.TRIANGLES,0,3);
        return canvas.toDataURL();
      }
    }catch{gl=null;}
    const fallback=document.createElement("canvas");fallback.width=width;fallback.height=height;
    const c=fallback.getContext("2d"),image=c.createImageData(width,height);
    for(let j=0;j<height;j++)for(let i=0;i<width;i++){
      const v=frame.reading(39-(j+.5)*475/height/14,82.5+((i+.5)*760/width-380)/12.8);
      if(Number.isFinite(v)&&(k!=="rain"||v>=.01))image.data.set([...rgb(k,v),k==="cloud"?Math.min(255,2.55*v):k==="rain"?Math.min(235,255*v/.35):214],4*(j*width+i));
    }
    c.putImageData(image,0,0);return fallback.toDataURL();
  };
})();
