-- 판 7(폰클 처음 재고 들여오기 설계 2-7): 들여오기 기록 · 묶음의 들여오기 번호. 판 6에 더하기만 해요.
-- 기록 표는 바뀜 번호 표(10분 백업)이고 줄은 지우지 않아요. 요약에는 수만 들어가요(번호·이름 없음).

CREATE TABLE stock_imports (               -- 들여오기 한 번이 한 줄
  import_id   TEXT PRIMARY KEY,            -- UUID v4
  at          INTEGER NOT NULL,            -- 들여온 때(ms)
  by_display  TEXT NOT NULL,               -- 누가(관리자 표시)
  file_sha256 TEXT NOT NULL,               -- 올린 파일 지문
  units       INTEGER NOT NULL,            -- 들여온 폰 수
  batches     INTEGER NOT NULL,            -- 만든 묶음 수
  summary     TEXT NOT NULL,               -- 수만 든 JSON(건너뛴 이유별 수 · 위치별 수)
  undone_at   INTEGER,                     -- 되돌린 때(없으면 NULL)
  undone_by   TEXT,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0   -- 늘 0(바뀜 번호 표의 약속)
);

ALTER TABLE batches ADD COLUMN import_id TEXT;   -- 폰클에서 들여온 묶음이면 그 들여오기 번호
CREATE INDEX batches_import ON batches(import_id) WHERE import_id IS NOT NULL;
