-- 판 3(판매 ① 설계 5장, 약속 0~1장): 제로노트 자료 받기 · 관리 값 · 그림 · 색상. 판 2에 더하기만 해요.
-- 바뀜 번호 표(10분 백업): sales_source · sales_admin. 나머지는 전체 백업에만 들어가요. 줄은 지우지 않아요.

CREATE TABLE sales_source (                -- 제로노트 주소 한 줄. 빈 글이면 받지 않아요
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  base        TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL DEFAULT 0,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sales_admin (                 -- 관리 값 아홉 키(약속 1-2). value는 JSON 글
  key         TEXT PRIMARY KEY NOT NULL,
  value       TEXT NOT NULL,
  rev         INTEGER NOT NULL,            -- 고친 판(store::next_id). 처음 값은 1
  updated_at  INTEGER NOT NULL DEFAULT 0,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE sales_runs (                  -- 받기 한 번(약속 1-6). run = store::next_id, 성공한 run이 자료 판 id
  run           INTEGER PRIMARY KEY,
  by_name       TEXT,                      -- [지금 받기]를 누른 사람(자동이면 NULL)
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER,
  result        TEXT NOT NULL CHECK (result IN ('running','ok','partial','failed')),
  calls         INTEGER NOT NULL DEFAULT 0,
  failed_calls  INTEGER NOT NULL DEFAULT 0,
  problems      TEXT NOT NULL DEFAULT '[]', -- JSON 글(한국어 줄들)
  changes       INTEGER NOT NULL DEFAULT 0,
  against       INTEGER,                   -- 비교한 앞 판
  why           TEXT NOT NULL CHECK (why IN ('daily','missing','manual')),
  restarted     INTEGER NOT NULL DEFAULT 0 CHECK (restarted IN (0,1))
);

CREATE TABLE sales_changes (               -- 받기마다 달라진 것(약속 1-7)
  run   INTEGER NOT NULL,
  seq   INTEGER NOT NULL,
  car   TEXT NOT NULL,
  what  TEXT NOT NULL,
  name  TEXT NOT NULL,
  text  TEXT NOT NULL,
  PRIMARY KEY (run, seq)
);

CREATE TABLE sales_images (                -- 그림 번호 → 제로노트 답에서 나온 주소(약속 1-5)
  img        TEXT PRIMARY KEY NOT NULL,
  url        TEXT NOT NULL,
  first_run  INTEGER NOT NULL
);

CREATE TABLE sales_devinfo (               -- 단말 코드마다 색상(받은 때)
  code        TEXT PRIMARY KEY NOT NULL,
  colors      TEXT NOT NULL,               -- JSON 글 [[색 이름, 그림 번호 또는 null]]
  fetched_at  INTEGER NOT NULL
);

CREATE TABLE sales_devidx (                -- 통신사·단말 코드 → 제로노트 단말 번호(상세 부르기)
  car         TEXT NOT NULL,
  code        TEXT NOT NULL,
  device_idx  TEXT NOT NULL,
  PRIMARY KEY (car, code)
);
