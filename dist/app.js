"use strict";
const el=id=>document.getElementById(id);
const cities=AtlasData.cities;
const istMinute=()=>new Date(Date.now()+19800000).toISOString().slice(0,16);
const istNow=()=>istMinute().slice(0,13)+":00";
const dayOffset=(day,n)=>new Date(Date.parse(day+"T12:00Z")+n*86400000).toISOString().slice(0,10);
const dateFormat=new Intl.DateTimeFormat("en-IN",{weekday:"short",day:"numeric",month:"short",timeZone:"Asia/Kolkata"});
const labelDate=day=>day===istNow().slice(0,10)?"Today":dateFormat.format(new Date(day+"T12:00Z"));
const units={temp:"°C",low:"°C",rain:"mm",wind:"km/h"};
const metricNames={temp:"Maximum temperature",low:"Minimum temperature",rain:"Precipitation",wind:"Maximum wind"};
function format(v,u){
  if(!Number.isFinite(v))return "Unavailable";
  return Number(v.toFixed(1))+" "+u;
}
const variables="temperature_2m,apparent_temperature,uv_index,weather_code,is_day,precipitation,rain,showers,precipitation_probability,wind_speed_10m,wind_direction_10m,cloud_cover,relative_humidity_2m,dew_point_2m,pressure_msl,cape,snow_depth,visibility";
const records=new Map();
let city=cities[0],time=istNow(),layer="temp",generation=0,searchSeq=0,marineSeq=0;
let searchTimer,searchController;
let pins=stored("pins"),recent=stored("recent");
function stored(key){
  try{const v=JSON.parse(localStorage.getItem("mausam."+key)||"[]");return Array.isArray(v)?v.filter(p=>typeof p.name==="string"&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)):[];}catch{return [];}
}
function save(key,items){try{localStorage.setItem("mausam."+key,JSON.stringify(items));}catch{}}
function button(label,action){
  const b=document.createElement("button");b.type="button";b.textContent=label;b.onclick=action;return b;
}
function conditionAt(h,t){
  const now=t===istNow(),daily=h?.daily,i=daily?.time?.indexOf(t.slice(0,10));
  const rise=daily?.sunrise?.[i],set=daily?.sunset?.[i];
  // All timestamps use the same IST clock. Sunrise can occur within the "Now" hour.
  const at=now?istMinute():t;
  const flag=read(h,"is_day",t);
  const night=rise&&set&&rise<set?(at<rise||at>=set):flag===0;
  const station=stationAt(t);
  return Sky.condition(read(h,"weather_code",t),night,read(h,"visibility",t),read(h,"humidity",t),
    station,station?records.get(city.id)?.aqi:null);
}
function updateStation(point,record){
  record.stationCheck=Date.now();
  const request=record.stationRequest=Symbol();
  AtlasData.stationObservation(point).then(station=>{
    if(record.stationRequest!==request)return;
    record.station=station;
    record.stationUpdated=station?new Date():null;
    if(city.id===point.id)scheduleRender();
  }).catch(()=>{/* Keep the model available if the observation feed fails. */});
}
function stationAt(t){
  const station=records.get(city.id)?.station;
  return station&&t===istNow()&&Date.now()-station.at<3600000?station:null;
}
function read(h,k,t=time){
  const station=stationAt(t);
  if(station&&k==="wind_direction_10m"&&station.readings.wind!=null)return station.readings[k];
  return station?.readings[k]??modelRead(h,k,t);
}
function modelRead(h,k,t=time){
  if(h?.current?.time?.slice(0,13)===t.slice(0,13)&&t===istNow()){
    const value=AtlasMap.currentValue(h,k);
    if(Number.isFinite(value))return value;
  }
  return AtlasMap.value(h,t,k);
}
function dateOptions(){
  const today=istNow().slice(0,10);
  return Array.from({length:7},(_,i)=>dayOffset(today,i));
}
function changeDay(day){
  time=day===istNow().slice(0,10)?istNow():day+"T12:00";render();
}
let lookupController=null;
let locationWatch=null,manualLocation=false,locationEpoch=0,lastFix=null,fixTimer;
let locationPending=false,defaultForecastTimer;
const globalView=()=>["observatory","cyclones"].includes(document.body.dataset.page);
function startDefaultForecast(){
  clearTimeout(defaultForecastTimer);
  if(!generation&&!document.hidden&&!["observatory","cyclones"].includes(document.body.dataset.page))refresh();
}
function stopLocation(){
  clearTimeout(fixTimer);
  locationPending=false;
  clearTimeout(defaultForecastTimer);
  ++locationEpoch;
  if(locationWatch!==null)navigator.geolocation.clearWatch(locationWatch);
  locationWatch=null;
}
function useManualLocation(){
  manualLocation=true;
  stopLocation();
  if(!generation)defaultForecastTimer=setTimeout(startDefaultForecast,0);
}
function detectLocation(retry=false){
  if(retry){
    stopLocation();
    manualLocation=false;
    lastFix=null;
    dismissSearch();
    el("placeName").value="";
  }
  if(locationWatch!==null||locationPending||manualLocation||document.hidden)return;
  if(globalView()&&lastFix&&!retry)return;
  if(!navigator.geolocation){
    if(retry)el("placeStatus").textContent="Location unavailable on this device.";
    return;
  }
  const epoch=++locationEpoch;
  let received=false;
  function onFix({coords}){
    if(epoch!==locationEpoch)return;
    const {latitude,longitude,accuracy}=coords;
    if(!Number.isFinite(latitude)||!Number.isFinite(longitude))return;
    received=true;
    clearTimeout(defaultForecastTimer);
    const now=Date.now();
    clearTimeout(fixTimer);
    if(lastFix){
      const metres=111320*Math.hypot(latitude-lastFix.latitude,
        (longitude-lastFix.longitude)*Math.cos(latitude*Math.PI/180));
      const improved=accuracy<lastFix.accuracy/2;
      // Ignore GPS drift and limit forecast requests while travelling.
      if(!improved&&metres<Math.max(50,accuracy))return;
      if(!improved&&metres<1000&&now-lastFix.time<30000){
        fixTimer=setTimeout(()=>onFix({coords}),30000-(now-lastFix.time));
        return;
      }
      if(improved&&metres<10&&lastFix.accuracy<=150)return;
    }
    lastFix={latitude,longitude,accuracy,time:now};
    coordinates(latitude,longitude,true,accuracy);
  }
  function onError(error){
    if(epoch!==locationEpoch)return;
    if(error.code===1)useManualLocation();
    if(!received){
      showLocation();
      startDefaultForecast();
      el("placeStatus").textContent=error.code===1
        ?"Location blocked. Allow location in browser settings or search for a place."
        :"Location unavailable. Tap the location icon to retry.";
    }
  }
  function watch(){
    if(epoch!==locationEpoch||globalView()||document.hidden)return;
    locationWatch=navigator.geolocation.watchPosition(onFix,onError,
      {maximumAge:0,timeout:20000,enableHighAccuracy:true});
  }
  if(lastFix){watch();return;}
  locationPending=true;
  el("placeStatus").textContent="";
  el("selectedCity").textContent=el("city").textContent="Locating…";
  navigator.geolocation.getCurrentPosition(position=>{
    if(epoch!==locationEpoch)return;
    locationPending=false;
    onFix(position);
    watch();
  },error=>{
    if(epoch!==locationEpoch)return;
    locationPending=false;
    onError(error);
    if(error.code!==1)watch();
  },{maximumAge:0,timeout:10000,enableHighAccuracy:true});
}
document.addEventListener("visibilitychange",()=>{
  if(document.hidden)stopLocation();
  else detectLocation();
});
function showLocation(){
  const short=city.shortName||city.name.split(/ · |,\s+/)[0].trim()||city.name;
  el("selectedCity").textContent=short;
  el("city").textContent=short;
  el("city").title=city.label||city.name;
  el("selectedLocation").title="Detect current location";
}
function selectPlace(p,remember=true){
  if(remember)useManualLocation();
  clearTimeout(searchTimer);searchController?.abort();
  lookupController?.abort();
  const previous=city;
  city=!remember?p:cities.find(c=>c.id===p.id||(!p.id.startsWith("pin-")&&Math.abs(c.lat-p.lat)<.001&&Math.abs(c.lon-p.lon)<.001))||p;
  if(remember&&!cities.includes(city))cities.push(city);
  if(remember){recent=[city,...recent.filter(c=>c.id!==city.id)].slice(0,6);save("recent",recent);}
  ++searchSeq;el("placeResults").replaceChildren();el("placeName").value="";el("placeStatus").textContent="";
  // Clear the old observation on re-entry even when the forecast is cached.
  if(previous.id!==city.id){
    const cached=records.get(city.id);
    if(cached){
      cached.station=null;
      cached.stationRequest=null;
      cached.stationCheck=0;
    }
  }
  if(!remember&&globalView())showLocation();
  else refresh();
}
function nearbyPlace(lat,lon){
  let locality="",best=.12;
  function consider(name,y,x){
    const distance=Math.hypot(y-lat,(((x-lon+540)%360)-180)*Math.cos(lat*Math.PI/180));
    if(distance<best){locality=name;best=distance;}
  }
  for(const [,name,y,x] of window.indiaPlaces||[])consider(name,y,x);
  if(typeof worldCities!=="undefined")for(const [name,y,x] of worldCities)consider(name,y,x);
  return {locality,best};
}
function offlineLocation(lat,lon){
  const region=indiaRegionAt(lat,lon);
  const country=region?"India":worldVectors.geometries.find(shape=>d3.geoContains(shape,[lon,lat]))?.name;
  const {locality,best}=nearbyPlace(lat,lon);
  if(!country&&locality&&best<.055)return {name:"Near "+locality};
  if(!country){
    const sea=marineAreas.find(([,shape])=>(d3.geoArea(shape)>2*Math.PI?!d3.geoContains(shape,[lon,lat]):d3.geoContains(shape,[lon,lat])))?.[0]||"Open ocean";
    return {name:sea,sea};
  }
  const area=region?region.name+", India":country;
  return {name:locality?"Near "+locality+" · "+area:area};
}
function repairSavedPlaces(){
for(const [key,items] of [["pins",pins],["recent",recent]]){
  for(const point of items){
    if(!englishPlaceText(point.name)||!englishPlaceText(point.label||point.name)||(point.id?.startsWith("pin-")&&!point.resolvedName)){
      point.resolvedName=false;
      point.name=point.label=offlineLocation(point.lat,point.lon).name;
    }
  }
  save(key,items);
}
 }
