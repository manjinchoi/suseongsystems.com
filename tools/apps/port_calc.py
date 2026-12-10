#!/usr/bin/env python3
"""자동화 설계 계산기: Claude 아티팩트 원본(HTML 한 장)을 홈페이지용 apps/calc/ 파일로 옮긴다.

    python3 -I tools/apps/port_calc.py <원본.html>

만드는 파일: apps/calc/index.html, apps/calc/calc.css, apps/calc/calc.js
(manifest.json, sw.js, icons/, fonts/ 는 손으로 관리하며 이 스크립트가 건드리지 않는다)

바꾸는 것
- 외부 글꼴(Google Fonts)을 빼고 회사 글꼴 Pretendard(/fonts/)와 같은 폴더의 Barlow Semi Condensed를 쓴다.
- 인라인 스타일·스크립트를 파일로 빼서 보안 정책(CSP)을 견적 프로그램처럼 'self'로만 둔다.
  (style="" 속성 3곳은 data-* 속성 + CSS / 스크립트로 바꾼다)
- Claude 전용 기능(파일 저장 권한, 데스크톱 앱 창·단축키)을 빼고
  브라우저 다운로드로 TXT 저장, 브라우저 '앱 설치' 단추, 오프라인 사본(sw.js)을 넣는다.
원본이 바뀌어 아래 문구가 정확히 한 번씩 나오지 않으면 멈춘다(어디가 달라졌는지 알려 준다).
"""
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'apps', 'calc')


def between(s, start, end, what):
    i = s.find(start)
    if i < 0:
        sys.exit(f'원본에서 {what} 시작을 찾지 못했습니다: {start!r}')
    i += len(start)
    j = s.find(end, i)
    if j < 0:
        sys.exit(f'원본에서 {what} 끝을 찾지 못했습니다: {end!r}')
    return s[i:j]


def replace_once(s, old, new, what):
    n = s.count(old)
    if n != 1:
        sys.exit(f'{what}: 바꿀 문구가 {n}번 나옵니다(1번이어야 함): {old[:80]!r}')
    return s.replace(old, new)


def cut(s, start, end, new, what):
    """start 문구부터 end 문구 바로 앞까지를 new로 바꾼다."""
    if s.count(start) != 1 or s.count(end) != 1:
        sys.exit(f'{what}: 시작·끝 문구가 한 번씩 있어야 합니다 ({s.count(start)}, {s.count(end)})')
    i, j = s.index(start), s.index(end)
    if j <= i:
        sys.exit(f'{what}: 끝 문구가 시작 문구보다 앞에 있습니다')
    return s[:i] + new + s[j:]


FONTS = """/* 글꼴: 한글은 회사 글꼴 Pretendard(홈페이지 /fonts/ 서브셋), 숫자·제목은 Barlow Semi Condensed(OFL, fonts/README.md) */
@font-face{font-family:"Pretendard";font-weight:400;font-display:swap;src:url("/fonts/Pretendard-Regular.subset.woff2") format("woff2")}
@font-face{font-family:"Pretendard";font-weight:600;font-display:swap;src:url("/fonts/Pretendard-SemiBold.subset.woff2") format("woff2")}
@font-face{font-family:"Pretendard";font-weight:700;font-display:swap;src:url("/fonts/Pretendard-Bold.subset.woff2") format("woff2")}
@font-face{font-family:"Barlow Semi Condensed";font-weight:500;font-display:swap;src:url("fonts/barlow-semi-condensed-latin-500-normal.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Barlow Semi Condensed";font-weight:600;font-display:swap;src:url("fonts/barlow-semi-condensed-latin-600-normal.woff2") format("woff2");unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
"""

LEVELS = """
/* 여유 막대·검토 메모 색: style="" 대신 data-c (보안 정책상 인라인 스타일 금지) */
.mt[data-c=ok],.flags li[data-c=ok]{--c:var(--ok)}
.mt[data-c=warn],.flags li[data-c=warn]{--c:var(--warn)}
.mt[data-c=ng],.flags li[data-c=ng]{--c:var(--ng)}
.flags li[data-c=dim]{--c:var(--dim)}
"""

