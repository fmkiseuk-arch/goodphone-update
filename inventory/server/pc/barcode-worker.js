// 사진 속 바코드를 읽는 Worker(설계 4-5)예요. barcode.js가 띄우고 사진을 한 장씩 보내요. 사진은 여기서 풀고 읽기만 해요.
// 엔진(wasm)을 돌려도 되는 CSP는 이 파일의 답에만 있어요(src/pc/files.rs의 WORKER_CSP).
//
// 받는 것: 맨 처음에 { engine }(화면이 들고 있던 엔진 파일. 없으면 null이고, 여기서 서버에 받으러 가요), 그다음부터 { id, file }
// 보내는 것: 엔진을 받는 동안 { coming: true }(조금씩 올 때마다), 열면 { ready: true, engine }(engine은 새로 받았을 때만), 못 열면 { ready: false }.
//           사진마다 { id, codes, unsure }(unsure는 또렷하지 않아 뺀 막대 바코드의 수) · { id, why }(못 여는 파일이거나 바코드가 너무 많음) ·
//           { id, broken: true }(읽다가 엔진이 망가졌어요. 새 Worker로 바꿔야 해요)
import { prepareZXingModule } from './zxing-reader.js';
import { answerOf, engineOf, lumaInto, readLuma, toPhoto, whyNotOpen, workSize } from './barcode-math.js';

/** 한 번에 옮겨 그리는 줄 수. 큰 사진을 통째로 옮기면 메모리가 몇 배로 들어요. */
const STRIP = 1024;

/** 바코드 읽는 엔진. 못 받았으면 null이에요. */
let decode = null;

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

/** 엔진 파일을 서버에서 받아요. 조금씩 올 때마다 알려서, 느린 인터넷에서 아직 오는 것을 화면이 끊지 않게 해요. */
async function download() {
  const answer = await fetch(new URL('./zxing_reader.wasm', import.meta.url));
  if (!answer.ok) throw new Error(`엔진 파일의 답이 ${answer.status}이에요`);
  const tell = new TransformStream({
    transform(piece, out) {
      self.postMessage({ coming: true });
      out.enqueue(piece);
    },
  });
  return new Response(answer.body.pipeThrough(tell)).arrayBuffer();
}

const open = async wasmBinary => engineOf(await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true }));

const given = await new Promise(end => { self.onmessage = ({ data }) => end(data.engine); });
self.onmessage = async ({ data: { id, file } }) => {
  self.postMessage({ id, ...(await read(file).catch(() => ({ broken: true }))) });
};

decode = given && await open(given).catch(() => null);
if (decode) self.postMessage({ ready: true });
else {
  // 들고 있던 것이 없거나 망가졌으면 한 번만 받아요.
  try {
    const engine = await download();
    decode = await open(engine);
    self.postMessage({ ready: true, engine });
  } catch {
    self.postMessage({ ready: false });
  }
}
