-- 판 8(판매 ④ 단가표 설계 5-3·5-4): 단가표 판 · 단가표 설정 · 접수에 남기는 단가표 값. 판 7에 더하기만 해요.
-- 두 표는 바뀜 번호 표(10분 백업)이고 줄은 지우지 않아요. 판가표·RB표·매장 몫 숫자는 들어오지 않아요.

CREATE TABLE price_tables (                -- 올린 단가표 한 번이 한 줄
  table_id    INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,            -- 올린 때(ms)
  by_display  TEXT NOT NULL,               -- 누가(관리자 표시)
  file_name   TEXT NOT NULL,
  file_size   INTEGER NOT NULL,
  file_sha256 TEXT NOT NULL,
  data        TEXT NOT NULL,               -- 읽은 판 JSON(시세표 기존채널용 첫 표 · 부가 추가금)
  summary     TEXT NOT NULL,               -- 지역마다 수만 든 JSON
  current     INTEGER NOT NULL DEFAULT 0,  -- 지금 쓰는 판이면 1(하나만)
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0   -- 늘 0(바뀜 번호 표의 약속)
);
CREATE UNIQUE INDEX price_tables_current ON price_tables(current) WHERE current = 1;

CREATE TABLE price_conf (                  -- 단가표 설정 한 줄(매장 지역 · 기종 맞추기 · 추가 조건)
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  v           INTEGER NOT NULL,            -- 판 번호(겹쳐 쓰기 막기)
  body        TEXT NOT NULL,               -- 설정 JSON
  by_display  TEXT NOT NULL,
  at          INTEGER NOT NULL,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE slips ADD COLUMN price TEXT;   -- 접수 때 서버가 다시 계산한 단가표 값 JSON(없으면 NULL)
