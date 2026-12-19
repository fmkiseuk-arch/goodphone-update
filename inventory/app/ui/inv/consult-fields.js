// [상담] 입력 칸 표(판매 ① 계획 3C Task 3). 칸 차례·이름표는 사본 화면 파일의 상담 칸 차례 그대로이고, 약속 5-2
// `form`의 칸만이에요(접수 칸·'기타' 판매구분은 ②). 순수 파일이라 앱이 같은 바이트로 써요(계획 3D Task 1).
//   kind: select · text · money(원) · date · check · toggle(누름 단추) · search(단말 검색, 아래 목록) · readonly
//   group: 사본 칸 묶음 이름, ev: 사본이 그 칸에 단 이벤트, opts: `choices`가 주지 않는 고정 고르기 칸의 항목
//   ph: 칸 안 안내 글(사본 placeholder)

/** 칸 묶음(사본 차례). '부가서비스 변경'은 칸 대신 `F.chAdd` 줄이 들어가요. */
export const GROUPS = ['판매 정보', '단말', '요금제·혜택·부가', '유선 상품', '카드', '단말 대금', '결합할인',
  '요금제 변경 시', '부가서비스 변경', '유선 변경 시'];

const G = (group, list) => list.map(f => ({ ...f, group }));

export const FIELDS = [
  ...G('판매 정보', [
    { id: 'sk', label: '판매구분', kind: 'select', ev: 'change', opts: [['m', '모바일'], ['s', '세컨'], ['w', '유선']] },
    { id: 'car', label: '통신사', kind: 'select', ev: 'change' },
    { id: 'wcar', label: '통신사', kind: 'select', ev: 'change' },
    { id: 'wcarX', label: '기타 통신사', kind: 'text', ev: 'input', ph: '기타 통신사 직접 적기', max: 50 },
    { id: 'typ', label: '유형', kind: 'select', ev: 'change' },
  ]),
  ...G('단말', [
    { id: 'devq', label: '단말 검색', kind: 'search', ev: 'input', ph: '모델명이나 펫네임 일부 (예: S26, 플립, 애플워치)' },
  ]),
  ...G('요금제·혜택·부가', [
    { id: 'plan', label: '요금제', kind: 'select', ev: 'change' },
    { id: 'benefit', label: '요금제 혜택', kind: 'select', ev: 'change' },
    { id: 'pbenefit', label: '모단말 요금제', kind: 'text', ev: 'input', max: 100 },
    { id: 'chg', label: '변경판매', kind: 'text', ev: 'input', ph: '요금제 변경 예정 등', max: 200 },
    { id: 'ins', label: '보험', kind: 'select', ev: 'change' },
    { id: 'a1', label: '부가1', kind: 'select', ev: 'change' },
    { id: 'a2', label: '부가2', kind: 'select', ev: 'change' },
    { id: 'a3', label: '부가3', kind: 'text', ev: 'input', ph: '전체 부가 검색', max: 60 },
  ]),
  ...G('유선 상품', [
    { id: 'inet', label: '인터넷', kind: 'select', ev: 'change' },
    { id: 'onestop', label: '원스톱 적용 (전환 신청서)', kind: 'check', ev: 'change' },
    { id: 'inetX', label: '인터넷 (직접 적기)', kind: 'text', ev: 'input', ph: '상품 이름', max: 100 },
    { id: 'inetXFee', label: '인터넷 월요금(원)', kind: 'money', ev: 'input' },
    { id: 'tvX', label: 'TV (직접 적기)', kind: 'text', ev: 'input', ph: '상품 이름', max: 100 },
    { id: 'tvXFee', label: 'TV 월요금(원)', kind: 'money', ev: 'input' },
    { id: 'comb', label: '결합 종류', kind: 'select', ev: 'change' },
    { id: 'combC', label: '결합 조건', kind: 'select', ev: 'change' },
    { id: 'combX', label: '결합 종류 (직접 적기)', kind: 'text', ev: 'input', ph: '결합 종류 직접 적기', max: 100 },
    { id: 'tv', label: 'TV', kind: 'select', ev: 'change' },
    { id: 'stb', label: 'TV 셋톱', kind: 'select', ev: 'change' },
    { id: 'tv2', label: 'TV2', kind: 'select', ev: 'change' },
    { id: 'stb2', label: 'TV2 셋톱', kind: 'select', ev: 'change' },
    { id: 'wx', label: '추가판매', kind: 'text', ev: 'input', ph: '예: 전화 / TV프리 / 추가TV / 홈케어', max: 100 },
  ]),
  ...G('카드', [
    { id: 'card', label: '카드', kind: 'select', ev: 'change' },
    { id: 'cardSel', label: '카드 종류', kind: 'select', ev: 'change' },
    { id: 'cardTier', label: '전월 실적', kind: 'select', ev: 'change' },
    { id: 'cardAmt', label: '카드가(원)', kind: 'money', ev: 'input' },
  ]),
  ...G('단말 대금', [
    { id: 'dcT', label: '공시/선약', kind: 'select', ev: 'change', opts: [['공시', '공시'], ['선', '선약']] },
    { id: 'supX', label: '공시지원금 (고칠 수 있음)', kind: 'money', ev: 'input', ph: '공시지원금', max: 10 },
    { id: 'dcM', label: '약정 개월', kind: 'select', ev: 'change', opts: [['24', '24개월'], ['12', '12개월']] },
    { id: 'extOn', label: '추가지원금', kind: 'toggle', ev: 'click' },
    { id: 'ext', label: '추가지원금(원)', kind: 'money', ev: 'input' },
    { id: 'pay', label: '현금/할부', kind: 'select', ev: 'change' },
    { id: 'pre', label: '현금가(원)', kind: 'money', ev: 'input' },
    { id: 'rest', label: '할부원금(원)', kind: 'readonly' },
    { id: 'mons', label: '할부 개월', kind: 'select', ev: 'change' },
  ]),
  ...G('결합할인', [
    { id: 'csComb', label: '결합 종류', kind: 'select', ev: 'change' },
    { id: 'csLines', label: '모바일 회선 수', kind: 'select', ev: 'change' },
    { id: 'csCombC', label: '조건', kind: 'select', ev: 'change' },
    { id: 'csCombAmt', label: '월 결합할인(원) · 자동', kind: 'money', ev: 'input' },
  ]),
  ...G('요금제 변경 시', [
    { id: 'chPlan', label: '바꿀 요금제', kind: 'select', ev: 'change' },
    { id: 'chBen', label: '바꿀 요금제 혜택', kind: 'select', ev: 'change' },
    { id: 'chPlanD', label: '변경일', kind: 'date', ev: 'change' },
    { id: 'chPlan2', label: '2차 바꿀 요금제', kind: 'select', ev: 'change' },
    { id: 'chBen2', label: '2차 요금제 혜택', kind: 'select', ev: 'change' },
    { id: 'chPlanD2', label: '변경일', kind: 'date', ev: 'change' },
  ]),
  ...G('유선 변경 시', [
    { id: 'chInet', label: '바꿀 인터넷', kind: 'select', ev: 'change' },
    { id: 'chWdI', label: '인터넷 변경일', kind: 'date', ev: 'change' },
    { id: 'chTv', label: '바꿀 TV1', kind: 'select', ev: 'change' },
    { id: 'chWdT', label: 'TV1 변경일', kind: 'date', ev: 'change' },
    { id: 'chTv2', label: '바꿀 TV2', kind: 'select', ev: 'change' },
    { id: 'chWdT2', label: 'TV2 변경일', kind: 'date', ev: 'change' },
    { id: 'chWxFee', label: '추가판매 월 요금', kind: 'money', ev: 'input', ph: '월 요금' },
    { id: 'chWx', label: '추가판매 해지', kind: 'check', ev: 'change' },
    { id: 'chWdX', label: '추가판매 해지일', kind: 'date', ev: 'change' },
    { id: 'chComb', label: '바꿀 결합', kind: 'select', ev: 'change' },
    { id: 'chCombC', label: '결합 조건', kind: 'select', ev: 'change' },
    { id: 'chWdC', label: '결합 변경일', kind: 'date', ev: 'change' },
  ]),
];

/** `apply` 대신 `S[id]`에 바로 넣는 칸(약속 5-2). 돈 칸 `inetXFee`·`tvXFee`는 사본 `unum`으로 숫자예요. */
export const PLAIN = ['pbenefit', 'chg', 'wx', 'color', 'inetX', 'inetXFee', 'tvX', 'tvXFee', 'wcarX', 'combX'];

/** 안내 칸: 칸 id → 그 칸 아래에 붙는 안내 칸 id(`F.note`·`apply`의 `say`). */
export const NOTES = {
  devq: 'devNote', ins: 'insNote', combX: 'combNote', supX: 'supNote', pre: 'preNote', csCombAmt: 'csCombNote',
  chPlanD: 'chPlanNote', chPlanD2: 'chPlanNote2', chWdC: 'chWNote', ext: 'extNote', cardAmt: 'cardAmtNote',
  a3: 'a3Note',
};

/** 빨간 안내 칸: 출고가를 넘어 안 받은 금액 칸(계산 파일 CAPPED)의 안내 · 목록에 없어 안 받은 부가3 글의 안내. */
export const ERR_NOTES = new Set(['preNote', 'extNote', 'cardAmtNote', 'a3Note']);
