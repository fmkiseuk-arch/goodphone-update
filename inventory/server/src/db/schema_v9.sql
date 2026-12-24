-- 판 9(붙여넣기 입고 설계 3-1): 폰의 들어온 길 · 같이 붙여 넣은 모델 글 · 사람이 골라 준 모델 글. 판 8에 더하기만 해요.
-- 기억한 글의 표는 바뀜 번호 표(10분 백업)이고 줄은 지우지 않아요. 그래서 모델 · 용량 · 색(과 `SKT`·`A급` 같은 덧말)으로 다 알아본 글만
-- 적어요(intake/names.rs pins · keeps). units.name_text에는 받은 글이 그대로 남아요: 이름 칸이 있는 시트를 붙이면 손님 이름 · 동네가
-- 섞일 수 있어요(전화번호 · 주민번호는 붙인 글을 읽는 화면이 빼요).
-- 잊은 글은 deleted = 1이고 그 줄의 at은 잊은 때예요(판 1의 model_keys도 같아요). 그 전에 들어온 폰은 그 글의 모델을 말하지 못해요.

ALTER TABLE units ADD COLUMN via TEXT;           -- 'paste' · 'scan' · 'photo' · 'typed'. NULL = 폰 앱의 찍는 화면(값은 서버 코드가 봐요)
ALTER TABLE units ADD COLUMN name_text TEXT;     -- 같이 붙여 넣은 모델 글(받은 그대로, 120자까지)
ALTER TABLE units ADD COLUMN name_key TEXT;      -- name_text를 다듬은 열쇠(intake/names.rs key_of)
CREATE INDEX units_name_key ON units(name_key) WHERE name_key IS NOT NULL;
CREATE INDEX units_gtin ON units(gtin) WHERE gtin IS NOT NULL;
CREATE INDEX units_model ON units(model_id, confirmed_at) WHERE model_id IS NOT NULL;  -- 모델의 평소 통신사(intake/usual.rs)

CREATE TABLE model_texts (                       -- 사람이 골라 준 모델 글 → 모델
  key         TEXT PRIMARY KEY,                  -- key_of(글)
  text        TEXT NOT NULL,                     -- 처음 본 글 그대로
  model_id    INTEGER NOT NULL REFERENCES models(model_id),
  by_name     TEXT,
  by_gen      TEXT,
  by_role     TEXT,
  by_display  TEXT,
  at          INTEGER NOT NULL,
  chg         INTEGER NOT NULL DEFAULT 0,
  deleted     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX model_texts_model ON model_texts(model_id);