WEB_JS = r"""/* 웹 버전: TXT 저장은 브라우저 다운로드로, '앱으로 설치' 단추(크롬·엣지·안드로이드), 오프라인 사본(sw.js) */
$('#save').hidden=false;
$('#save').onclick=()=>{
 const t=sheetText();if(!t) return;
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob(['﻿'+t],{type:'text/plain;charset=utf-8'}));
 a.download=`설계계산서_${mod().tab}_${fnStamp()}.txt`;
 document.body.appendChild(a);a.click();
 setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1500);
 say('TXT 파일로 저장했습니다. 다운로드 폴더를 확인하세요.');
};
const app=$('#app');
let inst=null;
const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const paintInst=()=>{
 app.innerHTML=inst&&!standalone()?'<button class="btn pri" id="inst" type="button">앱으로 설치</button>':'';
 const b=$('#inst');if(!b) return;
 b.onclick=async()=>{
  const ev=inst;inst=null;paintInst();
  try{ev.prompt();const r=await ev.userChoice;say(r&&r.outcome==='accepted'?'설치했습니다. 바탕화면이나 시작 메뉴의 "설계 계산기"로 여세요.':'설치를 취소했습니다.');}
  catch(e){say('지금은 설치할 수 없습니다. 브라우저 메뉴의 "앱 설치"를 쓰세요.');}
 };
};
addEventListener('beforeinstallprompt',e=>{e.preventDefault();inst=e;paintInst();});
addEventListener('appinstalled',()=>{inst=null;paintInst();});
if('serviceWorker' in navigator&&isSecureContext) navigator.serviceWorker.register('sw.js').catch(()=>{});

"""

HEAD = """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#1b2128" media="(prefers-color-scheme: dark)">
<title>자동화 설계 계산기 | 수성시스템스</title>
<link rel="manifest" href="manifest.json">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="icons/icon-192.png" sizes="192x192" type="image/png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-title" content="설계 계산기">
<link rel="preload" href="fonts/barlow-semi-condensed-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="calc.css">
</head>
<body>
"""

NOTE = '<!-- 이 파일은 tools/apps/port_calc.py가 Claude 아티팩트 원본에서 만듭니다. 고칠 때는 원본을 고친 뒤 스크립트를 다시 실행하세요. -->\n'


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = open(sys.argv[1], encoding='utf-8').read()

    css = between(src, '<style>\n', '\n</style>', 'CSS')
    body = between(src, '<body>\n', '\n<script>', '본문')
    js = between(src, '\n<script>\n', '\n</script>', '스크립트')

    # CSS: 글꼴
    css = replace_once(css, '--tx:"IBM Plex Sans KR","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif',
                       '--tx:"Pretendard","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif', '본문 글꼴')
    css = replace_once(css, '--nd:"Barlow Semi Condensed","IBM Plex Sans KR","Malgun Gothic",sans-serif',
                       '--nd:"Barlow Semi Condensed","Pretendard","Malgun Gothic","Apple SD Gothic Neo",sans-serif', '숫자·제목 글꼴')
    css = FONTS + css.strip('\n') + '\n' + LEVELS

    # JS: style="" 속성 3곳
    js = replace_once(js, '<div class="mt" style="--c:var(--${lvOf(x)})">', '<div class="mt" data-c="${lvOf(x)}">', '여유 막대 색')
    js = replace_once(js, '<i style="width:${Math.min(Math.max(x.u,0),1)*100}%"></i>',
                      '<i data-w="${Math.min(Math.max(x.u,0),1)*100}"></i>', '여유 막대 길이')
    js = replace_once(js, '<span class="val">${esc(x.t)}</span></div>`).join(\'\');\n',
                      '<span class="val">${esc(x.t)}</span></div>`).join(\'\');\n'
                      " for(const i of $('#meters').querySelectorAll('i[data-w]')) i.style.width=i.dataset.w+'%';\n", '여유 막대 길이 적용')
    js = replace_once(js, '<li style="--c:var(--${f.l===\'info\'?\'dim\':f.l})">', '<li data-c="${f.l===\'info\'?\'dim\':f.l}">', '검토 메모 색')
    # 웹에서는 입력값이 창이 아니라 그 기기의 브라우저에 남는다
    js = replace_once(js, '입력값은 이 창에 기억됩니다.', '입력값은 이 기기에 기억됩니다.', '입력값 안내')

    # JS: Claude 전용(파일 저장 권한, 데스크톱 창·단축키) → 웹 기능
    js = cut(js, 'const use=n=>window.claude', '\ntabs();form();run();', WEB_JS.rstrip('\n'), 'Claude 전용 기능')
    for bad in ('window.claude', 'desk.', 'paintApp', "use('", 'style="'):
        if bad in js:
            sys.exit(f'옮긴 스크립트에 남으면 안 되는 문구가 있습니다: {bad}')
    if 'style="' in body or '<script' in body:
        sys.exit('본문에 인라인 스타일이나 스크립트가 있습니다')

    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'calc.css'), 'w', encoding='utf-8') as f:
        f.write('/* 자동화 설계 계산기 (웹 버전) — tools/apps/port_calc.py가 아티팩트 원본에서 만듭니다 */\n' + css)
    with open(os.path.join(OUT, 'calc.js'), 'w', encoding='utf-8') as f:
        f.write('/* 자동화 설계 계산기 (웹 버전) — tools/apps/port_calc.py가 아티팩트 원본에서 만듭니다 */\n' + js.strip('\n') + '\n')
    with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(HEAD + NOTE + body.strip('\n') + '\n<script src="calc.js"></script>\n</body>\n</html>\n')
    print('만들었습니다: apps/calc/index.html, calc.css, calc.js')


if __name__ == '__main__':
    main()
