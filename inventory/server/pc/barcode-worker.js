// 사진 속 바코드를 읽는 Worker(설계 4-5)예요. barcode.js가 띄우고 사진을 한 장씩 보내요. 사진은 여기서 풀고 읽기만 해요.
// 엔진(wasm)을 돌려도 되는 CSP는 이 파일의 답에만 있어요(src/pc/files.rs의 WORKER_CSP).
//
// 받는 것: { id, file }
// 보내는 것: 처음에 { ready }(엔진을 못 받았으면 false), 사진마다 { id, codes, unsure }(unsure는 또렷하지 않아 뺀 막대 바코드의 수) ·
//           { id, why }(못 여는 파일이거나 바코드가 너무 많음) · { id, broken: true }(읽다가 엔진이 망가졌어요. 새 Worker로 바꿔야 해요)
import { prepareZXingModule, readBarcodes } from './zxing-reader.js';
import { answerOf, ENGINE, engineImage, fromEngine, lumaInto, readLuma, toPhoto, whyNotOpen, workSize } from './barcode-math.js';

/** 한 번에 옮겨 그리는 줄 수. 큰 사진을 통째로 옮기면 메모리가 몇 배로 들어요. */
const STRIP = 1024;

const decode = async part => (await readBarcodes(engineImage(part), ENGINE)).map(fromEngine);

/** 푼 사진을 밝기 그림으로. 투명한 곳은 흰 종이로 봐요. */
function lumaOf(bitmap) {
  const { w, h } = workSize(bitmap.width, bitmap.height);
  const g = new OffscreenCanvas(w, Math.min(h, STRIP)).getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.imageSmoothingQuality = 'high';
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y += STRIP) {
    const tall = Math.min(STRIP, h - y);
    g.fillRect(0, 0, w, tall);
    g.drawImage(bitmap, 0, -y, w, h);
    lumaInto(g.getImageData(0, 0, w, tall).data, px, y * w);
  }
  return { w, h, px };
}

async function read(file) {
  let bitmap;
  try {
    // 사진에 적힌 방향(EXIF)대로 세워서 열려요. 고르는 값을 주면 옛 브라우저가 모르는 값이라며 안 열어요.
    bitmap = await createImageBitmap(file);
  } catch {
    return { why: whyNotOpen(await file.slice(0, 16).arrayBuffer().then(b => new Uint8Array(b), () => null)) };
  }
  const photo = { w: bitmap.width, h: bitmap.height };
  const img = lumaOf(bitmap);
  bitmap.close();
  const { codes, unsure } = await readLuma(img, decode);
  return answerOf(toPhoto(codes, img, photo), unsure);
}

self.onmessage = async ({ data: { id, file } }) => {
  self.postMessage({ id, ...(await read(file).catch(() => ({ broken: true }))) });
};

self.postMessage({ ready: await prepareZXingModule({ fireImmediately: true }).then(() => true, () => false) });
