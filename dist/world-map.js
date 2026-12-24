/* Orthographic and equirectangular projections share one geographic texture. */
const WorldAtlas=(()=>{
  const rad=Math.PI/180,wrap=x=>((x+180)%360+360)%360-180;
  const terrainLayer=k=>k==="cloud"||k==="rain";
  // File URLs have opaque origins. Load pixel-readable textures over HTTP.
  const textureRoot=location.protocol==="file:"?"http://127.0.0.1:8767/":"";
  const marbleUrl=textureRoot+"earth-blue-marble.jpg";
  const pinPath="M0 0C-2 -4 -9 -11 -9 -17A9 9 0 1 1 9 -17C9 -11 2 -4 0 0Z";
  const pinShape=new Path2D(pinPath);
  let geography=null;
  let loadingLand=false;
  function loadLand(){
    if(geography||loadingLand)return;
    loadingLand=true;
    const image=new Image();
    image.crossOrigin="anonymous";
    image.onload=()=>{
      const c=document.createElement("canvas");c.width=image.width;c.height=image.height;
      const ctx=c.getContext("2d");ctx.drawImage(image,0,0);
      geography=ctx.getImageData(0,0,c.width,c.height);
      window.dispatchEvent(new Event("atlas-land-ready"));
    };
    image.onerror=()=>{loadingLand=false;};
    image.src=textureRoot+"world-land.png";
  }
  function land(lat,lon){
    loadLand();
    if(!geography)return null;
    const x=Math.floor((wrap(lon)+180)/360*geography.width);
    const y=Math.min(geography.height-1,Math.max(0,Math.floor((90-lat)/180*geography.height)));
    return geography.data[(y*geography.width+x)*4];
  }
  // A decorative sky behind the transparent map, independent of forecast pixels.
  function spaceBackdrop(host,surface){
    const sky=document.createElement("canvas");
    sky.className="atlas-space";sky.setAttribute("aria-hidden","true");
    host.prepend(sky);
    const c=sky.getContext("2d");
    let lastRadius=0,lastTerrain=false;
    function paint(w,h){
      if(sky.width===w&&sky.height===h)return;
      sky.width=w;sky.height=h;
      let seed=87135;
      const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
      const lattice=Float32Array.from({length:65536},random);
      function noise(x,y){
        const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j,u=a*a*(3-2*a),v=b*b*(3-2*b);
        const at=(i,j)=>lattice[((j&255)<<8)+(i&255)];
        return (1-v)*((1-u)*at(i,j)+u*at(i+1,j))+v*((1-u)*at(i,j+1)+u*at(i+1,j+1));
      }
      // Low resolution for diffuse dust only, with stars at native canvas resolution.
      const dust=document.createElement("canvas");
      dust.width=Math.min(490,Math.ceil(w/3));dust.height=Math.min(280,Math.ceil(h/3));
      const d=dust.getContext("2d"),img=d.createImageData(dust.width,dust.height);
      for(let j=0;j<dust.height;j++)for(let i=0;i<dust.width;i++){
        const x=i/dust.width,y=j/dust.height,u=x*w/h;
        let cloud=0,weight=.5;
        for(let f=4;f<=128;f*=2){cloud+=weight*noise(u*f,y*f);weight*=.58;}
        const band=y-.8+.68*x+.35*(noise(u*3,y*3)-.5);
        const haze=Math.exp(-12*band*band)*Math.pow(cloud,2.6);
        const blue=Math.exp(-5*((x-.33)**2+(y-.38)**2));
        const p=4*(j*dust.width+i);
        img.data[p]=3+blue*2+haze*(10+24*x);
        img.data[p+1]=6+blue*9+haze*30;
        img.data[p+2]=18+blue*20+haze*67;
        img.data[p+3]=255;
      }
      d.putImageData(img,0,0);c.drawImage(dust,0,0,w,h);
      const ratio=w/host.clientWidth;
      for(let i=0,count=Math.min(6200,w*h/(ratio*ratio*330));i<count;i++){
        const x=random()*w,y=random()*h,t=random(),r=(.28+.8*t**6)*ratio;
        const tint=random()<.14?"255,225,188":random()<.5?"161,206,255":"231,243,255";
        if(t>.979){
          const halo=c.createRadialGradient(x,y,0,x,y,7*r);
          halo.addColorStop(0,"rgba("+tint+",.42)");halo.addColorStop(1,"rgba(83,149,255,0)");
          c.fillStyle=halo;c.fillRect(x-7*r,y-7*r,14*r,14*r);
        }
        c.beginPath();c.arc(x,y,Math.max(.5,r),0,Math.PI*2);
        c.fillStyle="rgba("+tint+","+(.3+.7*t)+")";c.fill();
      }
    }
    return (mode,r,terrain)=>{
      if(mode!=="globe"){
        sky.hidden=true;surface.style.backgroundImage="";lastRadius=0;return;
      }
      sky.hidden=false;
      paint(surface.width,surface.height);
      if(lastRadius===r&&lastTerrain===terrain)return;
      lastTerrain=terrain;
      lastRadius=r;
      surface.style.backgroundImage=terrain?"radial-gradient(circle at center,transparent "+(r-2)+"px,#88d9ff80 "+r+"px,#308deb40 "+(r+4)+"px,transparent "+(r+19)+"px)":"radial-gradient(circle at center,#bcefff "+(r-.6)+"px,#72d3ff "+(r+1)+"px,rgba(50,162,255,.72) "+(r+4)+"px,rgba(28,112,246,.33) "+(r+13)+"px,rgba(26,96,218,.12) "+(r+34)+"px,transparent "+(r+85)+"px)";
    };
  }
  function mount(host,select,layers,color){
    const surface=document.createElement("canvas"),ink=document.createElement("canvas");
    host.className="world-stage";surface.tabIndex=0;
    surface.setAttribute("aria-label","World weather map. Drag or use arrow keys to navigate, or select a location.");
    const detail=document.createElement("canvas"),weather=document.createElement("canvas");
    detail.style.pointerEvents=ink.style.pointerEvents="none";host.append(surface,detail,ink);
    const backdrop=spaceBackdrop(host,surface);
    const dc=detail.getContext("2d"),wc=weather.getContext("2d");
    const status=document.getElementById("detailStatus");
    let cameraVersion=0,timer=0,fine=null,getFine=null,pixelRatio=1;
    const marker=document.createElement("span");marker.className="clicked-point";marker.hidden=true;
    marker.setAttribute("role","img");marker.setAttribute("aria-label","Selected point");host.append(marker);
    let clicked=false;
    const painter=ink.getContext("2d"),flat=document.createElement("canvas");
    flat.width=1024;flat.height=512;
    const fc=flat.getContext("2d");
    let pixels=fc.createImageData(flat.width,flat.height),cachedField=null;
    const modest=navigator.deviceMemory<=4||navigator.hardwareConcurrency<=4;
    let inView=true,buffer,uniforms,textureDirty=false;
    let windInterval=modest?45:32,slowFrames=0,fastFrames=0;
    let gl=surface.getContext("webgl",{alpha:true,antialias:false}),program,texture;
    if(gl){
      function shader(type,source){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
      program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,"attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}"));
      gl.attachShader(program,shader(gl.FRAGMENT_SHADER,`precision highp float;
      uniform sampler2D atlas;uniform vec2 size,center;uniform float scale,globe;
      void main(){
        vec2 xy=(gl_FragCoord.xy-size*.5)/scale;float lon,lat,light=1.;
        if(globe>.5){
          float r=dot(xy,xy);if(r>1.)discard;float z=sqrt(max(0.,1.-r));
          lat=asin(clamp(xy.y*cos(center.y)+z*sin(center.y),-1.,1.));
          lon=center.x+atan(xy.x,z*cos(center.y)-xy.y*sin(center.y));
          light=.83+.17*z;
        }else{lon=center.x+xy.x;lat=center.y+xy.y;if(abs(lat)>1.5707963||abs(xy.x)>3.1415927)discard;}
        // REPEAT handles the date line without a discontinuity in texture derivatives.
        vec2 uv=vec2(lon/6.2831853+.5,.5-lat/3.1415927);
        gl_FragColor=vec4(texture2D(atlas,uv).rgb*light,1.);
      }`));
      gl.linkProgram(program);gl.useProgram(program);
      for(const shader of gl.getAttachedShaders(program))gl.deleteShader(shader);
      uniforms=Object.fromEntries(["size","center","scale","globe"].map(n=>[n,gl.getUniformLocation(program,n)]));
      const buf=buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
      const pos=gl.getAttribLocation(program,"p");gl.enableVertexAttribArray(pos);gl.vertexAttribPointer(pos,2,gl.FLOAT,false,0,0);
      texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,texture);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    }
    const anisotropic=gl?.getExtension("EXT_texture_filter_anisotropic");
    const maxFiltering=anisotropic?Math.min(8,gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT)):1;
    const cpu=gl?null:surface.getContext("2d");
    let mode="globe",zoom=1,lon=78,lat=20,frame=null,key="temp",opacity=.95,city=null,drag=null;
    let particles=[],raf=0,last=0,textureReady=false;
    const motion=matchMedia("(prefers-reduced-motion: reduce)");
    const scale=()=>mode==="globe"?Math.min(surface.width,surface.height)*.46*zoom:Math.max(surface.width/(2*Math.PI),surface.height/Math.PI)*zoom;
    function inverse(x,y){
      const k=scale(),a=(x-surface.width/2)/k,b=(surface.height/2-y)/k,phi=lat*rad;
      if(mode==="flat"){
        const latitude=lat+b/rad;
        return Math.abs(latitude)<=90&&Math.abs(a)<=Math.PI?[latitude,wrap(lon+a/rad)]:null;
      }
      const r=a*a+b*b;if(r>1)return null;
      const z=Math.sqrt(1-r);
      return [Math.asin(Math.max(-1,Math.min(1,b*Math.cos(phi)+z*Math.sin(phi))))/rad,
        wrap(lon+Math.atan2(a,z*Math.cos(phi)-b*Math.sin(phi))/rad)];
    }
    function project(y,x){
      const d=wrap(x-lon)*rad,f=y*rad,c=lat*rad,k=scale();
      if(mode==="flat")return [surface.width/2+k*d,surface.height/2-k*(y-lat)*rad];
      if(Math.sin(c)*Math.sin(f)+Math.cos(c)*Math.cos(f)*Math.cos(d)<0)return null;
      return [surface.width/2+k*Math.cos(f)*Math.sin(d),surface.height/2-k*(Math.cos(c)*Math.sin(f)-Math.sin(c)*Math.cos(f)*Math.cos(d))];
    }
    let satellite=null, compositePixels=null;
    const satelliteCaption=document.createElement("button");
    satelliteCaption.className="sat-caption";satelliteCaption.hidden=true;
    satelliteCaption.onclick=()=>document.getElementById("satGlobe").click();
    host.append(satelliteCaption);
    window.addEventListener("satellite-texture",event=>{
      satellite=event.detail;
      satelliteCaption.textContent=satellite?satellite.label+" · "+satellite.stamp+" UTC · Remove":"";
      buildTexture();flow();
    });
    // Static Blue Marble geography only. Forecast coverage comes from the model grid.
    let marble=null,terrainCamera="";
    const terrain=document.createElement("canvas");
    const terrainCtx=terrain.getContext("2d"),earth=new Image();
    earth.crossOrigin="anonymous";
    earth.onload=()=>{
      const tex=document.createElement("canvas");
      tex.width=2048;tex.height=1024;
      const ctx=tex.getContext("2d");
      ctx.drawImage(earth,0,0,2048,1024);
      marble=ctx.getImageData(0,0,2048,1024).data;
      if(terrainLayer(key)&&mode!=="india")buildTexture();
    };
    // Keep snow and ice on the static basemap darker than the forecast overlay.
    const cloudLandBrightness=.68;
    function drawLandTexture(w,h){
      const camera=[mode,zoom,lat,lon,w,h].join("/");
      if(camera!==terrainCamera){
        terrainCamera=camera;
        terrain.width=Math.min(w,1600);terrain.height=Math.round(terrain.width*h/w);
        const img=terrainCtx.createImageData(terrain.width,terrain.height);
        for(let j=0;j<img.height;j++)for(let i=0;i<img.width;i++){
          const pt=inverse((i+.5)*w/img.width,(j+.5)*h/img.height);
          if(!pt)continue;
          const idx=4*(Math.min(1023,Math.floor((90-pt[0])*1024/180))*2048+Math.floor((wrap(pt[1])+180)*2048/360));
          const o=4*(j*img.width+i);
          img.data[o]=marble[idx];img.data[o+1]=marble[idx+1];img.data[o+2]=marble[idx+2];img.data[o+3]=255;
        }
        terrainCtx.putImageData(img,0,0);
      }
      dc.save();dc.clip();dc.drawImage(terrain,0,0,w,h);
      if(key==="cloud"){
        dc.globalAlpha=1-cloudLandBrightness;dc.fillStyle="#000";dc.fillRect(0,0,w,h);
      }
      dc.restore();
    }
    // Composite weather over the same geographic base during movement and at rest.
    // Keep the base at 2048x1024, independent of the forecast grid resolution.
    const composite=document.createElement("canvas");
    composite.width=2048;composite.height=1024;
    const compositeCtx=composite.getContext("2d");
    const ground=document.createElement("canvas");
    ground.width=composite.width;ground.height=composite.height;
    const groundCtx=ground.getContext("2d");
    let groundKey="";
    // A pale basemap showing through masked lakes and coasts looks like snow.
    // Keep the ground neutral and draw snow colours only for positive depths.
    function landFill(){
      return key==="snow"?layers.snow[3][0]:terrainLayer(key)?"#425e4f":"#e2e5d8";
    }
    const snowColor=snowPalette(layers.snow,color);
    function fieldAlpha(val){
      if(key==="cloud")return Math.min(1,Math.max(0,val/100));
      if(key==="rain")return Math.min(.92,Math.max(0,val/.35));
      return .82;
    }
    function prepareGround(){
      const kind=terrainLayer(key)||key==="snow"?key:"standard";
      const id=kind+Boolean(marble);
      if(id===groundKey)return;
      groundKey=id;
      const c=groundCtx,w=ground.width,h=ground.height;
      const projection=d3.geoEquirectangular().translate([w/2,h/2]).scale(w/(2*Math.PI));
      const path=d3.geoPath(projection,c);
      c.fillStyle=terrainLayer(key)?"#083057":"#99bdcd";c.fillRect(0,0,w,h);
      c.beginPath();path(worldVectors);
      c.fillStyle=landFill();c.fill();
      if(terrainLayer(key)&&marble){
        c.save();c.clip();c.drawImage(earth,0,0,w,h);
        if(key==="cloud"){c.globalAlpha=1-cloudLandBrightness;c.fillStyle="#000";c.fillRect(0,0,w,h);}
        c.restore();
      }
    }
    function buildTexture(){
      if(!inView||document.hidden||host.closest("[hidden]")||mode==="india"){
        textureDirty=true;
        return;
      }
      textureDirty=false;
      if(terrainLayer(key)&&!earth.src)earth.src=marbleUrl;
      const width=key==="cloud"||key==="snow"?composite.width:1024;
      if(flat.width!==width){
        flat.width=width;flat.height=width/2;
        pixels=fc.createImageData(flat.width,flat.height);
        cachedField=null;
      }
      const w=flat.width,h=flat.height,p=pixels.data,[,,stops]=layers[key];
      const min=stops[0],max=stops.at(-1);
      const lut=key==="snow"?null:Array.from({length:512},(_,i)=>color(key,min+(max-min)*i/511));
      // Opacity, basemap and camera updates do not change source readings.
      const masked=Boolean(satellite&&mode==="globe");
      const reuse=frame&&cachedField?.frame===frame&&cachedField.key===key&&cachedField.masked===masked;
      if(!reuse&&frame&&!masked)for(let j=0;j<h;j++)for(let i=0;i<w;i++){
        const y=90-(j+.5)*180/h,x=(i+.5)*360/w-180;
        const val=frame.reading(y,x);
        const idx=4*(j*w+i);
        if(!Number.isFinite(val)){p[idx+3]=0;continue;}
        const alpha=fieldAlpha(val);
        const rgb=key==="snow"?snowColor(val):lut[Math.max(0,Math.min(511,Math.round((val-min)/(max-min)*511)))];
        if(!rgb){p[idx+3]=0;continue;}
        p[idx]=rgb[0];p[idx+1]=rgb[1];p[idx+2]=rgb[2];p[idx+3]=255*alpha;
      }
      if(!frame||masked)fc.clearRect(0,0,w,h);
      else if(!reuse)fc.putImageData(pixels,0,0);
      cachedField=frame?{frame,key,masked}:null;
      prepareGround();
      const cw=composite.width,ch=composite.height;
      compositeCtx.drawImage(ground,0,0);
      compositeCtx.globalAlpha=opacity;
      compositeCtx.drawImage(flat,0,0,cw,ch);
      compositeCtx.globalAlpha=1;
      satelliteCaption.hidden=!(satellite&&mode==="globe");compositePixels=null;
      if(satellite&&!satelliteCaption.hidden){
        const {canvas,west,east,north,south}=satellite;
        compositeCtx.save();compositeCtx.globalAlpha=satellite.opacity;
        for(const shift of [-360,0,360]){
          compositeCtx.drawImage(canvas,(west+shift+180)*cw/360,(90-north)*ch/180,(east-west)*cw/360,(north-south)*ch/180);
        }
        compositeCtx.restore();
      }
      if(!gl)compositePixels=compositeCtx.getImageData(0,0,cw,ch).data;
      if(gl){
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,composite);
        // Longitudes converge at the poles. Filter subpixel texels instead of
        // sampling an arbitrary longitude on each frame as the camera turns.
        const filter=!satellite;
        if(filter)gl.generateMipmap(gl.TEXTURE_2D);
        if(anisotropic)gl.texParameterf(gl.TEXTURE_2D,anisotropic.TEXTURE_MAX_ANISOTROPY_EXT,
          filter?maxFiltering:1);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter?gl.LINEAR_MIPMAP_LINEAR:gl.LINEAR);
      }
      textureReady=true;draw();
    }
    function renderDetail(coastOnly=false){
      if(mode==="india"||!surface.width)return;
      const w=surface.width,h=surface.height;
      const projection=mode==="globe"?d3.geoOrthographic().rotate([-lon,-lat]):d3.geoEquirectangular().rotate([-lon,0]).center([0,lat]);
      projection.translate([w/2,h/2]).scale(scale()).precision(.4).clipExtent([[0,0],[w,h]]);
      const path=d3.geoPath(projection,dc);
      dc.clearRect(0,0,w,h);dc.save();dc.beginPath();path({type:"Sphere"});dc.clip();
      if(!coastOnly&&fine&&!(satellite&&mode==="globe")){
      dc.fillStyle=terrainLayer(key)?"#083057":"#99bdcd";dc.fillRect(0,0,w,h);
      dc.beginPath();path(worldVectors);dc.fillStyle=landFill();dc.fill();
      if(terrainLayer(key)&&marble)drawLandTexture(w,h);
      if(frame){
        // Evaluate the continuous forecast at screen coordinates, independent of the basemap resolution.
        const targetWidth=Math.min(w,key==="cloud"||key==="snow"?2048:1200);
        if(weather.width!==targetWidth){weather.width=targetWidth;weather.height=Math.round(targetWidth*h/w);}
        const ww=weather.width,hh=weather.height,img=wc.createImageData(ww,hh);
        const stops=layers[key][2],min=stops[0],max=stops.at(-1);
        const lut=key==="snow"?null:Array.from({length:1024},(_,i)=>color(key,min+(max-min)*i/1023));
        for(let j=0;j<hh;j++)for(let i=0;i<ww;i++){
          const pt=inverse((i+.5)*w/ww,(j+.5)*h/hh);if(!pt)continue;
          let val=fine?.reading(pt[0],pt[1]);if(!Number.isFinite(val))val=frame.reading(pt[0],pt[1]);
          if(!Number.isFinite(val))continue;
          const alpha=fieldAlpha(val);
          if(alpha<=0)continue;
          const rgb=key==="snow"?snowColor(val):lut[Math.max(0,Math.min(1023,Math.round((val-min)*1023/(max-min))))],o=4*(j*ww+i);
          if(!rgb)continue;
          img.data[o]=rgb[0];img.data[o+1]=rgb[1];img.data[o+2]=rgb[2];img.data[o+3]=255*alpha*opacity;
        }
        wc.putImageData(img,0,0);dc.drawImage(weather,0,0,w,h);
      }
      }
      // Keep the SST land mask independent of the selected outline.
      if(key==="sst"&&!(satellite&&mode==="globe")){
        dc.beginPath();path(worldVectors);dc.fillStyle="#d8dcd7";dc.fill();
      }
      dc.lineJoin="round";dc.lineCap="round";
      dc.beginPath();path(worldCoast);
      if(document.getElementById("showCountries").checked)path(worldBorders);
      dc.lineWidth=(terrainLayer(key)?.55:.85)*pixelRatio;dc.strokeStyle=terrainLayer(key)?"rgba(12,35,50,.55)":"rgba(41,64,63,.74)";dc.stroke();
      if(document.getElementById("showStates").checked&&typeof worldStates!=="undefined"){
        dc.save();
        dc.beginPath();path(worldStates);
        dc.lineWidth=(zoom<2?.5:.72)*pixelRatio;
        dc.strokeStyle=terrainLayer(key)?"rgba(18,40,58,.62)":"rgba(43,67,75,.65)";
        dc.lineJoin="round";dc.stroke();
        dc.restore();
      }
      dc.globalAlpha=1;
      if(!(satellite&&mode==="globe"))WorldGuides.draw(path,dc,frame,key,pixelRatio,zoom,coastOnly?null:fine);
      dc.restore();
    }
    function scheduleDetail(){
      const version=++cameraVersion;clearTimeout(timer);
      if(mode==="india"){status.textContent="";return;}
      // Do not reuse a regional grid outside its own camera footprint.
      if(fine&&fine.camera!==[lon,lat,zoom,surface.width,surface.height].join())fine=null;
      // Draw vectors with the current camera immediately. Only network refinement
      // waits for movement to stop. Retain valid overlapping regional samples.
      renderDetail(!fine);
      timer=setTimeout(async()=>{
        if(version!==cameraVersion)return;
        if(!frame||!getFine||zoom<3){status.textContent="";return;}
        if(key==="snow"){
          // The global snow field is already native. Resample it in screen space.
          fine={...frame,camera:[lon,lat,zoom,surface.width,surface.height].join()};
          renderDetail();status.textContent="";return;
        }
        const pts=[];
        for(let j=0;j<=8;j++)for(let i=0;i<=12;i++){const v=inverse(surface.width*i/12,surface.height*j/8);if(v)pts.push(v);}
        if(!pts.length)return;
        const lats=pts.map(p=>p[0]),lons=pts.map(p=>lon+wrap(p[1]-lon));
        const west=Math.floor(Math.min(...lons))-1,east=Math.ceil(Math.max(...lons))+1;
        const bounds={west:wrap(west),east:wrap(east),south:Math.max(-90,Math.floor(Math.min(...lats))-1),north:Math.min(90,Math.ceil(Math.max(...lats))+1)};
        if(east-west>160)return;
        if(key==="sst"&&(east-west)*(bounds.north-bounds.south)>2200)bounds.horizStride=2;
        status.textContent="Loading finer forecast grid…";
        try{
          const result=await getFine(bounds);
          if(cameraVersion!==version)return;
          if(result.init!==frame.init||result.frame!==frame.frame)throw Error("Different model run");
          fine={...result,camera:[lon,lat,zoom,surface.width,surface.height].join()};renderDetail();status.textContent="Zoom detail · "+Number(Math.abs(result.dxGrid).toFixed(3))+"° × "+Number(result.spacing.toFixed(3))+"° forecast grid";
        }catch{if(cameraVersion===version)status.textContent="Finer grid unavailable · showing global forecast";}
      },160);
    }
    function draw(){
      if(!inView||document.hidden||!host.clientWidth)return;
      if(mode!=="india"&&host.clientWidth&&surface.width)backdrop(mode,Math.min(host.clientWidth,host.clientHeight)*.46*zoom,terrainLayer(key));
      if(mode==="flat"&&surface.height){
        const limit=Math.max(0,90-surface.height/(2*scale()*rad));
        lat=Math.max(-limit,Math.min(limit,lat));
      }
      if(mode==="india"||!textureReady||!surface.width)return;
      if(gl){
        gl.viewport(0,0,surface.width,surface.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
        const u=n=>uniforms[n];
        gl.uniform2f(u("size"),surface.width,surface.height);gl.uniform2f(u("center"),lon*rad,lat*rad);
        gl.uniform1f(u("scale"),scale());gl.uniform1f(u("globe"),mode==="globe"?1:0);gl.drawArrays(gl.TRIANGLES,0,3);
      }else{
        const img=cpu.createImageData(surface.width,surface.height);
        for(let y=0;y<img.height;y++)for(let x=0;x<img.width;x++){
          const pt=inverse(x+.5,y+.5);if(!pt)continue;
          const i=Math.min(composite.width-1,Math.floor((pt[1]+180)*composite.width/360));
          const j=Math.min(composite.height-1,Math.floor((90-pt[0])*composite.height/180));
          const idx=4*(j*composite.width+i),out=4*(y*img.width+x);
          img.data.set(compositePixels.subarray(idx,idx+4),out);
        }cpu.putImageData(img,0,0);
      }
      scheduleDetail();overlay(0);
    }
    function overlay(dt){
      const point=city&&project(city.lat,city.lon);
      const xy=key!=="cloud"&&clicked?point:null;
      marker.hidden=!xy||xy[0]<0||xy[1]<0||xy[0]>ink.width||xy[1]>ink.height;
      if(!marker.hidden){marker.style.left=(100*xy[0]/ink.width)+"%";marker.style.top=(100*xy[1]/ink.height)+"%";}
      painter.clearRect(0,0,ink.width,ink.height);
      if(frame&&key==="wind"&&!(satellite&&mode==="globe")){
        drawWind(dt);
      }
      if(key==="fire")FireLayer.draw(painter,project,pixelRatio,zoom,opacity);
      const boxes=[],useTerrain=terrainLayer(key);
      if(point)boxes.push([point[0]-14*pixelRatio,point[1]-32*pixelRatio,point[0]+14*pixelRatio,point[1]+6*pixelRatio]);
      function label(name,y,x){
        const pt=project(y,x);if(!pt)return;
        const [a,b]=pt;if(a<0||b<0||a>ink.width||b>ink.height)return;
        painter.font=(useTerrain?"450 ":"600 ")+(12*pixelRatio)+"px system-ui";
        const w=painter.measureText(name).width+(useTerrain?22:12)*pixelRatio;
        if(useTerrain&&zoom<2&&boxes.some(z=>Math.abs(z[0]-a)<100*pixelRatio&&Math.abs(z[1]-b)<44*pixelRatio))return;
        if(mode==="globe"&&Math.hypot(Math.max(Math.abs(a-ink.width/2),Math.abs(a+w-ink.width/2)),Math.abs(b-ink.height/2)+16*pixelRatio)>scale())return;
        if(a+w>ink.width||b<18*pixelRatio)return;
        if(boxes.some(z=>a<z[2]&&a+w>z[0]&&b-16*pixelRatio<z[3]&&b>z[1]))return;
        boxes.push([a,b-16*pixelRatio,a+w,b+5*pixelRatio]);painter.lineWidth=(useTerrain?2:3)*pixelRatio;painter.strokeStyle=useTerrain?"#09213cbb":"#173a42";painter.fillStyle="white";
        painter.strokeText(name,a+5,b-3);painter.fillText(name,a+5,b-3);
      }
      if(document.getElementById("showNames").checked){
        if(zoom>=2){label("Ladakh",35.4,76.4);label("Jammu & Kashmir",33.8,74.2);}
        for(const [name,y,x,rank] of worldCountries)if(rank<=(useTerrain?(zoom<2?2:zoom<3?3:zoom<5?4:5):(zoom<1.7?2:4)))label(name,y,x);
        if(zoom>=(useTerrain?3:2))for(const [name,y,x] of worldCities.slice(0,Math.min(worldCities.length,Math.floor(zoom*zoom*65))))label(name,y,x);
      }
      if(point){
        painter.save();painter.translate(...point);painter.scale(pixelRatio,pixelRatio);
        painter.fillStyle="#ba2347";painter.strokeStyle="white";painter.lineWidth=2;
        painter.fill(pinShape);painter.stroke(pinShape);
        painter.beginPath();painter.arc(0,-17,3,0,2*Math.PI);painter.fillStyle="white";painter.fill();
        painter.restore();
      }
    }
    // Keep trails separate so labels stay sharp and camera changes leave no ghosts.
    const trails=document.createElement("canvas"),pen=trails.getContext("2d");
    let windCamera="";
    function seed(){
      // Sample the visible projection, including only the front hemisphere.
      const w=ink.width,h=ink.height,r=mode==="globe"?scale():Infinity;
      for(let i=0;i<12;i++){
        const pt=inverse(w/2+(Math.random()-.5)*Math.min(w,2*r),
                         h/2+(Math.random()-.5)*Math.min(h,2*r));
        if(pt&&Math.abs(pt[0])<88)return {y:pt[0],x:pt[1],life:1+Math.random()*6};
      }
      return {life:0};
    }
    function drawWind(dt){
      const w=ink.width,h=ink.height;
      if(!w||!h)return;
      const camera=[mode,zoom,lat,lon,w,h].join("/");
      const fresh=camera!==windCamera;
      if(fresh){
        windCamera=camera;
        if(trails.width!==w||trails.height!==h){trails.width=w;trails.height=h;}
        else pen.clearRect(0,0,w,h);
        const area=(mode==="globe"?Math.min(w*h,Math.PI*scale()**2):w*h)/pixelRatio**2;
        const density=Number(document.getElementById("density").value);
        const count=Math.round(Math.min(4800,Math.max(420,area/235))*density);
        particles=Array.from({length:count},seed);
      }
      if(fresh||dt>0){
        pen.globalCompositeOperation="destination-out";
        pen.fillStyle="rgba(0,0,0,"+(1-Math.exp(-dt*1.8))+")";
        pen.fillRect(0,0,w,h);
        pen.globalCompositeOperation="source-over";
        pen.lineWidth=1.15*pixelRatio;pen.lineCap="round";
        pen.strokeStyle="rgba(248,255,255,.83)";pen.beginPath();
        for(let i=0;i<particles.length;i++){
          let p=particles[i];
          const born=p.life<=0;
          if(born)p=particles[i]=seed();
          if(!p.life)continue;
          const u=frame.sample("u",p.y,p.x),v=frame.sample("v",p.y,p.x);
          if(!Number.isFinite(u)||!Number.isFinite(v)){p.life=0;continue;}
          const dy=v*14400/111195,dx=u*14400/(111195*Math.cos(p.y*rad));
          const a=project(p.y,p.x);
          p.y+=dy*dt;p.x=wrap(p.x+dx*dt);p.life-=dt;
          const b=project(p.y,p.x);
          if(!a||!b||Math.abs(p.y)>88||b[0]<0||b[1]<0||b[0]>w||b[1]>h){
            p.life=0;continue;
          }
          if(!u&&!v)continue;
          // Short initial vectors keep the field readable when motion is reduced.
          const back=fresh||born?project(p.y-dy*.65,p.x-dx*.65):a;
          if(back&&Math.abs(back[0]-b[0])<w/3){
            pen.moveTo(back[0],back[1]);pen.lineTo(b[0],b[1]);
          }
        }
        pen.stroke();
      }
      painter.drawImage(trails,0,0);
    }
    function animate(t){
      if(document.hidden||!inView||!host.clientWidth)return;
      // Adapt animation cadence to measured frame pressure, including integrated GPUs.
      if(t-last>=windInterval){
        const elapsed=t-last;
        slowFrames=elapsed>windInterval+22?slowFrames+1:0;
        fastFrames=elapsed<windInterval+18?fastFrames+1:0;
        if(slowFrames>=8){windInterval=Math.min(60,windInterval+8);slowFrames=0;}
        if(fastFrames>=60){windInterval=Math.max(modest?45:32,windInterval-8);fastFrames=0;}
        overlay(Math.min(.06,elapsed/1000));last=t;
      }
      raf=requestAnimationFrame(animate);
    }
    function flow(){
      cancelAnimationFrame(raf);
      windCamera="";particles=[];
      if(inView&&!document.hidden&&host.clientWidth&&!(satellite&&mode==="globe")&&mode!=="india"&&key==="wind"&&frame){
        overlay(0);
        if(!motion.matches)raf=requestAnimationFrame(animate);
      }
    }
    motion.addEventListener("change",()=>{flow();draw();});
    function resize(){
      if(!inView||document.hidden||!host.clientWidth)return;
      const ratio=host.clientHeight/host.clientWidth;
      const w=Math.max(1,Math.round(Math.min(gl?(modest?1536:2400):1400,
        host.clientWidth*Math.min(devicePixelRatio||1,modest?1.5:2),
        Math.sqrt((modest?1500000:3800000)/Math.max(.01,ratio)))));
      const h=Math.max(1,Math.round(w*ratio));
      pixelRatio=w/host.clientWidth;
      if(surface.width!==w||surface.height!==h){
        surface.width=ink.width=detail.width=w;
        surface.height=ink.height=detail.height=h;
        weather.width=Math.min(w,1200);weather.height=Math.round(weather.width*h/w);
      }
      if(textureDirty)buildTexture();
      else moveCamera();
    }
    const observer=new ResizeObserver(resize);observer.observe(host);
    function visibility(){
      if(!inView||document.hidden||!host.clientWidth){
        cancelAnimationFrame(raf);clearTimeout(timer);cameraVersion++;
      }else{resize();flow();}
    }
    const visible=new IntersectionObserver(([entry])=>{inView=entry.isIntersecting;visibility();});
    visible.observe(host);
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("pagehide",event=>{
      if(event.persisted)return;
      observer.disconnect();visible.disconnect();cancelAnimationFrame(raf);cancelAnimationFrame(moveFrame);clearTimeout(timer);
      if(gl){gl.deleteTexture(texture);gl.deleteBuffer(buffer);gl.deleteProgram(program);}
    });
    let moveFrame=0;
    function moveCamera(){
      if(moveFrame)return;
      moveFrame=requestAnimationFrame(()=>{moveFrame=0;draw();});
    }
    function reset(){fine=null;zoom=1;lat=mode==="flat"?0:20;lon=mode==="flat"?0:78;draw();}
    function magnify(f){zoom=Math.max(1,Math.min(12,zoom*f));if(zoom<3)fine=null;moveCamera();}
    function position(e){const r=surface.getBoundingClientRect();return [(e.clientX-r.left)*surface.width/r.width,(e.clientY-r.top)*surface.height/r.height];}
    bindMapPinch(surface,()=>{drag=null;},(factor,from,to)=>{
      const anchor=inverse(...position(from));
      magnify(factor);
      if(!anchor)return;
      // Reproject after zoom so the geographical point follows the midpoint.
      const xy=position(to);
      for(let i=0;i<(mode==="flat"?1:2);i++){
        const current=inverse(...xy);
        if(!current)break;
        lon=wrap(lon+wrap(anchor[1]-current[1]));
        lat=Math.max(-89,Math.min(89,lat+anchor[0]-current[0]));
      }
    });
    surface.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,lon,lat};surface.setPointerCapture(e.pointerId);};
    surface.onpointermove=e=>{if(!drag)return;const rate=1/(rad*scale())*surface.width/surface.clientWidth;
      lon=wrap(drag.lon-(e.clientX-drag.x)*rate);lat=Math.max(-89,Math.min(89,drag.lat+(e.clientY-drag.y)*rate));moveCamera();};
    surface.onpointercancel=()=>drag=null;
    surface.onpointerup=e=>{
      if(drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5){
        const xy=position(e);
        if(key!=="fire"||!FireLayer.pick(...xy,pixelRatio)){
          const pt=inverse(...xy);if(pt)select(...pt);
        }
      }
      drag=null;
    };
    surface.addEventListener("wheel",e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0015));},{passive:false});
    surface.onkeydown=e=>{const delta=12/zoom;if(e.key==="ArrowLeft")lon-=delta;else if(e.key==="ArrowRight")lon+=delta;else if(e.key==="ArrowUp")lat+=delta;else if(e.key==="ArrowDown")lat-=delta;else if(e.key==="+")magnify(1.5);else if(e.key==="-")magnify(1/1.5);else return;e.preventDefault();lat=Math.max(-89,Math.min(89,lat));lon=wrap(lon);draw();};
    window.addEventListener("atlas-land-ready",buildTexture,{once:true});
    loadLand();
    return {mode(v){fine=null;mode=v;host.dataset.projection=v;if(v==="india"){cameraVersion++;clearTimeout(timer);status.textContent="";}host.hidden=v==="india";if(v==="flat"&&zoom===1){lat=0;lon=0;}if(satellite)textureDirty=true;resize();flow();},
      frame(data,k,loader){fine=null;getFine=loader;frame=data;key=k;
        buildTexture();flow();
      },opacity(v,redraw=true){opacity=v;if(redraw&&mode!=="india")buildTexture();},
      select(p,keepView){clicked=Boolean(keepView);const changed=city&&city.id!==p.id;city=p;if(changed&&!keepView&&mode!=="india"){lon=p.lon;lat=p.lat;draw();}else overlay(0);},
      focusPoint(p){city=p;clicked=true;lat=p.lat;lon=p.lon;zoom=4;resize();},
      magnify,reset,flow,draw};
  }
  return {mount,loadLand,land,pinPath,marbleUrl,terrainLayer};
})();
