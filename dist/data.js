// Static previews may serve index.html for missing API routes. Only public
// map products can fall back to the hosted relay, never GPS lookups.
async function mapRequest(url,options){
  const local=location.protocol==="file:"||["localhost","127.0.0.1","[::1]"].includes(location.hostname);
  if(!local)return fetch(url,options);
  const target=new URL(url,location.protocol==="file:"?"http://127.0.0.1:8767":location.href);
  if(!/^\/(grids\/|observations\/(?!location)|api\/(gdacs|episode)$)/.test(target.pathname))return fetch(url,options);
  const route=target.pathname+target.search;
  const origins=location.protocol==="file:"?[]:[location.origin];
  if(location.origin!=="http://127.0.0.1:8767")origins.push("http://127.0.0.1:8767");
  for(const origin of origins){
    try{
      const response=await fetch(origin+route,options);
      if(response.ok&&(!response.headers.get("content-type")?.includes("text/html")||route.startsWith("/observations/cyclone-report/")))return response;
    }catch(error){if(options?.signal?.aborted)throw error;}
  }
  return fetch("https://somyra-earth.vercel.app"+route,{...options,credentials:"omit"});
}
function englishPlaceText(value){
  return typeof value==="string" && /\p{Script=Latin}/u.test(value)
    && !/[°]/.test(value)
    && [...value].every(c=>! /\p{L}/u.test(c)||/\p{Script=Latin}/u.test(c));
}
// Open-Meteo timestamps already use Asia/Kolkata wall time.
function atlasClock(stamp) {
  const hour = Number(stamp.slice(11, 13));
  return (hour % 12 || 12) + stamp.slice(13, 16) + (hour < 12 ? " AM" : " PM");
}
function atlasLocalStamp(stamp) {
  return stamp.slice(0, 10) + " " + atlasClock(stamp);
}
function atlasInstantStamp(date) {
  return atlasLocalStamp(new Date(date.getTime() + 19800000).toISOString());
}
/* Daily point forecasts. The city-specific calibration is built by build_snapshot.py. */
(() => {
  "use strict";
  const cities = [
    ["delhi", "New Delhi", 28.58, 77.20, "42182"],
    ["mumbai", "Mumbai", 19.08, 72.88, "43003"],
    ["chennai", "Chennai", 13.08, 80.27, "43279"],
    ["kolkata", "Kolkata", 22.57, 88.36, "42809"],
    ["bengaluru", "Bengaluru", 12.97, 77.59, "43295"],
    ["hyderabad", "Hyderabad", 17.39, 78.49, "43128"],
    ["ahmedabad", "Ahmedabad", 23.02, 72.57, "42647"],
    ["guwahati", "Guwahati", 26.14, 91.74, "42410"]
  ].map(([id, name, lat, lon, station]) => ({id, name, lat, lon, station}));

  const modelIds = {GFS: "gfs_global", ECMWF: "ecmwf_ifs025", ICON: "icon_global"};
  const fields = {temp: "temperature_2m_max", low: "temperature_2m_min", rain: "precipitation_sum", wind: "wind_speed_10m_max"};
  const bounds = {temp: [-95, 65], low: [-95, 65], rain: [0, 2500], wind: [0, 500]};
  let saved;

  function cityFor(input) {
    const id = typeof input === "string" ? input : input?.id;
    // Live GPS fixes are transient and are never added to the saved city list.
    if (input && typeof input === "object") {
      const {lat, lon} = input;
      if (Number.isFinite(lat) && Math.abs(lat) <= 90 &&
          Number.isFinite(lon) && Math.abs(lon) <= 180 && id === "pin-" + lat + "," + lon) {
        return {id, lat, lon};
      }
    }
    const city = cities.find(item => item.id === id);
    if (!city) throw new Error("Unknown forecast location");
    return city;
  }

  const inflight=new Map();
  const searches=new Map();
  function request(url,params,timeout=9000,signal){
    const target=new URL(url,document.baseURI);
    if(params)target.search=new URLSearchParams(params);
    const key=target.href;
    if(!signal&&inflight.has(key))return inflight.get(key);
    const task=(async()=>{
      const deadline=AbortSignal.timeout(timeout);
      const combined=signal?AbortSignal.any([signal,deadline]):deadline;
      for(let attempt=0;attempt<2;attempt++){
        const response=await fetch(target,{signal:combined,cache:"no-store"});
        if(response.ok)return response.json();
        if(attempt||![502,503,504].includes(response.status)||response.headers.has("Retry-After"))
          throw Error("HTTP "+response.status);
        await new Promise(resolve=>setTimeout(resolve,450+Math.random()*350));
      }
    })();
    if(signal)return task;
    inflight.set(key,task);
    const clear=()=>inflight.delete(key);
    task.then(clear,clear);
    return task;
  }

  async function snapshot(input) {
    const city = cityFor(input);
    if (city.id.startsWith("pin-")) return;
    saved ??= request("snapshot.json").catch(error => {
      saved = null;
      throw error;
    });
    return (await saved)[city.id];
  }

  function checked(value, metric) {
    const [min, max] = bounds[metric];
    return Number.isFinite(value) && value >= min && value <= max ? value : null;
  }

  // Only back off on confirmed access denials. Network failures can be transient.
  let imdRetryAt=0;
  async function imdForecast(city, today) {
    if (!city.station||Date.now()<imdRetryAt) return null;
    const payload = await request("https://city.imd.gov.in/api/cityweather.php", {id: city.station}, 4500).catch(error=>{
      if(/^HTTP (401|403)$/.test(error.message))imdRetryAt=Date.now()+300000;
      throw error;
    });
    const rows = Array.isArray(payload) ? payload : [payload];
    const row = rows.find(item => String(item?.Station_Code) === city.station && item.Date === today);
    const raw = row?.Todays_Forecast_Max_Temp;
    if (raw == null || String(raw).trim() === "") return null;
    return checked(Number(raw), "temp");
  }

  async function modelForecast(city, id) {
    const {daily} = await request("https://api.open-meteo.com/v1/forecast", {
      latitude: city.lat, longitude: city.lon, models: id, forecast_days: 7,
      daily: Object.values(fields).join(","), timezone: "Asia/Kolkata"
    });
    if (!Array.isArray(daily?.time)) throw new Error("Missing forecast dates");
    return daily.time.map((date, index) => {
      const values = {};
      for (const [metric, field] of Object.entries(fields)) {
        values[metric] = checked(daily[field]?.[index], metric);
      }
      return {date, values};
    });
  }

  function blend(models, metric, weights) {
    let total = 0, mass = 0, sum = 0, count = 0;
    for (const [model, values] of Object.entries(models)) {
      const value = values[metric];
      if (value === null) continue;
      const weight = weights?.[model] ?? 1;
      total += value * weight;
      mass += weight;
      sum += value;
      count++;
    }
    if (!count) return null;
    return Math.round(10 * (mass ? total / mass : sum / count)) / 10;
  }

  const calibrationCache = new Map();
  async function calibrate(city,today) {
    const priorDate = days => new Date(Date.parse(today+"T00:00:00Z")-days*86400000).toISOString().slice(0,10);
    const key=city.id+"/"+today;
    if(calibrationCache.has(key)) return calibrationCache.get(key);
    const params={latitude:city.lat,longitude:city.lon,timezone:"Asia/Kolkata",start_date:priorDate(36),end_date:priorDate(9)};
    const hourly=["temperature_2m","precipitation","wind_speed_10m"];
    const [ref,past]=await Promise.all([
      request("https://archive-api.open-meteo.com/v1/archive",{...params,models:"era5",daily:Object.values(fields).join(",")},15000),
      request("https://previous-runs-api.open-meteo.com/v1/forecast",{...params,models:Object.values(modelIds).join(","),hourly:hourly.map(f=>f+"_previous_day1").join(",")},15000)
    ]);
    const groups=new Map();
    past.hourly.time.forEach((t,i)=>{
      const day=t.slice(0,10);
      if(!groups.has(day))groups.set(day,[]);
      groups.get(day).push(i);
    });
    const result={};
    for(const metric of Object.keys(fields)){
      const field={temp:hourly[0],low:hourly[0],rain:hourly[1],wind:hourly[2]}[metric];
      const rows=[];
      ref.daily.time.forEach((date,i)=>{
        const ids=groups.get(date),actual=ref.daily[fields[metric]]?.[i];
        if(ids?.length!==24 || !Number.isFinite(actual))return;
        const values=Object.values(modelIds).map(model=>{
          const series=past.hourly[field+"_previous_day1_"+model];
          const xs=ids.map(j=>series?.[j]);
          if(!xs.every(Number.isFinite))return null;
          if(metric==="rain")return xs.reduce((a,b)=>a+b,0);
          return metric==="low"?Math.min(...xs):Math.max(...xs);
        });
        if(values.every(Number.isFinite))rows.push({date,actual,values});
      });
      if(rows.length<14)continue;
      const trainN=Math.floor(rows.length*.75),train=rows.slice(0,trainN),test=rows.slice(trainN);
      const error=(row,w)=>row.values.reduce((v,x,i)=>v+x*w[i],0)-row.actual;
      const uniform=[1/3,1/3,1/3];
      let weights=uniform;
      const mse=w=>train.reduce((v,row)=>v+error(row,w)**2,0);
      let best=mse(weights);
      for(let a=0;a<=20;a++)for(let b=0;b<=20-a;b++){
        const w=[a/20,b/20,(20-a-b)/20],score=mse(w);
        if(score<best-1e-10){weights=w;best=score;}
      }
      const mae=w=>test.reduce((sum,r)=>sum+Math.abs(error(r,w)),0)/test.length;
      result[metric]={weights:Object.fromEntries(Object.keys(modelIds).map((k,i)=>[k,weights[i]])),
        trainN,n:test.length,testStart:test[0].date,testEnd:test.at(-1).date,mae:mae(weights),baselineMae:mae(uniform)};
    }
    if(Object.keys(result).length)calibrationCache.set(key,result);
    if(calibrationCache.size>32)calibrationCache.delete(calibrationCache.keys().next().value);
    return result;
  }

  async function load(input) {
    const city = cityFor(input);
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
    }).format(new Date());
    const [baseline, imd, runs, calibration] = await Promise.all([
      snapshot(city).catch(() => null), imdForecast(city, today).catch(() => null),
      Promise.allSettled(Object.values(modelIds).map(id => modelForecast(city, id))),
      calibrate(city,today).catch(()=>({}))
    ]);
    const evaluation = {...baseline?.evaluation,...calibration};
    const byDate = new Map();
    runs.forEach((run, index) => {
      if (run.status !== "fulfilled") return;
      const name = Object.keys(modelIds)[index];
      for (const {date, values} of run.value) {
        if (date < today || !Object.values(values).some(Number.isFinite)) continue;
        if (!byDate.has(date)) byDate.set(date, {});
        byDate.get(date)[name] = values;
      }
    });
    if (!byDate.size && imd === null) {
      if (baseline) return baseline;
      throw new Error("Forecast providers and saved forecast are unavailable.");
    }
    if (imd !== null && !byDate.has(today)) byDate.set(today, {});
    const days = [...byDate.keys()].sort().map(date => {
      const models = byDate.get(date);
      const day = {date, models};
      for (const metric of Object.keys(fields)) {
        day[metric] = blend(models, metric, evaluation[metric]?.weights);
      }
      if (date === today && imd !== null) {
        day.blendTemp = day.temp;
        day.temp = imd;
        models.IMD = {temp: imd, wind: null, rain: null};
      }
      return day;
    });
    return {
      days, evaluation, method: Object.values(evaluation).some(Boolean) ? "Calibrated blend" : "Equal-weight blend",
      updated: new Date().toISOString(), source: "Live",
      provider: imd === null ? "Open-Meteo" : "IMD + Open-Meteo",
      imd: imd === null ? null : "IMD supplies today's maximum temperature"
    };
  }

  async function searchCities(name,signal) {
    const key=name.trim().toLowerCase(),saved=searches.get(key);
    if(saved&&Date.now()-saved.at<3600000)return saved.values;
    const data = await request("https://geocoding-api.open-meteo.com/v1/search",
      {name, count:50, language:"en"},9000,signal);
    const named = (data.results || []).map(p => {
      if (!/^\d/.test(p.name)) return p;
      const alias = p.name.match(/\(([^()]+)\)$/);
      return alias ? {...p, name:alias[1]} : null;
    });
    const values=named.filter(p => p && englishPlaceText(p.name) &&
      Number.isFinite(p.latitude) && Number.isFinite(p.longitude)).map(p => ({
        id:"geo-"+p.id, name:p.name, lat:p.latitude, lon:p.longitude,
        label:[p.name,p.admin1,p.country].filter(englishPlaceText).join(", ")
      }));
    searches.set(key,{values,at:Date.now()});
    if(searches.size>32)searches.delete(searches.keys().next().value);
    return values;
  }
  async function airQuality(city) {
    const {current} = await request("https://air-quality-api.open-meteo.com/v1/air-quality", {
      latitude:city.lat, longitude:city.lon, current:"us_aqi,us_aqi_pm2_5,us_aqi_ozone,pm2_5,pm10,nitrogen_dioxide,ozone,carbon_monoxide", timezone:"Asia/Kolkata"
    });
    if (!Number.isFinite(current?.us_aqi) || current.us_aqi < 0 || !current.time)
      throw new Error("Missing AQI estimate");
    return {pollutants:current,value:Math.round(current.us_aqi),time:current.time};
  }
  // Prefer the nearest reporting station. Only the observed section of the
  // METAR counts, not a forecast group or runway visual range.
  function nearestStation(rows,city,now=Date.now()){
    const rad=Math.PI/180;
    let nearest;
    for(const row of rows){
      const at=Number(row.obsTime)*1000;
      if(!Number.isFinite(at)||at>now||now-at>=3600000||!Number.isFinite(row.lat)||!Number.isFinite(row.lon))continue;
      const km=111.2*Math.hypot(row.lat-city.lat,(row.lon-city.lon)*Math.cos(city.lat*rad));
      if(km>25||nearest&&(km>nearest.km||km===nearest.km&&at<=nearest.at))continue;
      nearest={row,at,km};
    }
    if(!nearest)return null;
    const {row,at,km}=nearest;
    const observed=(row.rawOb||"").split(/\b(?:TEMPO|BECMG|NOSIG|RMK)\b/)[0];
    const metric=observed.match(/\b(?:\d{3}|VRB)\d{2,3}(?:G\d+)?(?:KT|MPS)\s+(?:\d{3}V\d{3}\s+)?(\d{4})\b/);
    const cavok=/\bCAVOK\b/.test(observed);
    const miles=String(row.visib??"").match(/^(\d+(?:\.\d+)?)(\+)?$/);
    const lower=cavok||metric?.[1]==="9999";
    const metres=lower?10000:metric?Number(metric[1]):miles?Math.round(Number(miles[1])*1609.344):null;
    const readings={temp:row.temp,dew:row.dewp,visibility:metres,wind_direction_10m:row.wdir,
      wind:Number.isFinite(row.wspd)&&row.wspd>=0?row.wspd*1.852:null,msl:row.altim};
    if(Number.isFinite(row.temp)&&Number.isFinite(row.dewp)){
      const vapour=t=>17.625*t/(243.04+t);
      readings.humidity=Math.min(100,Math.round(100*Math.exp(vapour(row.dewp)-vapour(row.temp))));
    }
    for(const key in readings)if(!Number.isFinite(readings[key]))delete readings[key];
    const cover=row.cover||observed.match(/\b(FEW|SCT|BKN|OVC|SKC|CLR|NSC|NCD|VV)(?=\d|\/|\s|$)/)?.[1];
    const clouds={FEW:"Few",SCT:"Scattered",BKN:"Broken",OVC:"Overcast",SKC:"Clear",CLR:"Clear",NSC:"NSC",NCD:"NCD",VV:"Obscured",OVX:"Obscured"}[cover]||(cavok?"CAVOK":null);
    const wx=row.wxString||observed.split(/\s+/).filter(s=>/^[-+]?(?:VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)?(?:FG|BR|HZ|RA|SN|DZ|TS|GR|FU|DU|SA|PL)+$/.test(s)).join(" ");
    const event=[[/TS/,"storm","Thunderstorm"],[/GR|GS/,"storm","Hail"],[/SN|PL/,"snow","Snow"],[/FZRA/,"rain","Freezing rain"],[/RA/,"rain","Rain"],[/DZ/,"drizzle","Drizzle"],[/FG/,"fog","Fog"],[/BR/,"fog","Mist"],[/HZ/,"fog","Haze"],[/FU/,"fog","Smoke"],[/DU|SA/,"fog","Dust"]].find(([pattern])=>pattern.test(wx));
    const sky=event?{type:event[1],label:event[2]}:metres!=null&&metres<3000?{type:"fog",label:"Low visibility"}:
      clouds?{type:cover==="SCT"||cover==="FEW"?"partly":cover==="BKN"||cover==="OVC"||cover==="VV"||cover==="OVX"?"cloud":"sun",
        label:({FEW:"Few clouds",SCT:"Partly cloudy",BKN:"Mostly cloudy",OVC:"Overcast",VV:"Sky obscured",OVX:"Sky obscured",NSC:"No significant clouds",NCD:"No clouds detected"})[cover]||(cavok?"CAVOK":"Clear")}:null;
    const name=(row.name||"").split(",")[0].split("/").pop()||row.icaoId;
    return {at,km:Math.round(km),metres,name,id:row.icaoId,readings,sky,clouds:clouds==="Obscured"?null:clouds,variable:row.wdir==="VRB",
      prefix:lower||(!metric&&miles?.[2])?"≥":metric?.[1]==="0000"?"<":""};
  }
  async function stationObservation(city){
    // Coarse bounding box avoids sending the exact device position to the station service.
    const lat=Math.round(city.lat*10)/10,lon=Math.round(city.lon*10)/10;
    const dx=Math.min(3,.3/Math.cos(lat*Math.PI/180));
    const bbox=[Math.max(-90,lat-.3),Math.max(-180,lon-dx),Math.min(90,lat+.3),Math.min(180,lon+dx)].map(v=>v.toFixed(2)).join(",");
    const url=(location.protocol==="file:"?"http://127.0.0.1:8767":"")+"/observations/metar";
    const rows=await request(url,{bbox,format:"json"},8000);
    return nearestStation(rows,city);
  }
  window.AtlasData = {cities, modelIds:Object.freeze(modelIds), snapshot, load, searchCities, airQuality,stationObservation};
})();
