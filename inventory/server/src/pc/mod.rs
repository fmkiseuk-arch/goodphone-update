//! PC API `/pc/api`(약속 2-7~2-13)의 주소 표. 주소는 모두 `PcRoutes`로만 더해서 (메서드, 경로) 목록이
//! 같이 생겨요(등록부 시험이 이 목록을 봐요). 뒤 Task들은 `build()`에 줄만 더해요.

pub mod admin;
pub mod batches;
pub mod checks;
pub mod cost;
pub mod edit;
pub mod files;
pub mod gate;
pub mod input;
pub mod intake;
pub mod login;
pub mod lookup;
pub mod models;
pub mod moves;
pub mod naming;
pub mod notices;
pub mod ops;
pub mod photos;
pub mod pkfile;
pub mod pkimport;
pub mod qr;
pub mod record;
pub mod session;
pub mod setup;
pub mod slips;
pub mod stock;
pub mod stocktakes;
pub mod units_out;
pub mod view;

use crate::St;
use axum::handler::Handler;
use axum::routing::{self, MethodRouter};
use axum::Router;

/// 주소 표를 만드는 도구: 주소를 길잡이에 걸면서 (메서드, 경로)를 목록에 더해요.
pub struct PcRoutes {
    router: Router<St>,
    list: Vec<(&'static str, &'static str)>,
}

impl PcRoutes {
    pub fn new() -> PcRoutes {
        PcRoutes {
            router: Router::new(),
            list: Vec::new(),
        }
    }

    pub fn get<H, T>(self, path: &'static str, h: H) -> PcRoutes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("GET", path, routing::get(h))
    }

    pub fn post<H, T>(self, path: &'static str, h: H) -> PcRoutes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("POST", path, routing::post(h))
    }

    pub fn patch<H, T>(self, path: &'static str, h: H) -> PcRoutes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("PATCH", path, routing::patch(h))
    }

