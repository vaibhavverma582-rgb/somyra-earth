// Capture a two-finger gesture before the existing one-pointer drag/tap handlers.
// Keep both releases out of hit testing, even if one finger leaves much earlier.
function bindMapPinch(element,cancelDrag,change){
  const touches=new Map();
  let pinching=false,previous,frame=0;
  function measure(){
    const [a,b]=touches.values();
    return {clientX:(a.clientX+b.clientX)/2,clientY:(a.clientY+b.clientY)/2,
      distance:Math.max(2,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))};
  }
  function flush(){
    frame=0;
    if(touches.size!==2 || !element.getClientRects().length)return;
    const next=measure();
    change(next.distance/previous.distance,previous,next);
    previous=next;
  }
  function handle(e){
    if(e.pointerType!=="touch")return;
    const down=e.type==="pointerdown",move=e.type==="pointermove";
    if(!down&&!touches.has(e.pointerId))return;
    if(down||move)touches.set(e.pointerId,e);
    if(down&&touches.size===2){
      pinching=true;
      cancelDrag();
      for(const id of touches.keys())element.setPointerCapture(id);
      previous=measure();
    }
    if(pinching){
      e.stopImmediatePropagation();
      if(e.cancelable)e.preventDefault();
      if(move&&touches.size===2&&!frame)frame=requestAnimationFrame(flush);
    }
    if(!down&&!move){
      if(frame){
        cancelAnimationFrame(frame);frame=0;
        if(e.type==="pointerup")flush();
      }
      touches.delete(e.pointerId);
      if(touches.size===2)previous=measure();
      if(!touches.size)pinching=false;
    }
  }
  for(const type of ["pointerdown","pointermove","pointerup","pointercancel","lostpointercapture"])
    element.addEventListener(type,handle,{capture:true,passive:false});
}

