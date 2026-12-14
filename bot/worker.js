// AFTERDARK bot v2.1: Cloudflare Worker. Хранит только Telegram-id, время, часовой пояс, язык и флаги рассылки.
const enc=new TextEncoder();
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
async function hmac(key,msg){const k=await crypto.subtle.importKey('raw',typeof key==='string'?enc.encode(key):key,{name:'HMAC',hash:'SHA-256'},false,['sign']);return crypto.subtle.sign('HMAC',k,enc.encode(msg))}

// Проверка initData по официальной схеме Telegram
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

const CHANNEL='https://t.me/AfterdarkSocy';
const T={
  ru:{body:'Как ты сегодня? Загляни на минуту.',start:'Открой AFTERDARK, чтобы записать, как прошёл день. Я буду напоминать об этом в этом чате.',open:'🌙 Открыть AFTERDARK',channel:'📣 Канал AFTERDARK',off:'🔕 Больше не писать'},
  uk:{body:'Як ти сьогодні? Загляни на хвилину.',start:'Відкрий AFTERDARK, щоб записати, як пройшов день. Я нагадуватиму про це в цьому чаті.',open:'🌙 Відкрити AFTERDARK',channel:'📣 Канал AFTERDARK',off:'🔕 Більше не писати'}
};

// Варианты редких сообщений: каждый раз выбирается случайный, без повтора подряд
const NUDGE={
  ru:[
    'Как прошёл твой день? Минута в AFTERDARK, и мысли лягут на место 🌙',
    'Давно не заходил. Выбери настроение: это займёт пару секунд.',
    'Иногда проще записать, чем держать в голове. Дневник открыт ✍️',
    'Посмотри, как менялось твоё настроение за последние дни. Может, стало легче?',
    'Тихий вечер хорош для честного разговора с собой. AFTERDARK ждёт.',
    'Как ты сегодня? Одно слово, и уже будет запись.',
    'Что сегодня было самым тихим? Запиши, потом приятно вспомнить.',
    'Новости и обновления в канале @AfterdarkSocy. Заглядывай, там свежее.',
    'Твоя маленькая вселенная настроений скучает. Загляни на минутку 🌙',
    'День почти закончился, а записи ещё нет. Это исправляется за минуту.',
    'Даже короткая запись что-то меняет. Попробуй сегодня.',
    'AFTERDARK на связи. Выбери настроение и отпусти мысли.'
  ],
  uk:[
    'Як пройшов твій день? Хвилина в AFTERDARK, і думки знайдуть своє місце 🌙',
    'Давно не заходив. Обери настрій: це займе пару секунд.',
    'Іноді простіше записати, ніж тримати в голові. Щоденник відкритий ✍️',
    'Подивися, як змінювався твій настрій останніми днями. Може, стало легше?',
    'Тихий вечір добре підходить для чесної розмови з собою. AFTERDARK чекає.',
    'Як ти сьогодні? Одне слово, і запис уже є.',
    'Що сьогодні було найтихішим? Запиши, потім приємно згадати.',
    'Новини та оновлення в каналі @AfterdarkSocy. Заглядай, там свіже.',
    'Твоя маленька всесвіт настроїв сумує. Загляни на хвилинку 🌙',
    'День майже скінчився, а запису ще немає. Це виправляється за хвилину.',
    'Навіть короткий запис щось змінює. Спробуй сьогодні.',
    'AFTERDARK на зв’язку. Обери настрій і відпусти думки.'
  ]
};

const kb=(env,lang)=>({inline_keyboard:[[{text:T[lang].open,web_app:{url:env.MINI_APP_URL}}]]});
const nudgeKb=(env,lang)=>({inline_keyboard:[
  [{text:T[lang].open,web_app:{url:env.MINI_APP_URL}}],
  [{text:T[lang].channel,url:CHANNEL}],
  [{text:T[lang].off,callback_data:'nudge_off'}]
]});
const tg=(env,method,body)=>fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});

function localNow(tz){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return{date:`${p.year}-${p.month}-${p.day}`,min:+p.hour*60+ +p.minute};
}
const safeNow=tz=>{try{return localNow(tz)}catch(e){return localNow('UTC')}};

// Обычное напоминание в выбранное время
async function remindOne(env,key){
  const v=JSON.parse((await env.SUBS.get(key))||'null');
  if(!v)return;
  const n=safeNow(v.tz),[h,m]=v.time.split(':').map(Number),at=h*60+m;
  if(n.min<at||n.min>at+360||v.last===n.date||v.seen===n.date)return;
  const r=await tg(env,'sendMessage',{chat_id:v.chat,text:(T[v.lang]||T.ru).body,reply_markup:kb(env,v.lang||'ru')});
  if(r.status===403||r.status===400)await env.SUBS.delete(key);
  else if(r.ok){v.last=n.date;await env.SUBS.put(key,JSON.stringify(v))}
}

