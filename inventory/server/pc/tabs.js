// 탭마다 그리는 함수: async (root, ctx) => void. null이면 화면 틀이 '준비 중이에요'를 보여 줘요.
import { renderIntake } from './view-intake.js';
import { renderList } from './view-list.js';
import { renderBatch } from './view-batch.js';
import { renderCost } from './view-cost.js';
import { renderLookup } from './view-lookup.js';
import { renderModels } from './view-models.js';
import { renderSuppliers } from './view-suppliers.js';
import { renderSettings } from './view-settings.js';
import { renderStatus } from './view-status.js';
import { renderPkImport } from './view-pkimport.js';
import { renderStock } from './view-stock.js';
import { renderMoves } from './view-moves.js';
import { renderStocktakes } from './view-stocktakes.js';
import { renderConsult } from './view-consult.js';
import { renderSalesData } from './view-salesdata.js';
import { renderToday } from './view-today.js';
import { renderMySlips, renderSlips } from './view-slips.js';

export const VIEWS = {
  today: renderToday,
  stock: renderStock,
  moves: renderMoves,
  stocktakes: renderStocktakes,
  intake: renderIntake,
  pending: renderList,
  confirmed: renderList,
  rejected: renderList,
  cost: renderCost,
  lookup: renderLookup,
  models: renderModels,
  suppliers: renderSuppliers,
  pkimport: renderPkImport,
  status: renderStatus,
  settings: renderSettings,
  batch: renderBatch,
  consult: renderConsult,
  salesdata: renderSalesData,
  myslips: renderMySlips,
  slips: renderSlips,
};