/* Map coordinates use the projection of the bundled Natural Earth terrain. */
const AtlasMap = (() => {
  const ns = "http://www.w3.org/2000/svg";
  const x = lon => 380 + (lon - 82.5) * 12.8;
  const y = lat => (39 - lat) * 14;
  let mask;
  function regionalMask(){
    if(!mask){
      const canvas=document.createElement("canvas");
      canvas.width=1520;canvas.height=950;
      const ctx=canvas.getContext("2d");
      ctx.scale(2,2);ctx.fill(atlasLand,"evenodd");
      mask=ctx.getImageData(0,0,1520,950).data;
    }
    return mask;
  }
  const ocean=(lat,lon)=>{
    const i=Math.floor(x(lon)*2),j=Math.floor(y(lat)*2);
    return i>=0 && j>=0 && i<1520 && j<950 ? regionalMask()[4*(j*1520+i)+3]<128 : WorldAtlas.land(lat,lon)===0;
  };
  const layers = {
    fire:["Fire hotspots","",[0,1],["#ffca32","#e31930"]],
    temp: ["Air temperature", "°C", [0,10,20,30,40], ["#467ad0","#86d6d3","#ffdf65","#f68a28","#a82719"]],
    rain: ["Rainfall · preceding hour", "mm", [0,.1,1,5,10,25], ["#eff7ff","#c6dbef","#9ecae1","#4292c6","#2166ac","#54278f"]],
    wind: ["Wind · flow direction", "km/h", [0,5,10,20,30,45,60], ["#252e66","#315aaf","#168caa","#23934f","#d2ba35","#e66735","#aa2875"]],
    cloud: ["Total cloud cover", "%", [0,25,50,75,100], ["#849eb8","#a1b9d0","#bfd4e6","#dbe9f5","#ffffff"]],
    humidity:["Relative humidity","%",[0,25,50,75,100],["#a66635","#ddbb80","#e1e8ca","#63aba3","#086a75"]],
    dew:["Dew point","°C",[-40,-20,0,10,20,30],["#77679e","#718ac0","#bdd5d6","#8bcdac","#4a9b80","#1f716c"]],
    msl:["Mean sea-level pressure","hPa",[960,980,1000,1020,1040],["#77639b","#818eb5","#dce3dd","#d8ad75","#ab693c"]],
    cape:["Surface-based CAPE","J/kg",[0,500,1000,2000,4000],["#d6e9de","#a4d4ae","#e2d573","#eb9a50","#a94e64"]],
    snow:["Snow depth","m",[0,.02,.1,.25,.5,1,2],["#839889","#effbff","#b8e7ff","#69c7f3","#3484d0","#594db4","#422070"]],
    visibility:["Horizontal visibility","m",[0,1000,5000,10000,30000],["#735c89","#a995a8","#d6c5b4","#bad6cc","#61a7ad"]],
    sst: ["Sea surface temperature", "°C", [-2,5,12,19,26,33], ["#2548af","#06a5cc","#78d83e","#ffe350","#ff8e28","#bd2f21"]]
  };
  const series = {humidity:"relative_humidity_2m",dew:"dew_point_2m",msl:"pressure_msl",cape:"cape",snow:"snow_depth",visibility:"visibility",temp:"temperature_2m",wind:"wind_speed_10m",cloud:"cloud_cover",sst:"sea_surface_temperature"};
  const forecast = "https://api.open-meteo.com/v1/forecast";
  const marine = "https://marine-api.open-meteo.com/v1/marine";
  const batches = new Map();
  function cached(key, fetcher) {
    const old = batches.get(key);
    if (old && Date.now() < old.expires) return old.promise;
    const entry = {expires:Date.now()+900000};
    entry.promise = fetcher().catch(error => { if(batches.get(key)===entry)batches.delete(key); throw error; });
    batches.set(key,entry);
    if (batches.size > 180) batches.delete(batches.keys().next().value);
    return entry.promise;
  }
  function sample(points, variables, day, sea=false, days=1,model=null,force=false) {
    const args = {latitude:points.map(p=>p.lat).join(","),longitude:points.map(p=>p.lon).join(","),
      hourly:variables,timezone:"Asia/Kolkata",start_date:day,
      end_date:new Date(Date.parse(day+"T12:00Z")+(days-1)*86400000).toISOString().slice(0,10)};
    if(sea) args.cell_selection="sea";
    if(model)args.models=model;
    if(variables.includes("weather_code")){
      args.daily="weather_code,sunrise,sunset,daylight_duration,precipitation_probability_max,temperature_2m_max,temperature_2m_min,precipitation_sum";
      args.current="weather_code,is_day,temperature_2m,apparent_temperature,cloud_cover,wind_speed_10m,wind_direction_10m,relative_humidity_2m,pressure_msl,visibility";
    }
    const cacheKey=(sea?"marine:":"forecast:")+JSON.stringify(args);
    if(force)batches.delete(cacheKey);
    return cached(cacheKey,async()=>{
      const response=await fetch((sea?marine:forecast)+"?"+new URLSearchParams(args),{cache:force?"no-store":"default",signal:AbortSignal.timeout(15000)});
      if(!response.ok) throw Error("Forecast service unavailable");
      const data=await response.json();
      const rows=Array.isArray(data)?data:[data];
      if(rows.length!==points.length||rows.some(v=>!Array.isArray(v?.hourly?.time)||!v.hourly.time.length))
        throw Error("Incomplete hourly forecast");
      return rows.map(v=>({...v.hourly,current:v.current,daily:v.daily,elevation:v.elevation}));
    });
  }
  function value(h,t,k) {
    const i=h?.time?.indexOf(t) ?? -1;
    if(k==="rain"){
      const a=h?.rain?.[i], b=h?.showers?.[i];
      return Number.isFinite(a)&&Number.isFinite(b)?a+b:null;
    }
    return h?.[series[k]||k]?.[i] ?? null;
  }
  function mount(...args){
    return createAtlasView({ns,x,y,ocean,layers,series,sample,value},...args);
  }
  const currentValue=(h,k)=>h.current[series[k]||k];
  return {mount,sample,value,currentValue,ocean,layers};
})();
