// 앱 화면 규칙(화면 U4, 설계 5-6): 첫 화면 '할 일'·'하던 일' 글, 폰 뒤로 가기 단계 ….
// 순수 규칙이에요: 화면·저장소·시계를 쓰지 않아요(시각이 필요하면 인자로 받아요). 노드 시험(ui-test/app-extra.test.mjs)이 봐요.

/** 보내기 대기 건수(보내는 중 + 고칠 것 있음). */
function waiting(status) {
  const o = (status && status.outbox) || {};
  return (o.sending || 0) + (o.needs_fix || 0);
}

/** 첫 화면 '할 일' 띠: `{moves: '받을 이동 2건', outbox: '보내기 대기 2건 ⚠'}`. 받을 이동 수를 모르면 수를 빼요. */
export function homeTodo(status) {
  const s = status || {};
  const o = s.outbox || {};
  return {
    moves: typeof s.incoming === 'number' ? `받을 이동 ${s.incoming}건` : '받을 이동',
    outbox: `보내기 대기 ${waiting(s)}건${o.needs_fix ? ' ⚠' : ''}`,
  };
}

const DOING = [
  ['stocktake', (n) => `재고조사 ${n}대`],
  ['act', (n) => `처리 ${n}대`],
  ['intake', (n) => `입고 초안 ${n}대`],
];

/** 첫 화면 '하던 일'(status.doing): `[{key, text}]`, 재고조사·처리·입고 차례. 0이거나 없으면 빼요. */
export function homeDoing(doing) {
  const d = doing || {};
  return DOING.filter(([key]) => typeof d[key] === 'number' && d[key] > 0).map(([key, text]) => ({ key, text: text(d[key]) }));
}

/**
 * 폰 뒤로 가기(history): 기록은 늘 첫 화면 위에 한 칸이에요. `stateScreen`은 지금 기록의 화면(`history.state.s`, 없으면 null).
 * 첫 화면으로 갈 때 기록이 있으면 'back', 없으면 'none'. 다른 화면은 기록이 있으면 'replace', 없으면 'push'.
 */
export function navStep(stateScreen, id) {
  if (id === 'inv-home') return stateScreen ? 'back' : 'none';
  return stateScreen ? 'replace' : 'push';
}
