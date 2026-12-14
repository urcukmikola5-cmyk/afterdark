// AFTERDARK bot: Cloudflare Worker. Хранит только Telegram-id, время, часовой пояс и язык.
const enc=new TextEncoder();
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function hmac(key,msg){const k=await crypto.subtle.importKey('raw',typeof key==='string'?enc.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']);return crypto.subtle.sign('HMAC',k,enc.encode(msg))}

// Проверка initData по официальной схеме Telegram: только тот, кто знает токен бота, может подделать user.id
async function userIdFrom(init,token){
  if(!init)return null;
  const p=new URLSearchParams(init),hash=p.get('hash');
  if(!hash)return null;
  p.delete('hash');
  const dcs=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const secret=await hmac('WebAppData',token);
  if(hex(await hmac(secret,dcs))!==hash)return null;
  if(Date.now()/1000-(+p.get('auth_date')||0)>86400)return null;
  try{return JSON.parse(p.get('user')).id}catch(e){return null}
}

const T={
  ru:{body:'Как ты сегодня? Загляни на минуту.',start:'Открой AFTERDARK, чтобы записать, как прошёл день. Я буду напоминать об этом в этом чате.',open:'🌙 Открыть AFTERDARK'},
  uk:{body:'Як ти сьогодні? Загляни на хвилину.',start:'Відкрий AFTERDARK, щоб записати, як пройшов день. Я нагадуватиму про це в цьому чаті.',open:'🌙 Відкрити AFTERDARK'}
};
const kb=env=>({inline_keyboard:[[{text:'🌙',web_app:{url:env.MINI_APP_URL}}]]});
const tg=(env,method,body)=>fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

function localNow(tz){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return{date:`${p.year}-${p.month}-${p.day}`,min:+p.hour*60+ +p.minute};
}
const safeNow=tz=>{try{return localNow(tz)}catch(e){return localNow('UTC')}};

async function run(env){
  let cursor;
  do{
    const l=await env.SUBS.list({cursor});
    cursor=l.list_complete?undefined:l.cursor;
    for(const k of l.keys){
      const v=JSON.parse((await env.SUBS.get(k.name))||'null');
      if(!v)continue;
      const n=safeNow(v.tz),[h,m]=v.time.split(':').map(Number),at=h*60+m;
      if(n.min<at||n.min>at+360||v.last===n.date||v.seen===n.date)continue;
      const r=await tg(env,'sendMessage',{chat_id:v.chat,text:(T[v.lang]||T.ru).body,reply_markup:kb(env)});
      if(r.status===403||r.status===400)await env.SUBS.delete(k.name);
      else if(r.ok){v.last=n.date;await env.SUBS.put(k.name,JSON.stringify(v))}
    }
  }while(cursor);
}

const json=(obj,cors,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...cors,'Content-Type':'application/json'}});

export default{
  scheduled:(_e,env,ctx)=>ctx.waitUntil(run(env)),
  async fetch(req,env){
    const url=new URL(req.url),path=url.pathname;
    const cors={'Access-Control-Allow-Origin':env.ALLOWED_ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'};

    // Webhook от Telegram: команда /start присылает кнопку открыть приложение
    if(path==='/webhook'){
      if(req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.WEBHOOK_SECRET)return new Response('forbidden',{status:403});
      const u=await req.json().catch(()=>({}));
      const msg=u.message;
      if(msg&&msg.chat&&/^\/start/.test(msg.text||'')){
        const lang=(msg.from&&msg.from.language_code)==='uk'?'uk':'ru';
        await tg(env,'sendMessage',{chat_id:msg.chat.id,text:T[lang].start,reply_markup:{inline_keyboard:[[{text:T[lang].open,web_app:{url:env.MINI_APP_URL}}]]}});
      }
      return new Response('ok');
    }

    if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
    if(req.method!=='POST')return new Response('forbidden',{status:403,headers:cors});
    if(!['/subscribe','/unsubscribe','/seen','/test'].includes(path))return new Response('not found',{status:404,headers:cors});

    const b=await req.json().catch(()=>null);
    if(!b)return new Response('bad json',{status:400,headers:cors});
    const uid=await userIdFrom(b.initData,env.BOT_TOKEN);
    if(!uid)return new Response('unauthorized',{status:401,headers:cors});
    const key='u:'+uid;
    const old=JSON.parse((await env.SUBS.get(key))||'null');
    const lang=b.lang==='uk'?'uk':'ru';

    if(path==='/subscribe'){
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time||''))return new Response('bad time',{status:400,headers:cors});
      const tz=typeof b.tz==='string'&&b.tz.length<64?b.tz:'UTC',n=safeNow(tz);
      await env.SUBS.put(key,JSON.stringify({chat:uid,time:b.time,tz,lang,last:b.skipToday?n.date:(old&&old.last),seen:old&&old.seen}));
    } else if(path==='/unsubscribe'){
      await env.SUBS.delete(key);
    } else if(path==='/seen'){
      if(old){old.seen=safeNow(old.tz).date;await env.SUBS.put(key,JSON.stringify(old))}
    } else if(path==='/test'){
      const r=await tg(env,'sendMessage',{chat_id:uid,text:T[lang].body,reply_markup:kb(env)});
      if(!r.ok)return json({ok:false},cors,502);
    }
    return json({ok:true},cors);
  }
};
