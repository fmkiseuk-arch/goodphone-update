package kr.goodphone.boxscan

import androidx.core.content.FileProvider

/** 결과 보내기용 파일 제공자. 앱(Tauri)이 이미 FileProvider를 쓰고 있어서 이름이 겹치지 않게 따로 둬요. */
class BoxScanFileProvider : FileProvider()