    pub fn put<H, T>(self, path: &'static str, h: H) -> PcRoutes
    where
        H: Handler<T, St>,
        T: 'static,
    {
        self.add("PUT", path, routing::put(h))
    }

    /// (길잡이, (메서드, 경로) 목록).
    pub fn into_parts(self) -> (Router<St>, Vec<(&'static str, &'static str)>) {
        (self.router, self.list)
    }

    /// 같은 경로에 메서드를 더 걸면 axum이 하나로 합쳐요.
    fn add(
        mut self,
        method: &'static str,
        path: &'static str,
        route: MethodRouter<St>,
    ) -> PcRoutes {
        self.list.push((method, path));
        self.router = self.router.route(path, route);
        self
    }
}

impl Default for PcRoutes {
    fn default() -> Self {
        PcRoutes::new()
    }
}

/// `/pc/api`의 길잡이(상태는 아직 넣지 않았어요)와 (메서드, 경로) 목록.
pub fn build() -> (Router<St>, Vec<(&'static str, &'static str)>) {
    PcRoutes::new()
        .get("/session", session::get)
        .post("/session/active", session::active)
        .post("/logout", session::logout)
        .post("/login", login::login)
        .post("/login/wait", login::wait)
        .get("/lists", batches::lists)
        .get("/batches", batches::list)
        .get("/batches/{batch_id}", batches::get)
        .post("/batches/{batch_id}/confirm", batches::confirm)
        .post("/batches/{batch_id}/reject", batches::reject)
        .post("/units/{unit_id}/remove", batches::remove)
        .post("/batches/{batch_id}/carrier", batches::carrier)
        .post("/batches/{batch_id}/pk-done", batches::pk_done)
        .patch("/batches/{batch_id}", edit::patch_batch)
        .patch("/units/{unit_id}", edit::patch_unit)
        .get("/units/{unit_id}/model", naming::name_hints)
        .post("/units/{unit_id}/model", naming::name_unit)
        .get("/models/{model_id}/keys", naming::model_keys)
        .post("/model-keys", naming::add_model_key)
        .post("/model-keys/forget", naming::forget_model_key)
        .get("/observations", naming::observations)
        .get("/models", models::list)
        .post("/model-names", models::create_name)
        .patch("/model-names/{model_name_id}", models::patch_name)
        .post("/model-names/{model_name_id}/fill-cost", models::fill_cost)
        .post("/models", models::add_colour)
        .patch("/models/{model_id}", models::rename_colour)
        .post("/models/import", models::import)
        .get("/cost-wait", cost::list)
        .post("/cost-wait/apply", cost::apply)
        .post("/cost-wait/paste", cost::paste)
        .post("/lookup", lookup::lookup)
        .get("/suppliers", setup::list_suppliers)
        .post("/suppliers", setup::create_supplier)
        .patch("/suppliers/{supplier_id}", setup::patch_supplier)
        .get("/settings", setup::get_settings)
        .patch("/settings", setup::patch_settings)
        .get("/places", setup::list_places)
        .post("/places", setup::create_place)
        .patch("/places/{place_id}", setup::patch_place)
        .get("/place-aliases", setup::list_aliases)
        .put("/place-aliases", setup::put_alias)
        .get("/roster", setup::get_roster)
        .post("/roster/refresh", setup::refresh_roster)
        .get("/devices", admin::list_devices)
        .post("/devices/{device_id}/approve", admin::approve)
        .post("/devices/{device_id}/reject", admin::reject)
        .post("/devices/{device_id}/release", admin::release)
        .post("/devices/{device_id}/share", admin::share)
        .post("/batches/{batch_id}/undo-confirm", admin::undo_confirm)
        .post("/batches/{batch_id}/undo-reject", admin::undo_reject_batch)
        .post("/units/{unit_id}/undo-reject", admin::undo_reject_unit)
        .post("/units/{unit_id}/return", units_out::return_unit)
        .post("/units/{unit_id}/lost", units_out::lost)
        .post("/units/{unit_id}/cancel-send", units_out::cancel_send)
        .post("/units/{unit_id}/cancel-out", units_out::cancel_out)
        .post("/units/{unit_id}/place", units_out::fix_place)
        .get("/moves", moves::list)
        .get("/moves/{move_id}", moves::get)
        .get("/checks", checks::list)
        .post("/checks/{check_id}/done", checks::done)
        .get("/stock", stock::table)
        .get("/stock/units", stock::units)
        .get("/stocktakes", stocktakes::list)
        .get("/stocktakes/{stocktake_id}", stocktakes::get)
        .get("/status", ops::status)
        .post("/update-now", ops::update_now)
        .get("/address-qr.svg", qr::address_qr)
        .get("/sales/data", crate::sales::api::pc_data)
        .get("/sales/admin", crate::sales::api::pc_admin)
        .get("/sales/detail", crate::sales::api::pc_detail)
        .get("/sales/runs", crate::sales::api::runs)
        .get("/sales/changes", crate::sales::api::changes)
        .post("/sales/fetch", crate::sales::api::fetch_now)
        .put("/sales/admin/{key}", crate::sales::api::put_admin)
        .get("/sales/source", crate::sales::api::get_source)
        .put("/sales/source", crate::sales::api::put_source)
        .post("/slips", slips::post)
        .get("/slips/mine", slips::mine)
        .get("/slips/serial", slips::serial)
        .get("/slips/lists", slips::lists)
        .get("/slips/{no}", slips::one)
        .get("/slips/{no}/form", slips::form)
        .get("/slips", slips::list)
        .post("/slips/{no}/resend", slips::resend)
        .get("/ledger", slips::ledger_get)
        .put("/ledger", slips::ledger_put)
        .post("/ledger/key", slips::ledger_key)
        .post("/ledger/key/put", slips::ledger_key_put)
        .get("/ledger/names", slips::names_get)
        .put("/ledger/names/{kind}", slips::names_put)
        .post("/ledger/lists/fetch", slips::lists_fetch)
        .get("/forms/kit", crate::forms::api::kit_get)
        .put("/forms/kit", crate::forms::api::kit_put)
        .get("/forms/status", crate::forms::api::status)
        .post("/forms/bg/fetch", crate::forms::api::bg_fetch)
        .get("/forms/checks", crate::forms::api::checks_get)
        .put("/forms/checks/{doc}/{page}", crate::forms::api::check_put)
        .get("/forms/conf", crate::forms::api::conf_get)
        .put("/forms/conf", crate::forms::api::conf_put)
        .get("/notice/kit", crate::notice::api::kit_get)
        .put("/notice/kit", crate::notice::api::kit_put)
        .post("/pk-import/preview", pkimport::preview)
        .post("/pk-import/commit", pkimport::commit)
        .get("/pk-import", pkimport::list)
        .post("/pk-import/{import_id}/undo", pkimport::undo)
        .post("/pk-file", pkfile::post)
        .post("/price-tables", crate::price::api::upload)
        .get("/price-tables", crate::price::api::list)
        .post("/price-tables/{table_id}/use", crate::price::api::use_table)
        .get("/price", crate::price::api::get)
        .get("/price/conf", crate::price::api::conf_get)
        .put("/price/conf", crate::price::api::conf_put)
        .get("/intake/lists", intake::lists)
        .post("/intake/read", intake::read)
        .get("/intake/models", intake::models)
        .post("/intake/photo", intake::photo)
        .post("/intake", intake::post)
        .post("/intake/fill", intake::fill)
        .into_parts()
}

/// `/pc/api`의 (메서드, 경로) 목록.
pub fn route_list() -> Vec<(&'static str, &'static str)> {
    build().1
}