function coordinates(lat,lon,device=false,accuracy=Infinity){
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180){el("placeStatus").textContent="Enter latitude between −90 and 90 and longitude between −180 and 180.";return;}
  lat=Number(lat.toFixed(4));lon=Number(lon.toFixed(4));
  const id="pin-"+lat+","+lon;
  const {name,sea}=device?{name:"Locating…"}:offlineLocation(lat,lon);
  const existing=cities.find(c=>c.id===id);
  if(!device&&existing&&!existing.resolvedName)Object.assign(existing,{name,label:name});
  selectPlace({id,name,lat,lon},!device);
  const point=city;
  if(!device&&(point.resolvedName||sea&&AtlasMap.ocean(lat,lon)))return;
  const controller=new AbortController();
  lookupController=controller;
  if(device)showNearbyPlace(point);
  resolveArea(point,controller,device,accuracy);
}
async function showNearbyPlace(point){
  // The search lists are small and independent of the map geometry bundle.
  try{await loadPart("search");}catch{/* Use whichever lists loaded. */}
  if(city!==point||point.resolvedName)return;
  const {locality}=nearbyPlace(point.lat,point.lon);
  point.name=locality||point.lat.toFixed(2)+"°, "+point.lon.toFixed(2)+"°";
  point.shortName=point.name;
  if(globalView())showLocation();
  else render();
}
async function resolveArea(point,controller,device,accuracy){
  const timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const params=new URLSearchParams({lat:device?point.lat.toFixed(3):point.lat,lon:device?point.lon.toFixed(3):point.lon,radius:device?0.5:2,limit:1,lang:"en"});
    const options={signal:controller.signal,cache:"no-store"};
    const url=device&&location.protocol==="https:"
      ? "/observations/location/"+params.get("lat")+"/"+params.get("lon")
      : "https://photon.komoot.io/reverse?"+params;
    const response=await fetch(url,options);
    if(!response.ok)return;
    const props=(await response.json()).features?.[0]?.properties;
    if(!props||controller.signal.aborted||city!==point)return;
    const place=["city","town","village","hamlet","locality","neighbourhood","suburb","quarter"].includes(props.osm_value)?props.name:null;
    const locality=[props.city,props.town,props.village,place].find(englishPlaceText);
    const area=[props.neighbourhood,props.suburb,props.locality,place].find(englishPlaceText);
    // A nearby building or residential development does not establish GPS containment.
    const sector=accuracy<=150&&[props.neighbourhood,props.suburb,props.locality,props.district,place]
      .map(value=>value?.match(/\bsector[\s-]+(\d+[a-z]?)\b/i)?.[1])
      .filter(Boolean).map(number=>"Sector "+number.toUpperCase())[0];
    const deviceCity=[props.city,props.town,props.village,
      ["city","town","village"].includes(props.osm_value)?place:null].find(englishPlaceText);
    const deviceArea=[sector,area,props.hamlet,props.quarter,props.district,props.county].find(englishPlaceText);
    const parts=device?[sector||(!deviceCity&&deviceArea),deviceCity,props.state,props.country]:
      [area,props.district,locality,props.county&&!locality?props.county:null,props.state,props.country];
    const detail=parts.slice(0,-1).filter(englishPlaceText);
    if(!detail.length)return;
    const region=typeof indiaRegionAt==="function"?indiaRegionAt(point.lat,point.lon):null;
    if(region&&englishPlaceText(props.country)&&props.country!=="India")return;
    const country=region?"India":englishPlaceText(props.country)?props.country:device?null:worldVectors.geometries.find(shape=>d3.geoContains(shape,[point.lon,point.lat]))?.name;
    const name=[...new Set([...detail,country].filter(Boolean))].join(", ");
    if(!name)return;
    const shortName=device?(deviceCity||deviceArea):(locality||detail[0]);
    if(!shortName)return;
    point.name=name;point.label=name;point.shortName=shortName;point.resolvedName=true;
    if(!device)for(const [key,items] of [["recent",recent],["pins",pins]]){
      const match=items.find(p=>p.id===point.id);
      if(match){Object.assign(match,{name,label:name,shortName,resolvedName:true});save(key,items);}
    }
    render();
  }catch{/* The local name or exact coordinates remain available offline. */}
  finally{clearTimeout(timeout);if(lookupController===controller)lookupController=null;}
}
let deferredForecast=false;
let paintMap,scienceLab;
function mountMap(){return AtlasMap.mount(coordinates,(stamp,playback)=>{
  time=stamp;
  if(!playback){render();return;}
  // Only the map and the selected point are visible during playback.
  deferredForecast=true;
  const r=records.get(city.id)||{},h=r.hourly;
  renderMapPoint(r,h,read(h,"temp"));
  updateMap();
},()=>detectLocation(true));}
function updateMap(force=false){
  if(!paintMap||mapPanel.hidden)return;
  const record=records.get(city.id);
  const series=layer==="sst"?record?.sea:record?.hourly;
  return paintMap(city,layer,time,read(series,layer),force);
}
async function loadMarine(){
  const seq=++marineSeq;
  if(layer!=="sst"||!AtlasMap.ocean(city.lat,city.lon))return;
  const r=records.get(city.id);
  try{const [h]=await AtlasMap.sample([city],"sea_surface_temperature",istNow().slice(0,10),true,7);
    if(seq===marineSeq){r.sea=h;r.seaError=false;render();}
  }catch{if(seq===marineSeq){r.seaError=true;render();}}
}

