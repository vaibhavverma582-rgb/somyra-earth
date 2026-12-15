"use strict";
const LabOverview=(()=>{
  const by=id=>document.getElementById(id);
  const csv=by("labCsv"),finite=Number.isFinite;
  let location,request,key,expires=0,zone="UTC";
  const charts=[false,true].map(daily=>{
    const root=by(daily?"labDaily":"labHourly"),button=root.querySelector("button");
    const canvas=document.createElement("canvas"),tip=document.createElement("output"),note=document.createElement("p");
    const labels=daily?["High","Low","Rain"]:["Temp","Dew point","Precip"];
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label",root.querySelector("h3").textContent);
    tip.hidden=true;note.setAttribute("role","status");root.append(canvas,tip,note);
    const chart={daily,rows:[],set(rows,message){
      chart.rows=rows;tip.hidden=true;note.textContent=message;
      button.disabled=!rows.length;csv.disabled=!charts.some(c=>c.rows.length);
      draw();
    }};
    function draw(){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      canvas.width=w*2;canvas.height=h*2;
      const ctx=canvas.getContext("2d"),theme=getComputedStyle(root),color=name=>theme.getPropertyValue(name).trim();
      const dark=document.documentElement.dataset.theme==="dark";
      const colors=[daily?(dark?"#ff7187":"#c82c53"):(dark?"#ffb128":"#b96100"),dark?"#32c7ff":"#007aae",daily?(dark?"#41dbb3":"#00815f"):(dark?"#2abaff":"#0871ad")];
      ctx.scale(2,2);ctx.fillStyle=color("--surface");ctx.fillRect(0,0,w,h);
      const rows=chart.rows;
      ctx.font=(w<420?"11":"13")+"px Segoe UI, sans-serif";
      ctx.textBaseline="middle";
      function text(value,x,y,align="center",ink=color("--secondary")){
        ctx.fillStyle=ink;ctx.textAlign=align;ctx.fillText(value,x,y);
      }
      if(!rows.length){text(note.textContent.startsWith("Loading")?"Loading forecast…":"No forecast available",w/2,h/2);return;}
      function line(x,y,X,Y,stroke,width=1,dashed=false){
        ctx.beginPath();ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.setLineDash(dashed?[5,4]:[]);
        ctx.moveTo(x,y);ctx.lineTo(X,Y);ctx.stroke();ctx.setLineDash([]);
      }
      const items=labels.map((l,i)=>l+(i===2?" (mm)":" (°C)"));
      const sw=w<420?14:28,gap=w<420?10:18;
      const length=items.map(l=>ctx.measureText(l).width+sw+5);
      let pos=(w-length.reduce((a,b)=>a+b)-2*gap)/2;
      items.forEach((l,i)=>{
        line(pos,23,pos+sw,23,colors[i],i===2?9:3,!daily&&i===1);
        text(l,pos+sw+5,23,"left",color("--ink"));pos+=length[i]+gap;
      });
      const left=35,right=w-43,top=50,bottom=h-34,width=right-left,height=bottom-top;
      const temps=rows.flatMap(r=>r.slice(1,3)).filter(finite);
      const min=temps.length?Math.floor(Math.min(...temps))-1:0;
      const step=temps.length?Math.max(1,Math.ceil((Math.max(...temps)+1-min)/6)):1;
      const peak=Math.max(0,...rows.map(r=>r[3]).filter(finite));
      const scale=Math.pow(10,Math.floor(Math.log10(peak||1)));
      const rainMax=Math.ceil((peak||1)/scale*2)*scale/2;
      const dx=width/rows.length,x=i=>left+(i+.5)*dx,y=v=>bottom-height*(v-min)/(step*6);
      chart.index=px=>Math.min(rows.length-1,Math.max(0,Math.floor((px-left)/dx)));
      for(let j=0;j<=6;j++){
        const yp=bottom-height*j/6;
        line(left,yp,right,yp,color("--edge"));
        text(min+j*step,left-7,yp,"right");
        if(!(j%2))text(Number((rainMax*j/6).toFixed(2)),right+7,yp,"left",colors[2]);
      }
      const stride=Math.ceil(rows.length/(w<420?4:8));
      rows.forEach(([stamp,,,rain],i)=>{
        if(i%stride===0){
          line(x(i),top,x(i),bottom,color("--edge"));
          text(daily?stamp.slice(8)+"/"+stamp.slice(5,7):stamp.slice(11,16),x(i),bottom+18);
        }
        if(finite(rain)){
          ctx.fillStyle=colors[2];ctx.globalAlpha=.43;
          ctx.fillRect(x(i)-dx*.36,bottom-height*rain/rainMax,dx*.72,height*rain/rainMax);
          ctx.globalAlpha=1;
        }
      });
      for(let series=1;series<=2;series++){
        const ink=colors[series-1];
        rows.forEach((row,i)=>{
          if(!finite(row[series]))return;
          const prev=rows[i-1]?.[series];
          if(finite(prev))line(x(i-1),y(prev),x(i),y(row[series]),ink,2.6,!daily&&series===2);
          ctx.beginPath();ctx.arc(x(i),y(row[series]),daily?3.6:2.3,0,Math.PI*2);
          ctx.strokeStyle=ink;ctx.lineWidth=1.5;ctx.stroke();
        });
      }
    }
    canvas.onpointermove=canvas.onpointerdown=e=>{
      if(!chart.rows.length||!chart.index)return;
      const row=chart.rows[chart.index(e.offsetX)];
      tip.textContent=[row[0].replace("T"," ")+" "+zone,...labels.map((label,i)=>label+"  "+(finite(row[i+1])?row[i+1]+(i===2?" mm":" °C"):"Unavailable"))].join("\n");
      tip.hidden=false;tip.style.left=Math.max(4,Math.min(root.clientWidth-tip.offsetWidth-6,e.offsetX+35))+"px";tip.style.top="58px";
    };
    canvas.onpointerleave=()=>tip.hidden=true;
    button.onclick=()=>{
      const copy=document.createElement("canvas");copy.width=canvas.width;copy.height=canvas.height+130;
      const ctx=copy.getContext("2d");ctx.fillStyle=getComputedStyle(root).backgroundColor;ctx.fillRect(0,0,copy.width,copy.height);
      ctx.fillStyle=getComputedStyle(root).color;ctx.font="bold 22px sans-serif";ctx.fillText(root.querySelector("h3").textContent,22,35,copy.width-44);
      ctx.font="19px sans-serif";ctx.fillText(location.name+" · "+chart.rows[0][0]+" "+zone+" · Open-Meteo",22,72,copy.width-44);
      ctx.drawImage(canvas,0,90);
      ctx.fillText(note.textContent,22,copy.height-14,copy.width-44);
      download(copy.toDataURL(),daily?"daily.png":"hourly.png");
    };
    new ResizeObserver(draw).observe(canvas);
    new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
    return chart;
  });
  function download(url,file){
    const link=document.createElement("a");link.href=url;link.download="somyra-"+location.lat+"-"+location.lon+"-"+file;link.click();
  }
  csv.onclick=()=>{
    const lines=["latitude,longitude,interval,timezone,time_local,temp_c,dew_point_c,precipitation_mm,high_c,low_c,rain_mm"];
    // Both series use the forecast location's calendar dates, including across midnight.
    const [hourly,daily]=charts;
    const byDate=new Map(daily.rows.map(([date,high,low,rain])=>[date,[high,low,rain]]));
    for(const [time,temp,dew,precip] of hourly.rows){
      const [high,low,rain]=byDate.get(time.slice(0,10))||[];
      lines.push([location.lat,location.lon,"hourly",zone,time,temp,dew,precip,high,low,rain].join(","));
    }
    for(const [date,high,low,rain,tempMean,dewMean,precipTotal] of daily.rows){
      // Compact ISO dates fit Excel's default column without auto-formatting.
      lines.push([location.lat,location.lon,"daily",zone,date.replaceAll("-",""),tempMean,dewMean,precipTotal,high,low,rain].join(","));
    }
    const url=URL.createObjectURL(new Blob([lines.join("\r\n")],{type:"text/csv"}));download(url,"forecast.csv");
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  function update(place,record,now){
    location=place;
    const heading=()=>{by("labLocation").textContent=place.name+" · "+place.lat.toFixed(3)+"°, "+place.lon.toFixed(3)+"° · Open-Meteo · "+zone;};
    const next=[place.lat,place.lon,now].join("/");
    if(next===key&&Date.now()<expires){heading();return;}
    key=next;expires=Date.now()+900000;
    request?.abort();
    const task=request=new AbortController();
    zone="Loading local time…";heading();
    charts.forEach(c=>c.set([],"Loading forecast…"));
    const params=new URLSearchParams({latitude:place.lat,longitude:place.lon,timezone:"auto",forecast_days:15,
      hourly:"temperature_2m,dew_point_2m,precipitation",daily:"temperature_2m_max,temperature_2m_min,rain_sum"});
    const timer=setTimeout(()=>task.abort(),20000);
    fetch("https://api.open-meteo.com/v1/forecast?"+params,{signal:task.signal})
      .then(r=>r.json()).then(({daily:d,hourly:h,timezone})=>{
        if(request!==task)return;
        if(!timezone||!h?.time||!d?.time)throw Error();
        const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:timezone,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(v=>[v.type,v.value]));
        const start=parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":00";
        zone=timezone;heading();
        const rows=h.time.map((t,i)=>[t,h.temperature_2m[i],h.dew_point_2m[i],h.precipitation[i]]).filter(r=>r[0]>=start).slice(0,48);
        // Use the complete local forecast days, not just the rolling 48-hour chart.
        const hoursByDate=new Map();
        h.time.forEach((stamp,i)=>{
          const date=stamp.slice(0,10);
          if(!hoursByDate.has(date))hoursByDate.set(date,[]);
          hoursByDate.get(date).push(i);
        });
        function aggregate(indices,series,mean=false){
          if(!indices?.length||!indices.every(i=>finite(series[i])))return null;
          const sum=indices.reduce((total,i)=>total+series[i],0);
          return Number((mean?sum/indices.length:sum).toFixed(2));
        }
        const days=d.time.map((t,i)=>{
          const hours=hoursByDate.get(t);
          return [t,d.temperature_2m_max[i],d.temperature_2m_min[i],d.rain_sum[i],
            aggregate(hours,h.temperature_2m,true),aggregate(hours,h.dew_point_2m,true),aggregate(hours,h.precipitation)];
        });
        for(const [i,values] of [rows,days].entries()){
          if(!values.some(row=>row.slice(1,4).some(finite))){charts[i].set([],"Forecast unavailable for this location.");continue;}
          charts[i].set(values,values[0][0].replace("T"," ")+" – "+values.at(-1)[0].replace("T"," ")+" · "+zone);
        }
      }).catch(()=>{
        if(request!==task)return;
        zone="Local forecast unavailable";heading();
        charts.forEach(c=>c.set([],"Forecast unavailable for this location."));
      }).finally(()=>clearTimeout(timer));
  }
  return {update};
})();
