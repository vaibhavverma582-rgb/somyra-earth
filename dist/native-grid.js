/* CF NetCDF classic reader for fixed-size, single-frame UCAR NCSS subsets. */
const NativeGrid = (() => {
  function decode(buffer) {
    const v=new DataView(buffer), bytes=new Uint8Array(buffer), decoder=new TextDecoder();
    let pos=0;
    const int=()=>{const n=v.getUint32(pos);pos+=4;return n;};
    const align=n=>Math.ceil(n/4)*4;
    function name(){const len=int(),s=decoder.decode(bytes.subarray(pos,pos+len));pos+=align(len);return s;}
    function list(tag,read){
      const type=int(),count=int();
      if(!type&&!count)return [];
      if(type!==tag||count>2048)throw Error("Unexpected NetCDF header");
      return Array.from({length:count},read);
    }
    const widths=[0,1,1,2,4,4,8];
    const methods=["","getInt8","getUint8","getInt16","getInt32","getFloat32","getFloat64"];
    function attrs(){return Object.fromEntries(list(12,()=>{
      const key=name(),type=int(),n=int(),size=widths[type]*n;
      if(!widths[type]||size>buffer.byteLength-pos)throw Error("Invalid NetCDF attribute");
      const val=type===2?decoder.decode(bytes.subarray(pos,pos+n)):v[methods[type]](pos);
      pos+=align(size);return [key,val];
    }));}
    if(int()!==0x43444601||int()!==0)throw Error("Expected fixed-size NetCDF classic grid");
    const dims=list(10,()=>({name:name(),n:int()}));attrs();
    return Object.fromEntries(list(11,()=>{
      const key=name(),nd=int(),axes=Array.from({length:nd},()=>dims[int()]);
      const meta=attrs(),type=int();int();const offset=int();
      const len=axes.reduce((n,a)=>n*a.n,1),width=widths[type];
      if(!width||offset+len*width>buffer.byteLength)throw Error("Truncated forecast grid");
      const data=len>2048?new Float32Array(len):new Float64Array(len);
      for(let i=0;i<len;i++){
        const val=v[methods[type]](offset+i*width);
        data[i]=val===meta._FillValue||val===meta.missing_value||Math.abs(val)>1e30?NaN:val;
      }
      return [key,{meta,data,axes}];
    }));
  }
  const names={u:"u-component_of_wind_",v:"v-component_of_wind_",gust:"Wind_speed_gust_surface",
    humidity:"Relative_humidity_height_above_ground",dew:"Dewpoint_temperature_height_above_ground",msl:"Pressure_reduced_to_MSL_msl",cape:"Convective_available_potential_energy_surface",snow:"Snow_depth_surface",visibility:"Visibility_surface",
    temp:"Temperature_",rain:"Precipitation_rate_surface",cloud:"Total_cloud_cover_entire_atmosphere"};
  const root=location.protocol==="file:"?"http://127.0.0.1:8767":location.origin;
  const cache=new Map();
  // Reuse validated single frames across page reloads, keyed by the entire NCSS query.
  async function openStorage(){
    try{if(location.protocol==="https:")return await caches.open("somyra-grids-v1");}
    catch{/* Storage may be disabled in private browsing. */}
    return null;
  }
  const disk=openStorage();
  async function saveFrame(store,url,buffer){
    await store.put(url,new Response(buffer,{headers:{"X-Saved":String(Date.now())}}));
    const keys=await store.keys();
    for(const key of keys.slice(0,Math.max(0,keys.length-28)))await store.delete(key);
  }
  function timestamp(field){
    const m=/^hours? since (.+)$/i.exec(field?.meta.units||"");
    if(!m||!Number.isFinite(field.data[0]))throw Error("Missing model timestamp");
    return new Date(Date.parse(m[1].replace(/ (\d\d:)/,"T$1").replace(/ UTC$/,"Z"))+field.data[0]*3600000).toISOString();
  }
  function valid(t,product){const step=product==="hycom"?3600000:10800000;return new Date(Math.floor(Date.parse(t+"+05:30")/step)*step).toISOString();}
  async function load(k,t,level,product,global=false,prefetch=false){
    const date=valid(t,product),upper=level!=="surface",suffix=upper?"isobaric":"height_above_ground";
    const oceanSkin=k==="sst"&&product.startsWith("gfs");
    const vars=k==="wind"?{u:names.u+suffix,v:names.v+suffix,gust:names.gust}:{[k]:k==="temp"?names.temp+suffix:oceanSkin?"Temperature_surface":k==="sst"?"sst":k==="cloud"&&upper?"Total_cloud_cover_isobaric":names[k]};
    const args=new URLSearchParams({north:39,south:5,west:52,east:113,time:date,accept:"netcdf"});
    const bounds=typeof global==="object"?global:null;
    if(bounds){
      for(const [name,val] of Object.entries(bounds))args.set(name,val);
      global=false;
    }else if(global){
      for(const bound of ["north","south","west","east"])args.delete(bound);
      args.set("horizStride",k==="snow"?1:product==="hycom"?12:(k==="cloud"||k==="rain")?(product==="gfs50"?1:2):product==="gfs50"?2:4);
    }
    if(upper||["wind","temp","humidity","dew"].includes(k))args.set("vertCoord",upper?Number(level)*100:k==="wind"?10:2);
    Object.values(vars).forEach(v=>args.append("var",v));
    const endpoint=root+"/grids/"+product+"?",url=endpoint+args;
    const old=cache.get(url);
    if(old&&Date.now()-old.at<900000){
      try{return await old.task;}
      catch(e){
        if(prefetch||!old.batch)throw e;
        // A range can be incomplete at the forecast horizon. Retry just this hour.
        if(cache.get(url)===old)cache.delete(url);
        return load(k,t,level,product,global);
      }
    }
    const dates=[date],urls=[url];
    if(prefetch&&product.startsWith("gfs")&&!bounds&&!(global&&k==="snow")){
      const next=new URLSearchParams(args);
      for(let i=1;i<Math.min(3,prefetch);i++){
        const validTime=new Date(Date.parse(date)+10800000*i).toISOString();
        next.set("time",validTime);
        const address=endpoint+next;
        if(cache.has(address))break;
        dates.push(validTime);urls.push(address);
      }
    }
    const batch=dates.length>1;
    if(batch){
      args.delete("time");args.set("time_start",date);args.set("time_end",dates.at(-1));
    }
    async function downloadGrid(){
      const store=!batch&&!bounds&&product.startsWith("gfs")?await disk:null;
      if(store){
        try{
          const saved=await store.match(url);
          const age=Date.now()-Number(saved?.headers.get("X-Saved"));
          if(saved&&age>=0&&age<300000){
            const data=extract(decode(await saved.arrayBuffer()),0);
            const entry=cache.get(url);
            if(entry)entry.at-=age;
            return data;
          }
        }catch{/* Offline storage is optional. */}
      }
      const r=await mapRequest(endpoint+args,{priority:prefetch?"low":"high",signal:AbortSignal.timeout(35000)});
      if(!r.ok)throw Error("Grid service returned "+r.status);
      const buffer=await r.arrayBuffer(),nc=decode(buffer);
      if(batch)return nc;
      const data=extract(nc,0);
      if(store&&buffer.byteLength<=5000000&&!/no-store/i.test(r.headers.get("cache-control")||"")){
        saveFrame(store,url,buffer).catch(()=>{});
      }
      return data;
    }
    const download=downloadGrid();
    function extract(source,index){
      // Slice all time-dependent variables, including the run and validity clocks.
      const nc={...source};
      if(batch)for(const [name,field] of Object.entries(source)){
        const axis=field.axes[0];
        if(!axis?.name.startsWith("time"))continue;
        if(axis.n!==dates.length)throw Error("Incomplete forecast range");
        const size=field.data.length/axis.n;
        nc[name]={...field,data:field.data.subarray(index*size,(index+1)*size)};
      }
      const lat=(nc.latitude||nc.lat).data,lon=(nc.longitude||nc.lon).data;
      const ref=Object.values(nc).find(f=>f.meta.standard_name==="forecast_reference_time");
      const clock=Object.values(nc).find(f=>f.meta.standard_name==="time");
      const init=timestamp(ref),frame=timestamp(clock);
      if(frame!==dates[index])throw Error("Requested model frame unavailable");
      const fields={};
      for(const [key,n] of Object.entries(vars)){
        const f=nc[n];
        if(!f||!["lon","longitude"].includes(f.axes.at(-1)?.name)||!["lat","latitude"].includes(f.axes.at(-2)?.name)||f.data.length!==lat.length*lon.length)throw Error("Invalid grid dimensions");
        const z=f.axes.find(a=>a.name.includes("height_above_ground")||a.name.includes("isobaric"));
        if(z&&Math.abs(nc[z.name].data[0]-Number(args.get("vertCoord")))>.01)throw Error("Requested level unavailable");
        const expected={humidity:"%",dew:"K",msl:"Pa",cape:"J/kg",snow:"m",visibility:"m",u:"m/s",v:"m/s",gust:"m/s",temp:"K",sst:oceanSkin?"K":"degC",rain:"kg.m-2.s-1",cloud:"%"};
        if(f.meta.units!==expected[key] && !(key==="rain"&&["kg/m^2/s","kg m-2 s-1"].includes(f.meta.units)))throw Error("Unsupported "+key+" units: "+f.meta.units);
        // Convert these scalar grids once so the GPU and point samplers use identical units.
        if(key==="msl")fields[key]=f.data.map(value=>value/100);
        else if(key==="dew"||oceanSkin)fields[key]=f.data.map(value=>value-273.15);
        else fields[key]=f.data;
      }
      const dxGrid=(lon.at(-1)-lon[0])/(lon.length-1),dyGrid=(lat.at(-1)-lat[0])/(lat.length-1);
      function sample(key,y,x,mask){
        const a=fields[key];if(!a)return NaN;
        if(global||bounds)x=((x-lon[0])%360+360)%360+lon[0];
        const col=(x-lon[0])/dxGrid,row=(y-lat[0])/dyGrid;
        if(row<0||col<0||row>lat.length-1||(!global&&col>lon.length-1))return NaN;
        const j=Math.min(Math.floor(row),lat.length-2),i=Math.min(Math.floor(col),lon.length-1);
        const end=i===lon.length-1, next=end?(global?0:i):i+1;
        const dx=end&&global?(x-lon[i])/(360+lon[0]-lon[i]):col-i,dy=row-j;
        const n=lon.length,idx=j*n;
        if(key==="snow"){
          // Preserve the GFS mask. A missing neighbour must not erase a valid
          // coastal sample, or turn ocean/no-data cells into snow.
          const nearest=a[idx+(dy<.5?0:n)+(dx<.5?i:next)];
          if(!Number.isFinite(nearest)||nearest<0)return NaN;
          const tl=a[idx+i],tr=a[idx+next],bl=a[idx+n+i],br=a[idx+n+next];
          const w1=tl>=0?(1-dx)*(1-dy):0,w2=tr>=0?dx*(1-dy):0;
          const w3=bl>=0?(1-dx)*dy:0,w4=br>=0?dx*dy:0;
          const coverage=w1+w2+w3+w4;
          if(mask)mask.coverage=coverage;
          return ((w1?tl*w1:0)+(w2?tr*w2:0)+(w3?bl*w3:0)+(w4?br*w4:0))/coverage;
        }
        if(key==='sst'){
          const values=[a[idx+i],a[idx+next],a[idx+n+i],a[idx+n+next]];
          const weights=[(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy];
          let total=0,weight=0;
          for(let c=0;c<4;c++)if(Number.isFinite(values[c])){
            total+=values[c]*weights[c];weight+=weights[c];
          }
          return weight>0?total/weight:NaN;
        }
        return (a[idx+i]*(1-dx)+a[idx+next]*dx)*(1-dy)+(a[idx+n+i]*(1-dx)+a[idx+n+next]*dx)*dy;
      }
      function reading(lat,lon){
        if(k==="wind")return Math.hypot(sample("u",lat,lon),sample("v",lat,lon))*3.6;
        const v=sample(k,lat,lon);
        return k==="temp"?v-273.15:k==="rain"?v*3600:v;
      }
      return {init,frame,spacing:Math.abs(dyGrid),dxGrid,dyGrid,lat,lon,fields,reading,sample};
    }
    const tasks=urls.map((address,index)=>{
      const task=batch?download.then(nc=>extract(nc,index)):download;
      const entry={at:Date.now(),task,batch};
      cache.set(address,entry);
      if(cache.size>18)cache.delete(cache.keys().next().value);
      task.catch(()=>{if(cache.get(address)===entry)cache.delete(address);});
      return task;
    });
    return tasks[0];
  }
  return {load,valid,decode};
})();
