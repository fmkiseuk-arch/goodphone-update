// 탭마다 그리는 함수: async (root, ctx) => void. null이면 화면 틀이 '준비 중이에요'를 보여 줘요.
// Task 15가 나머지 화면을 여기에 걸어요.
import { renderList } from './view-list.js';
import { renderBatch } from './view-batch.js';
import { renderCost } from './view-cost.js';
import { renderLookup } from './view-lookup.js';

export const VIEWS = {
  pending: renderList,
  confirmed: renderList,
  rejected: renderList,
  cost: renderCost,
  lookup: renderLookup,
  models: null,
  suppliers: null,
  status: null,
  settings: null,
  batch: renderBatch,
};
