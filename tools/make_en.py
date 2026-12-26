"""Build en/index.html (English page) from index.html (Korean page).

Every Korean string is replaced from the table below; the script stops if a source string is missing
(the Korean page changed) and lists any Korean text left over at the end.
"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = (ROOT / 'index.html').read_text(encoding='utf-8')
s = src

def rep(old, new, count=None):
    global s
    n = s.count(old)
    if n == 0:
        sys.exit(f'NOT FOUND: {old[:80]}')
    if count is not None and n != count:
        sys.exit(f'COUNT {n} != {count}: {old[:80]}')
    s = s.replace(old, new)

# ---------- asset paths: the page lives in /en/, assets stay at the site root ----------
s = re.sub(r'((?:src|href|poster|data-src|data-poster)=")((?:vid|img|js|fonts)/)', r'\1/\2', s)
s = s.replace('srcset="img/', 'srcset="/img/').replace(', img/', ', /img/')
s = s.replace('url("fonts/', 'url("/fonts/')
for f in ('favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'):
    rep(f'href="{f}"', f'href="/{f}"')

# ---------- head ----------
rep('<html lang="ko">', '<html lang="en">')
rep('<title>수성시스템스 | 공장자동화 설비 설계·제작·설치</title>',
    '<title>Suseong Systems | Factory Automation Equipment: Design, Build, Install</title>')
rep('content="주식회사 수성시스템스 — 자동차·이차전지·소재 공장의 조립·반송·가공 자동화 설비를 설계하고, 대구 공장에서 제작해 현장에 설치합니다. 대구 달서구 본사·공장."',
    'content="Suseong Systems Co., Ltd. designs assembly, conveying and machining automation equipment for automotive, battery and materials plants, builds it in its factory in Daegu, Korea, and installs it on site in Korea and abroad."')
rep('<link rel="canonical" href="https://suseongsystems.com/">', '<link rel="canonical" href="https://suseongsystems.com/en/">')
s = re.sub(r'<meta name="(?:naver|google)-site-verification"[^>]*>\n', '', s)
rep('<meta property="og:site_name" content="수성시스템스">', '<meta property="og:site_name" content="Suseong Systems">')
rep('<meta property="og:locale" content="ko_KR">', '<meta property="og:locale" content="en_US">\n<meta property="og:locale:alternate" content="ko_KR">')
rep('<meta property="og:title" content="수성시스템스 — 도면 첫 장부터 시운전까지">',
    '<meta property="og:title" content="Suseong Systems — From the first drawing to commissioning">')
rep('<meta property="og:description" content="자동차·이차전지·소재 공장의 조립·반송·가공 설비를 설계하고 대구 공장에서 제작해 고객 현장에 설치합니다.">',
    '<meta property="og:description" content="Automation equipment for automotive, battery and materials plants: designed and built in Daegu, Korea, and installed at your site in Korea or abroad.">')
rep('<meta property="og:url" content="https://suseongsystems.com/">', '<meta property="og:url" content="https://suseongsystems.com/en/">')
rep('content="수성시스템스 — 6공정 조립라인 3D 예시 모델"', 'content="Suseong Systems — 3D example model of a six-station assembly line"')
ld_old = re.search(r'<script type="application/ld\+json">.*?</script>', s).group(0)
ld = {
    "@context": "https://schema.org", "@type": "Organization", "@id": "https://suseongsystems.com/#org",
    "name": "Suseong Systems Co., Ltd.", "alternateName": ["주식회사 수성시스템스", "Suseong Systems"],
    "url": "https://suseongsystems.com/en/", "logo": "https://suseongsystems.com/logo.png",
    "email": "mjchoi@suseongsystems.com", "telephone": "+82-53-586-6099", "taxID": "481-87-03866",
    "foundingDate": "2025-07",
    "address": {"@type": "PostalAddress", "streetAddress": "3-9 Horim-dong", "addressLocality": "Dalseo-gu",
                "addressRegion": "Daegu", "addressCountry": "KR"},
    "contactPoint": [
        {"@type": "ContactPoint", "contactType": "sales", "name": "Main phone (quote & technical inquiry)",
         "telephone": "+82-53-586-6099", "email": "mjchoi@suseongsystems.com", "availableLanguage": ["Korean", "English"]},
        {"@type": "ContactPoint", "contactType": "sales", "name": "Mobile", "telephone": "+82-10-6268-7881"}],
    "areaServed": ["KR", "US", "CA", "MX", "CZ", "SK", "HU", "PL", "IN", "ID", "VN", "CN", "JP"],
    "knowsAbout": ["factory automation", "assembly line", "conveyor system", "battery module assembly",
                   "machining and special-purpose machines", "robot and vision cells",
                   "equipment modification", "equipment installation and commissioning"],
    "makesOffer": [{"@type": "Offer", "itemOffered": {"@type": "Service", "name": name, "url": "https://suseongsystems.com/en/business/" + slug + "/"}}
                   for slug, name in [("assembly-lines", "Automated assembly lines"), ("conveying", "Conveying & material handling"),
                                      ("machining-special", "Machining & special-purpose machines"), ("robot-vision", "Robot & vision cells"),
                                      ("retrofit", "Modification & expansion"), ("overseas", "Overseas installation & commissioning")]]}
s = s.replace(ld_old, '<script type="application/ld+json">' + json.dumps(ld, ensure_ascii=False) + '</script>')

# ---------- styles only the English page needs: English wordmark, service regions ----------
rep('.note{margin-top:12px;font-size:.8125rem;color:var(--ink-muted)}\n',
    '.note{margin-top:12px;font-size:.8125rem;color:var(--ink-muted)}\n'
    '/* English page: service regions, in the place of the client list */\n'
    '.regions{list-style:none;margin:0;padding:0;border-top:2px solid var(--ink)}\n'
    '.regions li{display:grid;gap:6px;padding:22px 0;border-bottom:1px solid var(--line)}\n'
    '@media (min-width:640px){.regions li{grid-template-columns:170px minmax(0,1fr);align-items:baseline;gap:24px}}\n'
    '.regions .rg-k{font-family:var(--font-mono);font-size:.8125rem;font-weight:500;letter-spacing:.08em;color:var(--brand)}\n'
    '.regions .rg-v{font-size:clamp(1.125rem,1rem + .8vw,1.5rem);font-weight:700;letter-spacing:-.01em;line-height:1.4}\n'
    '/* English headline runs longer than the Korean one: smaller size, and it may wrap */\n'
    '.hero h1{font-size:clamp(2.25rem,1.2rem + 2.6vw,3.25rem);letter-spacing:-.02em}\n'
    '.hero h1 span{white-space:normal}\n', count=1)

# English logo: SSS mark + SUSEONG / SYSTEMS (outlined), 2026-12-09 logo
rep('</symbol>', '</symbol><symbol id="ss-logo-en" viewBox="0 0 480.39 88">'
    '<g style="fill:var(--lg-sym,#004099)"><path d="m20.97 12.19l-1.2 0.2-1.33 0.38-1.27 0.55-1.05 0.61-0.98 0.72-0.89 0.82-0.8 0.91-0.78 1.14-0.56 1.07-0.45 1.13-0.32 1.17-0.21 1.37-0.04 1.21 0.09 1.21 0.22 1.19 0.41 1.32 0.57 1.26 0.73 1.18 0.75 0.95 0.98 0.98 21.14 15.91 2.11 1.92 1.95 2.31 1.32 2.03 1.13 2.24 0.92 2.52 0.58 2.44 0.29 2.4 0.03 2.42-0.28 2.67-0.52 2.36-0.91 2.61-1.1 2.25-1.45 2.25-1.59 1.94-1.74 1.69-2.12 1.64-2.16 1.29-2.45 1.1-1.64 0.55-1.68 0.42-1.71 0.29-1.72 0.15-23.26 0.03 0-11.09 22.35 0 1.21-0.09 1.36-0.26 1.32-0.43 1.25-0.59 1.31-0.84 1.06-0.9 1.04-1.15 0.78-1.14 0.64-1.23 0.53-1.47 0.29-1.35 0.12-1.38-0.05-1.38-0.22-1.37-0.45-1.49-0.57-1.26-0.73-1.18-0.87-1.08-1.55-1.41-20.72-15.57-2.32-2.21-1.11-1.33-0.96-1.34-1.11-1.86-0.89-1.88-0.71-1.95-0.52-2.01-0.33-2.05-0.14-2.07 0.06-2.08 0.25-2.06 0.71-2.94 1.03-2.66 1.32-2.44 1.56-2.18 1.87-2.04 2.18-1.84 2.25-1.46 2.57-1.25 1.87-0.67 1.67-0.44 2.05-0.36 1.72-0.15 23.26-0.03 0 11.09-22.15 0zm77.53 54.22l-0.37 2.72-0.86 3.1-1.07 2.51-1.37 2.36-1.65 2.17-2.29 2.29-2.23 1.69-2.83 1.6-1.97 0.82-2.07 0.63-1.63 0.35-2.19 0.27-23.77 0.06 0-11.09 22.35 0 1.55-0.13 1.35-0.3 1.46-0.54 1.37-0.73 1.26-0.92 1.12-1.09 0.95-1.23 0.77-1.35 0.57-1.45 0.39-1.69 0.11-1.2-0.02-1.21-0.15-1.2-0.28-1.18-0.41-1.14-0.53-1.09-0.64-1.03-0.75-0.95-1.51-1.42-20.1-15.07-1.82-1.53-1.9-2.01-1.68-2.3-1.34-2.42-1.02-2.57-0.53-1.92-0.37-2.04-0.18-2.07 0.01-1.92 0.15-1.71 0.36-2.06 0.44-1.66 0.74-2.05 0.92-1.94 1.11-1.85 0.97-1.34 1.41-1.63 1.19-1.16 1.66-1.37 1.36-0.94 1.87-1.06 2.04-0.9 2.05-0.67 2.11-0.47 2.19-0.27 23.77-0.06 0 11.09-22.35 0-1.72 0.16-1.68 0.43-1.59 0.68-1.46 0.92-1.3 1.14-1.01 1.19-0.91 1.47-0.67 1.59-0.42 1.68-0.15 1.72 0.21 2.24 0.65 2.15 1.07 1.97 1.45 1.72 1.07 0.91 20.45 15.35 2.05 1.86 1.81 2.1 1.04 1.49 1.03 1.8 0.83 1.81 0.69 1.96 0.52 2.1 0.29 1.97 0.11 1.81zm0.06-14.94l-1.49-2.21-1.28-1.57-1.39-1.46-1.5-1.35-21.05-15.83-1.3-1.3-0.74-1.16-0.55-1.39-0.25-1.36 0.03-1.5 0.33-1.46 0.56-1.27 0.86-1.23 1.09-1.03 0.87-0.57 1.04-0.49 1-0.3 1.14-0.16 22.64-0.01zm-44.35-14.93l1.49 2.21 1.27 1.57 1.39 1.46 1.5 1.35 21.05 15.83 1.3 1.3 0.74 1.17 0.55 1.39 0.25 1.36-0.03 1.5-0.33 1.46-0.56 1.27-0.86 1.23-1.09 1.03-0.87 0.57-1.04 0.49-1 0.3-1.14 0.16-22.64 0.02zm75-24.33l-2.19 0.5-2.04 0.93-1.81 1.33-1.51 1.67-0.83 1.32-0.58 1.26-0.46 1.49-0.23 1.37-0.05 1.56 0.14 1.38 0.36 1.51 0.53 1.38-1.61 0.16-1.42 0.41-1.33 0.65-1.2 0.87-1.03 1.06-0.94 1.41-0.58 1.36-0.36 1.58-1.06-1.78-0.89-1.88-0.71-1.95-0.5-1.93-0.31-1.79-0.17-2.07 0.02-1.99 0.21-2.07 0.4-2.04 0.59-1.99 0.81-2 0.79-1.54 1.05-1.69 1.25-1.66 1.4-1.53 1.34-1.23 2.52-1.83 2.67-1.43 2.92-1.08 3.04-0.66 2.85-0.22 22.48 0 0 11.09-22.15 0zm19.91 40.4l1.48 2.63 0.81 1.91 0.56 1.73 0.44 1.94 0.25 1.8 0.1 1.99-0.08 2.08-0.27 2.06-0.47 2.02-0.56 1.73-0.81 1.91-0.94 1.75-1 1.52-1.23 1.57-1.24 1.33-1.55 1.39-2.54 1.8-2.77 1.42-2.86 1-2.8 0.58-2.76 0.21-22.48 0 0-11.09 22.69-0.01 1.38-0.15 1.18-0.27 1.14-0.4 1.09-0.52 1.72-1.16 1.47-1.46 1.18-1.71 0.84-1.9 0.47-2.02 0.08-2.07-0.3-2.05-0.72-2.04 1.4-0.13 1.23-0.31 1.36-0.58 1.07-0.68 1.25-1.13 1.01-1.36 0.72-1.53zm-120.24 13.18l-0.32 1.29-0.57 1.2-0.79 1.07-0.98 0.89-1.14 0.68-1.25 0.45-1.31 0.2-1.33-0.07-1.29-0.32-1.2-0.57-1.07-0.79-0.89-0.98-0.68-1.14-0.45-1.25-0.2-1.31 0.06-1.33 0.32-1.29 0.57-1.2 0.79-1.07 0.98-0.89 1.14-0.68 1.25-0.45 1.31-0.19 1.33 0.06 1.29 0.32 1.2 0.57 1.07 0.79 0.89 0.98 0.68 1.14 0.45 1.25 0.2 1.31zm-0.03-41.42l-0.35 1.28-0.6 1.19-0.82 1.05-1.01 0.87-1.16 0.65-1.26 0.42-1.32 0.16-1.32-0.1-1.28-0.35-1.19-0.6-1.05-0.82-0.87-1.01-0.65-1.16-0.42-1.26-0.16-1.32 0.1-1.33 0.35-1.28 0.6-1.19 0.82-1.05 1.01-0.87 1.16-0.65 1.26-0.42 1.32-0.16 1.33 0.1 1.28 0.35 1.19 0.6 1.05 0.82 0.87 1.01 0.65 1.16 0.42 1.26 0.16 1.32zm93.72 20.55l1.92-0.7 1.26-0.78 1.11-0.98 0.93-1.16 0.62-1.1 0.52-1.39 0.27-1.46 0.03-1.32 9.39 7.04-1.54 0.51-1.3 0.71-1.16 0.92-0.98 1.11-0.78 1.26-0.55 1.37-0.31 1.45-0.05 1.53zm23.5 7.25l-0.24 1.06-0.44 0.99-0.63 0.89-0.79 0.75-0.92 0.58-1.01 0.39-1.07 0.19-1.09-0.03-1.06-0.24-0.99-0.44-0.89-0.63-0.75-0.79-0.58-0.92-0.39-1.01-0.19-1.07 0.03-1.09 0.24-1.06 0.44-0.99 0.63-0.89 0.79-0.75 0.92-0.58 1.01-0.39 1.07-0.19 1.09 0.03 1.06 0.24 0.99 0.44 0.89 0.62 0.75 0.79 0.58 0.92 0.39 1.02 0.19 1.07zm-20-14.7l-0.29 1.05-0.49 0.97-0.67 0.86-0.82 0.71-0.95 0.54-1.03 0.34-1.08 0.13-1.08-0.08-1.05-0.29-0.97-0.49-0.86-0.67-0.79-0.94-0.51-0.96-0.32-1.04-0.11-1.08 0.11-1.08 0.32-1.04 0.51-0.96 0.69-0.84 0.84-0.69 0.96-0.51 1.04-0.32 1.08-0.11 1.08 0.11 1.04 0.32 0.96 0.51 0.84 0.69 0.61 0.73 0.54 0.95 0.34 1.03 0.13 1.08zm-101.15-14.59l-0.34-1.03-0.71-0.82-0.97-0.49-1.08-0.08-1.03 0.34-0.82 0.71-0.49 0.97-0.08 1.08 0.34 1.03 0.71 0.82 0.97 0.49 1.08 0.08 1.03-0.34 0.82-0.71 0.49-0.97zm118.4 28.27l-0.34-1.03-0.71-0.82-0.97-0.49-1.08-0.08-0.97 0.31-0.45 0.3-0.43 0.44-0.49 0.97-0.08 1.08 0.31 0.97 0.74 0.88 0.97 0.49 1.08 0.08 1.03-0.34 0.82-0.71 0.49-0.97zm-19.98-15.1l-0.39-1.01-0.75-0.78-0.99-0.44-1.08-0.03-1.01 0.39-0.78 0.75-0.44 0.99-0.03 1.08 0.39 1.01 0.75 0.78 0.99 0.44 1.08 0.03 1.01-0.39 0.78-0.75 0.44-0.99zm-98.41 28.48l-0.31-1.03-0.69-0.84-0.89-0.49-1.07-0.13-1.1 0.32-0.84 0.69-0.49 0.89-0.13 1.07 0.32 1.1 0.69 0.84 0.89 0.49 1.07 0.13 1.1-0.32 0.84-0.69 0.53-1.02z"/></g>'
    '<g style="fill:var(--lg-word,#1A1D23)"><path d="m366.06 33.5q-6.49 0-11.27-2q-4.77-2-7.36-5.74q-2.59-3.74-2.59-9.01q0-5.27 2.59-9.01q2.59-3.74 7.36-5.74q4.78-2 11.27-2q6.59 0 11.34 2q4.75 2 7.34 5.74q2.59 3.74 2.59 9.01q0 5.27-2.59 9.01q-2.59 3.74-7.34 5.74q-4.75 2-11.34 2zm13.97 53.94l0-32.37l14.96 0l5.55 14.07q0.38 0.85 0.82 2.16q0.45 1.32 0.89 2.7q0.45 1.39 0.82 2.47l0.33 0q0.28-0.99 0.73-2.3q0.45-1.32 0.94-2.66q0.49-1.34 0.87-2.38l5.55-14.07l14.54 0l0 32.37l-9.55 0l0-16.7q0-0.99 0.02-2.21q0.02-1.22 0.07-2.4q0.05-1.18 0.05-2.02l-0.38 0q-0.28 0.89-0.71 2.12q-0.42 1.22-0.82 2.42q-0.4 1.2-0.78 2.09l-6.77 16.7l-8.75 0l-6.82-16.7q-0.47-1.22-0.92-2.49q-0.45-1.27-0.8-2.38q-0.35-1.1-0.59-1.76l-0.38 0q0.05 0.66 0.07 1.74q0.02 1.08 0.05 2.35q0.02 1.27 0.02 2.54l0 16.7zm78.62-53.94q-9.83 0-14.75-4.14q-4.92-4.14-4.92-12.61q0-5.5 2.56-9.25q2.56-3.74 7.41-5.62q4.85-1.88 11.62-1.88q4.19 0 7.79 0.78q3.6 0.78 6.31 2.28q2.7 1.51 4.19 3.79q1.48 2.28 1.48 5.34l-9.32 0q0-1.32-0.82-2.28q-0.82-0.96-2.24-1.58q-1.41-0.61-3.2-0.92q-1.79-0.31-3.76-0.31q-2.82 0-5.08 0.57q-2.26 0.56-3.86 1.72q-1.6 1.15-2.42 2.85q-0.82 1.69-0.82 3.95l0 1.13q0 3.2 1.32 5.2q1.32 2 3.86 2.94q2.54 0.94 6.21 0.94q3.34 0 5.76-0.59q2.42-0.59 3.72-1.76q1.29-1.18 1.29-2.73l0-0.28l-11.29 0l0-6.16l20.7 0l0 18.07l-5.6 0l-0.89-3.86q-1.83 1.51-4.16 2.49q-2.33 0.99-5.11 1.46q-2.78 0.47-5.98 0.47zm-64.74-0.56l0-32.37l8.56 0l16.75 15.1q0.42 0.38 1.11 1.04q0.68 0.66 1.41 1.36q0.73 0.71 1.25 1.32l0.42 0q0-0.85-0.02-2.12q-0.02-1.27-0.02-2.26l0-14.45l9.03 0l0 32.37l-8.42 0l-16.37-14.77q-1.13-0.99-2.35-2.21q-1.22-1.22-1.98-1.93l-0.38 0q0 0.61 0.02 1.98q0.02 1.36 0.02 2.92l0 14.02zm-54.49 54.5l0-32.37 33.69 0 0 7.1-24.09 0 0 5.46 21.08 0 0 6.87-21.08 0 0 5.83 24.47 0 0 7.11zm-33.78-54.5l0-32.37 33.69 0 0 7.11-24.09 0 0 5.46 21.08 0 0 6.87-21.08 0 0 5.83 24.47 0 0 7.11zm-109.86 55.06q-3.95 0-7.39-0.47q-3.44-0.47-6.02-1.65q-2.59-1.18-4.05-3.29q-1.46-2.12-1.46-5.36l0-0.23q0-0.14 0.05-0.28l9.41 0q-0.05 0.19-0.07 0.38q-0.02 0.19-0.02 0.42q0 1.46 1.1 2.28q1.11 0.82 3.08 1.15q1.98 0.33 4.66 0.33q1.08 0 2.23-0.07q1.15-0.07 2.24-0.23q1.08-0.16 1.95-0.49q0.87-0.33 1.36-0.82q0.49-0.49 0.49-1.25q0-0.99-1.06-1.58q-1.06-0.59-2.92-0.94q-1.86-0.35-4.14-0.64q-2.28-0.28-4.73-0.68q-2.45-0.4-4.75-1.08q-2.31-0.68-4.14-1.81q-1.83-1.13-2.92-2.92q-1.08-1.79-1.08-4.33q0-2.59 1.29-4.45q1.29-1.86 3.65-3.08q2.35-1.22 5.55-1.81q3.2-0.59 6.96-0.59q3.86 0 6.99 0.61q3.13 0.61 5.36 1.81q2.23 1.2 3.44 3.01q1.2 1.81 1.2 4.26l0 0.66l-9.27 0l0-0.38q0-0.99-0.85-1.76q-0.85-0.78-2.47-1.22q-1.62-0.45-3.93-0.45q-2.78 0-4.56 0.35q-1.79 0.35-2.63 0.94q-0.85 0.59-0.85 1.34q0 0.94 1.08 1.48q1.08 0.54 2.92 0.87q1.84 0.33 4.12 0.61q2.28 0.28 4.75 0.66q2.47 0.38 4.75 1.03q2.28 0.66 4.12 1.77q1.84 1.11 2.92 2.82q1.08 1.72 1.08 4.21q0 3.91-2.26 6.31q-2.26 2.4-6.19 3.48q-3.93 1.08-9.01 1.08zm255.53 0q-3.95 0-7.39-0.47q-3.44-0.47-6.02-1.65q-2.59-1.18-4.05-3.29q-1.46-2.12-1.46-5.36l0-0.23q0-0.14 0.05-0.28l9.41 0q-0.05 0.19-0.07 0.38q-0.02 0.19-0.02 0.42q0 1.46 1.11 2.28q1.11 0.82 3.08 1.15q1.98 0.33 4.66 0.33q1.08 0 2.23-0.07q1.15-0.07 2.23-0.23q1.08-0.16 1.95-0.49q0.87-0.33 1.37-0.82q0.49-0.49 0.49-1.25q0-0.99-1.06-1.58q-1.06-0.59-2.92-0.94q-1.86-0.35-4.14-0.64q-2.28-0.28-4.73-0.68q-2.45-0.4-4.75-1.08q-2.31-0.68-4.14-1.81q-1.84-1.13-2.92-2.92q-1.08-1.79-1.08-4.33q0-2.59 1.29-4.45q1.29-1.86 3.65-3.08q2.35-1.22 5.55-1.81q3.2-0.59 6.96-0.59q3.86 0 6.99 0.61q3.13 0.61 5.36 1.81q2.24 1.2 3.44 3.01q1.2 1.81 1.2 4.26l0 0.66l-9.27 0l0-0.38q0-0.99-0.85-1.76q-0.85-0.78-2.47-1.22q-1.62-0.45-3.93-0.45q-2.78 0-4.56 0.35q-1.79 0.35-2.64 0.94q-0.85 0.59-0.85 1.34q0 0.94 1.08 1.48q1.08 0.54 2.92 0.87q1.83 0.33 4.12 0.61q2.28 0.28 4.75 0.66q2.47 0.38 4.75 1.03q2.28 0.66 4.12 1.77q1.83 1.11 2.92 2.82q1.08 1.72 1.08 4.21q0 3.91-2.26 6.31q-2.26 2.4-6.19 3.48q-3.93 1.08-9.01 1.08zm-169.19-54.5q-3.95 0-7.39-0.47q-3.44-0.47-6.02-1.65q-2.59-1.18-4.05-3.29q-1.46-2.12-1.46-5.36l0-0.24q0-0.14 0.05-0.28l9.41 0q-0.05 0.19-0.07 0.38q-0.02 0.19-0.02 0.42q0 1.46 1.11 2.28q1.11 0.82 3.08 1.15q1.98 0.33 4.66 0.33q1.08 0 2.24-0.07q1.15-0.07 2.23-0.23q1.08-0.16 1.95-0.49q0.87-0.33 1.36-0.82q0.49-0.49 0.49-1.25q0-0.99-1.06-1.58q-1.06-0.59-2.92-0.94q-1.86-0.35-4.14-0.64q-2.28-0.28-4.73-0.68q-2.45-0.4-4.75-1.08q-2.31-0.68-4.14-1.81q-1.84-1.13-2.92-2.92q-1.08-1.79-1.08-4.33q0-2.59 1.29-4.45q1.29-1.86 3.65-3.08q2.35-1.22 5.55-1.81q3.2-0.59 6.96-0.59q3.86 0 6.99 0.61q3.13 0.61 5.36 1.81q2.24 1.2 3.43 3.01q1.2 1.81 1.2 4.26l0 0.66l-9.27 0l0-0.38q0-0.99-0.85-1.76q-0.85-0.78-2.47-1.22q-1.62-0.45-3.93-0.45q-2.78 0-4.56 0.35q-1.79 0.35-2.63 0.94q-0.85 0.59-0.85 1.34q0 0.94 1.08 1.48q1.08 0.54 2.92 0.87q1.84 0.33 4.12 0.61q2.28 0.28 4.75 0.66q2.47 0.38 4.75 1.04q2.28 0.66 4.12 1.77q1.84 1.11 2.92 2.82q1.08 1.72 1.08 4.21q0 3.91-2.26 6.3q-2.26 2.4-6.19 3.48q-3.93 1.08-9.01 1.08zm-6.12 54.5q-3.95 0-7.39-0.47q-3.44-0.47-6.02-1.65q-2.59-1.18-4.05-3.29q-1.46-2.12-1.46-5.36l0-0.23q0-0.14 0.05-0.28l9.41 0q-0.05 0.19-0.07 0.38q-0.02 0.19-0.02 0.42q0 1.46 1.1 2.28q1.11 0.82 3.08 1.15q1.98 0.33 4.66 0.33q1.08 0 2.24-0.07q1.15-0.07 2.24-0.23q1.08-0.16 1.95-0.49q0.87-0.33 1.36-0.82q0.49-0.49 0.49-1.25q0-0.99-1.06-1.58q-1.06-0.59-2.92-0.94q-1.86-0.35-4.14-0.64q-2.28-0.28-4.73-0.68q-2.45-0.4-4.75-1.08q-2.31-0.68-4.14-1.81q-1.84-1.13-2.92-2.92q-1.08-1.79-1.08-4.33q0-2.59 1.29-4.45q1.29-1.86 3.65-3.08q2.35-1.22 5.55-1.81q3.2-0.59 6.96-0.59q3.86 0 6.99 0.61q3.13 0.61 5.36 1.81q2.24 1.2 3.44 3.01q1.2 1.81 1.2 4.26l0 0.66l-9.27 0l0-0.38q0-0.99-0.85-1.76q-0.85-0.78-2.47-1.22q-1.62-0.45-3.93-0.45q-2.78 0-4.56 0.35q-1.79 0.35-2.64 0.94q-0.85 0.59-0.85 1.34q0 0.94 1.08 1.48q1.08 0.54 2.92 0.87q1.83 0.33 4.12 0.61q2.28 0.28 4.75 0.66q2.47 0.38 4.75 1.03q2.28 0.66 4.12 1.77q1.83 1.11 2.92 2.82q1.08 1.72 1.08 4.21q0 3.91-2.26 6.31q-2.26 2.4-6.19 3.48q-3.93 1.08-9.01 1.08zm-80.22-54.5q-3.95 0-7.39-0.47q-3.44-0.47-6.02-1.65q-2.59-1.18-4.05-3.29q-1.46-2.12-1.46-5.36l0-0.24q0-0.14 0.05-0.28l9.41 0q-0.05 0.19-0.07 0.38q-0.02 0.19-0.02 0.42q0 1.46 1.1 2.28q1.11 0.82 3.08 1.15q1.98 0.33 4.66 0.33q1.08 0 2.23-0.07q1.15-0.07 2.24-0.23q1.08-0.16 1.95-0.49q0.87-0.33 1.36-0.82q0.49-0.49 0.49-1.25q0-0.99-1.06-1.58q-1.06-0.59-2.92-0.94q-1.86-0.35-4.14-0.64q-2.28-0.28-4.73-0.68q-2.45-0.4-4.75-1.08q-2.31-0.68-4.14-1.81q-1.83-1.13-2.92-2.92q-1.08-1.79-1.08-4.33q0-2.59 1.29-4.45q1.29-1.86 3.65-3.08q2.35-1.22 5.55-1.81q3.2-0.59 6.96-0.59q3.86 0 6.99 0.61q3.13 0.61 5.36 1.81q2.23 1.2 3.44 3.01q1.2 1.81 1.2 4.26l0 0.66l-9.27 0l0-0.38q0-0.99-0.85-1.76q-0.85-0.78-2.47-1.22q-1.62-0.45-3.93-0.45q-2.78 0-4.56 0.35q-1.79 0.35-2.63 0.94q-0.85 0.59-0.85 1.34q0 0.94 1.08 1.48q1.08 0.54 2.92 0.87q1.84 0.33 4.12 0.61q2.28 0.28 4.75 0.66q2.47 0.38 4.75 1.04q2.28 0.66 4.12 1.77q1.84 1.11 2.92 2.82q1.08 1.72 1.08 4.21q0 3.91-2.26 6.3q-2.26 2.4-6.19 3.48q-3.93 1.08-9.01 1.08zm42.3 0q-6.4 0-10.59-1.86q-4.19-1.86-6.26-5.41q-2.07-3.55-2.07-8.54l0-17.13l9.55 0l0 16.7q0 4.33 2.45 6.73q2.45 2.4 6.92 2.4q4.47 0 6.92-2.4q2.45-2.4 2.45-6.73l0-16.7l9.6 0l0 17.13q0 4.99-2.07 8.54q-2.07 3.55-6.28 5.41q-4.21 1.86-10.61 1.86zm72.6 53.94l0-24.65-14.02 0 0-7.72 37.64 0 0 7.72-14.02 0 0 24.65zm-80.46 0l0-12.89-16-19.48 11.34 0 9.46 12.14 0.42 0 9.55-12.14 10.82 0-16 19.48 0 12.89zm135.84-61.04q2.54 0 4.63-0.61q2.09-0.61 3.6-1.79q1.5-1.18 2.33-2.89q0.82-1.72 0.82-3.84l0-1.13q0-2.07-0.82-3.76q-0.82-1.69-2.33-2.87q-1.51-1.18-3.6-1.79q-2.09-0.61-4.63-0.61q-2.54 0-4.61 0.61q-2.07 0.61-3.6 1.79q-1.53 1.18-2.33 2.87q-0.8 1.69-0.8 3.76l0 1.13q0 2.12 0.8 3.84q0.8 1.72 2.33 2.89q1.53 1.18 3.6 1.79q2.07 0.61 4.61 0.61z"/></g></symbol>', count=1)
rep('<use href="#ss-logo"/>', '<use href="#ss-logo-en"/>')
rep('viewBox="0 0 470.5 85.93" aria-hidden', 'viewBox="0 0 480.39 88" aria-hidden', count=2)
rep('viewBox="0 0 470.5 85.93" role="img"', 'viewBox="0 0 480.39 88" role="img"', count=1)

# ---------- navigation ----------
rep('aria-label="수성시스템스 처음으로"', 'aria-label="Suseong Systems, back to top"')
rep('aria-label="주요 메뉴"', 'aria-label="Main menu"')
rep('aria-label="모바일 메뉴"', 'aria-label="Mobile menu"')
rep('aria-label="하단 메뉴"', 'aria-label="Footer menu"')
rep('>회사소개</a>', '>About</a>')
rep('>사업분야</a>', '>Services</a>')
rep('>일하는 방식</a>', '>Process</a>')
rep('>수행 실적</a>', '>Projects</a>')
rep('>현장 사진</a>', '>Shop floor</a>')
rep('>설계 영상</a>', '>Films</a>')
rep('>오시는 길</a>', '>Location</a>')
rep('<a class="nav-cta" href="/rfq/">견적 의뢰</a>\n      <a class="lang" href="/en/" hreflang="en" lang="en" aria-label="English page">EN</a>\n      <a class="lang" href="/work/" rel="nofollow" aria-label="직원 로그인">로그인</a>',
    '<a class="nav-cta" href="/en/rfq/">Request a quote</a>\n      <a class="lang" href="/" hreflang="ko" lang="ko" aria-label="한국어 페이지">KO</a>')
rep('<a href="/rfq/">견적 의뢰</a><a class="pp" href="/privacy/">개인정보처리방침</a><a href="/work/" rel="nofollow">직원 로그인</a>',
    '<a href="/en/rfq/">Request a quote</a><a class="pp" href="/en/privacy/">Privacy policy</a><a href="/work/" rel="nofollow">Staff login</a>')
rep('      <a class="lang-m" href="/en/" hreflang="en" lang="en">English</a>\n      <a href="/rfq/">견적 의뢰</a>\n      <a class="lang-m" href="/work/" rel="nofollow">직원 로그인</a>',
    '      <a class="lang-m" href="/" hreflang="ko" lang="ko">한국어</a>\n      <a href="/en/rfq/">Request a quote</a>\n      <a class="lang-m" href="/work/" rel="nofollow">Staff login</a>')
rep('<span class="menu-label">메뉴</span>', '<span class="menu-label">Menu</span>')

# ---------- hero ----------
rep('<span class="l1">도면 첫 장부터</span> <span class="l2">시운전까지.</span>',
    '<span class="l1">From drawing</span> <span class="l2">to commissioning.</span>')
rep('수성시스템스는 자동차·이차전지·소재 공장의 조립, 반송, 가공 설비를 설계하고 대구 공장에서 제작해 고객 현장에 설치합니다. 가동 중인 라인의 개조와 증설도 맡습니다.',
    'Suseong Systems designs assembly, conveying and machining equipment for automotive, battery and materials plants, builds it in our factory in Daegu, Korea, and installs it at your site. We also modify and expand lines that are already running.')
rep('<a class="btn btn-primary" href="/rfq/">견적 의뢰<svg', '<a class="btn btn-primary" href="/en/rfq/">Request a quote<svg')
rep('>사업분야 보기</a>', '>See our services</a>')
rep('<dd>3D 기계설계 · 제작도면 · BOM</dd>', '<dd>3D design · Drawings · BOM</dd>')
rep('<dd>대구 공장 제작 · 조립 · 검수</dd>', '<dd>Built and tested in Daegu</dd>')
rep('<dd>국내 · 해외 현장 시운전</dd>', '<dd>Commissioning in Korea and abroad</dd>')
rep('aria-label="6공정 팔레트 순환 조립라인 3D 예시 모델. 설계, 제작, 설치, 가동 순서로 조립된 뒤 팔레트가 공정을 돌며 가동됩니다."',
    'aria-label="3D example model of a six-station pallet-loop assembly line. It is put together in the order design, build, install, run, then pallets circulate through the stations."')
rep('<span class="tag">예시 모델</span>', '<span class="tag">Example model</span>')
rep('>드래그해서 돌려보기</span>', '>Drag to rotate</span>')
rep('<li><span><b>설계</b><small>DESIGN</small></span></li>', '<li><span><b>Design</b><small>01</small></span></li>')
rep('<li><span><b>제작</b><small>BUILD</small></span></li>', '<li><span><b>Build</b><small>02</small></span></li>')
rep('<li><span><b>설치</b><small>INSTALL</small></span></li>', '<li><span><b>Install</b><small>03</small></span></li>')
rep('<li><span><b>가동</b><small>RUN</small></span></li>', '<li><span><b>Run</b><small>04</small></span></li>')
rep('<span class="state" id="state">설계 중</span>', '<span class="state" id="state">Designing</span>')
rep('<span>생산 <b id="count">0000</b></span>', '<span>Output <b id="count">0000</b></span>')
rep('>다시 보기</button>', '>Replay</button>')
rep('예시 모델 · 6공정 팔레트 순환 조립라인 · 패스라인 900mm · 팔레트 10대',
    'Example model · Six-station pallet-loop assembly line · Pass line 900 mm · 10 pallets')

# ---------- about ----------
rep('설계·제작·설치를<br><em>한 창구에서 끝까지</em> 책임집니다.', 'Design, build, install:<br><em>one point of contact,</em> start to finish.')
rep('<p>주식회사 수성시스템스는 대구에 본사와 제작 공장을 둔 기계설계·공장자동화 설비 전문 기업입니다.</p>',
    '<p>Suseong Systems Co., Ltd. is a mechanical design and factory automation company with its head office and fabrication shop in Daegu, Korea.</p>')
rep('<p>고객의 제품 도면과 생산 계획에서 출발해 공정을 나누고, 설비를 설계·제작해 현장 시운전까지 마칩니다. 납품한 설비의 개조와 증설도 이어서 맡습니다.</p>',
    '<p>We start from your product drawings and production plan, split the work into stations, design and build the equipment, and finish with commissioning on site. After delivery we stay on for modifications and expansions.</p>')
rep('<h3>설계부터 설치까지 한 창구</h3><p>견적부터 설계, 제작, 설치까지 한 창구로 진행합니다. 사양이 바뀌면 도면과 설비에 바로 반영됩니다.</p>',
    '<h3>One point of contact, design to installation</h3><p>Quotation, design, fabrication and installation run through one point of contact. When a specification changes, it goes straight into the drawings and the machine.</p>')
rep('<h3>대구 제작 공장</h3><p>본사와 같은 곳에 있는 공장에서 가공품 제작과 조립, 출하 전 검수(FAT)를 직접 진행합니다.</p>',
    '<h3>Our own factory in Daegu</h3><p>In the factory at our head office we make and assemble parts and run the factory acceptance test (FAT) ourselves before shipping.</p>')
rep('<h3>국내·해외 현장 대응</h3><p>국내 고객사 현장은 물론 인도 등 해외 공장의 설치와 현장 트러블슈팅을 경험했습니다.</p>',
    '<h3>Field service in Korea and abroad</h3><p>Besides customer sites in Korea, we have installed equipment and solved problems on site at overseas plants, including in India.</p>')

# ---------- services ----------
rep('<h2 id="business-h">사업분야</h2>', '<h2 id="business-h">What we build</h2>')
rep('단일 전용기부터 여러 공정을 잇는 라인까지, 제품과 생산량에 맞춰 설계합니다.',
    'From single special-purpose machines to multi-station lines, designed around your product and volume.')
rep('<h3>조립 자동화 라인</h3>', '<h3>Automated assembly lines</h3>')
rep('너트런너 자동체결, 실란트 도포, 기밀검사, 비전 검사를 공정 순서대로 묶은 인라인 조립 설비입니다. 목표 C/T에 맞춰 공정을 나누고, 자동화 수준별 비교안을 함께 제시합니다.',
    'Inline assembly equipment that links automatic nutrunner fastening, sealant dispensing, leak testing and vision inspection in process order. We split stations to meet the target cycle time and show options by level of automation.')
rep('<li>배터리 모듈·팩</li><li>전동화 부품</li><li>내·외장 부품</li>', '<li>Battery modules &amp; packs</li><li>Electrified components</li><li>Interior &amp; exterior parts</li>')
rep('<h3>반송·물류 설비</h3>', '<h3>Conveying &amp; material handling</h3>')
rep('체인·롤러·파워롤러 컨베이어와 리프터, 턴테이블, 스태커 크레인 자동창고로 공정 사이의 이동을 설계합니다. 모터 용량과 체인 규격은 부하 계산으로 정합니다.',
    'Chain, roller and powered-roller conveyors, lifters, turntables and stacker-crane AS/RS that move parts between processes. Motor sizes and chain specifications come from load calculations.')
rep('<li>시트 컨베이어</li><li>미니로드 AS/RS</li><li>공정 간 연결 컨베이어</li>', '<li>Seat conveyors</li><li>Mini-load AS/RS</li><li>Inter-process conveyors</li>')
rep('<h3>가공·전용 설비</h3>', '<h3>Machining &amp; special-purpose machines</h3>')
rep('가공기와 칩 배출, 집진, 이송 장치를 하나로 묶은 가공 라인과, 중량물을 회전·승강시키는 포지셔너 같은 전용기를 만듭니다.',
    'Machining lines that combine machine tools with chip removal, dust collection and transfer, and special-purpose machines such as positioners that rotate and lift heavy parts.')
rep('<li>가공·이송 라인</li><li>중량물 포지셔너</li><li>리프팅 장치</li>', '<li>Machining &amp; transfer lines</li><li>Heavy-duty positioners</li><li>Lifting devices</li>')
rep('<h3>로봇·비전 셀</h3>', '<h3>Robot &amp; vision cells</h3>')
rep('로봇과 비전을 조합해 취출, 적재, 체결, 부착 작업을 자동화합니다. 볼트 해체처럼 대상 형상이 일정하지 않은 작업도 컨셉 단계부터 함께 검토합니다.',
    'Robots and vision automate picking, loading, fastening and attaching. Tasks with irregular parts, such as bolt removal, are worked out with you from the concept stage.')
rep('<li>로봇 취출·적재</li><li>너트런너 엔드이펙터</li><li>비전 위치 보정</li>', '<li>Robot picking &amp; loading</li><li>Nutrunner end effectors</li><li>Vision position correction</li>')
rep('<h3>설비 개조·증설</h3>', '<h3>Modification &amp; expansion</h3>')
rep('가동 중인 라인에 공정을 추가하거나 설비를 옮기고 바꿉니다. 라인 정지 시간을 줄이도록 작업 순서와 일정을 먼저 협의합니다.',
    'We add processes to running lines and relocate or replace equipment. Work sequence and schedule are agreed first to keep line downtime short.')
rep('<li>컨베이어 개조</li><li>공정 추가</li><li>배기·환기 설비</li>', '<li>Conveyor modification</li><li>Added processes</li><li>Exhaust &amp; ventilation</li>')
rep('<h3>해외 설치·시운전</h3>', '<h3>Overseas installation &amp; commissioning</h3>')
rep('해외 공장 설치와 현장 트러블슈팅 경험이 있습니다. 국내에서 제작해 보낼 범위와 현지에서 제작할 범위를 나눠 견적합니다.',
    'We have installed equipment and handled field troubleshooting at overseas plants. We quote what is built in Korea and shipped separately from what is fabricated locally.')
rep('<li>인도 현장</li><li>국내·현지 제작 분리 견적</li>', '<li>Field work in India</li><li>Split quotes: Korea / local fabrication</li>')
# links from the service cards to the service pages (tools/make_pages.py builds them)
rep('href="/business/', 'href="/en/business/', count=6)
rep('>자세히 보기 →</a>', '>Details →</a>', count=6)
for ko, en in [('조립 자동화 라인', 'Automated assembly lines'), ('반송·물류 설비', 'Conveying &amp; material handling'),
               ('가공·전용 설비', 'Machining &amp; special-purpose machines'), ('로봇·비전 셀', 'Robot &amp; vision cells'),
               ('설비 개조·증설', 'Modification &amp; expansion'), ('해외 설치·시운전', 'Overseas installation &amp; commissioning')]:
    rep(f'aria-label="{ko} 자세히 보기"', f'aria-label="{en}: details"')

# ---------- process ----------
rep('<h2 id="process-h">일하는 방식</h2>', '<h2 id="process-h">How we work</h2>')
rep('공정에 번호를 매기듯 일을 단계로 나누고, 단계마다 결과물을 남깁니다.',
    'We number the work in steps, like stations on a line, and leave a deliverable at each step.')
rep('<h3>사양 검토</h3><p>사양서와 제품 도면을 받아 공정을 나누고 C/T를 산출합니다.</p><p class="st-out"><span>OUTPUT</span>컨셉 레이아웃 · C/T 산출표 · 견적서</p>',
    '<h3>Specification review</h3><p>We take your specification and product drawings, split the process into stations and calculate the cycle time.</p><p class="st-out"><span>OUTPUT</span>Concept layout · Cycle-time sheet · Quotation</p>')
rep('<h3>기계 설계</h3><p>3D 모델로 간섭과 동작 범위를 확인한 뒤 제작도면을 출도합니다.</p><p class="st-out"><span>OUTPUT</span>3D 모델 · 제작도면 · BOM</p>',
    '<h3>Mechanical design</h3><p>We check interference and motion ranges on the 3D model, then release the manufacturing drawings.</p><p class="st-out"><span>OUTPUT</span>3D model · Manufacturing drawings · BOM</p>')
rep('<h3>제작·조립</h3><p>대구 공장에서 가공품을 제작·조립하고, 출하 전에 동작과 사양을 검수합니다.</p><p class="st-out"><span>OUTPUT</span>조립 설비 · 출하 전 검수(FAT)</p>',
    '<h3>Fabrication &amp; assembly</h3><p>We make and assemble the parts in our Daegu factory and verify motion and specifications before shipping.</p><p class="st-out"><span>OUTPUT</span>Assembled equipment · Factory acceptance test (FAT)</p>')
rep('<h3>설치·시운전</h3><p>현장에 반입·설치한 뒤 Try-out을 거쳐 양산 라인으로 넘깁니다.</p><p class="st-out"><span>OUTPUT</span>현장 검수(SAT) · 양산 이관</p>',
    '<h3>Installation &amp; commissioning</h3><p>We bring the equipment in, install it and run try-outs before handing it over to production.</p><p class="st-out"><span>OUTPUT</span>Site acceptance test (SAT) · Handover to production</p>')
rep('<h3>사후관리</h3><p>가동 후 문제 대응과 개선, 개조·증설까지 이어서 맡습니다.</p><p class="st-out"><span>OUTPUT</span>A/S · 개선 · 증설</p>',
    '<h3>After-sales support</h3><p>After start-up we handle issues and improvements, and carry on with modifications and expansions.</p><p class="st-out"><span>OUTPUT</span>Service · Improvements · Expansion</p>')

# ---------- projects ----------
rep('<h2 id="refs-h">수행 실적</h2>', '<h2 id="refs-h">Projects</h2>')
rep('2026년에 수주해 수행했거나 진행 중인 프로젝트입니다. 맡은 범위는 설계, 제작, 설치·시운전으로 나누어 적었습니다.',
    'Projects we won in 2026, completed or in progress. Our scope is shown as design, fabrication, or installation &amp; commissioning.')
rep('aria-label="선택한 프로젝트의 3D 예시 모델"', 'aria-label="3D example model of the selected project"')
rep('aria-label="이전 프로젝트 보기"', 'aria-label="Previous project"')
rep('aria-label="다음 프로젝트 보기"', 'aria-label="Next project"')
rep('이해를 돕기 위한 3D 예시 모델입니다. 실제 설비의 형상과 사양은 싣지 않습니다. 드래그하면 돌려 볼 수 있습니다.',
    'The 3D models are examples for illustration; they do not show the actual equipment or its specifications. Drag to rotate.')
rep('<p class="rv-sub" id="rv-sub">설계 · 국내 · 진행 중</p>', '<p class="rv-sub" id="rv-sub">Design · Korea · In progress</p>')
for ko, en in [
    ('유럽 공장 EV 배터리 시스템(BSA) 조립라인 설계', 'EV battery system (BSA) assembly line for a plant in Europe: design'),
    ('EV 배터리 시스템(BSA) 조립라인 설계', 'EV battery system (BSA) assembly line: design'),
    ('미국 공장 자동차 부품 조립라인 개조 설계', 'Automotive parts assembly line modification for a US plant: design'),
    ('하이브리드 전력제어장치(HPCU) 조립라인 신설', 'Hybrid power control unit (HPCU) assembly line: new build'),
    ('컨베이어 테이크업·구동부 개조', 'Conveyor take-up and drive modification'),
    ('MGV(수동 반송 대차)', 'MGV (manual transfer cart)'),
    ('자동 스폿 용접기', 'Automatic spot welding machine'),
    ('너트런너 체결 설비 개조', 'Nutrunner fastening station modification'),
    ('국내 공장에 들어가는 배터리 시스템 조립라인의 기계 설계입니다. 3D 모델링과 레이아웃을 작업하고 있습니다.',
     'Mechanical design of a battery system assembly line for a plant in Korea. 3D modelling and layout are under way.'),
    ('체코 공장에 들어가는 배터리 시스템 조립라인의 기계 설계입니다. 3D·2D 도면과 공압·서보·구매품 자료를 작성했습니다.',
     'Mechanical design of a battery system assembly line for a plant in the Czech Republic. We produced 3D and 2D drawings and the pneumatic, servo and purchased-parts documents.'),
    ('조립라인 2개 공정을 개조하는 기구 설계입니다. 승인도와 제작도를 작성합니다.',
     'Mechanical design to modify two stations of an assembly line, with approval and manufacturing drawings.'),
    ('조립라인 기계부의 가공품을 제작하고 조립했습니다.', 'We made and assembled the machined parts for the mechanical section of the line.'),
    ('테이크업 축을 교체하고 드라이브 조절 볼트를 설치했습니다. 제작도 작성부터 현장 설치와 시운전까지 맡았습니다.',
     'We replaced the take-up shaft and fitted drive adjustment bolts, from the manufacturing drawings to installation and commissioning on site.'),
    ('물류 반송에 쓰는 수동 대차입니다.', 'A manual cart for moving material between processes.'),
    ('부품 스폿 용접을 자동화한 전용 설비입니다.', 'A special-purpose machine that automates spot welding of parts.'),
    ('체결 설비를 개조하기 위한 3D 설계와 도면 작업을 수행했습니다.', '3D design and drawings to modify a fastening station.'),
]:
    rep(ko, en)
rep('<dt>수행 범위</dt>', '<dt>Scope</dt>')
rep('<dt>분류</dt>', '<dt>Category</dt>')
rep('<dt>현장</dt>', '<dt>Site</dt>')
rep('<dt>상태</dt>', '<dt>Status</dt>')
rep('<span>설치·시운전</span>', '<span>Installation &amp; commissioning</span>')
rep('<span>설계</span>', '<span>Design</span>')
rep('<span>제작</span>', '<span>Fabrication</span>')
rep('>진행 중</span>', '>In progress</span>')
rep('>완료</span>', '>Completed</span>')
rep('<dd>국내</dd>', '<dd>Korea</dd>')
rep('<dd>체코</dd>', '<dd>Czech Republic</dd>')
rep('<dd>미국</dd>', '<dd>United States</dd>')
rep('고객사명과 세부 사양은 싣지 않습니다 · 2026년 11월 기준', 'Customer names and detailed specifications are not shown · As of November 2026')

# category names (references, video list, viewer chip)
for ko, en in [('조립 자동화 라인', 'Automated assembly line'), ('반송·물류 설비', 'Conveying &amp; material handling'),
               ('가공·전용 설비', 'Machining &amp; special-purpose'), ('설비 개조·증설', 'Modification &amp; expansion')]:
    rep(ko, en)

# ---------- shop floor ----------
rep('<h2 id="shop-h">제작·셋업 현장</h2>', '<h2 id="shop-h">On the shop floor</h2>')
rep('3D 예시가 아니라 실제 설비 사진입니다. 수성시스템스가 참여한 조립라인을 셋업하는 현장입니다.',
    'Real equipment, not 3D examples: the set-up of an assembly line Suseong Systems worked on.')
for ko, en in [
    ('조립라인 전경 · 공정 셀마다 안전 펜스와 조작반', 'Line overview · every station cell with safety fencing and an operator panel'),
    ('체결 공정 · 너트런너 컨트롤러와 작업 모니터, 조작반', 'Fastening station · nutrunner controllers, work monitor and operator panel'),
    ('셋업 작업 · 팔레트 순환 컨베이어와 로봇 셀', 'Set-up work · pallet-loop conveyor and robot cell'),
    ('이송 공정 · 직교 로봇과 안전 라이트 커튼', 'Transfer station · Cartesian robot and safety light curtains'),
    ('팔레트 컨베이어 · 지그 플레이트와 체결 컨트롤러', 'Pallet conveyor · fixture plate and fastening controllers'),
    ('라인 측면 · 직교 로봇 유닛과 반송 대차', 'Line side view · Cartesian robot unit and transport carts'),
    ('넓은 공장 안에 알루미늄 프레임과 투명 펜스로 둘러싼 조립 설비 셀들이 한 줄로 길게 이어진 모습',
     'A long row of assembly cells framed in aluminium profile and clear safety panels inside a large factory hall'),
    ('팔레트 컨베이어 위 체결 공정. 위쪽에 너트런너 컨트롤러가 걸려 있고 왼쪽에 작업 모니터, 오른쪽에 조작반이 있다',
     'Fastening station on a pallet conveyor, with nutrunner controllers mounted above, a work monitor on the left and an operator panel on the right'),
    ('작업자가 팔레트 순환 컨베이어 옆에서 설비를 조정하고 있고, 오른쪽에 로봇 셀이 있다',
     'A technician adjusting equipment beside a pallet-loop conveyor, with a robot cell on the right'),
    ('투명 펜스로 둘러싼 셀 안에 직교 로봇 축이 설치되어 있고 입구에 노란 라이트 커튼이 있다',
     'A Cartesian robot axis inside a cell with clear safety panels and yellow light curtains at the opening'),
    ('알루미늄 팔레트 컨베이어 위에 지그 플레이트가 놓여 있고 위쪽에 체결 컨트롤러가 걸려 있다',
     'A fixture plate on an aluminium pallet conveyor, with fastening controllers mounted above'),
    ('공장 안쪽으로 길게 이어진 조립라인 측면. 앞쪽 셀에 직교 로봇 유닛이 있고 통로에 반송 대차가 서 있다',
     'Side view of a long assembly line, with a Cartesian robot unit in the nearest cell and transport carts in the aisle'),
    ('고객사명·제품·설치 장소는 싣지 않습니다 · 사진을 누르면 크게 볼 수 있습니다',
     'Customer names, products and site locations are not shown · Select a photo to enlarge it'),
]:
    rep(ko, en)
rep('aria-label="현장 사진 크게 보기"', 'aria-label="Shop-floor photo, enlarged"')
rep('aria-label="이전 사진"', 'aria-label="Previous photo"')
rep('aria-label="다음 사진"', 'aria-label="Next photo"')
rep('aria-label="닫기"', 'aria-label="Close"')

# ---------- clients -> industries & service regions ----------
cl = re.search(r'  <section class="band" id="clients".*?</section>\n', s, flags=re.S).group(0)
s = s.replace(cl, '''  <section class="band" id="clients" aria-labelledby="clients-h">
    <div class="wrap clients-grid">
      <div>
        <p class="eyebrow">INDUSTRIES &amp; REGIONS</p>
        <h2 id="clients-h">Where we work</h2>
        <p class="sec-lead">We build production equipment for automotive, battery and materials manufacturers, in Korea and at plants abroad, including those of Korean companies.</p>
        <ul class="inds"><li>Automotive</li><li>Secondary batteries</li><li>Materials</li></ul>
      </div>
      <div>
        <ul class="regions" aria-label="Service regions">
          <li><span class="rg-k">NORTH AMERICA</span><span class="rg-v">United States · Canada · Mexico</span></li>
          <li><span class="rg-k">EUROPE</span><span class="rg-v">Czech Republic · Slovakia · Hungary · Poland</span></li>
          <li><span class="rg-k">ASIA</span><span class="rg-v">India · Indonesia · Vietnam · China · Japan</span></li>
          <li><span class="rg-k">KOREA</span><span class="rg-v">Head office and factory in Daegu</span></li>
        </ul>
        <p class="note">Project experience: Korea, India, Czech Republic, United States · Equipment can be built in Korea and shipped, or split with local fabrication</p>
      </div>
    </div>
  </section>
''')

# ---------- concept films ----------
rep('<h2 id="videos-h">설계 영상</h2>', '<h2 id="videos-h">Concept films</h2>')
rep('설계는 설비가 어떻게 생기고 어떻게 움직일지를 만들기 전에 보여 주는 일입니다. 예시 설비 여섯 가지를 레이아웃, 유닛 구성, 동작 순서로 풀었습니다.',
    'Design shows how a machine will look and move before it is built. Six example machines, explained through layout, units and motion sequence.')
films = [('배터리 팩 커버 체결 라인', 'Battery pack cover fastening line'), ('벨트 컨베이어 구동부·테이크업', 'Belt conveyor drive &amp; take-up'),
         ('로터리 인덱스 스폿 용접기', 'Rotary index spot welder'), ('가동 라인 반전 공정 추가', 'Adding a flip station to a running line'),
         ('미니로드 자동창고 입·출고', 'Mini-load AS/RS: storage &amp; retrieval'), ('차량 부품 순환 조립 라인', 'Vehicle parts loop assembly line')]
rep('aria-label="배터리 팩 커버 체결 라인 설계 영상"', 'aria-label="Battery pack cover fastening line, concept film"')
rep('aria-label="영상 재생"', 'aria-label="Play video"')
rep('aria-label="재생"', 'aria-label="Play"')
rep('aria-label="장면 바로가기"', 'aria-label="Jump to scene"')
rep('aria-label="전체 화면"', 'aria-label="Full screen"')
rep('aria-label="설계 영상 목록"', 'aria-label="Concept films"')
rep('data-chn="레이아웃|유닛 구성|동작 순서"', 'data-chn="Layout|Units|Motion sequence"')
rep('data-chn="레이아웃|유닛 구성|동작·조정"', 'data-chn="Layout|Units|Motion &amp; adjustment"')
rep('data-chn="현재 라인|개조 설계|동작 순서"', 'data-chn="Current line|Modification|Motion sequence"')
for ko, en in films:
    rep(ko, en)
rep('예시 모델로 만든 영상이며 실제 프로젝트의 설비와 사양은 싣지 않습니다 · 소리 없이 자막으로 설명합니다',
    'The films use example models and do not show actual project equipment or specifications · No sound; on-screen captions explain each step')
caps = {
 "line": [[0, "CONCEPT FILM 01", "Battery pack cover fastening line"], [3.1, "Layout", "Three stations in one row at a 2,200 mm pitch"],
          [6.5, "Units", "Each station is designed as its own unit"], [13.6, "#10 Cover placement", "The cover is picked from the supply cart and placed on the pack"],
          [17.28, "Transfer · Positioning", "After one pitch, a lifter raises the pallet to locate it"], [20.23, "#20 Bolt fastening", "A 4-spindle nutrunner comes down and tightens four bolts at once"],
          [24.6, "#30 Vision inspection", "A camera passes over and checks the fastening"], [28.5, "1 CYCLE", "All three stations move together on the same takt"],
          [31.55, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]],
 "belt": [[0, "CONCEPT FILM 02", "Belt conveyor drive & take-up"], [3.1, "Layout", "A belt section links two roller conveyors"],
          [6.3, "Units", "The drive and the take-up are designed as separate units"], [11.0, "Conveying", "The pass line is matched so boxes cross over without a break"],
          [14.1, "Drive", "A geared motor turns the head pulley directly"], [17.0, "Take-up", "When the belt stretches, a bolt pulls the tail pulley back to restore tension"],
          [21.7, "Design check", "Load calculations set the motor and shaft sizes"], [25.85, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]],
 "spot": [[0, "CONCEPT FILM 03", "Rotary index spot welder"], [3.1, "Layout", "Sized for one operator working standing up"],
          [6.3, "Units", "Split into the table, the welding head and the safety devices"], [11.2, "Loading", "The operator loads and unloads parts at the front fixture"],
          [13.85, "Index", "The table turns 60° at a time to bring parts to the welding position"], [16.15, "Clamp · Weld", "The electrode comes down, clamps, then passes current to weld"],
          [22.4, "1 CYCLE", "Welding finishes at the back while the operator loads at the front"], [26.65, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]],
 "retro": [[0, "CONCEPT FILM 04", "Adding a flip station to a running line"], [3.4, "Current line", "A running assembly line with an empty pitch between two stations"],
           [8.5, "Modification", "Existing equipment stays; a flip unit goes into the empty pitch"], [11.2, "Interference check", "Clearance to the next machines and working space are checked in 3D first"],
           [15.05, "Lift · Flip", "The part is lifted off the pallet and turned over 180°"], [19.1, "Lower", "The flipped part is set back down and sent to the next station"],
           [23.7, "1 CYCLE", "The new station runs within the existing takt time"], [27.65, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]],
 "asrs": [[0, "CONCEPT FILM 05", "Mini-load AS/RS: storage & retrieval"], [3.1, "Layout", "One aisle, two rows of racks and one crane"],
          [6.5, "Units", "Split into racks, stacker crane and in/out conveyors"], [13.4, "Storage", "The fork picks up a box at the end of the infeed conveyor"],
          [15.7, "Travel · Lift", "Travel and lift move together to reach the cell"], [18.15, "Put away", "The fork extends and sets the box down in an empty cell"],
          [20.0, "Retrieval", "On the way back, the crane takes out a box for shipping"], [23.4, "1 CYCLE", "Storage and retrieval are combined in one round trip"],
          [28.95, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]],
 "loop": [[0, "CONCEPT FILM 06", "Vehicle parts loop assembly line"], [3.1, "Layout", "Six stations on one loop, with a steering or engine housing assembly as the example"],
          [6.5, "Units", "Station units stand around a loop conveyor"], [13.6, "#10 Loading · Unloading", "From one spot the operator unloads finished parts and loads a new housing and bearing"],
          [16.88, "#20 Press-fit · #30 Dispensing", "A servo press fits the bearing while sealant goes onto the joint face"], [20.56, "#40 Cover placement", "A robot picks the cover and places it on the sealant"],
          [24.24, "#50 Fastening · #60 Leak test", "Bolts are tightened in a cross pattern, then the part is checked for leaks"], [27.92, "1 CYCLE", "Ten pallets circulate in one direction through all six stations"],
          [32.75, "Suseong Systems Co., Ltd.", "From the first drawing to commissioning. Tel. +82-53-586-6099"]]}
m = re.search(r'(<script type="application/json" id="vf-caps">)(.*?)(</script>)', s, flags=re.S)
old_caps = json.loads(m.group(2))
assert [len(v) for v in old_caps.values()] == [len(caps[k]) for k in old_caps], 'caption rows differ'
assert all(a[0] == b[0] for k in old_caps for a, b in zip(old_caps[k], caps[k])), 'caption times differ'
s = s[:m.start(2)] + json.dumps(caps, ensure_ascii=False) + s[m.end(2):]

# ---------- company & location ----------
rep('<h2 id="company-h">회사개요 · 오시는 길</h2>', '<h2 id="company-h">Company &amp; location</h2>')
rep('aria-label="회사 명판"', 'aria-label="Company nameplate"')
rep('aria-label="(주)수성시스템스"', 'aria-label="Suseong Systems Co., Ltd."')
rep('<dt>대표이사<small>CEO</small></dt><dd>강욱환</dd>', '<dt>CEO</dt><dd>KANG Uk-hwan</dd>')
rep('<dt>사업자등록번호<small>BIZ REG. NO.</small></dt>', '<dt>Business reg. no.</dt>')
rep('<dt>대표번호<small>TEL</small></dt><dd class="mono">053-586-6099</dd>', '<dt>Phone</dt><dd class="mono">+82-53-586-6099</dd>')
rep('<dt>휴대폰<small>MOBILE</small></dt><dd class="mono">010-6268-7881</dd>', '<dt>Mobile</dt><dd class="mono">+82-10-6268-7881</dd>')
rep('<dt>사업분야<small>BUSINESS</small></dt><dd>기계설계 · 공장자동화설비 제작 · 설치 · 개조</dd>',
    '<dt>Business</dt><dd>Mechanical design · Automation equipment: build, install, modify</dd>')
rep('<dt>본사 · 공장<small>HQ · FACTORY</small></dt><dd>대구광역시 달서구 호림동 3-9</dd>',
    '<dt>Head office &amp; factory</dt><dd>3-9 Horim-dong, Dalseo-gu, Daegu, Republic of Korea</dd>')
rep('<dt>이메일<small>E-MAIL</small></dt>', '<dt>E-mail</dt>')
rep('<h3>본사 · 공장 <span>HEAD OFFICE · FACTORY</span></h3>', '<h3>Head office &amp; factory <span>DAEGU, KOREA</span></h3>')
rep('<p class="addr" id="addr-hq">대구광역시 달서구 호림동 3-9</p>', '<p class="addr" id="addr-hq">3-9 Horim-dong, Dalseo-gu, Daegu, Republic of Korea</p>')
rep('\n            <p class="addr-en">3-9, Horim-dong, Dalseo-gu, Daegu, Republic of Korea</p>', '')
rep('2026년 10월 31일에 이전했습니다. 설계 사무실과 제작 공장이 한곳에 있습니다.',
    'Here since 31 October 2026. Our design office and fabrication shop are in one place.')
maps = re.search(r'<a class="chip" href="https://map\.naver\.com[^\n]*\n\s*<a class="chip" href="https://map\.kakao\.com[^\n]*\n', s).group(0)
indent = re.search(r'\n(\s*)<a class="chip" href="https://map\.kakao', maps).group(1)
s = s.replace(maps, '<a class="chip" href="https://www.google.com/maps/search/?api=1&amp;query=3-9+Horim-dong+Dalseo-gu+Daegu+South+Korea" target="_blank" rel="noopener noreferrer">Google Maps</a>\n')
rep('data-copy="대구광역시 달서구 호림동 3-9" data-target="addr-hq">주소 복사</button>',
    'data-copy="3-9 Horim-dong, Dalseo-gu, Daegu, Republic of Korea" data-target="addr-hq">Copy address</button>')

# ---------- contact ----------
rep('<h2 id="contact-h">견적·기술 문의</h2>', '<h2 id="contact-h">Quote &amp; technical inquiry</h2>')
rep('도면이나 사양서를 보내주시면 검토한 뒤 연락드립니다. 사양이 정해지지 않은 초기 단계에서도 상담할 수 있습니다.',
    'Send us drawings or a specification and we will review them and get back to you. We are also glad to talk before the specification is fixed. Inquiries in English are welcome; we are on Korea Standard Time (UTC+9).')
rep('<a class="btn btn-primary" href="/rfq/">견적 의뢰서 쓰기<svg', '<a class="btn btn-primary" href="/en/rfq/">Fill in the quote request<svg')
rep('<span>도면과 사양서를 첨부해 바로 보낼 수 있습니다.</span>', '<span>Attach drawings and specifications and send them in one go.</span>')
rep('<p class="who">담당 <b>최만진</b> 전무이사</p>', '<p class="who">Contact: <b>CHOI Man-jin</b>, Executive Director</p>')
rep('<dt>대표번호</dt><dd><a class="big" id="tel-1" href="tel:0535866099">053-586-6099</a><button type="button" class="chip" data-copy="053-586-6099" data-target="tel-1">복사</button>',
    '<dt>Phone</dt><dd><a class="big" id="tel-1" href="tel:+82535866099">+82-53-586-6099</a><button type="button" class="chip" data-copy="+82-53-586-6099" data-target="tel-1">Copy</button>')
rep('<dt>휴대폰</dt><dd><a class="big sub" id="tel-2" href="tel:01062687881">010-6268-7881</a><button type="button" class="chip" data-copy="010-6268-7881" data-target="tel-2">복사</button>',
    '<dt>Mobile</dt><dd><a class="big sub" id="tel-2" href="tel:+821062687881">+82-10-6268-7881</a><button type="button" class="chip" data-copy="+82-10-6268-7881" data-target="tel-2">Copy</button>')
rep('<dt>이메일</dt><dd><a class="big" id="mail-1"', '<dt>E-mail</dt><dd><a class="big" id="mail-1"')
rep('<dt>보조 이메일</dt>', '<dt>Alt. e-mail</dt>')
rep('>복사</button>', '>Copy</button>')
rep('<h3>견적 요청 때 함께 보내주시면 좋은 자료</h3>', '<h3>Helpful to send with a quote request</h3>')
rep('<li><div>제품 도면<small>2D·3D 파일 (DWG, STEP)</small></div></li>',
    '<li><div>Plant location<small>country and city</small></div></li>\n          <li><div>Product drawings<small>2D / 3D files (DWG, STEP)</small></div></li>')
rep('<li><div>생산 수량과 목표 C/T</div></li>', '<li><div>Production volume and target cycle time</div></li>')
rep('<li><div>설치 공간 레이아웃과 반입 경로</div></li>', '<li><div>Layout of the installation space and access route</div></li>')
rep('<li><div>희망 납기</div></li>', '<li><div>Required delivery date</div></li>')
rep('<li><div>구매품 메이커 지정 여부<small>로봇, PLC, 서보모터, LM가이드 등</small></div></li>',
    '<li><div>Preferred makers for purchased parts<small>robots, PLC, servo motors, linear guides, etc.</small></div></li>')
rep('<li><div>견적 범위<small>기구부만 · 제어 포함 · 설치 포함</small></div></li>',
    '<li><div>Quote scope<small>mechanical only · with controls · with installation</small></div></li>')

# ---------- footer ----------
rep('<dt>상호</dt><dd>주식회사 수성시스템스</dd>', '<dt>Company</dt><dd>Suseong Systems Co., Ltd.</dd>')
rep('<dt>대표이사</dt><dd>강욱환</dd>', '<dt>CEO</dt><dd>KANG Uk-hwan</dd>')
rep('<dt>사업자등록번호</dt>', '<dt>Business reg. no.</dt>')
rep('<dt>대표번호</dt><dd class="mono">053-586-6099</dd>', '<dt>Phone</dt><dd class="mono">+82-53-586-6099</dd>')
rep('<dt>휴대폰</dt><dd class="mono">010-6268-7881</dd>', '<dt>Mobile</dt><dd class="mono">+82-10-6268-7881</dd>')
rep('<dt>본사 · 공장</dt><dd>대구광역시 달서구 호림동 3-9</dd>', '<dt>Head office &amp; factory</dt><dd>3-9 Horim-dong, Dalseo-gu, Daegu, Korea</dd>')
rep('<dt>이메일</dt>', '<dt>E-mail</dt>')
rep('<dd class="mono">SS-WEB-001 · 12</dd>', '<dd class="mono">SS-WEB-001-EN · 05</dd>')
rep('<a href="/faq/">자주 묻는 질문</a>', '<a href="/en/faq/">FAQ</a>', count=2)

# ---------- scripts ----------
rep("label.textContent = open ? '닫기' : '메뉴';", "label.textContent = open ? 'Close' : 'Menu';")
rep("flash('직접 복사해 주세요')", "flash('Please copy it manually')")
rep("flash('선택됨')", "flash('Selected')")
rep("flash('복사됨')", "flash('Copied')")
rep("title + ' 설계 영상'", "title + ', concept film'")
rep("'일시정지'", "'Pause'")
rep("'재생'", "'Play'")
rep("'영상을 불러오는 중입니다.'", "'Loading the video…'")
rep("'영상을 불러오지 못했습니다. 재생 버튼을 다시 눌러 주세요.'", "'The video could not be loaded. Please press play again.'")
rep("const STATE = ['설계 중', '제작 중', '설치 중', '가동 중'];", "const STATE = ['Designing', 'Building', 'Installing', 'Running'];")

# ---------- check: Korean text left outside the intended spots ----------
han = re.compile(r'[가-힣]+')
allowed = {'한국어', '페이지', '주식회사', '수성시스템스'}
left = []
for i, line in enumerate(s.split('\n'), 1):
    if line.startswith('     from the') or line.startswith('  /* 수성시스템스'):
        continue
    words = set(han.findall(line))
    if words - allowed:
        left.append((i, line.strip()[:160]))
out = ROOT / 'en' / 'index.html'
out.parent.mkdir(exist_ok=True)
out.write_text(s, encoding='utf-8')
print('written', out, len(s), 'chars')
print('Korean left:', len(left))
for i, l in left[:40]:
    print(i, l)
