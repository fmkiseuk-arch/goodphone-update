// 임시: PB 묶음이 바꿔요
// 라벨 사진에서 바코드를 읽는 파일의 자리예요. 부르는 모양은 설계 4-5와 같고, 여기서는 늘 못 읽었다고 답해요.

/** readPhotos(files, { onProgress(done, total) }) → { photos: [[{ raw, format, bbox }]], failed: [{ name, why }] } */
export async function readPhotos(files) {
  throw new Error(`이 PC에서는 사진을 못 읽어요(${files.length}장)`);
}
