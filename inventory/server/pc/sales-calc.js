// 상담 계산 파일(정본). PC [상담] 화면과 앱 상담 화면이 같이 써요.
// 계산은 사본 화면 코드를 그대로 옮긴 것이에요(설계 5-3). 이름도 사본 그대로예요(끝이 _인 것은 사본 서버 쪽 함수).
// 바깥 값(자료 D · 상담 S · 관리 값)은 인자로 받아요. 화면(DOM)·저장소·오늘 시각을 직접 읽지 않아요. 날짜는 today 인자예요.
// 정답 시험: pc/test/sales-calc.test.mjs(정답은 inventory/scripts/sales-oracle이 사본을 돌려 만들어요).
// 앱 쪽 복사본(inventory/app/ui/inv/sales-calc.js)은 이 파일과 같은 바이트예요.

/* ---------- 사본 목록 (글자 그대로) ---------- */
export const CARS=[['SKT','SK'],['KT','KT'],['LGUPLUS','LG']];
export const TYPES=[['mnp','이동',0],['chg','기변',1],['new','신규',2]];
export const WTYPS=['동판','재약정','단품','번들'];
export const MODE_NAME={m:'모바일',s:'세컨',w:'유선',x:'기타'};
export const DEF_PLAN={SKT:2901,KT:2578,LGUPLUS:1097};
export const DEF_BEN={SKT:/우주/,KT:/유튜브/,LGUPLUS:/넷플릭스/};
export const RATE=0.059;
export const BAD=/(3G|2G|태블릿|테블릿|\bTab\b|TAB|Watch|워치|Wearable|웨어러블|스마트기기|포켓파이|아웃도어|함께쓰기|쉐어링|나눠쓰기|투게더|에그|키즈|ZEM|팅|주니어|복지|현역병사|소리누리|손누리|표준요금제|표준\(|LTE 표준|시니어 16)/;
export const KIDP=/ZEM|키즈|주니어/i,KIDW=/워치|Watch|키즈\s?80|쿠키즈|3G/i;export const BADM=new RegExp(BAD.source.replace("키즈|ZEM|","").replace("주니어|",""));
export const QUAL=/청년|시니어|청소년|어르신|만\s?\d|복지|군인|병사|장애|키즈|주니어|베이직|다이렉트|온라인/;
export const GRP={m:['PHONE','KIDSPHONE'],s:['SMARTWATCH','TABLET']};
export const CAR_GRP={SKT:'SK',KT:'KT',LGUPLUS:'LG'};
export const WCAR={SKB:'SKT',KT:'KT',LGUPLUS:'LG U+',ETC:'기타'};
export const CAR2W={SKT:'SKB',KT:'KT',LGUPLUS:'LGUPLUS'};
export const W2CAR={SKB:'SKT',KT:'KT',LGUPLUS:'LGUPLUS'};
export const COMB_CAR={SKB:['SK'],KT:['KT'],LGUPLUS:['LG']};
export const WPARTS=[['inet','INTERNET','인터넷'],['tv','TV','TV'],['stb','SETTOP','TV 셋톱'],['tv2','TV','TV2'],['stb2','SETTOP','TV2 셋톱']];
export const A_KEY={SKT:[/우주패스/,/스마트콜/],KT:[/필수팩/,/OTT/i],LGUPLUS:[/교보|SAM/i,/컬러링/]};
export const XGRP={'5G':'PHONE',LTE:'PHONE','키즈':'KIDSPHONE','워치':'SMARTWATCH','태블릿':'TABLET'};
export const SET_DEF={'추가지원금 모바일':'200000','추가지원금 세컨':'0'};
export const QB=/^(청년|시니어|청소년|어르신|복지|유쓰|구|군인|병사|키즈|주니어|.*덤|장애.*|만\s?\d+.*|\d+세.*)$/;
export const WATCH_DEF={SKT:'LTE Watch',KT:'데이터투게더 Watch',LGUPLUS:'LTE Wearable'};
export const INS_ORD={'분실·파손':0,'파손':1,'교체':2,'중고':3},insOrd=c=>c in INS_ORD?INS_ORD[c]:9;
export const INS_DEF={SKT:'T 올케어플러스 6',KT:'365 폰케어',LGUPLUS:'폰교체 패스'};
export const STB_DEF={SKB:/^스마트3셋톱$/,KT:/^기가지니4$/,LGUPLUS:/^4kuhd4셋톱$/};
export const WBUN={
  SKB:{i:[[/^패밀리|와이파이|윙즈|프리미엄/,0],[/광랜/,2200],[/기가/,5500]],iOff:/./,t:[[/^btv\+max$/,2200,0,1],[/^btvpop230\+?$|^btvpop180\+$/,3300,2200],[/^btvpop180$/,3300,1100]],inst:[2200,12100]},
  KT:{i:[[/^패밀리|토탈안심|팩[sm]$|와이드|가족안심/,0],[/슈퍼프리미엄/,11000],[/슬림플러스/,6050],[/슬림/,0],[/프리미엄|에센스|베이직/,5500]],iOff:/정액/,
    t:[[/^지니tv베이직$/,2640],[/^지니tv라이트$/,2640],[/^지니tv에센스(플러스)?$/,3740],[/^지니tv모든g$/,3740],[/^지니tvvod초이스$/,3920],[/^지니tv넷플릭스초이스hd$/,4180]],inst:[4000,9900]},
  LGUPLUS:{i:[[/(100|200)m$/,0],[/10기가/,11000],[/./,5500]],iOff:null,
    t:[[/^(실속형|기본형|기본형방송패스|프리미엄)$/,2200],[/^프리미엄(플러스|넷플릭스hd)$/,4400],[/^프리미엄vod$/,5500]],inst:[2200,12100]}};
export const DEV_KO=[[/아이폰/g,'iphone'],[/갤럭시/g,'galaxy'],[/프로/g,'pro'],[/맥스/g,'max'],[/플러스/g,'plus'],[/울트라/g,'ultra'],[/에어/g,'air'],[/미니/g,'mini'],[/폴드/g,'fold'],[/플립/g,'flip'],[/워치/g,'watch'],[/패드/g,'pad']];
export const INS_TAIL = /\s+(일반|고급|라이트|VVIP|i?일반|i?고급|i?파손F?|I파손F|파손|폴드\d*|플립\d*|폴드\d*\/플립\d*|폴드\/플립)$/i;

/* ---------- 금액 글 ---------- */
export const won=n=>Math.round(+n||0).toLocaleString('ko-KR');
/* 출고가를 넘으면 안 받는 금액 칸(apply가 그대로 두고 say로 알려요). 화면은 거절되면 칸 글을 바로 되돌려요. */
export const CAPPED=new Set(['pre','ext','cardAmt']);
export const unum=s=>+String(s||'').replace(/[^\d]/g,'')||0;
export const wonSet=s=>{const t=String(s||'').replace(/[,\s원]/g,'');const m=t.match(/^(\d+(?:\.\d+)?)만$/);return m?Math.round(+m[1]*10000):unum(t);};

/* ---------- 요금제 ---------- */
export function splitPlan(n){n=String(n).trim();const q=[];let b='';let m;
  for(;;){m=n.match(/^(.*\S)\s*\(([^()]*)\)$/);if(m&&QB.test(m[2].trim())){q.unshift(m[2].trim());n=m[1].trim();continue;}break;}
  if((m=n.match(/^\(([^()]+)\)\s*(\S.*)$/))&&!/^(LTE|5G)$/i.test(m[1])){b=m[1].trim();n=m[2].trim();}
  else if((m=n.match(/^(.*\S)\s*\(([^()]*)\)$/))){b=m[2].trim();n=m[1].trim();}
  else if((m=n.match(/^(5G|LTE)\s+(.+?)\s+(초이스\s.*)$/))){b=m[2];n=m[1]+' '+m[3];}
  else if((m=n.match(/^(초이스\s*(?:\d+|더블|베이직|스페셜|프리미엄))\s+(\S.*)$/))){b=m[2];n=m[1];}
  else if((m=n.match(/^(.+?)\s+((?:초이스|플러스플랜|슈퍼플랜)\s*\S.*)$/))&&!/^(5G|LTE)$/i.test(m[1])){b=m[1];n=m[2];}
  n=n.replace(/(플랜)\s+(?=\d)/g,'$1');
  return [n+(q.length?' ('+q.join(', ')+')':''),b,n,q.join(', ')];}
export function baseOf(name){return splitPlan(name)[2];}
export function benOk(name,c){const b=splitPlan(name)[1];return !!(b&&DEF_BEN[c]&&DEF_BEN[c].test(b)&&!/\+/.test(b));}
export function badM(n){return BADM.test(n)||(KIDP.test(n)&&KIDW.test(n));}
export function kidMob(n){return KIDP.test(n)&&!KIDW.test(n);}
export function planMatch(p,spec){spec=String(spec||'').trim();if(!spec)return true;const num=spec.replace(/[,\s원]/g,'');
  if(/^\d+$/.test(num)){let n=+num;if(n<1000)n*=1000;return p[2]==n;}return p[1].replace(/\s/g,'').includes(spec.replace(/\s/g,''));}

/* ---------- 단말 ---------- */
export function capOf(n){const m=n.match(/(\d+)\s*(GB|TB)(?!\s*RAM)|\b(\d{3})G\b|\b([12])T\b/i);if(!m)return '';if(m[1])return m[1]+m[2].toUpperCase();if(m[3])return m[3]+'GB';return m[4]+'TB';}
export function famOf(n){const isNew=/\(NEW\)/i.test(n);let f=n.replace(/\(NEW\)/i,'').replace(/(\d+)\s*(GB|TB)(?!\s*RAM)|\b(\d{3})G\b|\b([12])T\b/i,'').replace(/\s5G\b/,'').replace(/\s+/g,' ').trim();return isNew?f+' (NEW)':f;}
export function kindOf(g,n){return g=='KIDSPHONE'||(g=='PHONE'&&/ZEM|키즈|주니어|어린이/i.test(n))?'키즈':g=='SMARTWATCH'?'워치':g=='TABLET'?'태블릿':/LTE/i.test(n)?'LTE':'5G';}
export function shortPet(n){return String(n).replace(/\(NEW\)/i,'').replace(/\s5G\b/,'').replace(/(\d+)\s*GB\b/i,'$1G').replace(/(\d+)\s*TB\b/i,'$1T').replace(/\s+/g,' ').trim();}
export function devLabel(d){return d.code==d.name?shortPet(d.name):`${modelLabel(d)} [${shortPet(d.name)}]`;}
export function modelLabel(d){if(!d.cap||/\d\s*(GB?|TB?)(\b|_|$)/i.test(d.code))return d.code;const num=(d.cap.match(/\d+/)||[''])[0];
  return new RegExp('(^|\\D)'+num+'(\\D|$)').test(d.code)?d.code:d.code+' '+d.cap;}
export const devNz=s=>DEV_KO.reduce((a,[r,w])=>a.replace(r,w),String(s).toLowerCase()).replace(/\[|\]|\s/g,'');

/* ---------- 할부 ---------- */
export function inst(P,n,r){if(!n||!P)return 0;const i=(r==null?RATE:r)/12;if(!i)return P/n;return P*i/(1-Math.pow(1+i,-n));}

/* ---------- 결합 ---------- */
export function combPick(L,fee){if(!fee)return '';let best='',bv=-1;
  L.forEach((r,i)=>{const t=String(r[2]||'');const m=t.match(/([\d,]{4,})\s*(미만|이상|초과|이하)/);if(!m)return;const v=+m[1].replace(/,/g,'');
    const ok=m[2]=='미만'?fee<v:m[2]=='이하'?fee<=v:m[2]=='초과'?fee>v:fee>=v;if(!ok)return;const key=m[2]=='미만'||m[2]=='이하'?0:v;if(key>bv){bv=key;best=String(i);}});
  return best;}
export function linesOk(t,n){t=String(t||'');let m=t.match(/(\d+)\s*~\s*(\d+)\s*회선/);if(m)return n>=+m[1]&&n<=+m[2];m=t.match(/(\d+)\s*회선\s*이상/);if(m)return n>=+m[1];m=t.match(/(\d+)\s*회선/);if(m)return n==+m[1];return true;}
export const hasLines=R=>R.some(x=>/\d+\s*회선/.test(String(x[2]||'')));

/* ---------- 날짜 ---------- */
export const ymdS=v=>{const p=String(v||'').split('-');return p.length==3?(+p[0])+'년 '+(+p[1])+'월 '+(+p[2])+'일':'';};
/* 'YYYY-MM-DD'에서 n일 뒤 'YYYY-MM-DD'(날짜만 세요, 시간대와 상관없어요) */
export function addDays(today,n){const [y,m,d]=String(today).split('-').map(Number);return new Date(Date.UTC(y,m-1,d+(+n||0))).toISOString().slice(0,10);}

/* ---------- 카드 글 읽기 (사본 서버 쪽) ---------- */
export function cardTxt_(s) { return String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
export function cardTiers_(ben, pm) {
  let n = function (s) { return Number(String(s).replace(/[,.]/g, '')) || 0; };
  let t = [], m, th, seg, x, re = /실적\s*(\d+(?:\.\d+)?)\s*만\s*원?\s*이상/g, hits = [];
  while ((m = re.exec(ben))) hits.push([m.index, m[0].length, Number(m[1])]);
  for (let h = 0; h < hits.length; h++) {
    th = hits[h][2]; seg = ben.slice(hits[h][0] + hits[h][1], h + 1 < hits.length ? hits[h + 1][0] : undefined).split('■')[0];
    x = seg.match(/최대\s*([\d,]{4,})\s*원/) || seg.match(/([\d,]{4,})\s*원/);
    if (t.length && th <= t[t.length - 1][0]) break;
    if (x && n(x[1]) >= 1000 && n(x[1]) <= 200000) t.push([th, n(x[1]), 0]);
  }
  let pre = /실적\s*(\d+(?:\.\d+)?)\s*만\s*원?\s*이상[^()■]{0,40}?\(\s*기본\s*([\d,.]+)\s*원?\s*\+\s*(?:추가|캐시백)\s*([\d,.]+)\s*원?\s*\)/g;
  while ((m = pre.exec(pm))) {
    let th2 = Number(m[1]), bb = n(m[2]), aa = n(m[3]), hit = null;
    for (let i = 0; i < t.length; i++) if (t[i][0] === th2) hit = t[i];
    if (hit) { hit[2] = aa; if (!hit[1]) hit[1] = bb; } else t.push([th2, bb, aa]);
  }
  t = t.filter(function (x) { return x[2] || !t.some(function (y) { return y[2] && y[1] === x[1] && y[0] !== x[0]; }); });
  t.sort(function (x, y) { return x[0] - y[0]; });
  return t.slice(0, 5);
}
export function cardPm_(name, pm) {
  if (!pm) return '';
  let until = (pm.match(/~\s*'?(\d{2}\.\d{1,2}\.\d{1,2})/) || [])[1], mon = (pm.match(/최대\s*(\d+)\s*(?:개월|회)/) || [])[1];
  return [String(name || '프로모션').trim(), until ? '~' + until : '', mon ? '최대 ' + mon + '개월' : ''].filter(function (x) { return x; }).join(' · ');
}

/* ---------- 보험 분류 (사본 서버 쪽) ---------- */
export function insFam_(name) {
  let n = String(name).replace(/\s+/g, ' ').trim();
  if (/^T\s?아이폰파손/.test(n)) return 'T 아이폰파손';
  let lg = n.match(/^폰교체 (패스|슬림)/); if (lg) return lg[0];
  if (/^(일반|고급|VVIP|폴드|파손)$/.test(n)) return '365 폰케어';
  n = n.replace(/_.*$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  let m = n.match(/^(심플|중고|I-중고|i\d+|365 폰케어|안심\s?체인지)/i);
  if (m) return m[1].replace(/^안심\s?체인지$/, '안심체인지');
  let prev;
  do { prev = n; n = n.replace(INS_TAIL, '').trim(); } while (n !== prev && n);
  return n || '기본';
}
export function insCov_(name, comp) {
  if (/중고/.test(name)) return '중고';
  if (/분실/.test(comp)) return '분실·파손';
  if (/파손/.test(comp)) return '파손';
  return '교체';
}
export function insKind_(name, target) {
  let s = String(target || '').replace(/\s/g, '').toLowerCase();
  let wear = /워치|웨어러블/.test(s), pad = /패드|태블릿|테블릿/.test(s);
  if (wear && pad) return '워치, 패드';
  if (wear) return '워치';
  if (pad) return '패드';
  s = s.replace(/아이폰/g, 'iphone').replace(/갤럭시z|갤럭시|galaxy/g, '').replace(/z(?=폴드|플립)/g, '');
  if (/(폴드|플립)\d|iphone\d|iphone(air|duo)|\d+promax|s시리즈/.test(s) && !/^(iphone)?duo$/.test(s.replace(/[^a-z가-힣\d]/g, ''))) {
    let out = [], fam = '';
    s.replace(/(폴드|플립)\(?폴드제외\)?/g, '$1').split(/[,\/]|(?=iphone)|(?=폴드)|(?=플립)/).forEach(function (p) {
      p = p.replace(/[()]/g, '').trim(); if (!p) return;
      let m = p.match(/^(iphone|폴드|플립)(.*)$/);
      if (m) { fam = m[1]; p = m[2]; } else if (!/^\d/.test(p)) { if (p === 's시리즈') out.push('갤럭시 S'); return; }
      if (!fam) return;
      let nm = (fam === 'iphone' ? '아이폰' : fam) + p.replace(/promax/, ' Pro Max').replace(/pro/, ' Pro').replace(/plus/, ' Plus').replace(/air/, 'Air').replace(/duo/, ' 듀오').replace(/울트라/, ' 울트라').replace(/max$/, ' Max');
      nm = nm.replace(/^아이폰 듀오$/, '듀오');
      if (out.indexOf(nm) < 0) out.push(nm);
    });
    if (out.length) return out.join(', ');
  }
  if (/duo/.test(s)) return '듀오';
  let noFold = /제외/.test(s) && /폴드|플립|폴더블|촐더블/.test(s);
  let fold = /폴드|폴더블/.test(s), flip = /플립|폴더블/.test(s);
  if ((fold || flip) && !noFold && !/안드로이드|삼성|아이폰|iphone|포함|외산/.test(s)) return fold && flip ? '폴드, 플립' : fold ? '폴드' : '플립';
  let ios = /iphone/.test(s) || /\(아이폰\)|\(ios|\(I\s/i.test(name) || /^I-/.test(name), and = /안드로이드|삼성|lg전자/.test(s) || /\(A\s/.test(name);
  if (ios && !and) return '아이폰';
  if (and && !ios) return noFold ? '갤럭시' : '갤럭시 전체';
  return noFold ? '갤럭시, 아이폰' : '전체';
}
export function insPrice_(target) {
  let s = String(target || '').replace(/\s/g, ''), lo = '', hi = '', m, re = /(\d+)만원(초과|이상|이하|미만)/g;
  while ((m = re.exec(s))) {
    let v = Number(m[1]) * 10000;
    if (m[2] === '이상') lo = v; else if (m[2] === '초과') lo = v + 1; else if (m[2] === '이하') hi = v; else hi = v - 1;
  }
  return [lo, hi];
}

/* ---------- 사본 서버 쪽 작은 도우미 (그대로) ---------- */
const CAR_LONG={SK:'SKT',SKT:'SKT',KT:'KT',LG:'LGUPLUS','LG U+':'LGUPLUS'};
function num_(s){if(s===null||s===undefined||String(s)==='')return 0;return Number(String(s).replace(/,/g,''))||0;}
function str_(s){return s===null||s===undefined?'':String(s).replace(/[\t\r\n]/g,' ').trim();}
function yn_(s){return String(s).trim().toUpperCase()==='N'?'N':'Y';}
function combAmt_(x){
  if(typeof x==='number')return x>0&&x<1?String(Math.round(x*100))+'%':String(Math.round(x));
  const s=String(x===null||x===undefined?'':x).replace(/[,\s원]/g,'');
  if(s==='')return '';
  if(/^\d+(\.\d+)?%$/.test(s))return s;
  return String(Number(s)||0);}

/* ---------- 관리 값 → 사본 boot 꼴 (사본 서버가 시트 탭으로 하던 일을 시트 없이 같은 차례로) ---------- */
/* 부가: 관리 줄 → syncTabs_(자료에 있는 부가는 월요금을 자료 값으로, 없던 부가는 A_KEY 칸에 '기본 아님'으로 붙임)
   → hide.부가는 '보이기 N' → getAdds_. 새 항목 숨기기는 서버가 hide에 넣어 줘요(약속 1-2) */
function bootAdds_(car,admin){
  const v=(admin.adds||[]).map(r=>[r[0],r[1],r[2],r[3],r[4]?'Y':'N',r[5]?'Y':'N']);
  const have={},add=[];v.forEach((r,i)=>{have[String(r[0]).trim()+'|'+String(r[2]).trim()]=i;});
  CARS.forEach(([c,cs])=>{const key=A_KEY[c];((car[c]||{}).sups||[]).forEach(s=>{const k=cs+'|'+s[0];
    if(Object.prototype.hasOwnProperty.call(have,k)){if(have[k]>=0&&Number(v[have[k]][3])!==s[1])v[have[k]][3]=s[1];return;}
    have[k]=-1;add.push([cs,key[0].test(s[0])?'부가1':key[1].test(s[0])?'부가2':'부가3',s[0],s[1],'N','Y']);});});
  const rows=v.concat(add),hb=new Set((admin.hide||{})['부가']||[]);
  rows.forEach(r=>{if(hb.has(String(r[0]).trim()+'|'+String(r[2]).trim()))r[5]='N';});
  return rows.filter(r=>String(r[2]).trim()&&String(r[5]).trim().toUpperCase()!=='N')
    .map(r=>[String(r[0]).trim(),String(r[1]).trim()||'부가3',String(r[2]).trim(),Number(String(r[3]).replace(/,/g,''))||0,String(r[4]).trim().toUpperCase()==='Y']);}
/* 보험: prodRows_('보험')(자동 분류 + 통신사·계열·보장·월요금 차례) → 같은 통신사|이름|가입 대상은 첫 줄 → insfix의 빈 글 아닌 칸만 덮기(insfix·hide 키는 통신사|이름: 그 이름의 줄 모두)
   → hide.보험은 '보이기 N' → getIns_ */
function bootIns_(car,admin){
  const out=[];
  CARS.forEach(([c,cs])=>{const C=car[c];if(!C)return;(C.ins||[]).forEach(x=>{const pr=insPrice_(x[2]);
    out.push([cs,insFam_(x[0]),x[0],insCov_(x[0],x[3]),insKind_(x[0],x[2]),pr[0],pr[1],x[1],'',x[2],x[3]]);});});
  const ord={'분실·파손':0,'파손':1,'교체':2,'중고':3},ci=s=>CARS.findIndex(x=>x[0]==CAR_LONG[s]);
  out.sort((a,b)=>ci(a[0])-ci(b[0])||(a[1]<b[1]?-1:a[1]>b[1]?1:0)||ord[a[3]]-ord[b[3]]||a[7]-b[7]);
  const seen=new Set(),fix=admin.insfix||{},hi=new Set((admin.hide||{})['보험']||[]);
  const rows=out.filter(r=>{const k=r[0]+'|'+r[2]+'|'+r[9];if(seen.has(k))return false;seen.add(k);return true;});  // 사본 PT 보험 key: 통신사|이름|가입 대상
  rows.forEach(r=>{const k=r[0]+'|'+r[2],f=Object.prototype.hasOwnProperty.call(fix,k)?fix[k]:null;
    if(f)[1,3,4,5,6].forEach((col,i)=>{if(f[i]!==''&&f[i]!==null&&f[i]!==undefined)r[col]=f[i];});r[8]=hi.has(k)?'N':'Y';});
  return rows.filter(r=>str_(r[2])&&yn_(r[8])==='Y').map(r=>{const n=x=>String(x).trim()===''?'':num_(x);
    return [str_(r[0]),str_(r[1]),str_(r[2]),str_(r[3]),str_(r[4])||'전체',n(r[5]),n(r[6]),num_(r[7])];});}
/* 결합: 결합 탭 줄(빈 칸은 '', 사용 Y/N) → getCombos_(이름 없는 줄·사용 N 줄은 빼고, 속도 칸은 빈 칸 null · '30%' 글 · 숫자) */
function bootCombos_(admin){
  return (admin.combos||[]).map(r=>Array.from({length:11},(_,i)=>r[i]===null||r[i]===undefined?'':r[i]).concat([r[11]?'Y':'N']))
    .filter(r=>String(r[1]).trim()&&String(r[11]).trim().toUpperCase()!=='N')
    .map(r=>r.slice(0,10).map((x,k)=>{if(k>=3&&k<=7){const s=combAmt_(x);return s===''?null:/%$/.test(s)?s:Number(s);}return String(x).trim();}));}

/* ---------- 유선 결합 금액 (사본 그대로) ---------- */
/* 인터넷+TV 번들 할인(월)·같이 신규 설치비 할인 (사본 wBun 그대로) */
export function wBun(car,o){const B=WBUN[car],r={i:0,t:0,inst:0};if(!B)return r;const nz=s=>String(s||'').toLowerCase().replace(/\s+/g,'');const n=nz(o.inet);
  if(n&&o.tv&&!(B.iOff&&B.iOff.test(o.comb||''))){const h=B.i.find(x=>x[0].test(n));r.i=h?h[1]:0;}
  [o.tv,o.tv2].forEach(t=>{const h=t&&B.t.find(x=>x[0].test(nz(t)));if(h&&(n||h[3]))r.t+=h[1]+(h[2]||0);});
  if(n&&o.tv)r.inst=B.inst[0]+B.inst[1];return r;}
export function combAmtR(r,i,tv){if(!r||!i)return 0;const sp=i[4]||0;
  let k=sp<=100?3:sp<=200?4:sp<=500?5:sp<10000?6:7,v=null;for(;k>=3&&v==null;k--)v=r[k];if(v==null)return 0;
  v=/%$/.test(String(v))?Math.round((+i[2]||0)*parseFloat(v)/100):(+v||0);
  const nt=String(r[8]||'');const num=s=>+s.replace(/−/g,'-').replace(/[\s,]/g,'');let m;
  if(tv){if((m=nt.match(/인터넷\s*\+\s*TV[^/]*?([+\-−]\s*[\d,]+)/)))v+=num(m[1]);
    if(/pop/i.test(tv[1])&&(m=nt.match(/TV\s*POP[^/]*?([+\-−]\s*[\d,]+)/i)))v+=num(m[1]);}
  return Math.max(0,v);}

/* ---------- 공시 (사본 그대로): 요금제 자리의 공시 = null | n | [번호이동, 기변, 신규], 원 ÷ 100 ---------- */
export function sup(dev,pi,typ){const v=dev.vec[pi];if(v==null)return null;if(typeof v==='number')return v*100;return v[(TYPES.find(t=>t[0]==typ)||TYPES[0])[2]]*100;}

/* ---------- 사본 화면 함수 상자 ----------
   사본 화면 함수들은 바깥 값(D·S·SET·HID…)을 직접 읽어요. 글을 그대로 두려고 한 상자 안에 D·S를 묶어 옮겨요.
   화면 칸을 고치던 줄은 빼고 S를 고치는 줄만 남겨요(이름 뒤 '// S 부분'). MOBFEE·MOB는 S.mobFee·S.mob이에요(약속 5-3). */
/* 사본 화면 파일의 칸마다 data-m(그 글자의 모드에서만 보임). 칸을 감싼 묶음의 data-m을 모두 거친 값 */
const FORM_M={sk:'msw',car:'ms',wcar:'w',wcarX:'w',typ:'msw',devq:'ms',color:'msw',plan:'ms',benefit:'m',pbenefit:'s',chg:'ms',ins:'ms',a1:'ms',a2:'ms',a3:'ms',
  inet:'w',onestop:'w',inetX:'w',inetXFee:'w',tvX:'w',tvXFee:'w',comb:'w',combC:'w',combX:'w',tv:'w',stb:'w',tv2:'w',stb2:'w',wx:'w',
  card:'mw',cardSel:'mw',cardTier:'mw',cardAmt:'mw',dcT:'ms',supX:'ms',dcM:'ms',extOn:'ms',ext:'ms',pay:'ms',pre:'ms',rest:'ms',mons:'ms',
  csComb:'ms',csLines:'ms',csCombC:'ms',csCombAmt:'ms',chPlan:'ms',chBen:'ms',chPlanD:'ms',chPlan2:'ms',chBen2:'ms',chPlanD2:'ms',
  chInet:'w',chWdI:'w',chTv:'w',chWdT:'w',chTv2:'w',chWdT2:'w',chWxFee:'w',chWx:'w',chWdX:'w',chComb:'w',chCombC:'w',chWdC:'w'};
function box(D,S){
  const A=D.adm||{},SET=A.set||{},NOTE=A.notice||{},HID=A.hide||{},ADDSET=A.adds||[],INS=A.ins||[],COMBOS=A.combos||[],XDEV=A.xdev||[],XSUP=A.xsup||[],CARDX=A.cardx||{};
  const ms=()=>S.mode=='m'||S.mode=='s';
function hid(cat,k){const s=HID[cat];return !!s&&s.has(k);}
function index(){for(const [c,cs] of CARS){const C=D.car[c];if(!C)continue;
  C.sups=C.sups||[];C.ins=C.ins||[];C.cards=C.cards||{pre:[],post:[]};
  const L=C.devs.filter(d=>!hid('단말',cs+'|'+d[0])).map(d=>{const grp=d[6]||'PHONE';return {code:d[0],name:d[1],rel:d[2],price:d[3],maker:d[4],vec:C.vecs[d[5]],grp,kind:kindOf(grp,d[1]),fam:famOf(d[1]),cap:capOf(d[1])};});
  const have=new Set(C.devs.map(d=>d[0])),pets=new Set(C.devs.map(d=>d[1]));
  for(const x of XDEV){if(x[0]!=cs||have.has(x[4])||pets.has(x[3]))continue;have.add(x[4]);const grp=XGRP[x[1]]||'PHONE';const nm=x[3]||x[4];
    L.push({code:x[4],name:nm,rel:x[6]||'',price:+x[5]||0,maker:x[2]||'',vec:C.plans.map(()=>0),grp,kind:XGRP[x[1]]?x[1]:kindOf(grp,nm),fam:famOf(nm),cap:capOf(nm),x:1});}
  for(const d of L){const pr=r=>r[6]?2:r[2]?1:0;const R=XSUP.filter(r=>r[0]==cs&&(r[1]==d.code||r[1]==d.name)).sort((a,b)=>pr(a)-pr(b));if(!R.length)continue;d.vec=d.vec.slice();
    for(const r of R){const v=[r[3],r[4]==null?r[3]:r[4],r[5]==null?r[3]:r[5]].map(x=>x/100);C.plans.forEach((p,i)=>{if(r[6]?p[1]==r[2]:(p[5]!='N'&&planMatch(p,r[2])))d.vec[i]=v;});}}
  C.list=L;
  C.phid=new Set();C.plans.forEach((p,i)=>{if(hid('요금제',cs+'|'+p[1]))C.phid.add(i);});
  C.cardsV={pre:C.cards.pre.filter(x=>!hid('카드',cs+'|제휴카드|'+x[1])),post:C.cards.post.filter(x=>!hid('카드',cs+'|DC카드|'+x[1]))};}
 D.wiredV={};for(const b in (D.wired||{})){const nm=WCAR[b];D.wiredV[b]={};for(const t in D.wired[b])D.wiredV[b][t]=D.wired[b][t].filter(x=>!hid('유선',nm+'|'+x[0]));}}
function setv(k,c){const r=SET[k];if(!r)return SET_DEF[k]||'';return String(r[c||S.car]||'').trim();}
function nv(k,c){const r=NOTE[k];return r?String(r[c||S.car]||''):'';}
function devs(){const C=D.car[S.car];return C?C.list.filter(d=>(GRP[S.mode]||GRP.m).includes(d.grp)):[];}
function curDev(){const C=D&&D.car[S.car];return C&&ms()?devs().find(d=>d.code==S.devc)||null:null;}
function avail(dev){const C=D.car[S.car];const ph=dev.kind=='5G'||dev.kind=='LTE';const a=C.plans.map((p,i)=>({p,i})).filter(x=>dev.vec[x.i]!=null&&!C.phid.has(x.i)&&(ph?!badM(x.p[1]):dev.kind=='키즈'||!kidMob(x.p[1])));
  const cur=a.filter(x=>x.p[5]!='N');return cur.length?cur:a;}
function bases(av){const m=new Map();for(const x of av){const [,s0,b,q]=splitPlan(x.p[1]);const s=[s0,q?'('+q+')':''].filter(Boolean).join(' ');if(!m.has(b))m.set(b,{b,min:x.p[2],v:[]});const o=m.get(b);o.min=Math.min(o.min,x.p[2]);o.v.push(Object.assign({s,q},x));}
  for(const o of m.values())o.v.sort((a,c)=>(!!a.q-!!c.q)||(!!a.s-!!c.s)||a.s.localeCompare(c.s,'ko'));
  return [...m.values()].sort((a,b)=>a.min-b.min||a.b.localeCompare(b.b,'ko'));}
function defPlan(dev,av){const v=setv('주요요금제 '+dev.kind)||(dev.kind=='워치'?WATCH_DEF[S.car]||'':'');const ph=dev.kind=='5G'||dev.kind=='LTE';
  if(!v){if(!ph)return null;const d=av.find(x=>x.p[0]==DEF_PLAN[S.car]);return (d||av[Math.floor(av.length*.7)]||{p:[null]}).p[0];}
  let c;const num=v.replace(/[,\s원]/g,'');
  if(/^\d+$/.test(num)){let n=+num;if(n<1000)n*=1000;c=av.filter(x=>x.p[2]==n);
    if(!c.length){const kp=av.filter(x=>/키즈|ZEM|주니어/i.test(x.p[1]));const pool=dev.kind=='키즈'&&kp.length?kp:av.filter(x=>!/틴|0\s?플랜|청년|시니어|청소년/.test(x.p[1]));
      let bd=1e9;pool.forEach(x=>{const d=Math.abs(x.p[2]-n);if(d<bd)bd=d;});c=pool.filter(x=>Math.abs(x.p[2]-n)==bd);}}else{const k=v.replace(/\s/g,'');c=av.filter(x=>x.p[1].replace(/\s/g,'').includes(k));const ex=c.filter(x=>baseOf(x.p[1]).replace(/\s/g,'')==k);if(ex.length)c=ex;}
  const kid=dev.kind=='키즈';const sc=x=>(/틴|0\s?플랜|청춘|만\d+세/.test(x.p[1])?8:0)+(QUAL.test(x.p[1])&&!(kid&&/키즈|주니어/.test(x.p[1]))?10:0)+(kid&&!/키즈|주니어|ZEM|팅|아이/i.test(x.p[1])?5:0)+(/^\(|태블릿|스마트기기/.test(x.p[1])?3:0)+(dev.kind=='LTE'&&/5G/.test(x.p[1])?4:0);
  const tb=x=>(benOk(x.p[1],S.car)?0:2)+(x.p[0]==DEF_PLAN[S.car]?0:1)+(splitPlan(x.p[1])[1]?1:0);
  c.sort((a,b)=>sc(a)-sc(b)||tb(a)-tb(b));return c.length?c[0].p[0]:null;}
function insNorm(n){return String(n).toLowerCase().replace(/아이폰/g,'iphone').replace(/갤럭시\s*z?|galaxy\s*z?/g,'').replace(/\(new\)/g,'').replace(/(\d+)\s*(gb|tb)/g,'').replace(/\b5g\b/g,'').replace(/프로/g,'pro').replace(/맥스/g,'max').replace(/플러스/g,'plus').replace(/에어/g,'air').replace(/듀오/g,'duo').replace(/\s+/g,'');}
function insTok(tok,d){const n=insNorm(d.name),ios=d.maker=='애플',fold=/폴드|fold/.test(n),flip=/플립|flip/.test(n),duo=ios&&/duo/.test(n);
  const wear=d.grp=='SMARTWATCH',pad=d.grp=='TABLET',phone=!wear&&!pad;tok=tok.trim();
  switch(tok){case '워치':return wear?4:-1;case '패드':return pad?4:-1;
    case '전체':return phone?0:-1;case '갤럭시 전체':return phone&&!ios?1:-1;case '아이폰 전체':return phone&&ios?1:-1;
    case '갤럭시':return phone&&!ios&&!fold&&!flip?2:-1;case '아이폰':return phone&&ios&&!duo?2:-1;
    case '폴드':return fold&&!ios?4:-1;case '플립':return flip&&!ios?4:-1;case '듀오':return duo?4:-1;
    case '갤럭시 S':return phone&&!ios&&/^s\d/.test(n)?3:-1;}
  const m=insNorm(tok);if(!m||!phone)return -1;const i=n.indexOf(m);if(i<0)return -1;
  return /^(pro|plus|max|air|e|울트라|ultra|\d)/.test(n.slice(i+m.length))?-1:5;}
function insFit(r,d){const p=+d.price||0;if(r[5]!==''&&r[5]!=null&&p&&p<+r[5])return -1;if(r[6]!==''&&r[6]!=null&&p&&p>+r[6])return -1;
  let best=-1;for(const t of String(r[4]||'전체').split(/[,·]/))if(t.trim())best=Math.max(best,insTok(t,d));return best;}
function insList(){const d=curDev();if(!d)return [];const cs=CAR_GRP[S.car];const seen=new Set();
  return INS.filter(r=>r[0]==cs).map(r=>({r,sc:insFit(r,d)})).filter(x=>x.sc>=0).map(({r,sc})=>({n:r[2],fee:+r[7]||0,cov:r[3],fam:r[1],sc,lo:+r[5]||0}))
    .filter(x=>{if(seen.has(x.n))return false;seen.add(x.n);return true;}).sort((a,b)=>insOrd(a.cov)-insOrd(b.cov)||a.fam.localeCompare(b.fam,'ko')||a.fee-b.fee);}
function insFam0(){return setv('보험 기본')||setv('보험 분실·파손')||INS_DEF[S.car]||'';}
function insDefault(L){const fam=insFam0(),F=L.filter(x=>x.fam==fam);
  const top=A=>A.length?A.slice().sort((a,b)=>b.sc-a.sc||b.lo-a.lo||a.fee-b.fee)[0].n:'';
  const cheap=A=>A.length?A.slice().sort((a,b)=>b.sc-a.sc||a.fee-b.fee)[0].n:'';
  return top(F.filter(x=>x.cov=='분실·파손'))||top(F.filter(x=>x.cov=='파손'))||top(F.filter(x=>x.cov=='교체'))||cheap(L.filter(x=>x.cov=='분실·파손'))||cheap(L.filter(x=>x.cov=='파손'))||'';}
function addRows(){const cs=CAR_GRP[S.car];const r=ADDSET.filter(x=>x[0]==cs);if(r.length)return r;
  const C=D.car[S.car];const k=A_KEY[S.car];return (C?C.sups:[]).map(x=>[cs,k[0].test(x[0])?'부가1':k[1].test(x[0])?'부가2':'부가3',x[0],x[1],false]);}
function cardCar(){return S.mode=='w'?W2CAR[S.wcar]:S.car;}
function cardList(){const c=cardCar();const K=c&&D.car[c]?D.car[c].cardsV:null;if(!K)return [];return S.card=='제휴카드'?K.pre:S.card=='DC카드'?K.post:[];}
function cardRow(){return S.card=='없음'?null:cardList().find(x=>String(x[0])==String(S.cardIdx))||null;}
function cardTiers(r){return r&&Array.isArray(r[5])?r[5]:[];}
function cardTierNow(r){const T=cardTiers(r);return T.length?T[Math.max(0,Math.min(+S.cardTier||0,T.length-1))]:null;}
function cardDiscNow(){const r=cardRow();if(!r)return 0;const t=cardTierNow(r);return t?t[1]+t[2]:(r[2]||0);}
function cardMin(x){const T=cardTiers(x);return T.length?T[0][1]+T[0][2]:(x[2]||0);}
function W(){return (D&&D.wiredV&&D.wiredV[S.wcar])||{};}
function wprod(k){const p=WPARTS.find(x=>x[0]==k);return (W()[p[1]]||[]).find(x=>x[0]==S[k])||null;}
function combList(){const cs=COMB_CAR[S.wcar]||[];return COMBOS.filter(r=>cs.includes(r[0]));}
function combRows(){return combList().filter(r=>r[1]==S.comb);}
function combRow(){const L=combRows();if(L.length==1)return L[0];if(S.combC!==''&&L[+S.combC])return L[+S.combC];const k=r=>JSON.stringify(r.slice(3,8));return L.length&&L.every(r=>k(r)==k(L[0]))?L[0]:null;}
function combAmt(){return combAmtR(combRow(),wprod('inet'),wprod('tv'));}
function wpOf(k,v){const p=WPARTS.find(x=>x[0]==k);return (W()[p[1]]||[]).find(x=>String(x[0])==String(v))||null;}
function stbDef(){const A=W().SETTOP||[],nz=s=>String(s||'').toLowerCase().replace(/\s+/g,''),re=STB_DEF[S.wcar],hit=re&&A.find(x=>re.test(nz(x[1])));if(hit)return hit[0];
  const L=A.filter(x=>!/사운드|sound/i.test(x[1]));return L.length?L.slice().sort((a,b)=>a[2]-b[2])[0][0]:'';}
function devSrc(q){const d0=curDev();q=String(q||'').trim();if(d0&&q==devLabel(d0))q='';const rank=m=>m=='삼성'?0:m=='애플'?1:2;
  const L=devs().slice().sort((a,b)=>rank(a.maker)-rank(b.maker)||String(a.maker).localeCompare(String(b.maker),'ko')||b.rel.localeCompare(a.rel,'ko')||a.name.localeCompare(b.name,'ko'));
  const nq=devNz(q),ws=q.split(/\s+/).map(devNz).filter(Boolean);
  const R=q?L.filter(x=>{const h=devNz(x.name+' '+x.code+' '+devLabel(x));return h.includes(nq)||ws.every(w=>h.includes(w));}):L;
  return R.slice(0,150).map(d=>({g:d.maker||'기타',v:devLabel(d),t:shortPet(d.name),s:modelLabel(d)+(d.price?' · '+won(d.price)+'원':'')}));}
  function fillDevList(){const L=devs().slice();if(S.devc&&!L.some(d=>d.code==S.devc))S.devc='';}// S 부분
  function fillPlan(){const dev=curDev();// S 부분
    if(!dev){S.plan=null;return;}
    const av=avail(dev);if(S.planAuto||!av.some(x=>x.p[0]==S.plan))S.plan=defPlan(dev,av);}
  function fillIns(){const L=insList();// S 부분
    if(S.insAuto)S.ins=S.mode=='s'?'':insDefault(L);else if(S.ins&&!L.some(x=>x.n==S.ins))S.ins='';}
  function fillAdds(){const R=addRows();// S 부분
    if(S.addAuto){if(S.mode=='m'&&!S.devc){S.a1=S.a2=S.a3='';}else{const pick=sl=>S.mode=='m'?((R.find(x=>x[1]==sl&&x[4])||[])[2]||''):'';S.a1=pick('부가1');S.a2=pick('부가2');S.a3=pick('부가3');S.addAuto=false;}}
    for(const [k] of [['a1','부가1'],['a2','부가2']]){if(S[k]&&!R.some(x=>x[2]==S[k]))S[k]='';}}
  function fillCard(){const opts=S.mode=='w'?['없음','DC카드']:S.mode=='m'?['없음','제휴카드','DC카드']:['없음'];if(!opts.includes(S.card))S.card='없음';// S 부분
    const L=cardList();if(!L.some(x=>String(x[0])==String(S.cardIdx)))S.cardIdx=L.length?String(L[0][0]):'';
    const r=cardRow(),T=cardTiers(r);
    if(T.length){S.cardTier=Math.max(0,Math.min(+S.cardTier||0,T.length-1));}}
  function fillWired(){if(!S.wcar||!WCAR[S.wcar])S.wcar=CAR2W[S.car]||'SKB';// S 부분
    for(const [k,t] of WPARTS){const L=W()[t]||[];if(S[k]&&!L.some(x=>x[0]==S[k]))S[k]='';}
    const cl=[...new Set(combList().map(r=>r[1]))];if(S.comb&&!cl.includes(S.comb))S.comb='';
    syncComb();}
  /* S 부분 + 안내 칸에 붙일 '자동' 글을 돌려줘요 */
  function syncComb(){const L=combRows();if(L.length<2||+S.combC>=L.length)S.combC='';
    let autoT='';if(L.length>1&&S.combC===''&&S.mobFee&&!combRow()){const p=combPick(L,S.mobFee);if(p!==''){S.combC=p;autoT=` (연계 모바일 월 ${won(S.mobFee)}원 기준 자동)`;}}
    S.combDisc=combAmt();return autoT;}
  function fillAll(){if(!D)return;fillDevList();fillPlan();fillIns();fillAdds();fillCard();fillWired();}// S 부분(applyMode·fillMobPlans는 화면만)
  function insFee(){return S.ins?((insList().find(x=>x.n==S.ins)||{fee:0}).fee):0;}
  function addFee(k){if(!S[k])return 0;const r=addRows().find(x=>x[2]==S[k]);return r?r[3]:0;}
  function supOk(){return S.supOv!=null&&S.supK==supKey();}
  function supKey(){return [S.car,S.devc,S.plan,S.typ].join('|');}
  function supNow(dev,pi){const a=sup(dev,pi,S.typ)||0;return supOk()&&dev===curDev()&&D.car[S.car].plans[pi]&&D.car[S.car].plans[pi][0]==S.plan?S.supOv:a;}
  function calc(dev,pi,pl,dc){const s=supNow(dev,pi);const sd=dc=='공시'?s:0;const n=+S.mon;const ext=+S.ext||0;
  const base=Math.max(0,dev.price-sd-ext);const card=S.card=='제휴카드'?Math.min(+S.cardAmt||0,base):0;
  /* 현금은 10원 아래를 버려요(사장님 기본 검사). 할부면 버린 몫은 할부원금으로, 현금 결제면 깎아 줘요(0~9원) */
  const cash=Math.floor((n?Math.min(+S.pre||0,base-card):Math.max(0,base-card))/10)*10;const P=n?Math.max(0,base-cash-card):0;
  const fee=pl[2];const disc=dc=='공시'?0:Math.floor(fee*0.25/10)*10;const m=Math.round(inst(P,n)/10)*10;
  return {s,sd,base,card,cash,P,fee,disc,m,f:fee-disc};}
  function cardMeta(r){const x=CARDX[CAR_GRP[cardCar()]+'|'+S.card+'|'+r[1]]||[],at=String(r[18]||'');return {url:x[0]||r[14]||'',qr:x[1]||r[15]||'',qe:r[16]||'',min:+r[17]||0,auto:/^(Y|1|필요)$/i.test(at)?'자동이체 필요':/^(N|0)?$/i.test(at)?'자동이체 불필요':at,fee:r[8]||r[9]?'국내 '+won(r[8]||0)+'원 / 해외 '+won(r[9]||0)+'원':''};}
  /* render0의 계산 부분(모바일·세컨): 화면 칸 줄은 빼고 S를 고치는 줄과 CUR·읽기판 값만. 세컨 혜택·전통신사 글은 S 칸 */
  /* 사본 renderWired의 계산 부분(화면 줄 빼기). 기타 통신사 칸은 S.inetX·S.inetXFee·S.tvX·S.tvXFee·S.wcarX·S.combX, 추가판매는 S.wx (사본 WFREE는 빈 표) */
  function quoteWired(){if(S.mode!='w')return null;
    const etc=S.wcar=='ETC';
    const items=etc?[['inet','인터넷'],['tv','TV']].map(([k,nm])=>{const v=String(S[k+'X']||'').trim();return v?{k,nm,name:v,fee:unum(S[k+'XFee']),inst:0}:null;}).filter(Boolean)
      :WPARTS.map(([k,t,nm])=>{const p=(k=='stb2'&&!S.tv2)||(k=='stb'&&!S.tv)?null:wprod(k);return p?{k,nm,name:p[1],fee:p[2],inst:p[3]}:null;}).filter(Boolean);
    const it=k=>items.find(x=>x.k==k)||{name:'',fee:0};
    const bun=etc?{i:0,t:0,inst:0}:wBun(S.wcar,{inet:it('inet').name,tv:it('tv').name,tv2:it('tv2').name,comb:S.comb||''}),bunM=bun.i+bun.t;
    const sum=items.reduce((a,x)=>a+x.fee,0);const disc=+S.combDisc||0;const tot=Math.max(0,sum-disc-bunM);const re=S.wtyp=='재약정';const inst0=re?0:items.reduce((a,x)=>a+(x.inst||0),0);/* 재약정은 설치비 없음 */
    const instDc=re?0:Math.min(inst0,bun.inst),inst=inst0-instDc;
    const wn=etc?(String(S.wcarX||'').trim()||'기타'):(WCAR[S.wcar]||S.wcar);const r=cardRow();
    const wx=String(S.wx||'').trim();if(!items.length&&!wx)return null;
    /* 시트 단말 칸: 인터넷 / 인터넷+TV / 인터넷+TV+TV+기타 처럼 가입한 것만 */
    const wdev=[it('inet').name&&'인터넷',it('tv').name&&'TV',it('tv2').name&&'TV',wx&&'기타'].filter(Boolean).join('+')||'유선';
    const cur={sk:'유선',car:wn,typ:S.wtyp,dev:wdev,code:'',plan:it('inet').name,fee:it('inet').fee,benefit:etc?String(S.combX||'').trim():(S.comb||''),benefitFee:disc,chg:S.onestop=='ON'?'원스톱':'',
      ins:it('tv').name,insFee:it('tv').fee,a1:it('stb').name,a1Fee:it('stb').fee,a2:it('tv2').name,a2Fee:it('tv2').fee,a3:it('stb2').name,a3Fee:it('stb2').fee,
      addSum:it('stb').fee+it('tv2').fee+it('stb2').fee,wextra:wx,install:inst,bunI:bun.i,bunT:bun.t,instDc,
      price:0,dc:'유선',pay:'유선',cardType:S.card=='없음'?'':S.card,cardName:r?r[1]:'',cardDisc:cardDiscNow(),total:tot,asof:D.v};
    return {cur,items,sum,disc,bunM,inst0,instDc,inst};}
  /* 사본 renderWired [견적 문구 복사]의 줄 */
  function wiredCopy(Wq){const {cur,items,disc,bunM,inst,instDc}=Wq;
    return [`[${cur.car} 유선 · ${S.wtyp}]`,...items.map(x=>`${x.nm}: ${x.name} 월 ${won(x.fee)}원`),S.comb?`결합: ${S.comb}${combRow()&&combRows().length>1?' · '+combRow()[2]:''} (월 ${won(disc)}원 할인)`:'',bunM?`인터넷+TV 번들 할인 월 ${won(bunM)}원`:'',`월 요금 합계 ${won(cur.total)}원 / 설치비 ${won(inst)}원${instDc?` (인터넷+TV 할인 ${won(instDc)}원 반영, 주중)`:''}`,`${D.v} 기준`];}
  function quote(){if(S.mode=='w'||S.mode=='x')return null;
    const C=D.car[S.car];const dev=curDev();const pi=dev?C.plans.findIndex(p=>p[0]==S.plan):-1;const pl=pi>=0?C.plans[pi]:null;
    if(!dev||!pl)return null;
    const typ=TYPES.find(t=>t[0]==S.typ)[1];const carName=CAR_GRP[S.car];const n=+S.mon;
    if(S.extOff){S.ext=0;}else if(S.extAuto&&!S.extMan){const s=supNow(dev,pi);const sd=S.dc=='공시'?s:0;const lim=wonSet(setv(S.mode=='s'?'추가지원금 세컨':'추가지원금 모바일'));S.ext=Math.min(lim,Math.max(0,dev.price-sd));}
    if(S.card=='제휴카드'&&S.cardAuto){const s=supNow(dev,pi);const sd=S.dc=='공시'?s:0;/* 선납은 10원 아래를 버린 값으로 빼요(calc의 현금과 같게: 할부원금 1~9원이 남지 않게, 전체 점검 2차 CALC-9) */
      S.cardAmt=Math.max(0,dev.price-sd-S.ext-(n?Math.floor((+S.pre||0)/10)*10:0));}
    const A=calc(dev,pi,pl,'공시'),B=calc(dev,pi,pl,'선');const sel=S.dc=='공시'?A:B;
    {const ov=supOk();if(!ov)S.supOv=null;}
    const sf=addFee('a1')+addFee('a2')+addFee('a3'),inf=insFee();const tot=sel.m+sel.f+sf+inf;
    const H=n||(S.dc=='선12'?12:24);const sumOf=x=>(n?x.m*n+x.cash:x.cash)+x.card+x.f*H;const d=sumOf(B)-sumOf(A);const bw=Math.abs(d)<1000?'비슷':d>0?'공시':'선약';
    const r=cardRow();const cardDisc=cardDiscNow();const cardM=sel.card&&r?Math.round(inst(sel.card,24,(parseFloat(r[3])||0)/100)/10)*10:0;
    const [base,suffix]=splitPlan(pl[1]);
    const cur={sk:MODE_NAME[S.mode],car:carName,typ,dev:dev.name,code:modelLabel(dev),plan:base,planFull:pl[1],fee:pl[2],
      benefit:S.mode=='m'?suffix:String(S.pbenefit||'').trim(),benefitFee:0,chg:String(S.chg||'').trim(),ins:S.ins,insFee:inf,
      a1:S.a1,a1Fee:addFee('a1'),a2:S.a2,a2Fee:addFee('a2'),a3:S.a3,a3Fee:addFee('a3'),addSum:sf,
      cardType:S.card=='없음'?'':S.card,cardName:r?r[1]:'',cardDisc,
      price:dev.price,dc:S.dc=='공시'?'공시':'선약'+S.dc.slice(1),sup:sel.sd,ext:Math.min(+S.ext||0,Math.max(0,dev.price-sel.sd)),pay:n?'할부'+n:'현금',cash:sel.cash,cardAmt:sel.card,P:sel.P,
      m:sel.m,disc:sel.disc,total:tot,asof:D.v,gsAmt:A.s,syDisc:B.disc};
    const tA=A.m+A.f+sf+inf,tB=B.m+B.f+sf+inf;
    /* diff는 판정 글에 보이는 금액(비슷이면 0), d는 선약 − 공시 총액 그대로 */
    return {cur,A,B,sel,tA,tB,bw,diff:bw=='비슷'?0:Math.abs(d),d,H,sf,inf,cardDisc,cardM,card:r,dev,pi,pl,typ,carName,n};}
  /* 할부 선납이 남은 금액(기기값 − 지원금 − 카드가)보다 크면 선납 칸 아래 안내 글, 아니면 빈 글(전체 점검 2차 CALC-10).
     친 값(S.pre)은 그대로 둬요: 공시/선약을 바꾸면 남은 금액도 바뀌어요. 10원 아래는 원래 버리니 견주지 않아요 */
  function preSay(Q){if(!ms()||!+S.mon||!Q||!Q.sel)return '';return Math.floor((+S.pre||0)/10)*10>Q.sel.base-Q.sel.card?`선납은 남은 금액 ${won(Q.sel.cash)}원까지만 들어가요`:'';}
  /* ---------- 칸 바뀜 (사본 처리기의 S 부분. 화면 칸에 다시 써 넣는 줄·render는 빼요) ---------- */
  const autoAll=()=>{S.planAuto=S.extAuto=S.insAuto=S.cardAuto=S.addAuto=S.combAuto=true;};
  /* 사본 setDevice: 재고 미리 받기(stkRow·stkSer·stkPre)는 접수(②) 칸이라 빼요 */
  function setDevice(code){S.devc=code;S.planAuto=true;S.extAuto=true;S.extMan=false;S.insAuto=true;S.cardAuto=true;fillPlan();fillIns();if(S.addAuto)fillAdds();}
  /* 사본 pickDev: devSay 글을 돌려줘요 */
  function pickDev(t,fuzzy){let say='';const devSay=x=>{say=x;};t=String(t||'').trim();if(!t){if(fuzzy&&curDev()){devSay('');}return say;}const L=devs();let d=L.find(x=>devLabel(x)==t);
    if(!d&&fuzzy){/* 일부만 적어도 찾기: 모델명이 같으면 그것, 여러 개면 같은 기종·용량 중 최신, 아니면 목록에서 고르라고 알림 */
      const KO=[[/아이폰/g,'iphone'],[/갤럭시/g,'galaxy'],[/프로/g,'pro'],[/맥스/g,'max'],[/플러스/g,'plus'],[/울트라/g,'ultra'],[/에어/g,'air'],[/미니/g,'mini'],[/폴드/g,'fold'],[/플립/g,'flip'],[/워치/g,'watch'],[/패드/g,'pad']];
      const nz=s=>KO.reduce((a,[r,w])=>a.replace(r,w),String(s).toLowerCase()).replace(/\[|\]|\s/g,'');const q=nz(t);
      const ws=t.split(/\s+/).map(nz).filter(Boolean);
      const c=L.filter(x=>{const h=nz(x.name+' '+x.code+' '+devLabel(x));return h.includes(q)||ws.every(w=>h.includes(w));});
      d=c.find(x=>nz(x.code)==q)||(c.length==1?c[0]:null);
      if(!d&&c.length>1&&c.every(x=>x.fam==c[0].fam&&x.cap==c[0].cap))d=c.slice().sort((a,b)=>b.rel.localeCompare(a.rel,'ko'))[0];
      if(!d){const o=curDev();devSay((c.length?`'${t}'에 맞는 단말이 ${c.length}개예요. 칸을 눌러 목록에서 골라 주세요`:`'${t}'에 맞는 단말이 없어요`)+(o?` (지금 계산은 ${devLabel(o)} 그대로)`:''));return say;}}
    devSay('');
    if(!d)return say;if(d.code===S.devc){return say;}setDevice(d.code);return say;}
  function a3Src(q){const nz=s=>String(s).toLowerCase().replace(/\s/g,''),n=nz(q||'');const R=addRows().slice().sort((a,b)=>String(a[1]).localeCompare(String(b[1]),'ko')||String(a[2]).localeCompare(String(b[2]),'ko'));if(S.a3&&q==S.a3)return R.map(x=>({g:x[1],v:x[2],t:x[2],s:won(x[3])+'원'}));
    return R.filter(x=>!n||nz(x[2]).includes(n)).slice(0,150).map(x=>({g:x[1],v:x[2],t:x[2],s:won(x[3])+'원'}));}
  /* 사본 clearSale의 S 부분 + 화면 칸(약속 5-3) 비우기. keep(사본 keepCust)이면 앞 모바일 상담 값(MOB·MOBFEE)은 그대로 */
  function clearSale(keep){S.chPlan='';S.chOff=[];S.chInet=S.chTv='-';S.csComb='';S.csCombC='';S.csCombMan=null;S.csLines=2;S.chPlanD='';S.chBen='';S.chPlan2='';S.chBen2='';S.chPlanD2='';S.chOffD={};S.chTv2=S.chComb='-';S.chCombC='';S.chWx=false;S.chWxFee=0;S.chWdI=S.chWdT=S.chWdT2=S.chWdX=S.chWdC='';
    for(const k of ['color','pbenefit','chg','wcarX','combX','wx','inetX','tvX'])S[k]='';S.inetXFee=S.tvXFee=0;
    S.pre=0;saleDefaults(S);S.onestop='OFF';if(!keep){S.mob='';S.mobFee=0;}fillCard();}
  function clearProducts(){S.devc='';S.plan=null;S.ins='';S.a1=S.a2=S.a3='';S.ext=0;WPARTS.forEach(([k])=>S[k]='');S.comb='';S.combC='';S.combDisc=0;autoAll();fillAll();}
  const digits=v=>String(v==null?'':v).replace(/[^\d]/g,'');
  /* 상담 돈 칸(공시 · 추가지원금 · 현금가 · 카드가 · 결합 할인. 유선의 월 요금 칸 셋은 wonSet)의 글: '20만' · '12.5만'처럼 숫자와 '만'만 적었으면 그 금액으로 바꿔요(설치 전 점검 PCCONSULT-12, 관리자 설정과 같은 wonSet).
     그 밖의 글은 그대로 두고 막지도 않아요: 한글을 치는 중간 글('20ㅁ' · '20마')마다 와서, 막으면 '만'을 칠 수 없어요 */
  const manIn=v=>{const t=String(v==null?'':v).replace(/[,\s원]/g,'');return /^\d{1,9}(\.\d+)?만$/.test(t)?String(wonSet(t)):v;};
  /* 날짜 칸은 빈 글이나 YYYY-MM-DD만 받아요(전체 점검 2차 CONSULT-8: 연도 다섯·여섯 자리는 종이가 못 읽어 기본 날짜로 찍혀요) */
  const ymdOk=v=>v==null||v===''||/^\d{4}-\d{2}-\d{2}$/.test(String(v));
  /* 부가·보험이 바뀌면 그 줄의 해지 체크·해지일도 지워요(전체 점검 2차 CONSULT-9 · CALC-6: 지운 뒤 '○○ 해지' 칸이 남거나, 새로 고른 부가가 말없이 해지로 잡히지 않게) */
  function offDrop(k,was){if(String(was==null?'':was)===String(S[k]==null?'':S[k]))return;if(Array.isArray(S.chOff)&&S.chOff.includes(k))S.chOff=S.chOff.filter(x=>x!=k);if(S.chOffD&&k in S.chOffD)delete S.chOffD[k];}
  /* 통신사(통신사 칸 · 3사 비교 줄) · 단말 검색 · 판매구분을 바꾸면 보험 · 부가가 저절로 바뀌어요: 앞 값을 기억해 두고(offWas) 바뀐 칸만 offDrop(설치 전 점검 PCCONSULT-9). 용량 단추는 기본 보험을 거쳐 손으로 고른 보험을 되살려서, 그 사이에 지워진 체크도 capSwitch(consult-extra.js)가 되살려요 */
  const OFFK=['a1','a2','a3','ins'];
  function offWas(){return OFFK.map(k=>S[k]);}
  function offMoved(was){OFFK.forEach((k,i)=>offDrop(k,was[i]));}
  /* 사본 isColor: 색상 목록(관리 색상표 = D.adm.colors)에 있는 이름인지. 사본 LISTS['색상']은 ①에 없어요 */
  function isColor(v){const CL=A.colors||{};for(const k in CL)if((CL[k]||[]).includes(v))return true;return false;}
  /* 사본 applyMode의 색상 칸: 유선으로 가면 비었거나 색상 이름인 칸에 연계 모델명, 유선에서 나오면 모델명·직접 적은 글은 비움 */
  function modeColor(pm){const m=S.mode;if((pm=='w')===(m=='w'))return;const v=String(S.color||'').trim();
    if(m=='w'){if(!v||isColor(v))S.color=S.mob||'';}else if(v&&(v==S.mob||!isColor(v)))S.color='';}
  /* 사본 doSave의 [추가: …] 갈래: 고객 칸은 두고 새 판매. 앞이 모바일이면 그 단말·요금을 연계 값으로, 세컨이면 모단말 요금제를 혜택 칸에 */
  function nextSale(Q,next){const pm=S.mode,prev=(Q&&Q.cur)||{};clearSale(true);S.mode=next;autoAll();S.devc='';
    if(next=='s'&&pm=='m')S.pbenefit=prev.plan||'';
    if(pm=='m'){S.mob=prev.code||'';S.mobFee=+prev.fee||0;}
    if(next=='w')S.color=S.mob;fillAll();return S;}
  function apply(id,v){let say='';
    switch(id){
      case 'csClr':clearSale();clearProducts();break;
      /* 유선에는 보험 · 부가 칸이 없어 잠깐 비어요(지운 것이 아니에요): 해지 체크나 해지일이 있으면 앞 이름을 offW에 기억했다가, 유선에서 나올 때 이름이 달라진 줄만 지워요(PCCONSULT-9) */
      case 'sk':{const pm=S.mode,was=pm=='w'&&S.offW||offWas();delete S.offW;S.mode=v;autoAll();fillAll();
        if(v!='w')offMoved(was);else if((S.chOff||[]).length||Object.keys(S.chOffD||{}).length)S.offW=was;modeColor(pm);break;}
      case 'car':{const old=curDev(),was=offWas();S.car=v;S.wcar=CAR2W[S.car];
        if(old){const L=devs();const d=L.find(x=>x.code==old.code)||L.find(x=>x.fam==old.fam&&x.cap==old.cap);S.devc=d?d.code:'';}
        autoAll();fillAll();offMoved(was);break;}
      case 'typ':if(S.mode=='w')S.wtyp=v;else S.typ=v;S.extAuto=true;break;
      case 'devq':{const was=offWas();say=pickDev(v,true);offMoved(was);break;}
      case 'plan':{const dev=curDev();if(!dev)break;const o=bases(avail(dev)).find(x=>x.b==v);if(!o)break;
        const p=o.v.find(x=>!x.q&&benOk(x.p[1],S.car))||o.v.find(x=>!x.s)||o.v.slice().sort((a,b)=>a.p[2]-b.p[2])[0];S.plan=p.p[0];S.planAuto=false;S.extAuto=true;fillPlan();break;}
      case 'benefit':S.plan=+v;S.planAuto=false;S.extAuto=true;break;
      case 'ins':{const o=S.ins;S.ins=v;S.insAuto=false;fillIns();offDrop('ins',o);break;}
      case 'a1':case 'a2':{const o=S[id];S[id]=v;offDrop(id,o);break;}
      case 'a3':{const o=S.a3;S.a3=String(v==null?'':v).trim();offDrop('a3',o);break;}
      /* 공시지원금 고치기: 이번 판매(지금 통신사·단말·요금제·유형)에만. 비우면 자동 값으로. 여덟 자리를 넘으면 받지 않고 알려요(2차 점검 MFLOWSALE-6) */
      case 'supX':{const d=digits(manIn(v));if(d.length>8){say='공시지원금은 8자리까지예요';break;}if(d===''){S.supOv=null;}else{S.supOv=+d;S.supK=supKey();}S.extAuto=true;break;}
      case 'dcT':S.dc=v=='공시'?'공시':'선24';S.extAuto=true;break;
      case 'dcM':S.dc='선'+v;S.extAuto=true;break;
      case 'pay':S.pay=v;S.mon=S.pay=='할부'?+S.mons:0;break;
      case 'mons':S.mons=+v;if(S.pay=='할부')S.mon=S.mons;break;
      /* 추가지원금·카드가도 출고가까지만(사장님 기본 검사: 오타 막기, 넘으면 그대로 두고 안내). 추가지원금 칸을 비우면 바로 자동 값으로 돌아가요(전체 점검 2차 CONSULT-5) */
      case 'ext':{const d=digits(manIn(v)),c=curDev(),mx=c?+c.price||0:0;if(mx&&+d>mx){say=`추가지원금은 출고가 ${won(mx)}원까지예요`;break;}S.ext=+d||0;S.extAuto=d==='';S.extOff=false;S.extMan=d!=='';break;}
      case 'extOn':S.extOff=!S.extOff;if(!S.extOff){S.extAuto=true;S.extMan=false;}break;
      /* 선납금은 출고가까지만 (넘으면 그대로 두고 안내). 할부에서 남은 금액보다 크면 받되 알려요(preSay) */
      case 'pre':{const n=unum(manIn(v)),d=curDev(),mx=d?+d.price||0:0;if(mx&&n>mx){say=`현금가는 출고가 ${won(mx)}원까지예요`;break;}S.pre=n;if(+S.mon)say=preSay(quote());break;}
      case 'cardAmt':{const n=+digits(manIn(v))||0,c=curDev(),mx=c?+c.price||0:0;if(mx&&n>mx){say=`카드가는 출고가 ${won(mx)}원까지예요`;break;}S.cardAmt=n;S.cardAuto=false;break;}
      case 'card':S.card=v;S.cardAuto=true;fillCard();break;
      case 'cardSel':S.cardIdx=v;S.cardTier=0;fillCard();break;
      case 'cardTier':S.cardTier=+v||0;break;
      /* 변경 계획 무리 (사본 csComb·csCombC·csLines·csCombAmt·chPlan·chBen·chPlan2·chBen2·날짜 칸·chAdd 처리기) */
      case 'csComb':S.csComb=v;S.csCombC='';S.csCombMan=null;break;
      case 'csCombC':S.csCombC=v;S.csCombMan=null;break;
      case 'csLines':S.csLines=+v;S.csCombC='';S.csCombMan=null;break;
      case 'csCombAmt':S.csCombMan=unum(manIn(v));break;
      case 'chPlan':S.chPlan=v;S.chBen='';break;
      case 'chBen':S.chBen=v;break;
      case 'chPlan2':S.chPlan2=v;S.chBen2='';break;
      case 'chBen2':S.chBen2=v;break;
      case 'chPlanD':case 'chPlanD2':if(ymdOk(v))S[id]=v;break;
      /* 해지 체크 [키, 참/거짓] · 해지일 [키, 'YYYY-MM-DD'] */
      case 'chOff':{const [k,on]=v;const L=(S.chOff||[]).filter(x=>x!=k);if(on)L.push(k);S.chOff=L;break;}
      case 'chOffD':{const [k,d]=v;if(ymdOk(d))(S.chOffD||(S.chOffD={}))[k]=d;break;}
      /* 유선 무리 (사본 wcar·WPARTS·comb·combC·onestop 처리기). TV를 고르면 빈 셋톱에 기본 셋톱, TV를 비우면 그 셋톱도 비움 */
      case 'wcar':S.wcar=v;S.combAuto=true;fillWired();fillCard();break;
      case 'inet':case 'tv':case 'stb':case 'tv2':case 'stb2':S[id]=v==null?'':v;if(id=='tv2'&&!S.tv2)S.stb2='';if(id=='tv'&&!S.tv)S.stb='';
        if((id=='tv'||id=='tv2')&&S[id]){const sk=id=='tv'?'stb':'stb2';if(!S[sk])S[sk]=stbDef();}S.combAuto=true;syncComb();break;
      case 'comb':S.comb=v;S.combC='';S.combAuto=true;syncComb();break;
      case 'combC':S.combC=v;S.combAuto=true;syncComb();break;
      case 'onestop':S.onestop=v===true||v=='ON'?'ON':'OFF';break;
      /* 기타 통신사·추가판매 적는 칸(사본은 화면 칸을 읽음). 돈 칸은 숫자로 */
      case 'inetX':case 'tvX':case 'wcarX':case 'combX':case 'wx':S[id]=String(v==null?'':v);break;
      case 'inetXFee':case 'tvXFee':S[id]=wonSet(v);break;
      /* 유선 변경 계획 무리 (사본 chInet·chTv·chTv2·chComb·chCombC·chWx·chWxFee·날짜 칸 처리기). 바꾸지 않음 = '-' */
      case 'chInet':case 'chTv':case 'chTv2':S[id]=v;break;
      case 'chComb':S.chComb=v;S.chCombC='';break;
      case 'chCombC':S.chCombC=v;break;
      case 'chWx':S.chWx=!!v;break;
      case 'chWxFee':S.chWxFee=wonSet(v);break;
      case 'chWdI':case 'chWdT':case 'chWdT2':case 'chWdX':case 'chWdC':if(ymdOk(v))S[id]=v;break;
      default:return {S,say:''};}
    return {S,say};}
  /* ---------- 고르기 목록 (사본 fill*가 넣던 <option>의 [값, 글]. 숨긴 칸·빈 칸 안내는 []) ---------- */
  function choices(){const m=S.mode,mw=m=='m'||m=='w',o={};
    o.car=ms()?CARS.map(x=>[x[0],x[1]]):[];
    o.typ=m=='w'?WTYPS.map(x=>[x,x]):m=='x'?[]:[['new','신규'],['mnp','이동'],['chg','기변']];
    o.plan=[];o.benefit=[];const dev=ms()?curDev():null;
    if(dev){const av=avail(dev);const bs=bases(av);const cur=av.find(x=>x.p[0]==S.plan);const cb=cur?baseOf(cur.p[1]):'';
      if(bs.length)o.plan=(cur?[]:[['','요금제 선택']]).concat(bs.map(b=>[b.b,`${b.b} [${won(b.min)}]`]));
      const ob=bs.find(x=>x.b==cb);if(m=='m'&&ob)o.benefit=ob.v.map(x=>[String(x.p[0]),`${x.s||'혜택 없음'} [${won(x.p[2])}]`]);}
    o.ins=[];if(ms()){const L=insList();const f0=insFam0(),fams=[...new Set(L.map(x=>x.fam))].sort((a,b)=>(b==f0)-(a==f0));
      o.ins=[['','미가입']];for(const fm of fams)for(const x of L.filter(y=>y.fam==fm))o.ins.push([String(x.n),`${x.n} · ${won(x.fee)}원${x.cov=='분실·파손'?'':' ('+x.cov+')'}`]);}
    for(const [k,sl] of [['a1','부가1'],['a2','부가2']]){o[k]=[];if(!ms())continue;const L=addRows().filter(x=>x[1]==sl);
      o[k]=[['','없음']].concat(L.map(x=>[String(x[2]),`${x[2]} · ${won(x[3])}`]));if(S[k]&&!L.some(x=>x[2]==S[k]))o[k].push([String(S[k]),String(S[k])]);}
    o.a3=ms()?a3Src('').map(x=>[String(x.v),x.g+' · '+x.s]):[];
    const copts=m=='w'?['없음','DC카드']:m=='m'?['없음','제휴카드','DC카드']:['없음'];
    o.card=mw?copts.map(x=>[x,x]):[];o.cardSel=[];o.cardSelGroup=[];o.cardTier=[];
    if(mw&&S.card!='없음'){const L=cardList();
      /* 카드사별 묶음: 이름 앞 [삼성]·[현대]… cardSelGroup은 같은 차례의 카드사 이름(화면이 묶음 이름표로, 사장님 기본 검사) */
      const co=x=>{const r=String(x[1]).match(/^\s*\[([^\]]+)\]/);return r?r[1].trim():'기타';},nm=x=>String(x[1]).replace(/^\s*\[[^\]]+\]\s*/,'');
      for(const c of new Set(L.map(co)))for(const x of L.filter(y=>co(y)==c)){o.cardSel.push([String(x[0]),`${nm(x)} · 월 ${won(cardMin(x))}원~`]);o.cardSelGroup.push(c);}
      o.cardTier=cardTiers(cardRow()).map((t,i)=>[String(i),`${t[0]}만원 이상 · 월 ${won(t[1]+t[2])}원${t[2]?` (기본 ${won(t[1])} + 프로모션 ${won(t[2])})`:''}`]);}
    o.pay=ms()?[['현금','현금'],['할부','할부']]:[];
    o.mons=ms()&&S.pay=='할부'?[['12','12'],['24','24'],['30','30'],['36','36']]:[];
    /* 변경 계획(사본 csFill): 회선 칸은 회선 조건이 있는 결합만, 조건 칸은 줄이 둘 이상일 때만, 2차 줄은 1차를 골랐을 때만 */
    o.csComb=[];o.csLines=[];o.csCombC=[];o.chPlan=[];o.chBen=[];o.chPlan2=[];o.chBen2=[];
    if(ms()){const CL=csCombL(),nms=[...new Set(CL.map(x=>x[1]))];o.csComb=[['','안 함']].concat(nms.map(n=>[String(n),String(n)]));
      const R0=CL.filter(x=>x[1]==S.csComb),n=+S.csLines||2,R=hasLines(R0)?R0.filter(x=>linesOk(x[2],n)):R0;
      if(hasLines(R0))o.csLines=[['1','1회선'],['2','2회선'],['3','3회선'],['4','4회선'],['5','5회선'],['6','6회선 이상']];
      const auto=R.some(x=>/[\d,]{4,}\s*(미만|이상|초과|이하)/.test(String(x[2]||'')));
      if(R.length>1)o.csCombC=[['',auto?'자동 (요금제 금액으로)':'조건 고르기']].concat(R.map((x,i)=>[String(i),String(x[2]||'조건 '+(i+1))]));
      /* 자격이 붙은 줄은 본 요금제 혜택 목록(bases)처럼 자격도 보여요: 자격만 다른 줄이 '혜택 없음'으로 똑같이 보이지 않게(설치 전 점검 PCCONSULT-2) */
      const ben=k=>csPlanVars(k).map(p=>{const [,s0,,q]=splitPlan(p[1]);return [String(p[0]),([s0,q?'('+q+')':''].filter(Boolean).join(' ')||'혜택 없음')+' ['+won(p[2])+']'];});
      o.chPlan=[['','바꾸지 않음']].concat(o.plan);o.chBen=ben('');
      if(S.chPlan){o.chPlan2=[['','2차 변경 없음']].concat(o.plan);o.chBen2=ben('2');}}
    /* 유선(사본 fillWired·syncComb·csFill 유선 갈래): 기타 통신사면 목록 칸은 숨김, 조건 칸은 줄이 둘 이상일 때만. 셋톱은 TV가 없어도 목록은 줘요(화면이 막음) */
    for(const k of ['wcar','inet','tv','stb','tv2','stb2','comb','combC','chInet','chTv','chTv2','chComb','chCombC'])o[k]=[];
    if(m=='w'){const etc=S.wcar=='ETC',sp=x=>x[4]?' ('+(x[4]>=1000?(x[4]/1000)+'G':x[4]+'M')+')':'',wl={};
      o.wcar=[['SKB','SK'],['KT','KT'],['LGUPLUS','LG'],['ETC','기타']];
      for(const [k,t] of WPARTS)wl[k]=[['','미가입']].concat((W()[t]||[]).map(x=>[String(x[0]),`${x[1]} · ${won(x[2])}${sp(x)}`]));
      const cl=[...new Set(combList().map(r=>r[1]))].map(n=>[String(n),String(n)]);
      if(!etc){for(const [k] of WPARTS)o[k]=wl[k];o.comb=[['','안 함']].concat(cl);const L=combRows();
        if(L.length>1)o.combC=[['',S.combC===''&&combRow()?'조건 (인터넷 할인 같음)':'조건 고르기']].concat(L.map((r,i)=>[String(i),String(r[2]||'조건 '+(i+1))]));}
      for(const [k,id] of [['inet','chInet'],['tv','chTv'],['tv2','chTv2']])o[id]=[['-','바꾸지 않음']].concat(wl[k]);
      o.chComb=[['-','바꾸지 않음'],['','결합 안 함']].concat(cl);
      const CR=S.chComb&&S.chComb!='-'?combList().filter(x=>x[1]==S.chComb):[];
      if(CR.length>1)o.chCombC=[['','조건 고르기']].concat(CR.map((x,i)=>[String(i),String(x[2]||'조건 '+(i+1))]));}
    return o;}
  /* ---------- 요금 변경 계획 (사본 csCombL·csCombCalc·csPlanVars·csNewPlan·csFill·csRender 모바일 갈래·csTot) ---------- */
  function csCombL(){const g=CAR_GRP[S.car];return COMBOS.filter(x=>x[0]==g);}
  /* 상담 결합할인: 조건 줄(요금 금액 조건이면 자동 고름) → 기타 할인 칸의 '모바일 30%'·'모바일 1100' 으로 월 할인 계산. 직접 적으면 그 금액 */
  function csCombCalc(fee){const R0=csCombL().filter(x=>x[1]==S.csComb),n=+S.csLines||2,R=hasLines(R0)?R0.filter(x=>linesOk(x[2],n)):R0;if(!S.csComb||!R.length)return {amt:0,row:null,R:R};
    let i=S.csCombC!=null&&S.csCombC!==''&&R[+S.csCombC]?+S.csCombC:-1;if(i<0){if(R.length==1)i=0;else{const p=combPick(R,fee);i=p===''?-1:+p;}}
    const row=i>=0?R[i]:null;if(S.csCombMan!=null)return {amt:+S.csCombMan||0,row:row,R:R,man:1};if(!row)return {amt:0,row:null,R:R};
    const tx=String(row[8]||'').replace(/,/g,'');let m=tx.match(/모바일[^0-9%]{0,6}(\d{1,2})\s*%/);
    if(m)return {amt:Math.floor(fee*(+m[1])/1000)*10,row:row,R:R,pct:+m[1]};m=tx.match(/모바일[^0-9]{0,6}(\d{3,})/);return {amt:m?+m[1]:0,row:row,R:R,none:!m};}
  /* 바꿀 요금제의 혜택 종류 (이 단말에 되는 것만). 통신사 자료가 없으면 []. 목록(bases)은 자격을 뺀 이름이라, 자격((만 65세 이상) · (복지) …)이 붙은 줄만 있는 요금제는 자격을 뺀 이름으로 찾아요(설치 전 점검 PCCONSULT-2) */
  function csPlanVars(k){k=k||'';const cp=S['chPlan'+k];if(!cp||!D)return [];const dv=curDev(),C=D.car[S.car];const L=dv?avail(dv).map(x=>x.p):C?C.plans:[];const V=L.filter(p=>splitPlan(p[1])[0]==cp);return V.length?V:L.filter(p=>splitPlan(p[1])[2]==cp);}
  /* 고르지 않으면 지금 혜택과 같은 것 → 혜택 없음 → 첫 번째 (사본 CUR = Q.cur) */
  function csNewPlan(Q,k){k=k||'';if(k&&!S.chPlan)return null;const V=csPlanVars(k);if(!V.length)return null;const sel=V.find(p=>String(p[0])==String(S['chBen'+k]));if(sel)return sel;const p1=k?csNewPlan(Q,''):null,cb=(p1?splitPlan(p1[1])[1]:Q&&Q.cur&&Q.cur.benefit)||'';return (cb&&V.find(p=>splitPlan(p[1])[1]==cb))||V.find(p=>!splitPlan(p[1])[1])||V[0];}
  /* 사본 csFill의 S 부분(모바일·세컨): 사라진 결합 이름, 요금제 칸에 없는 바꿀 요금제 비우기, 해지일 묶음 처음 값 */
  function csFillS(){if(ms()){const nms=[...new Set(csCombL().map(x=>x[1]))];if(S.csComb&&!nms.includes(S.csComb))S.csComb='';
      const dev=curDev(),pv=dev?bases(avail(dev)).map(o=>o.b):[];for(const id of ['chPlan','chPlan2']){const cur=String(S[id]||'');if(cur&&!pv.includes(cur))S[id]='';}
      if(!S.chOffD)S.chOffD={};}
    /* 유선: 바꿀 인터넷·TV·결합이 목록에 없으면 '바꾸지 않음'(사본은 비어 있으면 그대로 둬요) */
    if(S.mode=='w'){for(const [k,id] of [['inet','chInet'],['tv','chTv'],['tv2','chTv2']]){if(S[id]==null)continue;const cur=String(S[id]),t=WPARTS.find(x=>x[0]==k)[1];
        if(cur!='-'&&cur!==''&&!(W()[t]||[]).some(x=>String(x[0])==cur))S[id]='-';}
      if(S.chComb!=null){const cc=String(S.chComb);if(cc!='-'&&cc!==''&&!combList().some(x=>x[1]==cc))S.chComb='-';}}}
  const num=v=>Math.round(+v||0);
  /* 날짜별 표(사본 csRender 모바일 갈래의 칸 모양). 날짜는 today 기준 */
  /* 사본 csRender 유선 갈래: 개통 시 → 변경 후. 날짜 기본 = 오늘 + 인터넷TV 유지일(유선 통신사 기준) */
  function consultWired(Wq,today){csFillS();if(S.mode!='w'||!Wq||!Wq.cur)return null;const CUR=Wq.cur,dAfter=n=>addDays(today,n);
    const g=k=>S[k]==null?'-':String(S[k]),cI=g('chInet'),cT=g('chTv'),cT2=g('chTv2'),cC=g('chComb');
    /* '기타' 통신사는 상품이 자료에 없어요: 손으로 적은 이름 · 요금(Wq.items)으로 견줘요(안 그러면 '변경 후'가 0원, 설치 전 점검 HANDSELL-3) */
    const etc=k=>{const x=Wq.items.find(x=>x.k==k);return x?['',x.name,x.fee]:null;};
    const i0=S.wcar=='ETC'?etc('inet'):wprod('inet'),t0=S.wcar=='ETC'?etc('tv'):S.tv?wprod('tv'):null,s0=S.tv?wprod('stb'):null,v0=S.tv2?wprod('tv2'):null,s20=S.tv2&&S.stb2?wprod('stb2'):null;
    const i1=cI=='-'?i0:wpOf('inet',cI),t1=cT=='-'?t0:(cT?wpOf('tv',cT):null),s1=t1?s0:null,v1=cT2=='-'?v0:(cT2?wpOf('tv',cT2):null),s21=v1?s20:null;
    const fe=p=>p?p[2]:0,nm=p=>p?p[1]:'',wx=String(S.wx||'').trim(),xf=wx?(+S.chWxFee||0):0,xf2=S.chWx?0:xf;
    const rows=[],csRow=(t,a,an,b,bn)=>rows.push([t,[num(a),num(b)],[an?an:null,bn!=null&&bn!==an?(bn||'없음'):null]]);
    csRow('인터넷',fe(i0),nm(i0),fe(i1),nm(i1));if(t0||t1)csRow('TV1',fe(t0),nm(t0),fe(t1),nm(t1));if(s0)csRow('TV1 셋톱',fe(s0),nm(s0),fe(s1),s1?nm(s1):'해지');
    if(v0||v1)csRow('TV2',fe(v0),nm(v0),fe(v1),nm(v1));if(s20)csRow('TV2 셋톱',fe(s20),nm(s20),fe(s21),s21?nm(s21):'해지');
    if(wx)csRow('추가판매',xf,wx,xf2,S.chWx?'해지':wx);
    const disc=+S.combDisc||0;let cn2=S.comb||'',disc2=disc;
    if(cC!='-'){cn2=cC;const L=combList().filter(x=>x[1]==cC);let ci=S.chCombC;if((ci==null||ci==='')&&L.length>1&&S.mobFee){const p=combPick(L,S.mobFee);if(p!=='')ci=p;}const cr=L.length==1?L[0]:(ci!==''&&ci!=null&&L[+ci])||null;disc2=cC?combAmtR(cr,i1,t1):0;}
    else if(S.comb&&(cI!='-'||cT!='-'))disc2=combAmtR(combRow(),i1,t1);
    const b0=(CUR.bunI||0)+(CUR.bunT||0),bn=S.wcar=='ETC'?{i:0,t:0}:wBun(S.wcar,{inet:nm(i1),tv:nm(t1),tv2:nm(v1),comb:cn2}),b1=bn.i+bn.t;
    if(disc||disc2||cC!='-')csRow('결합할인',-disc,S.comb||'안 함',-disc2,cC!='-'?(cn2||'안 함'):null);
    if(b0||b1)csRow('인터넷+TV 번들 할인',-b0,'',-b1,null);
    const cd=cardRow()?cardDiscNow():0;if(cd)csRow('카드할인 (실적 채우면)',-cd,'',-cd,null);
    const T1=CUR.total+xf-cd,T2=Math.max(0,fe(i1)+fe(t1)+fe(s1)+fe(v1)+fe(s21)-disc2-b1)+xf2-cd;
    const wd=+nv('인터넷TV 유지일',W2CAR[S.wcar]||'SKT')||0,def=wd?dAfter(wd):'',dd=id=>S[id]||def,ds=[];
    [[cI!='-','chWdI','인터넷 변경'],[cT!='-','chWdT','TV1 변경'],[cT2!='-','chWdT2','TV2 변경'],[!!(wx&&S.chWx),'chWdX','추가판매 해지'],[cC!='-','chWdC','결합 변경']].forEach(([on,id,t])=>{const d=dd(id);if(on&&d)ds.push(t+' '+ymdS(d)+'부터');});
    const Gd={},O=[];ds.forEach(x=>{const m=String(x).match(/^(.*?) (\d{4}년 \d+월 \d+일)부터$/),k=m?m[2]:'',t=m?m[1]:String(x);if(!(k in Gd)){Gd[k]=[];O.push(k);}Gd[k].push(t);});
    /* 약속 5-4의 2: 사본 csFill이 '유지일보다 빠른 날짜'로 보던 칸(바꾸는 칸만) */
    const warn=[];if(def&&[[cI!='-','chWdI'],[cT!='-','chWdT'],[cT2!='-','chWdT2'],[!!S.chWx,'chWdX'],[cC!='-','chWdC']].some(([on,id])=>on&&S[id]&&S[id]<def))warn.push('인터넷·TV 변경일이 유지일('+wd+'일)보다 빨라요');
    return {head:['개통 시','변경 후'],rows,tot:[num(Math.max(0,T1)),num(Math.max(0,T2))],dates:O.map(k=>[k,Gd[k]]),warn};}
  function consult(Q,today){csFillS();if(!ms()||!Q||!Q.cur)return null;const CUR=Q.cur,dAfter=n=>addDays(today,n);
    const np1=csNewPlan(Q),np2=np1?csNewPlan(Q,'2'):null,np=np2||np1,off=(S.chOff||[]).filter(k=>S[k]);/* 지금 있는 부가·보험의 해지 체크만(전체 점검 2차 CONSULT-9) */
    const f1=CUR.fee-(CUR.disc||0),f2=np?np[2]-(S.dc=='공시'?0:Math.floor(np[2]*0.25/10)*10):f1;
    const R1=[];const csRow=(t,a,an,b,bn)=>R1.push([t,[num(a),num(b)],[an?an:null,bn!=null&&bn!==an?(bn||'없음'):null]]);
    csRow('월 할부금'+(+S.mon?' ('+S.mon+'개월)':' (현금)'),CUR.m||0,'',CUR.m||0,null);let t1=(CUR.m||0)+f1,t2=(CUR.m||0)+f2;
    csRow('요금제'+(S.dc=='공시'?'':' (선약 25%)'),f1,CUR.plan,f2,np?splitPlan(np[1])[0]:CUR.plan);
    {const b1=CUR.benefit||'',b2=np?(splitPlan(np[1])[1]||''):b1;R1.push(['요금제 혜택',[b1||'없음',b2||'없음'],[null,null]]);}
    [['a1','부가1'],['a2','부가2'],['a3','부가3']].forEach(x=>{if(!S[x[0]])return;const f=addFee(x[0]),o=off.includes(x[0]);csRow(x[1],f,S[x[0]],o?0:f,o?'해지':S[x[0]]);t1+=f;if(!o)t2+=f;});
    if(S.ins){const f=insFee(),o=off.includes('ins');csRow('보험',f,S.ins,o?0:f,o?'해지':S.ins);t1+=f;if(!o)t2+=f;}
    const K1=csCombCalc(CUR.fee),K2=np?csCombCalc(np[2]):K1,cm=K1.amt,cm2=K2.amt,cd=cardRow()?cardDiscNow():0;
    if(cm||cm2){csRow('결합할인 · '+S.csComb+(K1.pct?' ('+K1.pct+'%)':''),-cm,'',-cm2,null);t1-=cm;t2-=cm2;}
    if(cd){csRow('카드할인 (실적 채우면)',-cd,'',-cd,null);t1-=cd;t2-=cd;}
    /* 요금제 변경일 기본 = 오늘 + 요금제 유지일 + 1 (종이 안내장 D+186과 같게, 사장님 2026-12-19). 사본은 + 유지일 */
    const pd=+nv('요금제 유지일')||0,ad=+nv('부가 해지 가능일')||0,ds=[];
    const dP=S.chPlanD||(pd?dAfter(pd+1):''),dA=ad?dAfter(ad):'',ON={a1:'부가1',a2:'부가2',a3:'부가3',ins:'보험'};if(np1&&dP)ds.push('요금제 '+(np2?'1차 ':'')+'변경 '+ymdS(dP)+'부터');if(np2&&S.chPlanD2)ds.push('요금제 2차 변경 '+ymdS(S.chPlanD2)+'부터');off.forEach(k=>{const d=(S.chOffD||{})[k]||dA;if(d)ds.push(ON[k]+' 해지 '+ymdS(d)+'부터');});
    let head,rows;
    if(np1||off.length){const sc=p=>Math.floor(p*0.25/10)*10,feeOf=p=>p?p[2]-(S.dc=='공시'?0:sc(p[2])):f1,m=CUR.m||0;
      const EV=[];if(np1)EV.push({d:dP,t:np2?'요금제 1차 변경':'요금제 변경',p:np1});if(np2)EV.push({d:S.chPlanD2||'',t:'요금제 2차 변경',p:np2});off.forEach(k=>EV.push({d:(S.chOffD||{})[k]||dA||'',t:ON[k]+' 해지',k:k}));
      const G=[];EV.forEach(e=>{let g=G.find(x=>x.d===e.d);if(!g){g={d:e.d,E:[]};G.push(g);}g.E.push(e);});G.sort((x,y)=>!x.d?1:!y.d?-1:x.d<y.d?-1:x.d>y.d?1:0);
      const ST=[{plan:null,off:[]}];G.forEach(g=>{const pv=ST[ST.length-1],nx={plan:pv.plan,off:pv.off.slice()};g.E.forEach(e=>{if(e.p)nx.plan=e.p;if(e.k)nx.off.push(e.k);});ST.push(nx);});
      const nmP=p=>p?splitPlan(p[1])[0]:CUR.plan,bnP=p=>p?splitPlan(p[1])[1]||'':CUR.benefit||'',TT=ST.map(()=>m);
      rows=[];const row=(t,vals,names)=>rows.push([t,vals.map(v=>typeof v=='number'?num(v):(v||'없음')),vals.map((v,i)=>names&&(i==0||names[i]!==names[i-1])&&names[i]!=null?(names[i]||'없음'):null)]);
      row('월 할부금'+(+S.mon?' ('+S.mon+'개월)':' (현금)'),ST.map(()=>m));
      const pf=ST.map(x=>feeOf(x.plan));pf.forEach((v,i)=>TT[i]+=v);row('요금제'+(S.dc=='공시'?'':' (선약 25%)'),pf,ST.map(x=>nmP(x.plan)));row('요금제 혜택',ST.map(x=>bnP(x.plan)));
      [['a1','부가1'],['a2','부가2'],['a3','부가3'],['ins','보험']].forEach(x=>{if(!S[x[0]])return;const f=x[0]=='ins'?insFee():addFee(x[0]);const v=ST.map(z=>z.off.includes(x[0])?0:f);v.forEach((q,i)=>TT[i]+=q);row(x[1],v,ST.map(z=>z.off.includes(x[0])?'해지':S[x[0]]));});
      const cv=ST.map(x=>csCombCalc(x.plan?x.plan[2]:CUR.fee).amt);if(cv.some(Boolean)){cv.forEach((q,i)=>TT[i]-=q);row('결합할인 · '+S.csComb,cv.map(q=>-q));}
      if(cd){TT.forEach((q,i)=>TT[i]-=cd);row('카드할인 (실적 채우면)',ST.map(()=>-cd));}
      rows.push(['월 합계',TT.map(q=>num(Math.max(0,q))),TT.map(()=>null)]);
      head=['개통 시'].concat(G.map(g=>(g.d?g.d.slice(2).replace(/-/g,'.'):'날짜 없음')+' '+g.E.map(e=>e.t).join(' · ')));}
    else{head=['개통 시','변경 후'];rows=R1;}
    /* csTot: 날짜별 묶음 */
    const Gd={},O=[];ds.forEach(x=>{const m=String(x).match(/^(.*?) (\d{4}년 \d+월 \d+일)부터$/),k=m?m[2]:'',t=m?m[1]:String(x);if(!(k in Gd)){Gd[k]=[];O.push(k);}Gd[k].push(t);});
    /* 약속 5-4의 2: 유지일·해지 가능일보다 이른 날짜 알림(금액은 그대로) */
    const warn=[],defP=pd?dAfter(pd+1):'',OD=S.chOffD||{};
    if(np1&&S.chPlanD&&defP&&S.chPlanD<defP)warn.push('요금제 변경일이 유지일('+pd+'일)보다 빨라요');
    /* 1차 날짜는 고르지 않으면 기본 날짜(dP)예요. 2차는 그 날짜와 견줘요(전체 점검 2차 CONSULT-10) */
    if(S.chPlan&&S.chPlan2&&S.chPlanD2&&dP&&S.chPlanD2<=dP)warn.push('2차 변경일이 1차 변경일보다 빠르거나 같아요');
    if(off.some(k=>OD[k]&&dA&&OD[k]<dA))warn.push('부가·보험 해지일이 해지 가능일('+ad+'일)보다 빨라요');
    /* 종이(견적서·고객 안내장)는 요금제 변경일을 모레부터, 해지일을 내일부터만 써요(notice-vals). 그보다 이른 날은 종이에 기본 날짜가 찍히니 알려요(전체 점검 2차 CALC-8) */
    if(np1&&S.chPlanD&&S.chPlanD<dAfter(2))warn.push('요금제 변경일이 오늘·내일·지난 날이면 종이에는 기본 날짜로 찍혀요. 날짜를 다시 골라 주세요');
    if(off.some(k=>OD[k]&&OD[k]<dAfter(1)))warn.push('부가·보험 해지일이 오늘·지난 날이면 종이에는 기본 날짜로 찍혀요. 날짜를 다시 골라 주세요');
    return {head,rows,tot:[num(Math.max(0,t1)),num(Math.max(0,t2))],dates:O.map(k=>[k,Gd[k]]),warn};}
  /* ---------- 화면 칸 상태 (사본 applyMode의 data-m 표 + fill*·syncWired·syncComb·syncDc·render0·csFill이 칸에 하던 일). S는 고치지 않아요 ---------- */
  function form(QW,today){const m=S.mode,w=m=='w',etc=S.wcar=='ETC',dAfter=n=>addDays(today,n),F={show:{},off:{},value:{},note:{}},sh=F.show,of=F.off,V=F.value,N=F.note;
    for(const k in FORM_M){sh[k]=FORM_M[k].includes(m);of[k]=false;}
    const hide=(c,...ks)=>{if(c)for(const k of ks)sh[k]=false;};
    const Q=!w&&QW&&QW.cur?QW:null,dev=curDev(),n=+S.mon,g=S.dc=='공시',s0=v=>v==null?'':String(v),ch=k=>S[k]==null?'-':String(S[k]);
    /* 판매 칸 */
    const av=dev?avail(dev):[],cp=av.find(x=>x.p[0]==S.plan);
    Object.assign(V,{sk:S.mode,car:S.car,wcar:s0(S.wcar),wcarX:s0(S.wcarX),typ:w?S.wtyp:S.typ,devq:dev?devLabel(dev):'',color:s0(S.color),plan:cp?baseOf(cp.p[1]):'',benefit:dev&&S.plan!=null?String(S.plan):'',
      pbenefit:s0(S.pbenefit),chg:s0(S.chg),ins:s0(S.ins),a1:s0(S.a1),a2:s0(S.a2),a3:s0(S.a3)});
    of.ins=!insList().length;N.insNote='';/* 사본 insNote는 늘 hidden */
    /* 유선 (사본 fillWired·syncWired·syncComb) */
    const L=w?combRows():[];
    hide(!etc,'wcarX','inetX','inetXFee','tvX','tvXFee','combX');hide(etc,'inet','tv','stb','tv2','stb2','comb','combC');hide(L.length<2,'combC');
    of.stb=!S.tv;of.stb2=!S.tv2;
    Object.assign(V,{inet:s0(S.inet),onestop:S.onestop=='ON',inetX:s0(S.inetX),inetXFee:won(S.inetXFee),tvX:s0(S.tvX),tvXFee:won(S.tvXFee),comb:s0(S.comb),combC:s0(S.combC),combX:s0(S.combX),
      tv:s0(S.tv),stb:s0(S.stb),tv2:s0(S.tv2),stb2:s0(S.stb2),wx:s0(S.wx)});
    N.combNote='';if(w){if(!COMBOS.length&&!etc)N.combNote='결합 목록이 비어 있어요. 관리 화면 [결합]이나 관리 시트 결합 탭에 넣어 주세요';
      else{const r=combRow(),autoT=L.length>1&&S.mobFee&&s0(S.combC)!==''&&combPick(L,S.mobFee)===s0(S.combC)?` (연계 모바일 월 ${won(S.mobFee)}원 기준 자동)`:'';
        N.combNote=r?[r[2],r[8],r[9]].filter(Boolean).join(' / ')+autoT:L.length?'조건을 골라야 할인이 계산되고 접수돼요 ('+L.length+'가지)':'';}}
    /* 카드 (사본 fillCard) */
    const cr=cardRow();hide(S.card=='없음','cardSel','cardTier');hide(!(S.card=='제휴카드'&&ms()),'cardAmt');hide(!cardTiers(cr).length,'cardTier');
    Object.assign(V,{card:S.card,cardSel:s0(S.cardIdx),cardTier:String(+S.cardTier||0),cardAmt:won(S.cardAmt)});
    /* 공시/선약·추가지원금·선납 (사본 syncDc·render0) */
    hide(!g,'supX');hide(g,'dcM');hide(S.pay!='할부','mons');of.pre=!n;of.rest=true;
    const au=Q?sup(Q.dev,Q.pi,S.typ)||0:0,ov=!!Q&&supOk();F.supOv=ov;F.extOn=!S.extOff;
    Object.assign(V,{dcT:g?'공시':'선',dcM:S.dc=='선12'?'12':'24',supX:Q?won(ov?S.supOv:au):'',extOn:!S.extOff,ext:won(S.extOff?0:S.ext),pay:S.pay,
      pre:won(Q&&!n?Q.sel.cash:S.pre),rest:won(Q&&n?Q.sel.P:0),mons:String(S.mons)});
    N.supNote=ov&&g?`고친 값 · 자동 ${won(au)}원 (칸을 비우면 되돌아가요)`+(S.supOv>Q.dev.price?` · 출고가 ${won(Q.dev.price)}원보다 커요. 금액을 확인해 주세요`:''):'';
    /* 요금 변경 계획 모바일 (사본 csFill 모바일 갈래) */
    const CL=csCombL(),R0=CL.filter(x=>x[1]==S.csComb),K=csCombCalc(Q?Q.cur.fee:0);hide(!hasLines(R0),'csLines');hide(K.R.length<2,'csCombC');
    const n1=csNewPlan(Q,''),n2=csNewPlan(Q,'2');of.chBen=!csPlanVars('').length;of.chBen2=!csPlanVars('2').length;hide(!S.chPlan,'chPlan2','chBen2','chPlanD2');of.chPlanD2=!S.chPlan2;
    const pd=+nv('요금제 유지일')||0,ad=+nv('부가 해지 가능일')||0,defP=pd?dAfter(pd+1):'',defA=ad?dAfter(ad):'',P1=S.chPlanD||defP,P2=S.chPlanD2||'';
    Object.assign(V,{csComb:s0(S.csComb),csLines:String(S.csLines||2),csCombC:s0(S.csCombC),csCombAmt:won(K.amt),chPlan:s0(S.chPlan),chBen:n1?String(n1[0]):'',chPlanD:P1,chPlan2:s0(S.chPlan2),chBen2:n2?String(n2[0]):'',chPlanD2:P2});
    const off=(S.chOff||[]).filter(k=>S[k]),OD=S.chOffD||{};F.chAdd=[];Object.assign(N,{csCombNote:'',chPlanNote:'',chPlanNote2:'',chAddNote:''});
    if(ms()){N.csCombNote=!S.csComb?(CL.length?'':'결합 목록이 비어 있어요 (관리 시트 결합 탭)'):!K.R.length?'모바일 '+(+S.csLines||2)+'회선에 맞는 줄이 결합 탭에 없어요':!K.row&&!K.man?'조건을 골라야 할인이 계산돼요':
        [K.row&&K.row[2],K.row&&K.row[8],K.row&&K.row[9]].filter(Boolean).join(' / ')+' — '+(K.man?'직접 적은 금액이에요 (결합이나 조건을 다시 고르면 자동으로 돌아가요)':K.pct?'모바일 요금 '+K.pct+'% 자동 계산':K.none?'결합 탭에 모바일 할인 금액이 없어요. 직접 적거나, 결합 탭 기타 할인 칸에 \'모바일 5500\'처럼 적으면 자동이에요':'결합 탭 금액으로 자동');
      N.chPlanNote=(pd?'안내장 기준 요금제 '+pd+'일 유지 → '+ymdS(defP)+'(D+'+(pd+1)+')부터 변경 가능':'변경일을 고르면 비교에 보여요')+(S.chPlanD&&defP&&S.chPlanD<defP?' · 고른 날짜가 유지일보다 빨라요':'');
      N.chPlanNote2=!S.chPlan?'':!S.chPlan2?'두 번 바꿀 때만 고르세요 (예: 유지일 뒤 중간 요금제 → 나중에 더 낮은 요금제)':!P2?'2차 변경일을 골라 주세요':(P1&&P2<=P1?'2차 변경일이 1차 변경일보다 빠르거나 같아요':'');
      const AL=[['a1','부가1'],['a2','부가2'],['a3','부가3']].filter(x=>S[x[0]]).map(x=>[x[0],x[1],S[x[0]],addFee(x[0])]);if(S.ins)AL.push(['ins','보험',S.ins,insFee()]);
      F.chAdd=AL.map(x=>x.concat([off.includes(x[0]),OD[x[0]]||defA]));
      N.chAddNote=(ad?'해지일 기본 = 안내장 기준 '+ad+'일 → '+ymdS(defA)+' · 줄마다 바꿀 수 있어요':'부가 해지 가능일이 비어 있어요. 줄마다 해지일을 골라 주세요 (관리자가 PC [자료] ⑤ 날 수에 일수를 적으면 먼저 채워져요)')+(off.some(k=>OD[k]&&defA&&OD[k]<defA)?' · 유지일보다 빠른 날짜가 있어요':'');}
    /* 요금 변경 계획 유선 (사본 csFill 유선 갈래). 날짜 기본 = 오늘 + 인터넷TV 유지일(사본 chCar) */
    const wx=String(S.wx||'').trim(),cc=ch('chComb'),CR=cc!='-'&&cc!==''?combList().filter(x=>x[1]==cc):[];F.chWxName=w?wx:'';hide(!wx,'chWxFee','chWx','chWdX');hide(CR.length<2,'chCombC');
    const wd=+nv('인터넷TV 유지일',W2CAR[S.wcar]||'SKT')||0,defW=wd?dAfter(wd):'';let early=false;
    Object.assign(V,{chInet:ch('chInet'),chTv:ch('chTv'),chTv2:ch('chTv2'),chComb:cc,chCombC:s0(S.chCombC),chWxFee:won(S.chWxFee),chWx:!!S.chWx});
    for(const [id,on] of [['chWdI',ch('chInet')!='-'],['chWdT',ch('chTv')!='-'],['chWdT2',ch('chTv2')!='-'],['chWdX',!!S.chWx],['chWdC',cc!='-']]){of[id]=!on;V[id]=S[id]||defW;if(on&&S[id]&&defW&&S[id]<defW)early=true;}
    N.chWNote=w?(wd?'변경일 기본 = 안내장 기준 '+wd+'일 → '+ymdS(defW)+' · 항목마다 바꿀 수 있어요':'인터넷TV 유지일이 비어 있어요. 변경일을 직접 골라 주세요 (관리자가 PC [자료] ⑤ 날 수에 일수를 적으면 먼저 채워져요)')+(early?' · 유지일보다 빠른 날짜가 있어요':''):'';
    F.opts=choices();return F;}
  /* ---------- 즐겨찾기 ---------- */
  function applyLoaded(o,keep){Object.assign(S,o);
    /* 불러온 선택이 자동 기본값으로 바뀌지 않게 */
    S.planAuto=S.insAuto=S.combAuto=false;S.addAuto=false;if(keep){S.extAuto=S.cardAuto=false;}else{S.extAuto=S.cardAuto=true;}
    const cb=S.combDisc;fillAll();if(keep)S.combDisc=cb;}
  function planName(){const C=D&&D.car[S.car];const p=C&&C.plans.find(x=>x[0]==S.plan);return p?splitPlan(p[1])[0]:'';}
  /* 목록에 보일 짧은 설명: 통신사 · 단말 · 요금제 (유선은 인터넷). 기타 판매는 ①에 없어요(사본은 xcar 칸 글을 붙여요) */
  function prodLabel(){if(S.mode=='x')return '기타 ';
    if(S.mode=='w'){const p=wprod('inet');return `${WCAR[S.wcar]||''} 유선${p?' · '+p[1]:''}${S.tv?' +TV':''}`;}
    const d=curDev();const cn=(CARS.find(x=>x[0]==S.car)||[0,S.car])[1];return [`${cn} ${MODE_NAME[S.mode]}`,d?shortPet(d.name):'',planName()].filter(Boolean).join(' · ');}
  /* ---------- 통신사 3곳 비교 (사본 tables·closestPlan) ---------- */
  /* typ = 공시를 볼 유형(사본은 늘 S.typ. 약속 5-4의 1 때문에 인자로) */
  function closestPlan(C,fee,dev,c,typ){if(typ===undefined)typ=S.typ;const df=i=>c&&benOk(C.plans[i][1],c)?-501:c&&C.plans[i][0]==DEF_PLAN[c]?-1:0;const ok=(p,i)=>p[5]=='S'&&dev.vec[i]!=null&&!C.phid.has(i)&&!BAD.test(p[1])&&(sup(dev,i,typ)||0)>0;
    /* 같은 거리면 혜택이 안 붙은 요금제(초이스110 가전구독보다 초이스 스페셜 같은 기본형)를 먼저 */
    let b=-1,bd=1e9;C.plans.forEach((p,i)=>{if(!ok(p,i))return;const d=Math.abs(p[2]-fee)+(splitPlan(p[1])[1]||QUAL.test(p[1])?500:0)+df(i);if(d<bd){bd=d;b=i;}});
    if(b<0)C.plans.forEach((p,i)=>{if(dev.vec[i]==null||C.phid.has(i)||p[5]=='N')return;const d=Math.abs(p[2]-fee)+(splitPlan(p[1])[1]||QUAL.test(p[1])||BAD.test(p[1])?500:0)+df(i);if(d<bd){bd=d;b=i;}});return b;}
  /* 사본 render0이 모바일일 때 그리던 비교 표의 줄. S는 고치지 않아요(제휴카드를 잠깐 빼는 사본 방식은 S를 복사해서) */
  function compare3(Q){if(S.mode!='m'||!Q)return [];const dev=Q.dev,pi=Q.pi,plan=Q.pl;const out=[];
    for(const [c] of CARS){const K=D.car[c];if(!K)continue;const d=c==S.car?dev:K.list.find(x=>GRP.m.includes(x.grp)&&x.fam==dev.fam&&x.cap==dev.cap);
      if(!d){out.push({car:c,none:true});continue;}
      const own=c==S.car;
      /* 제휴카드는 지금 통신사 줄에만. 기변이면 다른 통신사 줄은 번호이동 요금제·공시(약속 5-4의 1) */
      const S2=Object.assign({},S);if(!own){S2.card='없음';if(S.typ=='chg')S2.typ='mnp';}const X=box(D,S2);
      const qi=own?pi:X.closestPlan(K,plan[2],d,c,S2.typ);if(qi<0)continue;const p=K.plans[qi];
      /* 위쪽과 같은 계산(추가지원금·선납금 포함). 부가·보험은 통신사마다 달라서 뺌. PA·PB·cashA·cashB는 화면 U2 '기기값' 칸(사본에 없음) */
      const a=X.calc(d,qi,p,'공시'),b=X.calc(d,qi,p,'선');
      const n=+S.mon,H=n||(S.dc=='선12'?12:24);const sum=x=>(n?x.m*n+x.cash:x.cash)+x.card+x.f*H;const df=sum(b)-sum(a);const w=Math.abs(df)<1000?'비슷':df>0?'공시':'선약';const dd=w=='비슷'?0:Math.abs(df);
      out.push({car:c,dev:d.code,plan:p[0],planName:p[1],price:d.price,sup:a.s,mA:a.m+a.f,mB:b.m+b.f,w,dd,own,PA:a.P,PB:b.P,cashA:a.cash,cashB:b.cash});}
    return out;}
  return {index,setv,nv,devs,curDev,avail,bases,defPlan,insList,insDefault,insFam0,addRows,cardList,cardRow,W,wprod,combList,combRows,combRow,combAmt,stbDef,devSrc,closestPlan,compare3,
    fillDevList,fillPlan,fillIns,fillAdds,fillCard,fillWired,syncComb,fillAll,
    supOk,supKey,supNow,calc,insFee,addFee,cardTierNow,cardDiscNow,cardMeta,quote,
    apply,choices,applyLoaded,prodLabel,a3Src,csCombL,csCombCalc,csPlanVars,csNewPlan,csFillS,consult,quoteWired,wiredCopy,consultWired,form,nextSale,clearSale,isColor,preSay,offWas,offMoved};
}

/* ---------- 상태 ---------- */
/* 새 상담은 늘 기본값에서 시작: 공시 · 현금 · 카드 없음 (사본 그대로) */
export function saleDefaults(S){S.supOv=null;S.dc='공시';S.pay='현금';S.mon=0;S.mons=24;S.card='없음';S.cardIdx='';S.cardTier=0;S.cardAmt=0;S.cardAuto=true;S.pre=0;S.extMan=false;S.extOff=false;}
/* 사본 처음 S + saleDefaults + 원스톱 꺼짐 + 사본이 나중에 붙이는 칸 + 화면 칸(약속 5-3) + 앞 모바일 상담 값 */
export function newState(){
  const S={mode:'m',car:'SKT',typ:'mnp',wtyp:'단품',devc:'',plan:null,planAuto:true,mon:0,pay:'현금',mons:24,ext:0,extAuto:true,pre:0,dc:'공시',ins:'',insC:'',insAuto:true,
  a1:'',a2:'',a3:'',addAuto:true,card:'없음',cardIdx:'',cardTier:0,cardAmt:0,cardAuto:true,
  wcar:'',inet:'',comb:'',combC:'',combDisc:0,combAuto:true,onestop:'OFF',tv:'',stb:'',tv2:'',stb2:''};
  saleDefaults(S);S.onestop='OFF';
  return Object.assign(S,{supK:'',csComb:'',csLines:2,csCombC:null,csCombMan:null,
    chPlan:'',chBen:'',chPlan2:'',chBen2:'',chPlanD:'',chPlanD2:'',chOff:[],chOffD:{},chInet:'-',chTv:'-',chTv2:'-',chComb:'-',chCombC:null,
    chWx:false,chWxFee:0,chWdI:'',chWdT:'',chWdT2:'',chWdX:'',chWdC:'',
    pbenefit:'',chg:'',wx:'',color:'',inetX:'',inetXFee:0,tvX:'',tvXFee:0,wcarX:'',combX:'',mob:'',mobFee:0});}

/* ---------- 내보내는 일 ---------- */
/* 자료 묶음 + 관리 값 → 계산용 자료(사본 D + index가 붙인 것 + 관리 값). 받은 값은 고치지 않아요 */
export function prepare(snap,admin){
  const D=JSON.parse(JSON.stringify(snap||{}));admin=JSON.parse(JSON.stringify(admin||{}));
  const colorImg=D.colors||{};delete D.colors;D.car=D.car||{};
  /* 카드 줄 [5]·[6]: 서버가 준 [혜택 글, 프로모션 글]·프로모션 이름 → 사본 실적 구간·프로모션 요약(약속 1-1) */
  for(const c in D.car){const K=D.car[c].cards||{};for(const t of ['pre','post'])if(K[t])K[t].forEach(r=>{const raw=r[5]||['',''];r[5]=cardTiers_(raw[0],raw[1]);r[6]=cardPm_(r[6],raw[1]);});}
  const hide={};for(const [k,v] of Object.entries(admin.hide||{}))if(k!=='부가')hide[k]=new Set(v);
  const colors={};for(const [k,v] of Object.entries(colorImg))colors[k]=(v||[]).map(x=>x[0]);
  const cardx={};for(const [k,v] of Object.entries(admin.cardx||{}))cardx[k]=[(v&&v[0])||'',''];
  D.adm={set:admin.set||{},notice:admin.note||{},hide,adds:bootAdds_(D.car,admin),ins:bootIns_(D.car,admin),combos:bootCombos_(admin),cardx,xdev:admin.xdev||[],xsup:admin.xsup||[],colors};
  D.colorImg=colorImg;
  box(D,null).index();
  return D;}
/* 자료를 받은 뒤(처음·다시 받기) 사본이 하는 일의 S 부분: 없는 통신사·모드는 기본으로 → fillAll */
export function settle(D,S){if(!D.car[S.car])S.car='SKT';if(!MODE_NAME[S.mode])S.mode='m';box(D,S).fillAll();return S;}
/* 단말 칸 아래 목록(사본 devSrc) */
export function findDevices(D,S,q){return box(D,S).devSrc(q);}
/* 시험용 도우미(사본 이름 그대로, 바깥 값은 인자로) */
export function avail(D,S,dev){return box(D,S).avail(dev);}
export function defPlan(D,S,dev,av){return box(D,S).defPlan(dev,av);}
export function insList(D,S){return box(D,S).insList();}
export function insDefault(D,S,L){return box(D,S).insDefault(L);}
export function stbDef(D,S){return box(D,S).stbDef();}
/* 모바일·세컨 금액(사본 render0): 단말이나 요금제가 없으면 null. S.ext·S.cardAmt·S.supOv를 사본처럼 고쳐요 */
export function quote(D,S){return box(D,S).quote();}
/* [견적 문구 복사]의 줄(사본 copyText에 넘기던 줄 그대로, 빈 글 줄도 그대로) */
export function estimateText(D,S,Q){if(!Q||!Q.cur)return [];if(S.mode=='w')return box(D,S).wiredCopy(Q);
  const {A,B,sel,n,sf,inf,dev,pl,carName,typ}=Q,r=Q.card;
  return [`[${carName} ${typ}] ${dev.name}`,`요금제: ${pl[1]} (월 ${won(pl[2])}원)`,`출고가 ${won(dev.price)}원 / 공시지원금 ${won(A.s)}원 / 추가지원금 ${won(Q.cur.ext)}원`,
    `① 공시지원금: 할부원금 ${won(A.P)}원, 월 ${won(Q.tA)}원`,`② 선택약정: 할부원금 ${won(B.P)}원, 월 ${won(Q.tB)}원`,
    n&&(A.cash||B.cash)?`선납금 ${won(S.dc=='공시'?A.cash:B.cash)}원 빼고 계산`:'',sel.card?`제휴카드 ${r?r[1]+' ':''}카드가 ${won(sel.card)}원 빼고 계산`:'',sf||inf?`(부가서비스·보험 월 ${won(sf+inf)}원 포함)`:'',
    `${n?n+'개월 할부, 수수료 연 5.9% 기준':'기기값 현금 기준'} / 공시 ${D.v} 기준`];}
export function supKey(S){return box({},S).supKey();}
export function supOk(S){return box({},S).supOk();}
export function supNow(D,S,dev,pi){return box(D,S).supNow(dev,pi);}
export function calc(D,S,dev,pi,pl,dc){return box(D,S).calc(dev,pi,pl,dc);}
export function addFee(D,S,k){return box(D,S).addFee(k);}
/* 지금 통신사의 부가 줄 전체 [통신사, 부가1·2·3, 이름, 월요금, 기본] (부가3 칸이 목록 이름인지 볼 때 써요. 고치지 마세요) */
export function addRows(D,S){return box(D,S).addRows();}
export function insFee(D,S){return box(D,S).insFee();}
/* 지금 고른 카드 줄(없으면 null) · 고른 실적 구간 · 월 할인 · 신청 주소 등(사본 그대로) */
export function cardRow(D,S){return box(D,S).cardRow();}
export function cardTierNow(S,r){return box({},S).cardTierNow(r);}
export function cardDiscNow(D,S){return box(D,S).cardDiscNow();}
export function cardMeta(D,S,r){return box(D,S).cardMeta(r);}

/* 할부 선납이 남은 금액보다 크면 선납 칸 아래 안내 글, 아니면 빈 글. Q는 모바일·세컨 quote (화면이 그릴 때마다 다시 봐요) */
export function preSay(D,S,Q){return box(D,S).preSay(Q);}
/* 칸 하나가 바뀌었을 때(약속 5-2). 받은 S를 고쳐 돌려주고, 사본이 칸 옆에 띄우던 안내 글을 say로 */
export function apply(D,S,id,value){return box(D,S).apply(id,value);}
export function choices(D,S){return box(D,S).choices();}
/* 즐겨찾기: 상품 칸만 (고객 칸 없음) */
export const FAV_KEYS=['mode','car','typ','wtyp','devc','plan','pay','mons','mon','dc','ins','insC','a1','a2','a3','card','cardIdx','cardTier','wcar','inet','tv','stb','tv2','stb2','comb','combC','onestop'];
export function favPick(S){const o={};FAV_KEYS.forEach(k=>o[k]=S[k]);return o;}
/* 사본 loadFav의 S 부분: applyLoaded(o, false) → 유선이면 syncComb */
export function favApply(D,S,o){const b=box(D,S);b.applyLoaded(o,false);if(S.mode=='w')b.syncComb();return S;}
export function prodLabel(D,S){return box(D,S).prodLabel();}

/* 통신사 3곳 비교(모바일만): 사본 tables의 줄. S는 고치지 않아요 */
export function compare3(D,S,Q){return box(D,S).compare3(Q);}
export function closestPlan(D,S,C,fee,dev,c,typ){return box(D,S).closestPlan(C,fee,dev,c,typ);}
/* 비교 줄을 눌렀을 때(사본 tables의 누름) → settle */
/* 지금 통신사 줄은 그대로 둬요(손으로 고른 보험·부가가 기본값으로 돌아가지 않게). 다른 통신사 줄은 compare3가 기변을 번호이동으로 계산한 줄이라 유형도 번호이동으로 맞춰요(전체 점검 CONSULT-3) */
export function plan3(D,S,row){if(row.car===S.car)return S;const b=box(D,S),was=b.offWas();if(S.typ=='chg')S.typ='mnp';S.car=row.car;S.devc=row.dev;S.plan=+row.plan;S.planAuto=false;S.extAuto=S.insAuto=S.cardAuto=S.addAuto=true;S.wcar=CAR2W[S.car];settle(D,S);b.offMoved(was);return S;}

/* 요금 변경 계획(모바일·세컨): 먼저 사본 csFill의 S 부분 → 날짜별 표 { head, rows, tot, dates, warn }. 금액이 없으면 null */
export function consult(D,S,Q,today){return box(D,S).consult(Q,today);}
export function csPlanVars(D,S,k){return box(D,S).csPlanVars(k);}
export function csNewPlan(D,S,Q,k){return box(D,S).csNewPlan(Q,k);}
export function csCombL(D,S){return box(D,S).csCombL();}
export function csCombCalc(D,S,fee){return box(D,S).csCombCalc(fee);}
/* ---------- 유선 ---------- */
export function quoteWired(D,S){return box(D,S).quoteWired();}
export function consultWired(D,S,W,today){return box(D,S).consultWired(W,today);}
/* 화면 칸 상태(약속 5-2의 F). 그리기 차례: apply → quote/quoteWired → consult/consultWired → form */
export function form(D,S,QW,today){return box(D,S).form(QW,today);}
/* [추가: 모드] 이어서 상담 (사본 doSave next 갈래의 S 부분) */
export function nextSale(D,S,Q,next){return box(D,S).nextSale(Q,next);}
export function combAmt(D,S){return box(D,S).combAmt();}
