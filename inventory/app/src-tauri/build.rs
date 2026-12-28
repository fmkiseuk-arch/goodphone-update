fn main() {
    // 쪽 크기가 16KB인 폰에서도 열리게 맞춰요(NDK 27은 4KB가 기본이에요). 안 맞추면 안드로이드 15의 그런 폰에서 켜자마자 꺼져요.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,common-page-size=16384");
    }
    tauri_build::build()
}
