// Open-Meteo WMO codes. Keep the visible caption and the icon on the same data.
const Sky=(()=>{
  const codes=new Map();
  function register(values,type,label){
    for(const code of values)codes.set(code,{type,label});
  }
  register([2],"partly","Partly cloudy");
  register([3],"cloud","Overcast");
  register([45,48],"fog","Fog");
  register([51,53,55],"drizzle","Drizzle");
  register([56,57],"drizzle","Freezing drizzle");
  register([61,63],"rain","Rain");
  register([65],"rain","Heavy rain");
  register([66,67],"rain","Freezing rain");
  register([71,73,75,77],"snow","Snow");
  register([80,81,82],"rain","Showers");
  register([85,86],"snow","Snow showers");
  register([95,97],"storm","Thunderstorm");
  register([96,99],"storm","Storm with hail");
  function fogLabel(m){
    if(!Number.isFinite(m)||m<0)return "Fog";
    return m<50?"Very dense fog":m<200?"Dense fog":m<500?"Moderate fog":m<1000?"Shallow fog":"Fog";
  }
  function condition(code,night=false,visibility,humidity,station){
    if(station?.sky){
      const {type,label}=station.sky;
      return {type:night&&type==="sun"?"moon":type,night,label:label==="Fog"?"Fog nearby":label};
    }
    if(code===45||code===48)return {type:"fog",night,label:fogLabel(visibility)};
    if((code==null||code<=3)&&Number.isFinite(visibility)&&visibility>=0&&visibility<3000){
      return {type:"fog",night,label:visibility<1000&&humidity>=95?"Fog likely":"Low visibility"};
    }
    if(code===0||code===1)return {type:night?"moon":"sun",night,
      label:code===1?"Mostly clear":night?"Clear night":"Sunny"};
    return {night,...(codes.get(code)||{type:"",label:"Condition unavailable"})};
  }

  const sun='<circle cx="32" cy="32" r="16" fill="#ffbd29"/><path stroke="#ffb414" stroke-width="4" d="M32 3v7m0 44v7M3 32h7m44 0h7M12 12l5 5m30 30 5 5M12 52l5-5m30-30 5-5"/>';
  const moon='<path fill="#ffe199" stroke="#ebba4a" stroke-width="1.5" d="M33 5A27 27 0 1 0 59 38 23 23 0 0 1 33 5Z"/><path fill="#ffc54b" d="m46 5 2 7 7 2-7 2-2 7-2-7-7-2 7-2zm10 17 1 4 4 1-4 1-1 4-1-4-4-1 4-1z"/>';
  const cloud='<path fill="var(--sky-cloud)" stroke="var(--sky-edge)" stroke-width="2" d="M16 40a11 11 0 0 1-1-22 17 17 0 0 1 33 0 11 11 0 0 1 0 22Z"/>';
  const marks={
    rain:'<path stroke="#269ff4" stroke-width="4" d="M20 47l-4 9m18-9-5 13m19-13-4 9"/>',
    drizzle:'<path stroke="#269ff4" stroke-width="4" d="M18 48v1m14 0v1m14-2v1m-21 8v1m14-1v1"/>',
    fog:'<path stroke="var(--sky-fog)" stroke-width="4" d="M5 39h42M17 48h42M7 57h40"/>',
    storm:'<path fill="#ffc021" stroke="#db8a06" d="M32 29h12L33 42h10L23 62l5-15h-9Z"/>',
    snow:'<path stroke="#39baff" stroke-width="3" d="M19 45v14m-6-11 12 8m0-8-12 8m32-11v14m-6-11 12 8m0-8-12 8"/>'
  };
  function icon({type,label,night}){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 64 64");
    svg.setAttribute("class","sky-icon "+type);
    svg.setAttribute("role","img");
    svg.setAttribute("aria-label",label);
    if(!type)return svg;
    const disc=night?moon:sun;
    if(type==="sun"||type==="moon")svg.innerHTML=disc;
    else if(type==="partly")svg.innerHTML='<g transform="scale(.68)">'+disc+'</g><g transform="translate(6 21) scale(.9)">'+cloud+'</g>';
    else{
      const y=type==="cloud"?10:type==="fog"?-7:0;
      svg.innerHTML='<g transform="translate(0 '+y+')">'+cloud+'</g>'+(marks[type]||"");
    }
    return svg;
  }

  // Point estimates based on absolute temperature, independent of official
  // regional declarations, which require multiple stations and persistence.
  function risks(day,temp){
    const high=Math.max(...[day?.temp,temp].filter(Number.isFinite));
    const low=Math.min(...[day?.low,temp].filter(Number.isFinite));
    const alerts=[];
    if(high>=45)alerts.push({kind:"heat",text:"Heat wave risk · High "+Number(high.toFixed(1))+"°C"});
    if(low<=4)alerts.push({kind:"cold",text:"Cold wave risk · Low "+Number(low.toFixed(1))+"°C"});
    return alerts;
  }
  return {condition,icon,risks,fogLabel};
})();
