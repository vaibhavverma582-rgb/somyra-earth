// Loaded only when the interactive map is opened.
function createAtlasView({ns,x,y,ocean,layers,series,sample,value},...args){
  const node=(tag,attrs={},content)=>{
    const n=document.createElementNS(ns,tag);
    Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,v));
    if(content!==undefined)n.textContent=content;
    return n;
  };
  function rgb(k,v) {
    const [, ,stops,colors]=layers[k];
    const i=Math.max(0,stops.findLastIndex(s=>s<=v)),j=Math.min(i+1,stops.length-1);
    const f=i===j?0:Math.max(0,(v-stops[i])/(stops[j]-stops[i]));
    return [1,3,5].map(p=>{
      const a=parseInt(colors[i].slice(p,p+2),16),b=parseInt(colors[j].slice(p,p+2),16);
      return Math.round(a+(b-a)*f);
    });
  }
  function mount(selectPoint,setTime,locate){
    const svg=node("svg",{viewBox:"0 0 760 475",preserveAspectRatio:"xMidYMid slice",overflow:"hidden",role:"group","aria-label":"Interactive India weather map. Use the mouse wheel or zoom buttons to zoom, and drag to pan."});
    // The old raster baked in a second political outline. Keep geography
    // separate from the India-view country and union-territory vectors.
    const base=node("g",{"pointer-events":"none"});
    base.append(node("rect",{width:760,height:475,fill:"#b9d9db"}),
      node("path",{d:atlasLandPath,fill:"#f1f1df","fill-rule":"evenodd"}));
    // Blue Marble is equirectangular. Align its global extent with India's
    // lon/lat transforms, clipping to the same coast used by the regional grid.
    const terrainBase=node("g",{display:"none","pointer-events":"none"});
    const landClip=node("clipPath",{id:"cloudIndiaLand",clipPathUnits:"userSpaceOnUse"});
    landClip.append(node("path",{d:atlasLandPath,"clip-rule":"evenodd"}));
    const marble=node("image",{x:x(-180),y:y(90),width:x(180)-x(-180),height:y(-90)-y(90),
      preserveAspectRatio:"none","clip-path":"url(#cloudIndiaLand)"});
    terrainBase.append(landClip,node("rect",{width:760,height:475,fill:"#083057"}),
      node("path",{d:atlasLandPath,fill:"#425e4f","fill-rule":"evenodd"}),marble);
    const field=node("g"),labels=node("g"),dots=node("g");
    const boundaries=node("g",{class:"india-borders","stroke-linejoin":"round","stroke-linecap":"round","pointer-events":"none",fill:"none"});
    const coast=document.createElement("canvas");coast.width=1520;coast.height=950;
    const shore=coast.getContext("2d");shore.scale(2,2);shore.strokeStyle="#40594f";shore.lineWidth=.65;shore.stroke(atlasLand);
    boundaries.append(node("image",{href:coast.toDataURL(),width:760,height:475}));
    const countryBorders=node("g",{class:"country-borders"});
    const stateBorders=node("g",{class:"state-borders"});
    for(const [key,path] of Object.entries(atlasBoundaries))(key==="states"?stateBorders:countryBorders).append(node("path",{d:path,stroke:key==="states"?"#586e62":"#394c43","stroke-width":key==="states"?0.55:0.95,"vector-effect":"non-scaling-stroke",opacity:.73}));
    const regionPath=d3.geoPath(d3.geoTransform({point(lon,lat){this.stream.point(x(lon),y(lat));}}));
    // Draw the shared borders once. Region polygons only supply fire tints.
    indiaRegions.forEach((region,i)=>{
      stateBorders.prepend(node("path",{d:regionPath(region),fill:regionColor(region,i),"fill-opacity":.18,"data-region":region.name}));
    });
    boundaries.append(stateBorders,countryBorders);
    const snowGround=node("g",{display:"none","pointer-events":"none"});
    snowGround.append(node("rect",{width:760,height:475,fill:"#99bdcd"}),
      node("path",{d:atlasLandPath,fill:layers.snow[3][0],"fill-rule":"evenodd"}));
    svg.append(base,terrainBase,snowGround,field,boundaries,labels,dots);
    document.querySelector("#map").replaceChildren(svg);
    for(const [name,lon,lat] of [["LADAKH",77.6,34.85],["JAMMU & KASHMIR",74.82,33.65],["INDIA",79,23.7],["PAKISTAN",67,30],["NEPAL",83.6,28.7],["ARABIAN SEA",66,14],["BAY OF BENGAL",88.5,14],["SRI LANKA",82,7]]){
      labels.append(node("text",{x:x(lon),y:y(lat),"text-anchor":"middle",class:"geo-label"},name));
    }
    let zoom=1,left=0,top=0,drag,state,run=0,lastKey="",fieldPoints=[],notice="";
    const control=id=>document.getElementById(id);
    let displayedSeries="",frameData=null,windData=null,activeKind="",playing=0,fetching=false,nativeMode=false;
    const dataset=control("dataset"),level=control("level");
    let projection="globe";
    const stage=document.createElement("div");svg.parentNode.append(stage);
    let clickedPoint=null;
    function selectAtPointer(lat,lon){
      clickedPoint={lat,lon};
      selectPoint(lat,lon);
    }
    const world=WorldAtlas.mount(stage,selectAtPointer,layers,rgb);
    svg.style.display="none";world.mode(projection);
    document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>switchView(b.dataset.view));
    const borderPrefs={india:[true,true],world:[]};
    function switchView(v){
      const prevGlobal=projection!=="india";projection=v;
      if(prevGlobal!==(v!=="india")){
        const inputs=[control("showCountries"),control("showStates")];
        borderPrefs[prevGlobal?"world":"india"]=inputs.map(input=>input.checked);
        inputs.forEach((input,i)=>input.checked=borderPrefs[prevGlobal?"india":"world"][i]);
        syncMapSettings();
      }
      document.querySelectorAll("[data-view]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.view===v));
      svg.style.display=v==="india"?"block":"none";world.mode(v);
      if(prevGlobal!==(v!=="india")){activeKind="";if(state)update(state.city,state.k,state.t,state.reading,state.k!=="fire");}
      else if(state)view();
    }
    const choice={},opacityByMode={cloud:60,other:95};
    function setLayerOpacity(value,redraw){
      control("opacity").value=value;
      control("opacityValue").textContent=value+"%";
      field.setAttribute("opacity",value/100);
      world.opacity(value/100,redraw);
    }
    function configure(k){
      if(activeKind===k)return;
      activeKind=k;
      snowGround.setAttribute("display",k==="snow"?"inline":"none");
      svg.style.userSelect=k==="snow"?"none":"";
      for(const region of stateBorders.querySelectorAll("[data-region]")){
        const northern=["Ladakh","Jammu and Kashmir"].includes(region.dataset.region);
        region.setAttribute("fill-opacity",k==="fire"?(northern?.48:.15):0);
      }
      setLayerOpacity(opacityByMode[k==="cloud"?"cloud":"other"],false);
      const card=svg.closest(".mapcard");
      card.classList.toggle("fire-view",k==="fire");
      dataset.disabled=k==="fire";
      card.classList.toggle("terrain-view",WorldAtlas.terrainLayer(k));
      const indiaTerrain=WorldAtlas.terrainLayer(k)&&projection==="india";
      marble.style.filter=k==="cloud"?"brightness(.68)":"";
      terrainBase.setAttribute("display",indiaTerrain?"inline":"none");
      if(indiaTerrain&&!marble.hasAttribute("href"))marble.setAttribute("href",WorldAtlas.marbleUrl);
      if(k==="fire"){
        dataset.replaceChildren(new Option("NASA FIRMS · NOAA-20 VIIRS","firms"));
        level.replaceChildren(new Option("Surface","surface"));level.disabled=true;
        return;
      }
      const sources=k==="sst"?[["gfs25","NOAA GFS · ocean skin temperature"],["hycom","HYCOM ESPC-D SST"],["marine","Copernicus Marine · sampled"]]:[["gfs25","NOAA GFS 0.25°"],["gfs50","NOAA GFS 0.5°"]];
      if(["temp","cloud","rain"].includes(k))sources.push(["icon","DWD ICON · sampled"]);
      const options=projection==="india"?sources:sources.filter(([v])=>v!=="marine"&&v!=="icon");
      dataset.replaceChildren(...options.map(([v,n])=>new Option(n,v)));
      dataset.value=options.some(([v])=>v===choice[k])?choice[k]:options[0][0];levels(k);
    }
    function levels(k){
      const options=[["surface",({humidity:"2 m",dew:"2 m",msl:"Mean sea level",cape:"Surface parcel",snow:"Surface",visibility:"Surface",temp:"2 m",wind:"10 m",cloud:"Entire atmosphere",rain:"Surface",sst:"Sea surface"})[k]]];
      if(dataset.value.startsWith("gfs")&&["wind","temp","cloud"].includes(k))for(const h of [850,700,500,250])options.push([String(h),h+" hPa"]);
      level.replaceChildren(...options.map(([v,n])=>new Option(n,v)));level.disabled=options.length===1;
    }
    function rerun(){if(state)update(state.city,state.k,state.t,state.reading,true);}
    dataset.onchange=()=>{choice[state.k]=dataset.value;levels(state.k);rerun();};
    level.onchange=rerun;
    const showNames=control("showNames");
    function syncMapSettings(){
      if(projection!=="india"&&control("showStates").checked&&typeof worldStates==="undefined"){
        loadPart("states").then(()=>world.draw()).catch(()=>{
          control("showStates").checked=false;
          control("inspect").textContent="State boundaries unavailable. Select again to retry.";
        });
      }
      labels.style.display=showNames.checked?"":"none";
      countryBorders.style.display=control("showCountries").checked?"":"none";
      stateBorders.style.display=control("showStates").checked?"":"none";
    }
    syncMapSettings();
    control("worldGuides").onchange=event=>{
      syncMapSettings();
      if(projection!=="india")world.draw();
      else if(event.target===showNames)paint();
    };
    control("opacity").oninput=e=>{
      const value=Number(e.target.value);
      opacityByMode[activeKind==="cloud"?"cloud":"other"]=value;
      setLayerOpacity(value,true);
    };
    control("density").onchange=()=>{if(state?.k==="wind"){if(projection==="india")raster();else world.flow();}};
    control("resetView").onclick=()=>{zoom=1;left=0;top=0;world.reset();view();};
    control("fullscreen").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await svg.closest(".mapcard").requestFullscreen();}catch{control("placeStatus").textContent="Fullscreen is unavailable in this browser.";}}
    // Move the live controls so their state and handlers survive fullscreen transitions.
    const fullscreenCard=svg.closest(".mapcard");
    let restoreLayout;
    document.addEventListener("fullscreenchange",()=>{
      if(document.fullscreenElement!==fullscreenCard){
        restoreLayout?.();
        restoreLayout=null;
        return;
      }
      if(restoreLayout)return;
      const bar=document.createElement("div"), slots=[];
      bar.className="fs-bar";
      bar.innerHTML='<button type="button" aria-controls="mapDrawer" aria-expanded="false">Map tools</button><div id="mapDrawer" hidden></div>';
      const [toggle,drawer]=bar.children;
      fullscreenCard.prepend(bar);
      function move(selector,parent,before=null){
        const element=fullscreenCard.querySelector(selector);
        const slot=document.createComment(selector);
        element.before(slot);
        slots.push([slot,element]);
        parent.insertBefore(element,before);
      }
      move(".tabs",bar,toggle);
      move("#fullscreen",bar,toggle.nextSibling);
      control("fullscreen").textContent="Exit fullscreen";
      for(const selector of [".projection",".panelhead",".science-tools","#coverage","#gridMeta","#inspect","#detailStatus"]){
        move(selector,drawer);
      }
      const setOpen=open=>{
        drawer.hidden=!open;
        toggle.setAttribute("aria-expanded",String(open));
      };
      toggle.onclick=()=>setOpen(drawer.hidden);
      const dismiss=e=>{if(!drawer.contains(e.target)&&!toggle.contains(e.target))setOpen(false);};
      fullscreenCard.addEventListener("pointerdown",dismiss);
      bar.querySelector('[aria-pressed="true"]')?.scrollIntoView({inline:"nearest",block:"nearest"});
      restoreLayout=()=>{
        fullscreenCard.removeEventListener("pointerdown",dismiss);
        for(const [slot,element] of slots)slot.replaceWith(element);
        bar.remove();
        control("fullscreen").textContent="Fullscreen";
        control("fullscreen").focus({preventScroll:true});
      };
    });
    control("locate").onclick=locate;
    const midnight=()=>new Date(Date.now()+19800000).toISOString().slice(0,10)+"T00:00";
    const hourStamp=hour=>new Date(Date.parse(midnight()+"Z")+hour*3600000).toISOString().slice(0,16);
    function seek(hour){setTime(hourStamp(hour),Boolean(playing));}
    // Share NativeGrid's in-flight promises with the foreground. Adjacent hourly
    // slider ticks can refer to the same GFS grid, so queue distinct times only.
    function bufferFrames(count){
      const batchSize=count;
      if(!state||!nativeMode||document.hidden||navigator.connection?.saveData)return;
      const product=dataset.value,global=projection!=="india";
      let previous=NativeGrid.valid(state.t,product);
      for(let hour=Number(control("scrub").value)+1;hour<=167&&count>0;hour++){
        const t=hourStamp(hour),valid=NativeGrid.valid(t,product);
        if(valid===previous)continue;
        previous=valid;
        // A failed speculative load must not interrupt the current frame.
        NativeGrid.load(state.k,t,level.value,product,global,Math.min(batchSize,1+Math.floor((167-hour)/3))).catch(()=>{});
        count--;
      }
    }
    function pause(){
      clearTimeout(playing);playing=0;control("play").textContent="Play";control("playStatus").textContent="";
    }
    update.pause=pause;
    document.addEventListener("visibilitychange",()=>{if(!document.hidden&&playing===-1)advanceForecast();});
    control("nowFrame").onclick=()=>{pause();setTime(new Date(Date.now()+19800000).toISOString().slice(0,13)+":00");};
    control("scrub").oninput=e=>{pause();seek(Number(e.target.value));};
    function advanceForecast(){
      if(document.hidden){playing=-1;return;}
      if(fetching){
        if(!document.hidden)control("playStatus").textContent="Loading forecast frame…";
        playing=setTimeout(advanceForecast,100);
        return;
      }
      control("playStatus").textContent="";
      const n=Number(control("scrub").value)+1;
      if(n>167){pause();return;}
      playing=setTimeout(advanceForecast,650);
      try{
        seek(n);
        bufferFrames(3);
      }catch(error){
        pause();
        control("playStatus").textContent="Playback interrupted. Select a forecast hour to resume.";
        console.error(error);
      }
    }
    control("play").onclick=()=>{
      if(playing){pause();return;}
      control("play").textContent="Pause";
      advanceForecast();
      if(playing&&fetching)bufferFrames(3);
    };
    function inspector(){
      if(state.k==="fire")return;
      const {city}=state,lat=city.lat,lon=city.lon;
      let txt=city.name+" · "+Math.abs(lat).toFixed(3)+(lat<0?"°S, ":"°N, ")+Math.abs(lon).toFixed(3)+(lon<0?"°W":"°E");
      if(state.k==="snow"&&frameData){
        const depth=frameData.reading(lat,lon);
        txt+=" · Snow depth "+(Number.isFinite(depth)?(depth>0&&depth<.001?"<0.001":depth.toFixed(3))+" m":"unavailable");
        txt+=" · valid "+frameData.frame.slice(0,16).replace("T"," ")+" UTC";
      }
      if(windData){
        const u=windData.sample("u",lat,lon),v=windData.sample("v",lat,lon),gust=windData.sample("gust",lat,lon)*3.6,spd=Math.hypot(u,v)*3.6;
        if(Number.isFinite(spd)){
          const deg=(Math.atan2(-u,-v)*180/Math.PI+360)%360;
          const cardinal=["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][Math.round(deg/22.5)%16];
          txt+=" · GFS wind "+(state.k==="wind"?level.selectedOptions[0].text:"10 m")+" "+spd.toFixed(1)+" km/h"+(spd>.01?" from "+Math.round(deg)%360+"° "+cardinal:" · calm");
        }
        if(Number.isFinite(gust))txt+=" · surface gust "+gust.toFixed(1)+" km/h";
        txt+=" · wind valid "+windData.frame.slice(0,16).replace("T"," ")+" UTC";
      }else txt+=" · GFS wind and gust unavailable";
      control("inspect").textContent=txt;
    }
    const grid=[];
    for(let lat=4;lat<=40;lat+=4)for(let lon=52;lon<=116;lon+=4)grid.push({lat,lon});
    const point=e=>new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
    function view(){
      const regional=projection==="india";
      control("worldGuides").querySelector("legend").textContent=regional?"India detail":"Globe and world map";
      for(const id of ["geoGrid","nightSide","isoLines"])control(id).closest("label").hidden=regional||(state?.k==="fire"&&id!=="geoGrid");
      if(projection!=="india"){control("zoomOut").disabled=false;control("zoomIn").disabled=false;world.select(state.city,state.keepView);paint();return;}
      // Fit the frame without exposing geometry beyond the regional raster.
      // A wide or tall frame crops one axis, which must remain pannable at 1x.
      const ratio=svg.clientWidth/Math.max(1,svg.clientHeight)||1.6;
      const cropX=Math.max(0,760-475*ratio)/(2*zoom);
      const cropY=Math.max(0,475-760/ratio)/(2*zoom);
      left=Math.max(-cropX,Math.min(left,760-760/zoom+cropX));
      top=Math.max(-cropY,Math.min(top,475-475/zoom+cropY));
      svg.setAttribute("viewBox",[left,top,760/zoom,475/zoom].join(" "));
      if(state?.k==="fire")svg.style.setProperty("--fire-zoom",zoom);
      if(state?.k==="snow"&&frameData)drawIndiaSnow();
      refreshWindView?.();
      svg.style.touchAction="none";
      document.querySelector("#zoomOut").disabled=zoom===1;
      document.querySelector("#zoomIn").disabled=zoom===8;
      paint();
    }
    for(const [id,f] of [["zoomIn",2],["zoomOut",.5]])document.getElementById(id).onclick=()=>{
      if(projection!=="india"){world.magnify(f);return;}
      const cx=zoom===1?x(state.city.lon):left+380/zoom,cy=zoom===1?y(state.city.lat):top+237.5/zoom;
      zoom=Math.max(1,Math.min(8,zoom*f));left=cx-380/zoom;top=cy-237.5/zoom;view();
    };
    bindMapPinch(svg,()=>{drag=null;},(factor,from,to)=>{
      if(projection!=="india"||!state)return;
      const anchor=point(from),target=point(to);
      const next=Math.max(1,Math.min(8,zoom*factor));
      left=anchor.x-(target.x-left)*zoom/next;
      top=anchor.y-(target.y-top)*zoom/next;
      zoom=next;
      view();
    });
    svg.addEventListener("wheel",e=>{
      if(projection!=="india"||!state||e.ctrlKey||!e.deltaY)return;
      const anchor=point(e);
      if(anchor.x<0||anchor.x>760||anchor.y<0||anchor.y>475)return;
      const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?svg.clientHeight:1);
      const next=Math.max(1,Math.min(8,zoom*Math.exp(-Math.max(-240,Math.min(240,delta))*.0015)));
      if(next===zoom)return;
      e.preventDefault();
      drag=null;
      // Preserve the cursor's fraction of the SVG viewBox, including in fullscreen.
      left=anchor.x-(anchor.x-left)*zoom/next;
      top=anchor.y-(anchor.y-top)*zoom/next;
      zoom=next;
      view();
    },{passive:false});
    svg.onpointerdown=e=>{if(e.target.closest("[role=button]"))return;drag={p:point(e),cx:e.clientX,cy:e.clientY,firePoint:e.target.firePoint};svg.setPointerCapture(e.pointerId);};
    svg.onpointercancel=()=>{drag=null;};
    svg.onpointerup=e=>{
      if(!drag)return;
      const p=point(e),start=drag;drag=null;
      if(Math.hypot(e.clientX-start.cx,e.clientY-start.cy)>5){left+=start.p.x-p.x;top+=start.p.y-p.y;view();return;}
      if(state.k==="fire"&&start.firePoint){control("inspect").textContent=FireLayer.describe(start.firePoint);return;}
      selectAtPointer(39-p.y/14,82.5+(p.x-380)/12.8);
    };
    let windFrame=0,refreshWindView,resumeWind,visibleIndia=false;
    function windVisibility(){
      cancelAnimationFrame(windFrame);
      if(visibleIndia&&!document.hidden&&projection==="india"&&state?.k==="wind")resumeWind?.();
    }
    new IntersectionObserver(([entry])=>{visibleIndia=entry.isIntersecting;windVisibility();}).observe(svg);
    document.addEventListener("visibilitychange",windVisibility);
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change",()=>{if(state?.k==="wind")raster();});
    function drawFlow(samples){
      if(!samples)return;
      // Project physical m/s to map pixels/s. All particles use the same time acceleration.
      function direction(px,py){
        const lat=39-py/14,lon=82.5+(px-380)/12.8;
        const u=samples.sample("u",lat,lon),v=samples.sample("v",lat,lon);
        if(!Number.isFinite(u)||!Number.isFinite(v))return null;
        const factor=14400/111195;
        return [u*12.8*factor/Math.cos(lat*Math.PI/180),-v*14*factor];
      }
      const host=node("foreignObject",{width:760,height:475,"pointer-events":"none"});
      const canvas=document.createElement("canvas");
      canvas.width=760;canvas.height=475;canvas.style.cssText="width:760px;height:475px;display:block";
      host.append(canvas);field.append(host);
      const c=canvas.getContext("2d");
      const seed=()=>({x:left+Math.random()*760/zoom,y:top+Math.random()*475/zoom,life:1+4*Math.random()});
      let particles=[],camera="";
      refreshWindView=()=>{
        const next=[left,top,zoom,svg.clientWidth].join("/");
        if(next===camera)return;
        camera=next;
        const count=Math.min(3800,Math.max(550,svg.clientWidth*svg.clientHeight/270));
        particles=Array.from({length:Math.round(count*Number(control("density").value))},seed);
        host.setAttribute("x",left);host.setAttribute("y",top);
        host.setAttribute("width",760/zoom);host.setAttribute("height",475/zoom);
        canvas.style.width=760/zoom+"px";canvas.style.height=475/zoom+"px";
        c.clearRect(0,0,760,475);
        c.save();c.scale(zoom,zoom);c.translate(-left,-top);
        advance(.35);c.restore();
      };
      function advance(dt){
        c.globalCompositeOperation="destination-out";
        c.fillStyle="rgba(0,0,0,"+(1-Math.exp(-dt*1.8))+")";
        c.fillRect(left,top,760/zoom,475/zoom);
        c.globalCompositeOperation="source-over";
        c.lineWidth=1.1/zoom;c.lineCap="round";c.strokeStyle="rgba(249,255,248,.81)";
        c.beginPath();
        for(let i=0;i<particles.length;i++){
          const p=particles[i], velocity=direction(p.x,p.y);
          if(!velocity||p.life<=0||p.x<left||p.x>left+760/zoom||p.y<top||p.y>top+475/zoom){particles[i]=seed();continue;}
          c.moveTo(p.x,p.y);
          const mid=direction(p.x+velocity[0]*dt/2,p.y+velocity[1]*dt/2);
          if(!mid){particles[i]=seed();continue;}
          p.x+=mid[0]*dt;p.y+=mid[1]*dt;p.life-=dt;
          c.lineTo(p.x,p.y);
        }
        c.stroke();
      }
      // Seed visible trails immediately, including for reduced-motion users.
      refreshWindView();
      let last=0;
      function frame(now){
        if(!canvas.isConnected||document.hidden||!visibleIndia)return;
        if(!document.hidden && now-last>=32){
          c.save();c.scale(zoom,zoom);c.translate(-left,-top);
          advance(Math.min(.065,(now-last)/1000));last=now;
          c.restore();
        }
        windFrame=requestAnimationFrame(frame);
      }
      resumeWind=()=>{if(!motion.matches)windFrame=requestAnimationFrame(frame);};windVisibility();
    }
    let snowFrame,snowViewport;
    function drawIndiaSnow(){
      const viewport=[svg.getAttribute("viewBox"),svg.clientWidth,svg.clientHeight].join();
      if(field.firstChild&&snowFrame===frameData&&snowViewport===viewport)return;
      const x=Math.max(0,left),y=Math.max(0,top);
      const area={x,y,width:Math.min(760,left+760/zoom)-x,height:Math.min(475,top+475/zoom)-y};
      const href=ForecastRaster(frameData,"snow",layers.snow,rgb,svg.clientWidth<550,area);
      field.replaceChildren(node("image",{href,...area,preserveAspectRatio:"none"}));
      snowFrame=frameData;snowViewport=viewport;
    }
    new ResizeObserver(()=>{
      if(projection==="india"&&state&&svg.clientWidth&&svg.clientHeight)view();
    }).observe(svg);
    function raster(){
      cancelAnimationFrame(windFrame);resumeWind=refreshWindView=null;
      field.replaceChildren();
      if(nativeMode){
        if(projection!=="india"){const {k,t}=state,vertical=level.value,product=dataset.value;world.frame(frameData,k,bounds=>NativeGrid.load(k,t,vertical,product,bounds));return;}
        if(!frameData)return;
        if(state.k==="snow")return drawIndiaSnow();
        const url=ForecastRaster(frameData,state.k,layers[state.k],rgb,svg.clientWidth<550);
        field.append(node("image",{href:url,width:760,height:475,preserveAspectRatio:"none"}));
        if(state.k==="sst")field.append(node("path",{d:atlasLandPath,fill:"#b8b6ae","fill-rule":"evenodd"}));
        if(state.k==="wind")drawFlow(frameData);
        return;
      }
      if(!fieldPoints.length)return;
      const {k,t}=state, samples=new Map();
      for(const p of fieldPoints){
        const v=value(p.h,t,k);
        if(!Number.isFinite(v))continue;
        const key=p.lat+","+p.lon;
        samples.set(key,v);

      }
      const canvas=document.createElement("canvas");canvas.width=380;canvas.height=238;
      const c=canvas.getContext("2d"),im=c.createImageData(380,238);
      for(let j=0;j<238;j++)for(let i=0;i<380;i++){
        const lat=39-j*2/14,lon=82.5+(i*2-380)/12.8;
        if(k==="sst"&&!ocean(lat,lon))continue;
        const a=Math.floor(lat/4)*4,b=Math.floor(lon/4)*4,u=(lat-a)/4,v=(lon-b)/4;
        let sum=0,mass=0;
        for(const [dy,dx,w] of [[0,0,(1-u)*(1-v)],[4,0,u*(1-v)],[0,4,(1-u)*v],[4,4,u*v]]){
          const val=samples.get((a+dy)+","+(b+dx));
          if(val!==undefined){sum+=w*val;mass+=w;}
        }
        if(mass<.18)continue;
        const val=sum/mass, offset=4*(j*380+i);
        const band=k==="rain"?layers.rain[2].findLast(stop=>stop<=val):val;
        const color=k==="cloud"?[234,239,243]:rgb(k,band);
        im.data.set([...color,k==="cloud"?Math.round(val*2.55):k==="rain"?(val>=.1?210:0):k==="sst"?245:195],offset);
      }
      c.putImageData(im,0,0);
      if(k==="sst"){c.save();c.scale(.5,.5);c.globalCompositeOperation="destination-out";c.fill(atlasLand,"evenodd");c.restore();}
      field.append(node("image",{href:canvas.toDataURL(),width:760,height:475,preserveAspectRatio:"none",class:"weather-field"}));
      if(k==="sst"){
        const land=document.createElement("canvas");land.width=760;land.height=475;
        const landCtx=land.getContext("2d");landCtx.fillStyle="#b8b6ae";landCtx.fill(atlasLand,"evenodd");
        landCtx.strokeStyle="#6b6e65";landCtx.lineWidth=.7;landCtx.stroke(atlasLand);
        field.append(node("image",{href:land.toDataURL(),width:760,height:475}));
      }

    }
    function paint(){
      if(!state)return;
      const {k,t,city}=state;
      if(projection!=="india"){inspector();control("coverage").textContent=notice;return;}
      dots.replaceChildren();inspector();
      const useTerrain=WorldAtlas.terrainLayer(k);
      boundaries.setAttribute("opacity",useTerrain?".48":"1");
      const labelScale=svg.getScreenCTM()?.a||zoom;
      const fixedLabels=useTerrain||k==="snow"||k==="fire";
      for(const text of labels.children){
        if(text===labels.firstElementChild||text===labels.children[1]){
          const ladakh=text===labels.firstElementChild;
          const size=Math.min(12,Math.max(8,labelScale*7));
          const lines=ladakh?["LADAKH"]:labelScale<1.2?["J&K"]:labelScale<2?["Jammu &","Kashmir"]:["JAMMU","& KASHMIR"];
          text.setAttribute("aria-label",ladakh?"Ladakh":"Jammu and Kashmir");
          text.style.cssText="font-size:"+size/labelScale+"px;stroke-width:"+2/labelScale+"px;letter-spacing:0;pointer-events:none";
          text.replaceChildren(...lines.map((line,i)=>node("tspan",{x:text.getAttribute("x"),dy:i?"1.05em":lines.length===1?".3em":"-.18em"},line)));
          continue;
        }
        text.style.display=useTerrain&&zoom<1.5&&["NEPAL","SRI LANKA","LADAKH","JAMMU & KASHMIR"].includes(text.textContent)?"none":"";
        text.style.fontSize=fixedLabels?12/labelScale+"px":"";
        text.style.strokeWidth=fixedLabels?2/labelScale+"px":"";
        text.style.letterSpacing=fixedLabels?0:"";
      }
      if(state.keepView&&k!=="cloud"){
        const g=node("g",{transform:"translate("+x(city.lon)+" "+y(city.lat)+") scale("+1/(svg.getScreenCTM()?.a||zoom)+")","aria-label":"Selected point","pointer-events":"none"});
        g.append(node("circle",{r:7,fill:"#ad2047",stroke:"white","stroke-width":2.5}),node("circle",{r:2,fill:"white"}));
        dots.append(g);
      }
      if(zoom>1&&showNames.checked){
        const pixelScale=svg.getScreenCTM()?.a||zoom;
        const occupied=Array.from(labels.children,text=>{
          const r=text.getBBox();return [r.x,r.y,r.x+r.width,r.y+r.height];
        });
        if(k==="snow"){
          const px=x(city.lon),py=y(city.lat);
          occupied.push([px-14/pixelScale,py-31/pixelScale,px+14/pixelScale,py+6/pixelScale]);
        }
        const mark=(cx,cy,width,height)=>[cx,cy-height,cx+width,cy+3];
        let count=0;
        for(const [,name,lat,lon] of window.indiaPlaces){
          const cx=x(lon),cy=y(lat);
          if(cx<left||cy<top||cx>left+760/zoom||cy>top+475/zoom)continue;
          const box=mark(cx,cy,(name.length*7+10)/pixelScale,15/pixelScale);
          if(occupied.some(([l,t,r,b])=>box[0]<r&&box[2]>l&&box[1]<b&&box[3]>t))continue;
          occupied.push(box);dots.append(node("text",{x:cx,y:cy,"font-size":11/pixelScale,fill:useTerrain?"white":"#173c36",stroke:useTerrain?"#09213cbb":"#fff","stroke-width":2/pixelScale,"paint-order":"stroke","pointer-events":"none"},name));
          if(++count>=30)break;
        }
      }
      const pin=node("g",{transform:"translate("+x(city.lon)+" "+y(city.lat)+") scale("+(1/(svg.getScreenCTM()?.a||1))+")","pointer-events":"none","aria-label":"Selected location"});
      pin.append(node("path",{d:WorldAtlas.pinPath,fill:"#ba2347",stroke:"white","stroke-width":2}),node("circle",{cx:0,cy:-17,r:3,fill:"white"}));
      dots.append(pin);
      document.querySelector("#coverage").textContent=notice;
    }
    let fireView="";
    // Only warm the active extent and frame. The normal loader shares pending requests.
    let warmKey="";
    function warmLayers(t){
      const global=projection!=="india",frame=NativeGrid.valid(t,"gfs25");
      const key=global+frame;
      if(warmKey===key||!canWarm()||playing||dataset.value!=="gfs25"||level.value!=="surface")return;
      warmKey=key;
      const queue=["rain","cloud","humidity","dew","msl","cape","visibility","sst","snow","temp"].filter(k=>k!==state.k);
      async function next(){
        while(queue.length&&warmKey===key&&canWarm()&&!playing&&!control("play").closest(".mapcard").hidden){
          if(global!==(projection!=="india")||NativeGrid.valid(state.t,"gfs25")!==frame)break;
          await NativeGrid.load(queue.shift(),t,"surface","gfs25",global,1).catch(()=>{});
        }
        if(queue.length&&warmKey===key)warmKey="";
      }
      next();
      if(!/3g/.test(navigator.connection?.effectiveType||"")){
        next();
        hintAsset(WorldAtlas.marbleUrl,"image");
        if(state.k!=="fire")FireLayer.load(false,true).catch(()=>{});
      }
    }
    for(const button of document.querySelectorAll("[data-key]")){
      const warm=()=>{
        if(!state||!canWarm())return;
        const k=button.dataset.key;
        if(k==="fire")FireLayer.load(false).catch(()=>{});
        else if(!choice[k]||choice[k].startsWith("gfs"))NativeGrid.load(k,state.t,"surface",choice[k]||"gfs25",projection!=="india",1).catch(()=>{});
      };
      button.addEventListener("pointerenter",warm);
      button.addEventListener("focus",warm);
    }
    async function updateFires(city,t,force){
      if(!force&&state?.k==="fire"&&fireView===projection){
        state.city=city;state.keepView=!!clickedPoint;view();return;
      }
      fireView=projection;
      pause();
      const seq=++run;
      fetching=false;nativeMode=false;lastKey="";displayedSeries="";
      frameData=windData=refreshWindView=null;
      cancelAnimationFrame(windFrame);
      state={city,k:"fire",t,keepView:!!clickedPoint};
      control("layerLabel").textContent="Fire hotspots · Past 24 h · Confidence";
      control("legend").replaceChildren(...Object.entries(FireLayer.colors).map(([name,color])=>{
        const label=document.createElement("span");
        label.style.setProperty("--swatch",color);label.textContent=name;return label;
      }));
      control("inspect").textContent="Select a hotspot for details. Thermal detections can include agricultural burns and industrial heat sources.";
      const regional=projection==="india";
      function display(failed){
        const points=FireLayer.refresh(regional,failed);
        field.replaceChildren();
        if(regional){
          const markers=document.createDocumentFragment();
          for(const p of points){
            const dot=node("circle",{cx:x(p.lon),cy:y(p.lat),r:2.1,fill:FireLayer.colors[p.confidence],stroke:"#661708","stroke-width":.45,cursor:"pointer"});
            dot.firePoint=p;dot.append(node("title",{},FireLayer.describe(p)));markers.append(dot);
          }
          field.append(markers);
        }else world.frame(null,"fire");
        view();
      }
      notice="Checking FIRMS…";display(false);
      control("gridMeta").textContent="Checking NASA FIRMS · NOAA-20 VIIRS…";
      let failed=false;
      try{await FireLayer.load(force);}catch{failed=true;}
      if(seq!==run)return;
      notice=failed?"Retry FIRMS":"Refresh hotspots";display(failed);
    }
    async function update(city,k,t,reading,force=false){
      configure(k);
      if(k==="fire")return updateFires(city,t,force);
      nativeMode=dataset.value.startsWith("gfs")||dataset.value==="hycom";
      const previous=state;
      const gridTime=NativeGrid.valid(t,dataset.value);
      const key=[projection==="india"?"region":"global",k,dataset.value,level.value,nativeMode?gridTime:t.slice(0,10),nativeMode?"":gridTime].join("/");
      const keepView=clickedPoint&&Math.abs(city.lat-clickedPoint.lat)<.00006&&Math.abs(city.lon-clickedPoint.lon)<.00006;
      if(!keepView)clickedPoint=null;
      if(!keepView&&projection==="india"&&(city.lat<5||city.lat>39||city.lon<52.8||city.lon>112.2)&&previous?.city.id!==city.id){state={city,k,t,reading};switchView("globe");return;}
      if(!keepView&&previous?.city.id!==city.id&&zoom>1){left=x(city.lon)-380/zoom;top=y(city.lat)-237.5/zoom;}
      state={city,k,t,reading,keepView};
      control("scrubTime").textContent=atlasLocalStamp(t);
      control("scrub").value=Math.round((Date.parse(t+"Z")-Date.parse(midnight()+"Z"))/3600000);
      const seriesKey=[projection==="india"?"region":"global",k,dataset.value,level.value].join("/");
      const retain=nativeMode&&frameData&&displayedSeries===seriesKey;
      const frameLabel=iso=>"Frame "+iso.slice(0,16).replace("T"," ")+" UTC";
      control("validTime").textContent=nativeMode?(retain?frameLabel(frameData.frame):"Awaiting forecast frame"):atlasLocalStamp(t)+" IST";
      if(key===lastKey&&!force){view();if(!nativeMode&&previous.t!==t){raster();paint();}return;}
      lastKey=key;const seq=++run;
      if(!retain){
        cancelAnimationFrame(windFrame);resumeWind=refreshWindView=null;fieldPoints=[];frameData=null;windData=null;displayedSeries="";
        field.replaceChildren();if(projection!=="india")world.frame(null,k);
        control("gridMeta").textContent="Loading model metadata…";
      }
      fetching=true;view();
      const [name,unit,stops,colors]=layers[k];
      if(k==="rain")layers.rain[1]=nativeMode?"mm/h":"mm";
      document.querySelector("#layerLabel").textContent=k==="rain"&&nativeMode?"Total precipitation rate · mm/h":name+" · "+layers[k][1];
      const legend=document.querySelector("#legend");legend.replaceChildren();
      legend.style.setProperty("--ramp","linear-gradient(to right,"+colors.map((c,i)=>k==="rain"?c+" "+100*i/colors.length+"% "+100*(i+1)/colors.length+"%":c).join(",")+")");
      stops.forEach((s,i)=>{const n=document.createElement("span");n.style.setProperty("--swatch",colors[i]);n.textContent=s+(i===stops.length-1&&!["cloud","humidity"].includes(k)?"+":"");legend.append(n);});

      notice=retain?"Loading next frame…":"Loading forecast…";paint();
      const product=nativeMode?dataset.value:"gfs25";
      const loadWind=()=>NativeGrid.load("wind",t,k==="wind"?level.value:"surface",product==="hycom"?"gfs25":product,projection!=="india").then(data=>{
        if(seq===run){windData=data;inspector();}return data;
      });
      if(!nativeMode)loadWind().catch(()=>{});
      if(nativeMode){
        try{
          const current=k==="wind"?loadWind():NativeGrid.load(k,t,level.value,product,projection!=="india");

          const data=await current;
          if(seq!==run)return;
          frameData=data;displayedSeries=seriesKey;control("validTime").textContent=frameLabel(data.frame);notice=projection==="india"?"Native grid · reload":"Global grid · reload";
          const source=product==="hycom"?"HYCOM ESPC-D-V02 · "+Math.abs(data.dxGrid).toFixed(2)+"° lon × "+data.spacing.toFixed(2)+"° lat":"NOAA/NCEP GFS via UCAR · "+data.spacing+"°";
          control("gridMeta").textContent=source+(projection==="india"?" native model grid · ":" global display grid · " )+level.selectedOptions[0].text+" · initialized "+data.init.slice(0,16).replace("T"," ")+" UTC · "+(product==="hycom"?"hourly":"3-hour frames")+(k==="wind"?" · particle time ×14,400":"");
          raster();
          if(k!=="wind")loadWind().catch(()=>{});
          warmLayers(t);
          if(!playing&&!retain&&!control("play").closest(".mapcard").hidden)bufferFrames(1);
        }catch(e){
          if(seq!==run)return;
          if(product==='hycom'&&!retain){
            dataset.value='gfs25';choice[k]='gfs25';
            return update(city,k,t,reading,true);
          }
          lastKey="";
          notice=retain?"Showing previous frame · retry":"Grid unavailable · retry";if(!retain)control("gridMeta").textContent=dataset.selectedOptions[0].text+" · "+e.message+(location.protocol==="file:"?" · Start the local grid server to enable live grids.":"");
        }finally{if(seq===run){fetching=false;paint();}}
        return;
      }
      control("gridMeta").textContent=k==="sst"?"Copernicus Marine SST via Open-Meteo · 0.08° source, 4° display sampling · run time unavailable":"DWD ICON Global via Open-Meteo · ~13 km source, 4° display sampling · run time unavailable";
      const vars=k==="rain"?"rain,showers":k==="wind"?"wind_speed_10m,wind_direction_10m":series[k];
      let failed=false;
      async function load(points){
        for(let i=0;i<points.length;i+=32){
          if(seq!==run)return;
          const chunk=points.slice(i,i+32);
          try{
            const rows=await sample(chunk,vars,t.slice(0,10),k==="sst",1,k==="sst"?null:"icon_global");
            if(seq!==run)return;
            chunk.forEach((p,j)=>fieldPoints.push({...p,h:rows[j]}));
            raster();
            paint();
          }catch{failed=true;break;}
        }
      }
      await load(k==="sst"?grid.filter(p=>ocean(p.lat,p.lon)):grid);
      if(seq===run){fetching=false;const n=fieldPoints.filter(p=>Number.isFinite(value(p.h,state.t,k))).length;
        notice=failed?(n?"Partial coverage · retry":"Regional data unavailable · retry"):n?"Interpolated regional grid":"No regional readings";paint();}
    }
    update.focusPoint=()=>{
      if(!state)return;
      clickedPoint={lat:state.city.lat,lon:state.city.lon};
      if(projection==="india")switchView("globe");
      state.keepView=true;
      world.focusPoint(state.city);
    };
    return update;
  }
  return mount(...args);
}
