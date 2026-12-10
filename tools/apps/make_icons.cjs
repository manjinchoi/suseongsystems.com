// 자동화 설계 계산기 앱 아이콘(apps/calc/icons/*.png)을 만든다. 계산기 아티팩트의 icon() 그림과 같은 도안.
//   node tools/apps/make_icons.cjs
// any(192·512): 둥근 사각형, 모서리 투명 / maskable(512): 가득 채운 바탕, 도안은 가운데 안전 영역(지름 80%) 안
// apple-touch(180): 가득 채운 바탕(아이폰이 모서리를 깎음)
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '..', '..', 'apps', 'calc', 'icons');
const ICONS = [
  { file: 'icon-192.png', size: 192, mode: 'any' },
  { file: 'icon-512.png', size: 512, mode: 'any' },
  { file: 'maskable-512.png', size: 512, mode: 'full', scale: 0.86 },
  { file: 'apple-touch-icon.png', size: 180, mode: 'full', scale: 0.92 },
];

function draw({ size, mode, scale }) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  const rr = (X, Y, W, H, R) => { x.beginPath(); x.roundRect(X, Y, W, H, R); };
  x.scale(size / 256, size / 256);
  if (mode === 'any') {
    rr(8, 8, 240, 240, 52); x.fillStyle = '#1b2128'; x.fill();
  } else {
    x.fillStyle = '#1b2128'; x.fillRect(0, 0, 256, 256);
    x.translate(128, 128); x.scale(scale, scale); x.translate(-128, -143); // 도안 가운데(128,143)를 화면 가운데로
  }
  rr(44, 84, 112, 64, 8); x.fillStyle = '#45c9e6'; x.fill();
  x.fillStyle = '#e8edf1'; x.fillRect(36, 76, 18, 80); x.fillRect(146, 76, 18, 80); x.fillRect(164, 106, 56, 20);
  x.strokeStyle = '#ffc53d'; x.lineWidth = 6; x.beginPath(); x.moveTo(58, 196); x.lineTo(198, 196); x.stroke();
  x.fillStyle = '#ffc53d'; x.beginPath(); x.moveTo(40, 196); x.lineTo(64, 182); x.lineTo(64, 210); x.fill();
  x.beginPath(); x.moveTo(216, 196); x.lineTo(192, 182); x.lineTo(192, 210); x.fill();
  return c.toDataURL('image/png');
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  fs.mkdirSync(OUT, { recursive: true });
  for (const icon of ICONS) {
    const url = await page.evaluate(draw, icon);
    fs.writeFileSync(path.join(OUT, icon.file), Buffer.from(url.split(',')[1], 'base64'));
    console.log(`${icon.file} ${icon.size}x${icon.size}`);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
