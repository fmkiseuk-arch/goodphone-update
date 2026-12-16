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
