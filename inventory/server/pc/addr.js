// 택배주소 찾기 창(사장님 기본 검사 ⑥): 접수의 [주소 찾기]가 /pc/addr.html#<표>로 열어요. 다음 주소 검색을 이 창
// 안에 펼치고, 고른 주소를 같은 출처 방송(BroadcastChannel 'gp-addr')으로 표와 함께 보낸 뒤 창을 닫아요.
// 이 창은 서버를 부르지 못하고(CSP connect-src 'none') 연 화면과 다른 묶음이라(COOP) 손님 정보에 닿지 않아요.
// 다음 스크립트를 못 받으면 직접 적으라고 알려요.

/**
 * 이 창의 표(주소 끝의 #뒤). 쓸 때마다 다시 읽어요: 창을 닫지 않고 [주소 찾기]를 또 누르면 같은 창이 새 표만 받은 채
 * 남아서(다시 읽지 않아요), 처음 표로 보내면 접수 화면이 받지 않아요(전체 점검 SLIP-2). 없으면 ''.
 */
function ticket() {
  const m = /^#([0-9a-f]{16,64})$/.exec(location.hash);
  return m ? m[1] : '';
}
const NO_TICKET = '접수 화면의 [주소 찾기]로 열어 주세요.';
const wrap = document.getElementById('addrWrap');
const fail = document.getElementById('addrFail');
const done = document.getElementById('addrDone');
document.getElementById('addrClose').addEventListener('click', () => window.close());

/** 다음이 준 값 중 쓰는 칸만 글자로(길이 상한). */
const str = v => (typeof v === 'string' ? v.slice(0, 200) : '');

function showFail(text) {
  wrap.hidden = true;
  fail.textContent = text;
  fail.hidden = false;
}

function send(d) {
  const n = ticket();
  if (!n) {
    showFail(NO_TICKET);
    return;
  }
  const msg = {
    n,
    zone: str(d.zonecode),
    type: str(d.userSelectedType),
    road: str(d.roadAddress) || str(d.autoRoadAddress),
    jibun: str(d.jibunAddress) || str(d.autoJibunAddress),
    bname: str(d.bname),
    building: str(d.buildingName),
    apt: str(d.apartment),
  };
  try {
    new BroadcastChannel('gp-addr').postMessage(msg);
  } catch {
    showFail('접수 화면에 보내지 못했어요. 택배주소 칸에 직접 적어 주세요.');
    return;
  }
  wrap.hidden = true;
  done.hidden = false;
  // 바로 닫으면 방송이 닿기 전에 창이 사라질 수 있어 잠깐 뒤에 닫아요.
  setTimeout(() => window.close(), 400);
}

const Postcode = window.daum && window.daum.Postcode;
if (!ticket()) {
  showFail(NO_TICKET);
} else if (typeof Postcode !== 'function') {
  showFail('주소 검색을 불러오지 못했어요. 이 창을 닫고 택배주소 칸에 직접 적어 주세요.');
} else {
  new Postcode({ oncomplete: send, width: '100%', height: '100%' }).embed(wrap);
}
