-- 판 6(판매 ③ 약속 1-10): 서식지 위치표 · 장 확인 · 서식지 설정 · 접수의 인쇄 값. 판 5에 더하기만 해요.
-- 세 표 모두 바뀜 번호 표(10분 백업)이고 줄은 지우지 않아요. 진짜 위치표 글은 관리자가 넣은 것만 들어가요.

CREATE TABLE forms_kit (                   -- 지금 칸 위치표(한 줄)
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  v        TEXT NOT NULL,                  -- 위치표 판
  body     TEXT NOT NULL,                  -- 받은 글 그대로
  docs     INTEGER NOT NULL,
  pages    INTEGER NOT NULL,
  bgs      INTEGER NOT NULL,
  by_name  TEXT NOT NULL,
  at       INTEGER NOT NULL,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0      -- 늘 0(바뀜 번호 표의 약속)
);

CREATE TABLE form_checks (                 -- 장 확인(열쇠: 서식 · 장 · 장 지문)
  doc      TEXT NOT NULL,
  page     INTEGER NOT NULL,
  fp       TEXT NOT NULL,
  state    TEXT NOT NULL CHECK (state IN ('todo','ok','fix')),
  dx       INTEGER NOT NULL DEFAULT 0,
  dy       INTEGER NOT NULL DEFAULT 0,
  memo     TEXT NOT NULL DEFAULT '',
  by_name  TEXT NOT NULL,
  at       INTEGER NOT NULL,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (doc, page, fp)
);

CREATE TABLE form_conf (                   -- 서식지 설정(매장 서식지 이름 · 매장 전화 · 대리점 서식지 이름)
  kind     TEXT NOT NULL CHECK (kind IN ('store_name','store_phone','agency')),
  k        TEXT NOT NULL,                  -- 위치 번호, 또는 '<통신사 짧은 글>|<대리점>'
  v        TEXT NOT NULL DEFAULT '',
  at       INTEGER NOT NULL,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, k)
);

CREATE TABLE notice_kit (                  -- 안내장 문구 파일(한 줄, 판매 ③-2 설계 5-3)
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  v        TEXT NOT NULL,                  -- 문구 파일 판
  body     TEXT NOT NULL,                  -- 받은 글 그대로
  keys     INTEGER NOT NULL,               -- 항목 수
  by_name  TEXT NOT NULL,
  at       INTEGER NOT NULL,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0      -- 늘 0(바뀜 번호 표의 약속)
);

ALTER TABLE slips ADD COLUMN form TEXT;    -- 접수 때 붙은 인쇄 값(다시 쓴 JSON 글, 없으면 NULL)
