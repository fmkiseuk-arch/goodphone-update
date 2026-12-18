-- 판 5(판매 ② 약속 1-6): 판매 접수 · 장부 이름표. 판 4에 더하기만 해요.
-- 둘 다 바뀜 번호 표(10분 백업)이고 줄은 지우지 않아요. 손님 값은 secret(잠근 것)과 shown(가린 것)에만 있어요.

CREATE TABLE slips (                       -- 판매 접수 한 건(코드 이름 slip, 약속 0장 앞)
  slip_id         INTEGER PRIMARY KEY,
  req             TEXT NOT NULL UNIQUE,    -- 화면이 정한 요청 번호(UUID v4)
  no              TEXT NOT NULL UNIQUE,    -- 접수번호 YYMMDD-NNNN
  rid             TEXT NOT NULL UNIQUE,    -- 장부 B칸 줄 번호(소문자 16진 8자리)
  kst_date        TEXT NOT NULL,           -- 저장한 한국 날짜 YYYY-MM-DD
  seq             INTEGER NOT NULL,        -- 그날 차례(1부터)
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  by_name         TEXT NOT NULL,           -- 누른 사람(관리자는 '관리자')
  by_gen          TEXT,
  by_role         TEXT NOT NULL CHECK (by_role IN ('staff','office','admin')),
  device_id       INTEGER,
  seller          TEXT NOT NULL,
  place_id        INTEGER NOT NULL,
  sk              TEXT NOT NULL,           -- 모바일 · 세컨 · 유선
  car             TEXT NOT NULL,           -- 통신사 짧은 글(SK·KT·LG 또는 기타 글)
  typ             TEXT NOT NULL,
  goods           TEXT NOT NULL,           -- 화면 표시 '통신사 유형 · 단말'
  serial          TEXT NOT NULL DEFAULT '',-- 다듬은 일련번호(없으면 빈 글)
  serial_later    INTEGER NOT NULL DEFAULT 0 CHECK (serial_later IN (0,1)),
  usim_only       INTEGER NOT NULL DEFAULT 0 CHECK (usim_only IN (0,1)),
  shown           TEXT NOT NULL,           -- 가린 값 JSON {cust:{name,phone}, first:[[칸, 값]…]}
  secret          BLOB NOT NULL,           -- 잠근 장부 줄·손님 값(약속 1-6)
  warn            TEXT NOT NULL DEFAULT '[]',
  dup_of          TEXT,                    -- 알고도 넣은 겹침의 앞 접수번호
  ledger_state    TEXT NOT NULL CHECK (ledger_state IN ('wait','sent')),
  ledger_row      INTEGER,
  ledger_at       INTEGER,
  ledger_missing  TEXT NOT NULL DEFAULT '[]',
  chg             INTEGER NOT NULL DEFAULT 0,
  deleted         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX slips_serial ON slips(serial, created_at);
CREATE INDEX slips_by ON slips(by_name, created_at);
CREATE INDEX slips_wait ON slips(ledger_state, created_at);

-- 장부 다시 넣기 차례(바뀜 번호 없음: 10분 백업에 안 들어가고, 실패를 적어도 직원이 한 일로 세지 않아요).
-- 줄이 없으면 '실패 0번, 지금 보낼 때'예요(되살린 뒤에도 그래요). 들어간 접수의 줄은 지워요.
CREATE TABLE slip_out (
  slip_id      INTEGER PRIMARY KEY,
  tries        INTEGER NOT NULL DEFAULT 0,
  next_try_at  INTEGER NOT NULL DEFAULT 0,
  last_err     TEXT,                       -- 마지막 실패 코드만
  alerted_at   INTEGER                     -- 멈춤 알림을 보낸 때
);

CREATE TABLE ledger_names (                -- 우리 값 → 장부 글(약속 1-4)
  kind        TEXT NOT NULL,
  ours        TEXT NOT NULL,
  ledger      TEXT NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT 0,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, ours)
);