// Редкие сообщения: не чаще одного в день, в случайное время, и не в каждый день
async function nudgeOne(env,key){
  const v=JSON.parse((await env.SUBS.get(key))||'null');
  if(!v)return;
  const ln=safeNow(v.tz);
  if(v.day!==ln.date){
    v.day=ln.date;v.sent=false;
    v.target=Math.random()<0.7?660+Math.floor(Math.random()*600):-1; // в 70% дней, между 11:00 и 21:00
    await env.SUBS.put(key,JSON.stringify(v));
  }
  if(v.sent||v.target<0||ln.min<v.target||ln.min>1380)return;
  const id=key.slice(2);
  const rec=JSON.parse((await env.SUBS.get('u:'+id))||'null');
  if(rec&&rec.seen===ln.date){v.sent=true;await env.SUBS.put(key,JSON.stringify(v));return}
  const list=NUDGE[v.lang]||NUDGE.ru;
  let i;do{i=Math.floor(Math.random()*list.length)}while(list.length>1&&i===v.lastIdx);
  v.lastIdx=i;
  const r=await tg(env,'sendMessage',{chat_id:v.chat,text:list[i],reply_markup:nudgeKb(env,v.lang||'ru')});
  if(r.status===403||r.status===400){await env.SUBS.delete(key);return}
  if(r.ok)v.sent=true;
  await env.SUBS.put(key,JSON.stringify(v));
}

async function run(env){
  let cursor;
  do{
    const l=await env.SUBS.list({cursor});
    cursor=l.list_complete?undefined:l.cursor;
    for(const k of l.keys){
      try{
        if(k.name.startsWith('n:'))await nudgeOne(env,k.name);
        else await remindOne(env,k.name);
      }catch(e){}
    }
  }while(cursor);
}

const json=(obj,cors,status=200)=>new Response(JSON.stringify(obj),{status,headers:{...cors,'Content-Type':'application/json'}});

export default{
  scheduled:(_e,env,ctx)=>ctx.waitUntil(run(env)),
  async fetch(req,env){
    const url=new URL(req.url),path=url.pathname;
    const cors={'Access-Control-Allow-Origin':env.ALLOWED_ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'};

    // Webhook от Telegram: /start и кнопка «Больше не писать»
    if(path==='/webhook'){
      if(req.headers.get('X-Telegram-Bot-Api-Secret-Token')!==env.WEBHOOK_SECRET)return new Response('forbidden',{status:403});
      const u=await req.json().catch(()=>({}));
      if(u.callback_query){
        const q=u.callback_query;
        if(q.data==='nudge_off'){await env.SUBS.delete('n:'+q.from.id);await env.SUBS.put('x:'+q.from.id,'1')}
        const uk=(q.from&&q.from.language_code)==='uk';
        await tg(env,'answerCallbackQuery',{callback_query_id:q.id,text:uk?'Добре, більше не напишу':'Хорошо, больше не напишу'});
        return new Response('ok');
      }
      const msg=u.message;
      if(msg&&msg.chat&&/^\/start/.test(msg.text||'')){
        const lang=(msg.from&&msg.from.language_code)==='uk'?'uk':'ru';
        await tg(env,'sendMessage',{chat_id:msg.chat.id,text:T[lang].start,reply_markup:kb(env,lang)});
      }
      return new Response('ok');
    }

    if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
    if(req.method!=='POST')return new Response('forbidden',{status:403,headers:cors});
    if(!['/subscribe','/unsubscribe','/seen','/test','/nudge'].includes(path))return new Response('not found',{status:404,headers:cors});

    const b=await req.json().catch(()=>null);
    if(!b)return new Response('bad json',{status:400,headers:cors});
    const uid=await userIdFrom(b.initData,env.BOT_TOKEN);
    if(!uid)return new Response('unauthorized',{status:401,headers:cors});
    const key='u:'+uid;
    const old=JSON.parse((await env.SUBS.get(key))||'null');
    const lang=b.lang==='uk'?'uk':'ru';
    const tz=typeof b.tz==='string'&&b.tz.length<64?b.tz:'UTC';

    if(path==='/subscribe'){
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time||''))return new Response('bad time',{status:400,headers:cors});
      const n=safeNow(tz);
      await env.SUBS.put(key,JSON.stringify({chat:uid,time:b.time,tz,lang,last:b.skipToday?n.date:(old&&old.last),seen:old&&old.seen}));
    } else if(path==='/unsubscribe'){
      await env.SUBS.delete(key);
    } else if(path==='/seen'){
      if(old){old.seen=safeNow(old.tz).date;await env.SUBS.put(key,JSON.stringify(old))}
    } else if(path==='/nudge'){
      if(b.on){await env.SUBS.delete('x:'+uid);await env.SUBS.put('n:'+uid,JSON.stringify({chat:uid,tz,lang,day:'',target:-1,sent:false,lastIdx:-1}));}
      else await env.SUBS.delete('n:'+uid);
    } else if(path==='/test'){
      const r=await tg(env,'sendMessage',{chat_id:uid,text:T[lang].body,reply_markup:kb(env,lang)});
      if(!r.ok)return json({ok:false},cors,502);
    }
    return json({ok:true},cors);
  }
};
