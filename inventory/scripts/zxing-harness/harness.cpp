// 앱과 같은 바코드 엔진(zxing-cpp 3.1.1 C++)으로 흑백 PGM 그림을 읽어요. 앱이 저장한 "안 읽힌 화면"을 여기서 다시 읽어 보는 용도.
// 사용: harness 그림.pgm 1 [f2|f3|f4(줄인 층 배율)] [gh(전역 이진화)] [nh(tryHarder 끔)]  → 출력: 아이폰일련번호 읽은개수 ms
#include "ReadBarcode.h"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>
int main(int argc, char** argv) {
    std::ifstream f(argv[1], std::ios::binary); std::string magic; int w, h, mx; f >> magic >> w >> h >> mx; f.get();
    std::vector<uint8_t> px(size_t(w) * h); f.read((char*)px.data(), px.size());
    ZXing::ReaderOptions o;
    o.setFormats(ZXing::BarcodeFormat::Code128 | ZXing::BarcodeFormat::EAN13 | ZXing::BarcodeFormat::DataMatrix | ZXing::BarcodeFormat::QRCode);
    o.setTryHarder(true); o.setTryRotate(true); o.setTryInvert(true); o.setTryDownscale(true);
    for (int i = 2; i < argc; ++i) { std::string a = argv[i];
        if (a == "f2") o.setDownscaleFactor(2); if (a == "f3") o.setDownscaleFactor(3); if (a == "f4") o.setDownscaleFactor(4);
        if (a == "gh") o.setBinarizer(ZXing::Binarizer::GlobalHistogram); if (a == "nh") o.setTryHarder(false); }
    auto t0 = std::chrono::steady_clock::now();
    auto res = ZXing::ReadBarcodes(ZXing::ImageView(px.data(), w, h, ZXing::ImageFormat::Lum), o);
    auto ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    std::string serial = "-";
    for (auto& r : res) { auto t = r.text(); if (t.size() == 11 && t[0] == 'S') serial = t; }
    printf("%s %d %.0f\n", serial.c_str(), (int)res.size(), ms);
}