let previousCurrentHour=istNow();
let refreshReset;
function showRefreshState(r){
  const button=el("retry");
  const busy=r.pending.size>0;
  button.disabled=busy;
  button.setAttribute("aria-busy",String(busy));
  button.textContent=busy?"Refreshing...":"Refresh forecast";
  if(busy)return;
  const failed=Object.keys(r.errors).map(k=>({daily:"daily forecast",hourly:"hourly forecast",aqi:"air quality"})[k]);
  const status=el("refreshStatus");
  status.textContent=failed.length?"Could not refresh "+failed.join(", ")+". Previous readings kept where available.":"Forecast refreshed";
  if(!failed.length)refreshReset=setTimeout(()=>{status.textContent="";},4000);
}
function refresh(force=false){
  if(records.get(city.id)?.request===generation&&records.get(city.id)?.pending?.size){render();return;}
  clearTimeout(refreshReset);
  el("refreshStatus").textContent="";
  el("retry").disabled=false;
  el("retry").removeAttribute("aria-busy");
  el("retry").textContent="Refresh forecast";
  if(time===previousCurrentHour)time=istNow();
  previousCurrentHour=istNow();
  const p=city,seq=++generation,today=istNow().slice(0,10);
  if(time.slice(0,10)<today)time=istNow();
  const r=records.get(p.id)||{};
  records.delete(p.id);records.set(p.id,r);
  if(records.size>24)records.delete(records.keys().next().value);
  if(!force&&r.complete&&Date.now()-r.complete<300000&&r.day===today){
    if(!r.stationCheck||Date.now()-r.stationCheck>=300000)updateStation(p,r);
    r.cached=true;render();loadMarine();return;
  }
  r.day=today;r.started=Date.now();r.complete=0;r.cached=false;
  r.request=seq;
  r.pending=new Set(["daily","hourly","aqi"]);r.errors={};r.seaError=false;
  if(force)showRefreshState(r);
  function settle(key,task){
    task.then(v=>{if(seq===generation){if(key==="hourly"&&v!==r.hourly)r.hourlyUpdated=new Date();r[key]=v;}})
      .catch(()=>{if(seq===generation)r.errors[key]=true;})
      .finally(()=>{if(seq===generation){r.pending.delete(key);
        if(!r.pending.size&&!Object.keys(r.errors).length&&r.daily?.source==="Live")r.complete=Date.now();
        if(force)showRefreshState(r);scheduleRender();}});
  }
  render();
  AtlasData.snapshot(p).then(v=>{if(seq===generation&&!r.daily&&v?.days.some(d=>d.date>=today)){r.daily=v;scheduleRender();}}).catch(()=>{});
  settle("daily",AtlasData.load(p).then(result=>{
    if(force&&result.source!=="Live")throw Error("Only a saved forecast is available");
    return result;
  }));
  settle("hourly",AtlasMap.sample([p],variables,today,false,7,null,force).then(([hourly])=>{
    if(!hourly?.time?.length||!hourly.temperature_2m?.some(Number.isFinite))throw Error("Missing hourly readings");
    return hourly;
  }));
  settle("aqi",AtlasData.airQuality(p));
  updateStation(p,r);
  loadMarine();
}
function waiting(target,on){target.classList.toggle("skeleton",Boolean(on));}
function renderMapPoint(r,h,temp,cond=conditionAt(h,time)){
  const card=el("pointWeather");card.hidden=!city.id.startsWith("pin-");
  if(!card.hidden){
    card.querySelector("strong").textContent=city.name;
    const line=card.querySelector("span");
    line.textContent=Number.isFinite(temp)?cond.label+" · "+format(temp,"°C")+" · "+atlasLocalStamp(time)+" IST":r.pending?.has("hourly")?"Loading weather…":"Hourly forecast unavailable";
    if(Number.isFinite(temp))line.prepend(Sky.icon(cond));
  }
}
let renderFrame=0;
function scheduleRender(){
  if(!renderFrame)renderFrame=requestAnimationFrame(()=>{renderFrame=0;render();});
}
function render(){
  cancelAnimationFrame(renderFrame);renderFrame=0;
  deferredForecast=false;
  const r=records.get(city.id)||{},h=r.hourly,dates=dateOptions(),day=time.slice(0,10);
  const d=r.daily?.days.find(v=>v.date===day),temp=read(h,"temp");
  showLocation();
  if(!mapPanel.hidden||!hourColumn.hidden){
    if(el("day").options[0]?.value!==dates[0])el("day").replaceChildren(...dates.map(v=>new Option(labelDate(v),v)));el("day").value=day;
    const station=stationAt(time);
    const latest=station&&r.stationUpdated&&(!r.hourlyUpdated||r.stationUpdated>r.hourlyUpdated)?r.stationUpdated:r.hourlyUpdated;
    const refreshed=latest && atlasInstantStamp(latest).replace(
      / (AM|PM)$/,":"+String(latest.getUTCSeconds()).padStart(2,"0")+" $1");
    const refreshLabel=refreshed
      ? "Updated "+(refreshed.startsWith(istNow().slice(0,10))?refreshed.slice(11):refreshed)+" IST"
      : r.pending?.has("hourly")?"Refreshing…":"Refresh unavailable";
    el("date").textContent=refreshLabel;
    el("date").title=refreshed?"Last successful hourly refresh: "+refreshed+" IST":refreshLabel;
    el("mainValue").textContent=Number.isFinite(temp)?Math.round(temp):r.pending?.has("hourly")?"":"N/A";
    waiting(el("mainValue"),!Number.isFinite(temp)&&r.pending?.has("hourly"));
    el("mainUnit").textContent="°C";
    el("mainUnit").hidden=!Number.isFinite(temp);
    const cond=conditionAt(h,time);
    const observed=station?atlasClock(new Date(station.at+19800000).toISOString())+" IST":"";
    const fog=station?.sky?.label==="Fog";
    const note=station?(fog?Sky.fogLabel(station.metres)+" · ":"")+station.name+
      " ("+station.km+" km away) · "+observed+" · METAR "+station.id+
      (station.readings.temp==null?" · Model temperature":"")+(!station.sky?" · Model sky":""):"";
    if(station)el("date").title=note;
    renderMapPoint(r,h,temp,cond);
    el("mainLabel").textContent=(cond.type||Number.isFinite(temp))?cond.label:"Hourly air temperature";
    el("mainLabel").title=cond.type==="smog"?"Estimated from station "+station.sky.label.toLowerCase()+" and elevated CAMS PM2.5 or ozone":"";
    el("weatherIcon").replaceChildren(Sky.icon(cond));
    const feels=read(h,"apparent_temperature");
    el("feels").textContent=Number.isFinite(feels)?"Feels like "+Math.round(feels)+"°C":"";
    if(!hourColumn.hidden){
      const stats=[["Humidity","humidity","%"],["Wind speed","wind","km/h"],["Pressure","msl","hPa"],["UV index","uv_index",""],["Visibility","visibility","m"]];
      el("conditions").replaceChildren(...stats.map(([label,key,unit])=>{
        const tile=document.createElement("div"),caption=document.createElement("span"),value=document.createElement("strong");
        tile.className="card stat stat-"+key;
        caption.textContent=label;
        const v=read(h,key);
        value.textContent=Number.isFinite(v)?format(v,unit):r.pending?.has("hourly")?"":"Unavailable";
        if(key==="visibility"&&Number.isFinite(v)){
          value.textContent=station?.prefix==="<"?"<50 m":v>=1000?(station?.prefix||"")+format(v/1000,"km"):v>=0?format(v,"m"):"Unavailable";
        }
        if(value.textContent==="Unavailable")value.classList.add("unavailable");
        waiting(value,!Number.isFinite(v)&&r.pending?.has("hourly"));tile.append(caption,value);
        if(station)tile.title=station.readings[key]==null?"Open-Meteo model":station.name;
        return tile;
      }));
    }
    const [name,unit]=AtlasMap.layers[layer], sv=read(layer==="sst"?r.sea:h,layer);
    el("layerReading").textContent=layer==="temp"||layer==="fire"?"":layer==="sst"&&!AtlasMap.ocean(city.lat,city.lon)?"SST is available over the ocean." : (station?.readings[layer]!=null?"METAR "+station.id: "Open-Meteo point forecast")+" · "+(layer==="msl"&&station?.readings.msl!=null?"QNH":name)+" · "+(layer==="sst"&&!r.sea&&!r.seaError?"Loading…":format(sv,layer==="rain"?"mm":unit));
    const aq=r.aqi?.value;
    const category=aq<=50?"Good":aq<=100?"Moderate":aq<=150?"Unhealthy for sensitive groups":aq<=200?"Unhealthy":aq<=300?"Very unhealthy":"Hazardous";
    el("aqNumber").textContent=Number.isFinite(aq)?aq:"—";
    el("aqCategory").textContent=Number.isFinite(aq)?category:r.pending?.has("aqi")?"Loading…":"Unavailable";
    waiting(el("aqCategory"),!Number.isFinite(aq)&&r.pending?.has("aqi"));
    el("aqiTime").textContent=r.aqi?"CAMS · "+atlasLocalStamp(r.aqi.time)+" IST"+(r.errors?.aqi?" · refresh failed":""):"";
    const summary=overviewDay(d,h,day);
    Overview.details(city,h,time,summary,r.aqi,read,atlasClock,station);
    el("metrics").title=summary?.fallback?"Missing daily blend values supplied by Open-Meteo point forecast":"";
    const alerts=[],prob=read(h,"precipitation_probability"),wind=read(h,"wind");
    const risks=Sky.risks(summary,temp);
    const banner=el("waveAlerts");
    const message=risks.length?risks.map(risk=>risk.text).join(" · ")+"\n"+labelDate(day)+" · Forecast estimate only":"";
    if(banner.textContent!==message){
      banner.dataset.kind=risks[0]?.kind||"";
      banner.textContent=message;
    }
    if(prob>=75)alerts.push(prob+"% precipitation chance at "+atlasClock(time));
    if(wind>=40)alerts.push("Strong winds · "+format(wind,"km/h")+" at "+atlasClock(time));
    el("alerts").textContent=alerts.join("  •  ");
    el("source").textContent=r.errors?.hourly?(r.hourly?"Saved hourly data · Refresh unavailable":"Hourly refresh unavailable"):r.cached?"Cached hourly data · Open-Meteo":r.hourlyUpdated?"Hourly data · Open-Meteo":"Open-Meteo forecast";
    if(station&&!r.errors?.hourly)el("source").textContent="Now · "+station.name+"   /   Forecast · Open-Meteo";
    else if(time===istNow()&&r.hourly&&!r.errors?.hourly)el("source").textContent="Model estimate · Open-Meteo";
    const forecastLabel="Forecast for "+labelDate(day);
    const refreshedToday=refreshed && refreshed.startsWith(istNow().slice(0,10));
    const showRefresh=refreshedToday && day===istNow().slice(0,10);
    el("updated").textContent=forecastLabel+(showRefresh?" "+refreshed.slice(11)+" IST":"");
    el("updated").title="Forecast hour: "+atlasClock(time)+" IST";
  }
  if(!mapPanel.hidden)updateMap();
  if(!el("comparison").hidden)renderComparison(d,r);
  if(!hourColumn.hidden)renderTimeline(dates,r);
  EarthDesk.update(city,time,r);
  if(typeof Publication!=="undefined")Publication.update(city,time,r.daily);
  if(scienceLab&&!el("research").hidden){scienceLab.update(city,time,r);LabOverview.update(city,r,istNow());}
}
function dailyBlend(day){
  if(!day)return null;
  return {...day,temp:"blendTemp" in day?day.blendTemp:day.temp};
}
// Keep point forecast fallbacks out of model comparison and calibration.
function overviewDay(day,h,date){
  const blend=dailyBlend(day),valid=Number.isFinite;
  if(!h||[blend?.temp,blend?.low,blend?.rain].every(valid))return blend;
  const index=h.daily?.time?.indexOf(date)??-1;
  let high=h.daily?.temperature_2m_max?.[index],low=h.daily?.temperature_2m_min?.[index];
  let rain=h.daily?.precipitation_sum?.[index];
  // Older responses may only have hourly values. Require a complete IST day.
  if(![high,low,rain].every(valid)){
    const start=h.time.indexOf(date+"T00:00");
    if(start>=0&&Array.from({length:24},(_,i)=>i).every(i=>h.time[start+i]===date+"T"+String(i).padStart(2,"0")+":00")){
      const temps=h.temperature_2m?.slice(start,start+24),amounts=h.precipitation?.slice(start,start+24);
      if(temps?.length===24&&temps.every(valid)){
        if(!valid(high))high=Math.max(...temps);
        if(!valid(low))low=Math.min(...temps);
      }
      if(!valid(rain)&&amounts?.length===24&&amounts.every(n=>valid(n)&&n>=0))rain=amounts.reduce((sum,n)=>sum+n,0);
    }
  }
  const result={...blend};
  for(const [key,value] of Object.entries({temp:high,low,rain})){
    if(!valid(result[key])&&valid(value)){result[key]=value;result.fallback=true;}
  }
  return result.fallback?result:blend;
}
// Grid spacing for the Open-Meteo products requested in data.js.
const modelInfo={
  GFS:["GFS","NOAA · United States","~13 km","#3069ec"],
  ECMWF:["ECMWF IFS","ECMWF · Europe","~25 km","#ec9134"],
  ICON:["ICON","DWD · Germany","~11 km","#12b6a3"]
};
function renderComparison(d,r){
  const rows=el("rows");
  for(const id of ["rows","quality","modelList","spreads","shares"])el(id).replaceChildren();
  const source=r.errors?.daily?"Saved · refresh unavailable":r.cached?"Cached":r.daily?.source||"Forecast";
  el("comparisonStatus").textContent=city.name+" · "+labelDate(time.slice(0,10))+" · "+(d?(r.daily.provider||"Open-Meteo")+" · "+source:r.pending?.has("daily")?"Loading model runs…":"Model forecast unavailable for this date");
  el("intelBody").hidden=!d;
  if(!d)return;
  const models=Object.entries(d.models||{}).filter(([name,v])=>modelInfo[name]&&Object.values(v).some(Number.isFinite));
  const add=(parent,tag,text,cls)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    node.textContent=text;
    parent.append(node);
    return node;
  };
  const evaluation=r.daily.evaluation||{};
  const trained=Object.values(evaluation).filter(ev=>ev?.weights);
  const days=trained.map(ev=>ev.trainN).filter(Number.isFinite);
  el("modelCount").textContent=models.length;
  el("intelMethod").textContent=!models.length?"Guidance only":models.length===1?"Single model":trained.length?"Adaptive blend":"Equal blend";
  el("trainingDays").textContent=days.length?(Math.min(...days)===Math.max(...days)?days[0]:Math.min(...days)+"–"+Math.max(...days))+" days":trained.length?"Unavailable":"Not fitted";
  el("shareTitle").textContent=(trained.length?"Adaptive model":"Model")+" contribution";
  for(const [name,[title,agency,resolution]] of Object.entries(modelInfo)){
    const item=add(el("modelList"),"div","","intel-model");
    const icon=document.createElementNS("http://www.w3.org/2000/svg","svg");
    icon.setAttribute("viewBox","0 0 24 24");
    icon.setAttribute("aria-hidden","true");
    const globe=el("modelGlobe").cloneNode(true);
    globe.removeAttribute("id");icon.append(globe);item.append(icon);
    const text=add(item,"div","");
    add(text,"b",title);
    add(text,"small",agency);
    add(item,"span",d.models[name]?resolution:"Unavailable");
  }
  const row=(name,values,cls="")=>{
    const tr=rows.insertRow();tr.className=cls;tr.insertCell().textContent=name;
    for(const [key,u] of Object.entries(units)){
      const td=tr.insertCell(),v=values[key];
      td.textContent=Number.isFinite(v)?Number(v.toFixed(1))+(u==="°C"?"°": " "+u):"—";
      td.title=metricNames[key]+" · "+format(v,u);
    }
  };
  models.forEach(([name,v])=>row(name,v));
  if(d.models.IMD)row("IMD guidance",d.models.IMD);
  if(models.length)row("Somyra",dailyBlend(d),"blend");
  for(const [key,label] of Object.entries(metricNames)){
    const active=models.filter(([,v])=>Number.isFinite(v[key]));
    const values=active.map(([,v])=>v[key]);
    const spread=values.length>1?format(Math.max(...values)-Math.min(...values),units[key]):null;
    if(key==="temp")el("tempSpread").textContent=spread||"Unavailable";
    const line=add(el("spreads"),"div",label);
    add(line,"strong",spread?spread+" spread":"Unavailable");
    const group=add(el("shares"),"div",label,"share-group");
    if(!active.length){add(group,"small","No model values");continue;}
    const bar=add(group,"div","","share-bar");
    const labels=add(group,"div","","share-labels");
    const weights=active.map(([name])=>evaluation[key]?.weights?.[name]??1);
    const sum=weights.reduce((a,b)=>a+b,0);
    active.forEach(([name],i)=>{
      const pct=100*(sum?weights[i]/sum:1/active.length);
      const segment=add(bar,"span","");
      segment.style.width=pct+"%";
      segment.style.background=modelInfo[name][3];
      const tag=add(labels,"span",name+" "+Number(pct.toFixed(1))+"%");
      tag.style.setProperty("--model",modelInfo[name][3]);
    });
  }
  const details=document.createElement("details"),summary=document.createElement("summary");
  summary.textContent="How the blend is weighted";details.append(summary);
  details.open=weightsOpen;details.ontoggle=()=>{if(details.isConnected)weightsOpen=details.open;};
  for(const [k,label] of Object.entries(metricNames)){
    const ev=r.daily.evaluation?.[k],p=document.createElement("p");
    p.textContent=label+" · "+(ev?.weights?Object.entries(ev.weights).map(([m,w])=>m+" "+Math.round(100*w)+"%").join(" / "):"Equal weights across available models");
    if(Number.isFinite(ev?.mae))p.textContent+=" · Test MAE "+format(ev.mae,units[k])+" across "+ev.n+" days (equal weights "+format(ev.baselineMae,units[k])+")";
    details.append(p);
  }
  const note=document.createElement("p");note.textContent="Weights are fitted per metric against ERA5 reanalysis using previous-day forecasts.";details.append(note);el("quality").append(details);
}
let weightsOpen=false;
function currentSkyKey(h,t){
  const {night,type}=conditionAt(h,t);
  return type+":"+night;
}
let timelineInputs=[],hourInputs=[],selectedHour,displayedSky;
function renderTimeline(dates,r){
  const h=r.hourly,day=time.slice(0,10),now=istNow(),today=now.slice(0,10);
  const inputs=[city.id,day,today,h,r.daily,r.pending?.has("daily")];
  if(!inputs.every((v,i)=>v===timelineInputs[i])){
  timelineInputs=inputs;
  el("outlook").replaceChildren(...dates.map(v=>{
    const d=overviewDay(r.daily?.days.find(item=>item.date===v),h,v),code=h?.daily?.weather_code?.[h.daily.time.indexOf(v)];
    const b=button(labelDate(v),()=>changeDay(v)),condition=document.createElement("span"),temps=document.createElement("strong"),rain=document.createElement("small");
    const sky=Sky.condition(code);
    condition.append(Sky.icon(sky),sky.label);temps.textContent=d?format(d.temp,"°C")+" / "+format(d.low,"°C"):r.pending?.has("daily")?"":"Daily data unavailable";
    waiting(temps,!d&&r.pending?.has("daily"));const chance=h?.daily?.precipitation_probability_max?.[h.daily.time.indexOf(v)];
    rain.textContent=d?format(d.rain,"mm")+(Number.isFinite(chance)?" ("+chance+"%)":" precip."):"";
    if(d?.fallback)b.title="Missing daily blend values supplied by Open-Meteo point forecast";
    b.append(condition,temps,rain);b.setAttribute("aria-pressed",v===day);return b;
  }));
  }
  displayedSky=currentSkyKey(h,now);
  const strip=el("hours"),next=[city.id,day,now,h,r.pending?.has("hourly"),displayedSky,r.station];
  if(next.every((v,i)=>v===hourInputs[i])){
    if(selectedHour!==time){
      for(const b of strip.children)b.setAttribute("aria-pressed",b.dataset.time===time);
      selectedHour=time;
    }
    return;
  }
  selectedHour=time;hourInputs=next;
  el("hourTitle").textContent=day===today?"Next 48 hours · IST":labelDate(day)+" · hourly forecast (IST)";
  const times=(h?.time||[]).filter(t=>day===today?t>=now:t.startsWith(day)).slice(0,day===today?48:24);
  strip.replaceChildren(...times.map(t=>{
    const b=button(t===now?"Now":atlasClock(t),()=>{time=t;render();});
    b.dataset.time=t;
    b.title=labelDate(t.slice(0,10))+" · "+atlasClock(t)+" IST";
    const v=document.createElement("strong"),probability=document.createElement("small");
    const deg=read(h,"temp",t),chance=read(h,"precipitation_probability",t);
    v.textContent=Number.isFinite(deg)?Math.round(deg)+"°":"N/A";
    probability.textContent=Number.isFinite(chance)?chance+"%":"N/A";
    probability.title="Precipitation probability";
    b.append(Sky.icon(conditionAt(h,t)),v,probability);b.setAttribute("aria-pressed",t===time);return b;
  }));
  Overview.trend(strip,times,h,read,atlasClock,istNow());
  if(!times.length)strip.textContent=r.pending?.has("hourly")?"Loading hourly forecast…":"Hourly forecast unavailable.";
}
el("day").onchange=e=>changeDay(e.target.value);
el("selectedLocation").onclick=()=>detectLocation(true);
el("retry").onclick=()=>refresh(true);
el("coverage").onclick=()=>updateMap(true);
document.querySelectorAll("[data-key]").forEach(b=>b.onclick=()=>{
  layer=b.dataset.key;document.querySelectorAll("[data-key]").forEach(n=>n.setAttribute("aria-pressed",n===b));
  render();loadMarine();
});
const aliases={bangalore:"bengaluru",bombay:"mumbai",madras:"chennai",calcutta:"kolkata"};
function suggestions(places){
  el("placeResults").replaceChildren(...places.slice(0,8).map(p=>button(p.label||p.name,()=>selectPlace(p))));
}
let searchIndex;
const matches=new Map();
function localSearch(q){
  q=Object.hasOwn(aliases,q)?aliases[q]:q;
  if(!q)return [...pins,...recent.filter(p=>!pins.some(pin=>pin.id===p.id))];
  if(matches.has(q))return matches.get(q);
  searchIndex??=[...window.indiaPlaces,...worldCities.map(([name,lat,lon])=>["world-"+name+"-"+lon,name,lat,lon])]
    .map(([id,name,lat,lon])=>({id:"geo-"+id,name,lat,lon,lower:name.toLowerCase()}));
  const result=[];
  for(const {id,name,lat,lon,lower:n} of searchIndex){
    let score=n===q?0:n.startsWith(q)?1:n.includes(q)?2:3;
    if(score===3){
      let i=0;for(const c of n)if(c===q[i])i++;
      if(i!==q.length)continue;
    }
    result.push({id,name,lat,lon,score});
  }
  result.sort((a,b)=>a.score-b.score||a.name.length-b.name.length);
  matches.set(q,result.slice(0,8));
  if(matches.size>40)matches.delete(matches.keys().next().value);
  return matches.get(q);
}
function dismissSearch(){
  ++searchSeq;clearTimeout(searchTimer);searchController?.abort();el("placeResults").replaceChildren();
}
el("placeName").onfocus=()=>{if(!el("placeName").value)suggestions(localSearch(""));};
el("placeName").oninput=e=>{
  useManualLocation();
  dismissSearch();el("placeStatus").textContent="";
  const seq=searchSeq,q=e.target.value.trim().toLowerCase();
  searchTimer=setTimeout(async()=>{
    try{if(q)await loadPart("search");if(seq===searchSeq)suggestions(localSearch(q));}
    catch{if(seq===searchSeq)el("placeStatus").textContent="Local search unavailable.";}
  },120);
};
el("placeForm").onsubmit=async e=>{
  useManualLocation();
  e.preventDefault();dismissSearch();const seq=searchSeq,q=el("placeName").value.trim();
  const coords=q.match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
  try{await Promise.all(coords?[loadPart("search"),loadPart("geo")]:[loadPart("search")]);}
  catch{if(seq===searchSeq)el("placeStatus").textContent="Location data unavailable.";return;}
  if(seq!==searchSeq)return;
  if(coords){coordinates(+coords[1],+coords[2]);return;}
  searchController=new AbortController();
  const local=localSearch(q.toLowerCase());suggestions(local);
  try{const found=await AtlasData.searchCities(q,searchController.signal);if(seq!==searchSeq)return;
    const unique=new Map();
    for(const p of [...found,...local])if(!unique.has(p.id))unique.set(p.id,p);
    suggestions([...unique.values()]);
    el("placeStatus").textContent=found.length||local.length?"Select a place":"No matches.";
  }catch{if(seq===searchSeq)el("placeStatus").textContent=local.length?"Showing local matches":"Place search unavailable.";}
};
const mapPanel=document.querySelector(".mapcard"),hourColumn=document.querySelector(".hour-column");
// Classic external scripts with async=false execute in insertion order while
// downloading in parallel. An empty manifest means the standalone build.
const modules=new Map();
function loadPart(group){
  if(group==="cyclones"){
    const styles=el("stormStyles");
    if(styles){
      document.head.append(styles.content);
      styles.remove();
    }
  }
  return Promise.all([...document.querySelectorAll('script[data-part="'+group+'"]')].map(item=>{
    const url=item.dataset.src;
    if(!modules.has(url)){
      const script=document.createElement("script");
      script.async=group==="grid"||group==="imagery";script.src=url;
      modules.set(url,new Promise((resolve,reject)=>{
        script.onload=resolve;
        script.onerror=()=>{modules.delete(url);script.remove();reject(Error("Section unavailable. Select the tab to retry."));};
        document.head.append(script);
      }));
    }
    return modules.get(url);
  }));
}
let cycloneStarted=false,navigation=0;
const mapGroups=["grid","search","geo","shared","map"];
const stormGroups=["imagery","search","geo","shared","cyclones"];
const hinted=new Set(),preparing=new Map();
function hintAsset(url,as){
  if(hinted.has(url)||location.protocol==="file:")return;
  hinted.add(url);
  const link=document.createElement("link");
  link.rel="prefetch";link.as=as;link.href=url;link.fetchPriority="low";
  document.head.append(link);
}
function prepareRoute(route){
  if(Date.now()-(preparing.get(route)||0)<10000)return;
  preparing.set(route,Date.now());
  if(route==="world-map"&&!paintMap){
    hintAsset("world-land.png","image");
    loadPart("grid").then(()=>NativeGrid.load("temp",time,"surface","gfs25",true,1)).catch(()=>{});
  }else if(route==="cyclones"&&!cycloneStarted){
    hintAsset("earth-blue-marble.jpg","image");
    hintAsset("storm-geography.json?v=mesh4","fetch");
    loadPart("imagery").then(()=>StormWeather.prepare()).catch(()=>{});
  }
}
const canWarm=()=>!document.hidden&&!navigator.connection?.saveData&&!/2g/.test(navigator.connection?.effectiveType||"");
for(const link of document.querySelectorAll('.atlas-nav a[href="#world-map"],.atlas-nav a[href="#cyclones"]')){
  const warm=()=>{if(canWarm())prepareRoute(link.hash.slice(1));};
  for(const event of ["pointerenter","focus","pointerdown"])link.addEventListener(event,warm,{once:true});
}
// Download shared geography at low priority without executing inactive views.
window.addEventListener("load",()=>{
  if(!canWarm()||document.body.dataset.page!=="workspace"||/3g/.test(navigator.connection?.effectiveType||""))return;
  for(const group of new Set([...mapGroups,...stormGroups])){
    for(const script of document.querySelectorAll('script[data-part="'+group+'"]')){
      if(!modules.has(script.dataset.src))hintAsset(script.dataset.src,"script");
    }
  }
},{once:true});
async function navigate(){
  const ticket=++navigation;
  const links=[...document.querySelectorAll(".atlas-nav a")];
  const section=document.getElementById(location.hash.slice(1))?.closest("main > section, .mapcard");
  const route=section===mapPanel?"world-map":links.find(a=>a.hash===location.hash||section?.id===a.hash.slice(1))?.hash.slice(1)||"workspace";
  const overview=route==="workspace",world=route==="world-map";
  for(const link of links){
    if(link.hash==="#"+route){if(!link.hasAttribute("aria-current"))link.setAttribute("aria-current","page");}
    else link.removeAttribute("aria-current");
  }
  document.body.dataset.page=route;
  document.querySelector(".grid").hidden=!overview&&!world;
  mapPanel.hidden=!world;hourColumn.hidden=!overview;el("daily").hidden=!overview;
  for(const page of ["comparison","research","observatory","cyclones"])el(page).hidden=route!==page;
  window.scrollTo(0,0);
  if(!world)paintMap?.pause();
  document.dispatchEvent(new Event("atlas-route"));
  const forecastNeeded=overview||world||route==="research"||route==="comparison";
  const current=records.get(city.id);
  if(!forecastNeeded&&locationWatch!==null)stopLocation();
  detectLocation();
  if(!generation&&locationPending){
    el("selectedCity").textContent=el("city").textContent="Locating…";
    // An unanswered permission prompt can stay open indefinitely.
    clearTimeout(defaultForecastTimer);
    if(forecastNeeded)defaultForecastTimer=setTimeout(startDefaultForecast,8000);
  }else if(forecastNeeded&&(!current?.stationCheck||Date.now()-current.started>=900000))refresh();
  else if(deferredForecast||overview||route==="comparison"||world)render();
  else if(!forecastNeeded)showLocation();
  prepareRoute(route);
  const parts=world?mapGroups:route==="cyclones"?stormGroups:
    route==="observatory"?["geo","shared"]:route==="research"?["geo","research"]:[];
  try{
    if(parts.length)await Promise.all(parts.map(loadPart));
  }catch(error){
    if(ticket===navigation)el("placeStatus").textContent=error.message;
    return;
  }
  if(ticket!==navigation)return;
  if(route==="cyclones"&&!cycloneStarted){renderCyclone(el("cyclone"));cycloneStarted=true;}
  if(route==="research"){
    WorldAtlas.loadLand();
    scienceLab??=AtlasScience.mount(el("scienceHost"));
    const record=records.get(city.id)||{};
    scienceLab.update(city,time,record);
    LabOverview.update(city,record,istNow());
  }
  if(route==="observatory"||route==="research")EarthDesk.earthquakes();
  if(world){paintMap??=mountMap();updateMap();}
  requestAnimationFrame(()=>window.dispatchEvent(new Event("resize")));
}
window.addEventListener("hashchange",navigate);
document.querySelectorAll(".atlas-nav a,.atlas-brand").forEach(link=>link.onclick=e=>{
  if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
  e.preventDefault();history.pushState(null,"",link.hash);navigate();
});
el("themeToggle").onclick=()=>{
  const choice=el("themeChoice");choice.value=choice.value==="dark"?"light":"dark";choice.onchange();
};
document.addEventListener("pointerdown",e=>{if(!el("placeForm").contains(e.target))dismissSearch();});
el("placeName").onkeydown=e=>{if(e.key==="Escape")dismissSearch();};
window.addEventListener("load",()=>{if(location.hash)window.scrollTo(0,0);},{once:true});
el("footerYear").textContent=new Date().getFullYear();
function updateFooterConnection(){
  const status=el("footerConnection");
  status.classList.toggle("offline",!navigator.onLine);
  status.textContent=navigator.onLine?"System operational":"Browser offline";
}
window.addEventListener("online",updateFooterConnection);
window.addEventListener("offline",updateFooterConnection);
updateFooterConnection();
const footerButtons=document.querySelectorAll(".footer-links button");
for(const button of footerButtons){
  button.setAttribute("aria-expanded","false");
  button.onclick=()=>{
    for(const item of footerButtons){
      const panel=el(item.getAttribute("aria-controls"));
      panel.hidden=item!==button||!panel.hidden;
      item.setAttribute("aria-expanded",String(!panel.hidden));
      if(!panel.hidden)panel.scrollIntoView({block:"nearest"});
    }
  };
}
if([...pins,...recent].some(p=>!englishPlaceText(p.name)||!englishPlaceText(p.label||p.name)||(p.id?.startsWith("pin-")&&!p.resolvedName))){
  Promise.all([loadPart("geo"),loadPart("search")]).then(repairSavedPlaces).catch(()=>{});
}
navigate();
function refreshVisibleForecast(){
  if(document.hidden||["observatory","cyclones"].includes(document.body.dataset.page))return;
  if(!generation&&locationPending){
    clearTimeout(defaultForecastTimer);
    defaultForecastTimer=setTimeout(startDefaultForecast,8000);
    return;
  }
  const current=records.get(city.id);
  if(current?.station&&Date.now()-current.station.at>=3600000){
    current.station=null;
    scheduleRender();
  }
  if(current&&Date.now()-current.stationCheck>=300000&&Date.now()-current.started<900000)updateStation(city,current);
  if(time===previousCurrentHour&&previousCurrentHour!==istNow()){
    time=previousCurrentHour=istNow();
    render();
  }else if(!hourColumn.hidden&&currentSkyKey(current?.hourly,istNow())!==displayedSky){
    render();
  }
  if(current?.pending?.size||Date.now()-current?.started<900000)return;
  if(!mapPanel.hidden)updateMap(true);
  refresh();
}
let forecastTimer;
function scheduleForecast(){
  clearInterval(forecastTimer);
  if(document.hidden||["observatory","cyclones"].includes(document.body.dataset.page))return;
  forecastTimer=setInterval(refreshVisibleForecast,60000);
}
scheduleForecast();
document.addEventListener("atlas-route",scheduleForecast);
document.addEventListener("visibilitychange",()=>{scheduleForecast();refreshVisibleForecast();});
