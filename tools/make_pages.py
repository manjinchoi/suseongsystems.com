"""Build the business pages, the FAQ page and their English versions, plus sitemap.xml and llms.txt.

Writes business/<slug>/index.html, faq/index.html, en/business/<slug>/index.html, en/faq/index.html,
sitemap.xml and llms.txt. Service, project, process, film, photo and contact texts are read from
index.html and en/index.html, so the sub pages say exactly what the home pages say. Only page titles,
the FAQ questions and a few labels are written here.

Run after tools/make_en.py:  python3 tools/make_pages.py
"""
import html, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = 'https://suseongsystems.com'
DATE = '2026.12.12'        # shown in each page's title block
LASTMOD = '2026-12-12'     # sitemap
PAGE_REV = '02'            # revision shown in the sub pages' title blocks
AREAS = ["KR", "US", "CA", "MX", "CZ", "SK", "HU", "PL", "IN", "ID", "VN", "CN", "JP"]

# slug, the home card's data-render key, the home photos to show (shop-NN)
SERVICES = [
    ('assembly-lines', 'assembly', ['01', '02', '05', '06']),
    ('conveying', 'handling', []),
    ('machining-special', 'special', []),
    ('robot-vision', 'robot', ['04', '03']),
    ('retrofit', 'retrofit', []),
    ('overseas', 'export', []),
]


def die(msg):
    sys.exit(f'make_pages: {msg}')


def one(pattern, text, what, flags=re.S):
    m = re.search(pattern, text, flags)
    if not m:
        die(f'not found in home page: {what}')
    return m.group(1)


def plain(fragment):
    """HTML fragment -> plain text (for JSON-LD, meta tags and llms.txt)."""
    t = re.sub(r'<br\s*/?>|</(?:p|li|dt|dd|h[1-6]|div)>', ' ', fragment)
    t = re.sub(r'<[^>]+>', '', t)
    return re.sub(r'\s+', ' ', html.unescape(t)).strip()


def attr(text):
    return html.escape(text, quote=True)


def parse(page):
    t = (ROOT / page).read_text(encoding='utf-8')
    d = {}
    i = t.find('<svg class="sprite"')
    d['sprite'] = t[i:t.find('</svg>', i) + 6]
    d['logo'] = one(r'<a class="brand" href="#top"[^>]*>(<svg class="logo".*?</svg>)</a>', t, 'header logo')
    d['logo_white'] = re.findall(r'<a class="brand" href="#top"[^>]*>(<svg class="logo logo-white".*?</svg>)</a>', t, re.S)[-1]
    d['hero_lead'] = one(r'<h1 id="hero-h">.*?</h1>\s*<p[^>]*>(.*?)</p>', t, 'hero lead')
    d['about'] = {k: (h, p) for k, h, p in re.findall(r'<li><span class="k">(.*?)</span><h3>(.*?)</h3><p>(.*?)</p></li>', t)}
    d['about_text'] = re.findall(r'<p>(.*?)</p>', one(r'<div class="about-text">(.*?)</div>', t, 'about text'))
    d['business_h'] = one(r'<h2 id="business-h">(.*?)</h2>', t, 'business heading')
    d['biz'] = {}
    for art in re.findall(r'<article class="biz">(.*?)</article>', t, re.S):
        key = one(r'data-render="([^"]+)"', art, 'card key')
        d['biz'][key] = dict(
            icon=one(r'(<svg class="biz-ic".*?</svg>)', art, 'card icon'),
            title=one(r'<h3>(.*?)</h3>', art, 'card title'),
            desc=one(r'<div class="biz-body">.*?<p>(.*?)</p>', art, 'card text'),
            tags=re.findall(r'<li>(.*?)</li>', one(r'<ul class="tags">(.*?)</ul>', art, 'card tags')))
    d['process_h'] = one(r'<h2 id="process-h">(.*?)</h2>', t, 'process heading')
    d['steps'] = re.findall(r'<li class="st">.*?<span class="st-no">(.*?)</span><h3>(.*?)</h3><p>(.*?)</p><p class="st-out"><span>OUTPUT</span>(.*?)</p></li>', t, re.S)
    d['refs_h'] = one(r'<h2 id="refs-h">(.*?)</h2>', t, 'projects heading')
    d['refs_lead'] = one(r'<h2 id="refs-h">.*?</h2>\s*<p class="sec-lead">(.*?)</p>', t, 'projects lead')
    ol = one(r'<ol class="ref-list" id="ref-list">(.*?)</ol>', t, 'project list')
    d['refs'] = []
    for part in ol.split('<li class="ref')[1:]:
        d['refs'].append(dict(
            title=one(r'<button type="button" class="ref-pick"[^>]*>(.*?)</button>', part, 'project title'),
            desc=one(r'<p class="ref-desc">(.*?)</p>', part, 'project text'),
            scope=re.findall(r'<span>(.*?)</span>', one(r'<dd class="scope">(.*?)</dd>', part, 'project scope')),
            cat=one(r'<div class="m-cat"><dt>.*?</dt><dd>(.*?)</dd>', part, 'project category'),
            site=one(r'<div class="m-site"><dt>.*?</dt><dd>(.*?)</dd>', part, 'project site'),
            status=one(r'<div class="m-stt"><dt>.*?</dt><dd><span class="stt[^"]*">(.*?)</span>', part, 'project status'),
            labels=re.findall(r'<dt>(.*?)</dt>', part)))
    d['refs_note'] = one(r'</ol>\s*</div>\s*<p class="note">(.*?)</p>', t, 'projects note')
    d['shop_h'] = one(r'<h2 id="shop-h">(.*?)</h2>', t, 'shop heading')
    d['shots'] = {n: (cap, alt) for n, cap, alt in re.findall(
        r'<a class="shot-btn" href="/?img/shop-(\d+)\.webp" data-cap="([^"]*)"><img [^>]*?alt="([^"]*)"', t)}
    d['videos_h'] = one(r'<h2 id="videos-h">(.*?)</h2>', t, 'films heading')
    d['videos_lead'] = one(r'<h2 id="videos-h">.*?</h2>\s*<p class="sec-lead">(.*?)</p>', t, 'films lead')
    d['films'] = re.findall(r'<button type="button" class="vf-item"[^>]*?data-id="([^"]+)"[^>]*?data-cat="([^"]+)".*?'
                            r'<span class="vf-item-title">(.*?)</span><span class="vf-item-sub">(.*?)</span>', t, re.S)
    d['clients_lead'] = one(r'<h2 id="clients-h">.*?</h2>\s*<p class="sec-lead">(.*?)</p>', t, 'clients lead')
    d['address'] = one(r'<p class="addr" id="addr-hq">(.*?)</p>', t, 'address')
    c = one(r'(<section class="band contact dark" id="contact".*?</section>)', t, 'contact section')
    d['contact_h'] = one(r'<h2 id="contact-h">(.*?)</h2>', c, 'contact heading')
    d['contact_lead'] = one(r'<p class="sec-lead">(.*?)</p>', c, 'contact lead')
    d['who'] = one(r'<p class="who">(.*?)</p>', c, 'contact person')
    d['reach'] = re.findall(r'<div><dt>(.*?)</dt><dd><a class="(big[^"]*)" id="[^"]+" href="([^"]+)">(.*?)</a>', c)
    d['check_h'] = one(r'<div class="panel">\s*<h3>(.*?)</h3>', c, 'checklist heading')
    d['check'] = re.findall(r'<li><div>(.*?)</div></li>', one(r'<ul class="check">(.*?)</ul>', c, 'checklist'))
    d['tblock'] = one(r'(<dl class="tblock">.*?</dl>)', t, 'title block')
    d['copyright'] = one(r'(<p class="copyright">.*?</p>)', t, 'copyright')
    return d


KO, EN = parse('index.html'), parse('en/index.html')
for k in ('refs', 'steps', 'films', 'reach'):   # the checklist may differ: the English one also asks for the plant location
    if len(KO[k]) != len(EN[k]) or not KO[k]:
        die(f'{k}: {len(KO[k])} in Korean, {len(EN[k])} in English')
for key in [s[1] for s in SERVICES]:
    if key not in KO['biz'] or key not in EN['biz']:
        die(f'business card {key} missing')

L = {
    'ko': dict(
        lang='ko', root='/', other='/en/', locale='ko_KR', org='주식회사 수성시스템스', site_name='수성시스템스',
        nav=[('#about', '회사소개'), ('#business', '사업분야'), ('#process', '일하는 방식'), ('#references', '수행 실적'),
             ('#videos', '설계 영상'), ('#company', '오시는 길')],
        faq='자주 묻는 질문', cta='견적 문의', cta_long='견적·기술 문의', menu='메뉴', home='홈',
        lang_short='EN', lang_long='English', lang_aria='English page', lang_code='en',
        brand_aria='수성시스템스 홈', main_menu='주요 메뉴', foot_menu='하단 메뉴', crumbs_aria='현재 위치',
        foot=[('#about', '회사소개'), ('#business', '사업분야'), ('#process', '일하는 방식'), ('#references', '수행 실적'),
              ('#shopfloor', '현장 사진'), ('#videos', '설계 영상'), ('#company', '오시는 길'), ('#contact', '견적 문의')],
        refs_h='관련 수행 실적', films_h='관련 설계 영상', films_more='설계 영상 전체 보기', others_h='다른 사업분야',
        process_more='홈페이지에서 보기', faq_more='자주 묻는 질문 보기',
        overseas_refs='해외 공장용 수행 실적',
        title=lambda name: f'{name} | 수성시스템스 (대구 공장자동화 설비)',
        desc=lambda text: f'{text} 주식회사 수성시스템스, 대구 달서구 본사·공장.',
        faq_title='자주 묻는 질문 | 수성시스템스 (대구 공장자동화 설비)',
        faq_h1='자주 묻는 질문',
        faq_lead='설비 설계·제작·설치를 맡기기 전에 자주 받는 질문과 답입니다.',
        faq_desc='수성시스템스(대구 공장자동화 설비 설계·제작·설치)에 자주 묻는 질문: 만드는 설비, 맡는 범위, 개조, 해외 설치, 제작 장소, 진행 순서, 견적 자료, 문의처.',
        dwg='SS-WEB', video_aria='{} 설계 영상'),
    'en': dict(
        lang='en', root='/en/', other='/', locale='en_US', org='Suseong Systems Co., Ltd.', site_name='Suseong Systems',
        nav=[('#about', 'About'), ('#business', 'Services'), ('#process', 'Process'), ('#references', 'Projects'),
             ('#videos', 'Films'), ('#company', 'Location')],
        faq='FAQ', cta='Get a quote', cta_long='Quote &amp; technical inquiry', menu='Menu', home='Home',
        lang_short='KO', lang_long='한국어', lang_aria='한국어 페이지', lang_code='ko',
        brand_aria='Suseong Systems home', main_menu='Main menu', foot_menu='Footer menu', crumbs_aria='You are here',
        foot=[('#about', 'About'), ('#business', 'Services'), ('#process', 'Process'), ('#references', 'Projects'),
              ('#shopfloor', 'Shop floor'), ('#videos', 'Films'), ('#company', 'Location'), ('#contact', 'Get a quote')],
        refs_h='Related projects', films_h='Related concept films', films_more='All concept films', others_h='Other services',
        process_more='See it on the home page', faq_more='Read the FAQ',
        overseas_refs='Projects for plants abroad',
        title=lambda name: f'{name} | Suseong Systems, Daegu, Korea',
        desc=lambda text: f'{text} Suseong Systems Co., Ltd., Daegu, Korea.',
        faq_title='FAQ | Suseong Systems, factory automation equipment, Daegu, Korea',
        faq_h1='Frequently asked questions',
        faq_lead='Questions we are often asked before a design, build or installation job.',
        faq_desc='FAQ about Suseong Systems, a factory automation equipment maker in Daegu, Korea: what we build, scope, modifications, overseas installation, our factory, process, what to send for a quote, and contacts.',
        dwg='SS-WEB', video_aria='{}, concept film'),
}
DATA = {'ko': KO, 'en': EN}


def url(lang, path):
    return SITE + ('/en' if lang == 'en' else '') + path


def ld_script(obj):
    s = json.dumps(obj, ensure_ascii=False).replace('</', '<\\/')
    return f'<script type="application/ld+json">{s}</script>'


def org_ref(lang):
    return {"@type": "Organization", "@id": SITE + "/#org", "name": L[lang]['org'], "url": url(lang, '/')}


def head(lang, path, title, desc, ld):
    l = L[lang]
    ko_url, en_url = url('ko', path), url('en', path)
    return f'''<!doctype html>
<html lang="{l['lang']}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{attr(desc)}">
<link rel="canonical" href="{url(lang, path)}">
<link rel="alternate" hreflang="ko" href="{ko_url}">
<link rel="alternate" hreflang="en" href="{en_url}">
<link rel="alternate" hreflang="x-default" href="{en_url}">
<meta name="theme-color" content="#002a66">
<meta property="og:type" content="website">
<meta property="og:site_name" content="{l['site_name']}">
<meta property="og:locale" content="{l['locale']}">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{attr(desc)}">
<meta property="og:url" content="{url(lang, path)}">
<meta property="og:image" content="{SITE}/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&display=swap">
<link rel="stylesheet" href="/css/page.css">
{ld_script(ld)}
</head>
<body>
'''


def header(lang, path, current=None):
    l, d = L[lang], DATA[lang]
    root = l['root']
    other = url(l['lang_code'], path).replace(SITE, '')
    links = ''.join(f'<a href="{root}{h}">{t}</a>' for h, t in l['nav'])
    faq_cur = ' aria-current="page"' if current == 'faq' else ''
    return f'''{d['sprite']}
<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="{root}" aria-label="{l['brand_aria']}">{d['logo']}</a>
    <nav class="nav" aria-label="{l['main_menu']}">
      {links}<a href="{root}faq/"{faq_cur}>{l['faq']}</a>
      <a class="nav-cta" href="#contact">{l['cta']}</a>
      <a class="lang" href="{other}" hreflang="{l['lang_code']}" lang="{l['lang_code']}" aria-label="{l['lang_aria']}">{l['lang_short']}</a>
    </nav>
    <details class="mmenu">
      <summary>{l['menu']}</summary>
      <div class="mmenu-list">
        {links}<a href="{root}faq/">{l['faq']}</a><a href="{other}" hreflang="{l['lang_code']}" lang="{l['lang_code']}">{l['lang_long']}</a><a class="cta" href="#contact">{l['cta_long']}</a>
      </div>
    </details>
  </div>
</header>
'''


def crumbs(lang, items):
    l = L[lang]
    parts = []
    for i, (href, text) in enumerate(items):
        if i:
            parts.append('<span aria-hidden="true">/</span>')
        parts.append(f'<a href="{href}">{text}</a>' if href else f'<span aria-current="page">{text}</span>')
    return f'<nav class="crumbs" aria-label="{l["crumbs_aria"]}">{"".join(parts)}</nav>'


def contact(lang):
    l, d = L[lang], DATA[lang]
    reach = ''.join(f'<div><dt>{dt}</dt><dd><a class="{cls}" href="{href}">{text}</a></dd></div>' for dt, cls, href, text in d['reach'])
    check = ''.join(f'<li><div>{c}</div></li>' for c in d['check'])
    return f'''  <section class="band contact dark" id="contact" aria-labelledby="contact-h">
    <div class="wrap contact-grid">
      <div>
        <p class="eyebrow">CONTACT</p>
        <h2 id="contact-h">{d['contact_h']}</h2>
        <p class="sec-lead">{d['contact_lead']}</p>
        <p class="who">{d['who']}</p>
        <dl class="reach">{reach}</dl>
      </div>
      <div class="panel">
        <h3>{d['check_h']}</h3>
        <ul class="check">{check}</ul>
      </div>
    </div>
  </section>
'''


def footer(lang, dwg_no):
    l, d = L[lang], DATA[lang]
    root = l['root']
    nav = ''.join(f'<a href="{root}{h}">{t}</a>' for h, t in l['foot'][:-1]) + f'<a href="{root}faq/">{l["faq"]}</a>' + \
        f'<a href="{root}{l["foot"][-1][0]}">{l["foot"][-1][1]}</a>'
    tb = re.sub(r'(<dt>DWG NO\. · REV\.</dt><dd class="mono">)[^<]*(</dd>)', rf'\g<1>{dwg_no}\g<2>', d['tblock'])
    tb = re.sub(r'(<dt>DATE</dt><dd class="mono">)[^<]*(</dd>)', rf'\g<1>{DATE}\g<2>', tb)
    if dwg_no not in tb:
        die('title block: DWG NO. row not found')
    return f'''<footer class="site-footer deep">
  <div class="wrap">
    <div class="foot-top">
      <a class="brand" href="{root}" aria-label="{l['brand_aria']}">{d['logo_white']}</a>
      <nav class="foot-nav" aria-label="{l['foot_menu']}">{nav}</nav>
    </div>
    {tb}
    {d['copyright']}
  </div>
</footer>
</body>
</html>
'''


def ref_items(lang, idxs, start=1):
    d = DATA[lang]
    out = []
    for n, i in enumerate(idxs, start):
        r = d['refs'][i]
        lab = r['labels']   # scope, category, site, status
        meta = (f'<div><dt>{lab[0]}</dt><dd>{" · ".join(r["scope"])}</dd></div>'
                f'<div><dt>{lab[2]}</dt><dd>{r["site"]}</dd></div>'
                f'<div><dt>{lab[3]}</dt><dd>{r["status"]}</dd></div>')
        out.append(f'<li class="pitem"><span class="no">REF {n:02d}</span><h3>{r["title"]}</h3><p>{r["desc"]}</p><dl class="pmeta">{meta}</dl></li>')
    return ''.join(out)


def steps_html(lang):
    return ''.join(f'<li><span class="st-no">{no}</span><h3>{h}</h3><p>{p}</p><p class="st-out"><span>OUTPUT</span>{o}</p></li>'
                   for no, h, p, o in DATA[lang]['steps'])


def service_page(lang, n, slug, key, shots):
    l, d = L[lang], DATA[lang]
    card = d['biz'][key]
    root = l['root']
    path = f'/business/{slug}/'
    name = plain(card['title'])
    # projects: by the home page's category (read from the Korean page so both languages pick the same ones)
    if key == 'export':
        idxs = [i for i, r in enumerate(KO['refs']) if r['site'] != '국내']
        refs_h = l['overseas_refs']
    else:
        idxs = [i for i, r in enumerate(KO['refs']) if r['cat'] == KO['biz'][key]['title']]
        refs_h = l['refs_h']
    films = [(i, f) for i, f in enumerate(d['films']) if KO['films'][i][1] == KO['biz'][key]['title']]
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "Service", "@id": url(lang, path) + "#service", "name": name, "serviceType": name,
         "description": plain(card['desc']), "url": url(lang, path), "inLanguage": l['lang'],
         "provider": org_ref(lang), "areaServed": AREAS},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": l['home'], "item": url(lang, '/')},
            {"@type": "ListItem", "position": 2, "name": plain(d['business_h']), "item": url(lang, '/') + '#business'},
            {"@type": "ListItem", "position": 3, "name": name, "item": url(lang, path)}]}]}
    tags = ''.join(f'<li>{t}</li>' for t in card['tags'])
    dwg = f"{l['dwg']}-1{n:02d}{'-EN' if lang == 'en' else ''} · {PAGE_REV}"
    s = head(lang, path, l['title'](name), l['desc'](plain(card['desc'])), ld) + header(lang, path)
    s += f'''<main id="top">
  <section class="page-head deep" aria-labelledby="page-h">
    <div class="wrap">
      {crumbs(lang, [(root, l['home']), (root + '#business', d['business_h']), (None, card['title'])])}
      <div class="ph-grid">
        <div>
          <p class="kicker">CAPABILITIES · {n:02d}</p>
          <h1 id="page-h">{card['title']}</h1>
          <p class="ph-lead">{card['desc']}</p>
          <ul class="tags">{tags}</ul>
          <p class="ph-cta"><a class="btn" href="#contact">{l['cta_long']}</a></p>
        </div>
        <div class="ph-art" aria-hidden="true">{card['icon'].replace('class="biz-ic"', 'class="ph-ic"')}<span class="file">{dwg}</span></div>
      </div>
    </div>
  </section>
'''
    if idxs:
        s += f'''  <section class="band" aria-labelledby="refs-h">
    <div class="wrap">
      <div class="sec-head">
        <p class="eyebrow">REFERENCES</p>
        <h2 id="refs-h">{refs_h}</h2>
        <p class="sec-lead">{d['refs_lead']}</p>
      </div>
      <ol class="plist">{ref_items(lang, idxs)}</ol>
      <p class="note">{d['refs_note']}</p>
    </div>
  </section>
'''
    if films:
        figs = ''.join(
            f'<figure class="film"><video controls controlslist="nodownload" muted playsinline preload="none" width="1280" height="720" '
            f'poster="/vid/{fid}-poster.webp" aria-label="{attr(l["video_aria"].format(plain(title)))}"><source src="/vid/{fid}.mp4" type="video/mp4"></video>'
            f'<figcaption><b>{title}</b><span>{sub}</span></figcaption></figure>'
            for i, (fid, cat, title, sub) in films)
        s += f'''  <section class="band dark films" aria-labelledby="films-h">
    <div class="wrap">
      <div class="sec-head">
        <p class="eyebrow">CONCEPT FILMS</p>
        <h2 id="films-h">{l['films_h']}</h2>
        <p class="sec-lead">{d['videos_lead']}</p>
      </div>
      <div class="film-grid">{figs}</div>
      <p class="more"><a class="link" href="{root}#videos">{l['films_more']} →</a></p>
    </div>
  </section>
'''
    if shots:
        figs = ''.join(
            f'<figure class="photo"><img src="/img/shop-{no}-s.webp" width="700" height="525" alt="{d["shots"][no][1]}" loading="lazy" decoding="async">'
            f'<figcaption>{d["shots"][no][0]}</figcaption></figure>' for no in shots)
        s += f'''  <section class="band" aria-labelledby="shop-h">
    <div class="wrap">
      <div class="sec-head">
        <p class="eyebrow">SHOP FLOOR</p>
        <h2 id="shop-h">{d['shop_h']}</h2>
      </div>
      <div class="photo-grid">{figs}</div>
    </div>
  </section>
'''
    others = ''.join('<li><a href="{}business/{}/">{}</a></li>'.format(root, sl, d['biz'][k]['title'])
                     for sl, k, _ in SERVICES if k != key)
    s += f'''  <section class="band" aria-labelledby="process-h">
    <div class="wrap">
      <div class="sec-head">
        <p class="eyebrow">PROCESS</p>
        <h2 id="process-h">{d['process_h']}</h2>
      </div>
      <ol class="steps">{steps_html(lang)}</ol>
    </div>
  </section>
  <section class="band" aria-labelledby="others-h">
    <div class="wrap">
      <div class="sec-head">
        <p class="eyebrow">CAPABILITIES</p>
        <h2 id="others-h">{l['others_h']}</h2>
      </div>
      <ul class="others">{others}<li><a href="{root}faq/">{l['faq_more']}</a></li></ul>
    </div>
  </section>
'''
    s += contact(lang) + '</main>\n' + footer(lang, dwg)
    return path, s


def faq_items(lang):
    """Questions are written here; every answer is built from sentences on the home pages."""
    d = DATA[lang]
    root = L[lang]['root']
    ko = lang == 'ko'
    biz = [(sl, d['biz'][k]['title']) for sl, k, _ in SERVICES]
    biz_links = ''.join(f'<li><a href="{root}business/{sl}/">{t}</a></li>' for sl, t in biz)
    r = d['refs']
    t = lambda i: r[i]['title']
    idx = {plain(x['title']): i for i, x in enumerate(KO['refs'])}

    def ref_i(ko_title):
        if ko_title not in idx:
            die(f'FAQ: project "{ko_title}" not on the home page')
        return idx[ko_title]

    design_only = ref_i('EV 배터리 시스템(BSA) 조립라인 설계')
    build_only = ref_i('하이브리드 전력제어장치(HPCU) 조립라인 신설')
    mods = [i for i, x in enumerate(KO['refs']) if '개조' in plain(x['title'])]
    abroad = [i for i, x in enumerate(KO['refs']) if x['site'] != '국내']
    ul = lambda items: '<ul>' + ''.join(f'<li>{x}</li>' for x in items) + '</ul>'
    steps = '<ol>' + ''.join(f'<li><b>{h}</b>: {p}</li>' for no, h, p, o in d['steps']) + '</ol>'
    reach = ul([f'{dt} <a href="{href}">{text}</a>' for dt, cls, href, text in d['reach']])
    one_team = d['about']['ONE TEAM'][1]
    factory = d['about']['FACTORY'][1]
    field = d['about']['FIELD'][1]
    retro = d['biz']['retrofit']['desc']
    # the card's first sentence repeats FIELD (overseas installation experience); keep only what it adds
    export = ' '.join(re.split(r'(?<=\.)\s+', d['biz']['export']['desc'])[1:])
    # built outside the f-strings so the script also runs on Python older than 3.12
    biz_list = ul(['<a href="{}business/{}/">{}</a>'.format(root, sl, t_) for sl, t_ in biz])
    mods_list = ul([t(i) for i in mods])
    abroad_list = ul(['{} ({})'.format(t(i), r[i]['site']) for i in abroad])
    check_list = ul([plain(re.sub(r'<small>(.*?)</small>', r': \1', c)) for c in d['check']])
    no_names = d['refs_note'].split(' · ')[0]
    hero, clients, address = d['hero_lead'], d['clients_lead'], d['address']
    lead, check_h, design_step, films_lead, who = d['contact_lead'], d['check_h'], d['steps'][1][2], d['videos_lead'], d['who']
    if ko:
        return [
            ('어떤 설비를 설계하고 만드나요?', f'<p>{hero}</p>{biz_list}'),
            ('어느 산업의 설비를 만드나요?', f'<p>{clients} {no_names}.</p>'),
            ('설계만, 또는 제작만 맡길 수도 있나요?',
             f'<p>네. 수행 실적에는 설계만 맡은 프로젝트({t(design_only)})와 제작만 맡은 프로젝트({t(build_only)})가 있습니다. '
             f'설계부터 설치까지 한 팀에 맡기시면 사양이 바뀔 때 도면과 설비에 바로 반영됩니다.</p>'),
            ('가동 중인 라인도 개조할 수 있나요?', f'<p>네. {retro}</p><p>관련 수행 실적:</p>{mods_list}'),
            ('해외 공장에도 설치하나요?', f'<p>{field} {export}</p><p>해외 공장용 수행 실적:</p>{abroad_list}'),
            ('제작은 어디에서 하나요?', f'<p>{factory} 본사·공장 주소는 {address}입니다.</p>'),
            ('일은 어떤 순서로 진행되나요?', steps),
            ('견적을 받으려면 무엇을 보내면 되나요?', f'<p>{lead} {check_h}:</p>{check_list}'),
            ('만들기 전에 설비가 어떻게 움직이는지 볼 수 있나요?',
             f'<p>{design_step} {films_lead}</p><p><a href="{root}#videos">설계 영상 보기</a></p>'),
            ('문의는 어디로 하나요?', f'<p>{who}</p>{reach}'),
        ]
    return [
        ('What equipment do you design and build?', f'<p>{hero}</p>{biz_list}'),
        ('Which industries do you work for?', f'<p>{clients} {no_names}.</p>'),
        ('Can you take on design only, or fabrication only?',
         f'<p>Yes. Our projects include design-only work ({t(design_only)}) and fabrication-only work ({t(build_only)}). '
         f'When one team handles everything from design to installation, a specification change goes straight into the drawings and the machine.</p>'),
        ('Can you modify a line that is already running?', f'<p>Yes. {retro}</p><p>Related projects:</p>{mods_list}'),
        ('Do you install equipment at plants outside Korea?', f'<p>{field} {export}</p><p>Projects for plants abroad:</p>{abroad_list}'),
        ('Where is the equipment built?', f'<p>{factory} Head office and factory: {address}.</p>'),
        ('How does a project run?', steps),
        ('What should we send for a quotation?', f'<p>{lead} {check_h}:</p>{check_list}'),
        ('Can we see how the machine will move before it is built?',
         f'<p>{design_step} {films_lead}</p><p><a href="{root}#videos">Watch the concept films</a></p>'),
        ('Who do we contact?', f'<p>{who}</p>{reach}'),
    ]


def faq_page(lang):
    l, d = L[lang], DATA[lang]
    root = l['root']
    path = '/faq/'
    items = faq_items(lang)
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "FAQPage", "@id": url(lang, path) + "#faq", "url": url(lang, path), "inLanguage": l['lang'],
         "about": org_ref(lang),
         "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": plain(a)}} for q, a in items]},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": l['home'], "item": url(lang, '/')},
            {"@type": "ListItem", "position": 2, "name": l['faq_h1'], "item": url(lang, path)}]}]}
    dwg = f"{l['dwg']}-201{'-EN' if lang == 'en' else ''} · {PAGE_REV}"
    qa = ''.join(f'<article class="qa"><h2 id="q{i}">{q}</h2><div class="a">{a}</div></article>' for i, (q, a) in enumerate(items, 1))
    s = head(lang, path, l['faq_title'], l['faq_desc'], ld) + header(lang, path, current='faq')
    s += f'''<main id="top">
  <section class="page-head deep" aria-labelledby="page-h">
    <div class="wrap">
      {crumbs(lang, [(root, l['home']), (None, l['faq_h1'])])}
      <p class="kicker">FAQ</p>
      <h1 id="page-h">{l['faq_h1']}</h1>
      <p class="ph-lead">{l['faq_lead']}</p>
    </div>
  </section>
  <section class="band" aria-label="{l['faq_h1']}">
    <div class="wrap">
      <div class="qa-list">{qa}</div>
    </div>
  </section>
'''
    s += contact(lang) + '</main>\n' + footer(lang, dwg)
    return path, s, items


def write(rel, text):
    p = ROOT / rel.lstrip('/')
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8')
    return p


pages = ['/']
for lang in ('ko', 'en'):
    prefix = '/en' if lang == 'en' else ''
    for n, (slug, key, shots) in enumerate(SERVICES, 1):
        path, s = service_page(lang, n, slug, key, shots)
        write(prefix + path + 'index.html', s)
        if lang == 'ko':
            pages.append(path)
    path, s, _ = faq_page(lang)
    write(prefix + path + 'index.html', s)
    if lang == 'ko':
        pages.append(path)

# ---------- sitemap.xml ----------
rows = []
for p in pages:
    for lang in ('ko', 'en'):
        rows.append(f'''  <url>
    <loc>{url(lang, p)}</loc><lastmod>{LASTMOD}</lastmod>
    <xhtml:link rel="alternate" hreflang="ko" href="{url('ko', p)}"/>
    <xhtml:link rel="alternate" hreflang="en" href="{url('en', p)}"/>
  </url>''')
write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n'
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'
      + '\n'.join(rows) + '\n</urlset>\n')

# ---------- llms.txt: a plain summary with links, for AI assistants ----------
def llms_block(lang):
    d = DATA[lang]
    root = url(lang, '/')
    lines = []
    if lang == 'ko':
        lines += ['## 한국어', '', plain(d['hero_lead']), '', '### 사업분야']
    else:
        lines += ['## English', '', plain(d['hero_lead']), '', '### Services']
    for slug, key, _ in SERVICES:
        lines.append(f'- [{plain(d["biz"][key]["title"])}]({root}business/{slug}/): {plain(d["biz"][key]["desc"])}')
    lines += ['', f'### {"자주 묻는 질문" if lang == "ko" else "FAQ"}', f'- [{L[lang]["faq_h1"]}]({root}faq/)', '',
              f'### {plain(d["contact_h"])}', f'- {plain(d["who"])}']
    lines += [f'- {plain(dt)}: {plain(text)}' for dt, cls, href, text in d['reach']]
    lines += [f'- {plain(d["address"])}', '']
    return lines

llms = ['# 수성시스템스 (Suseong Systems Co., Ltd.)', '',
        '> ' + ' '.join(plain(x) for x in KO['about_text']), '',
        '> ' + ' '.join(plain(x) for x in EN['about_text']), '',
        f'- 홈페이지 / Home: {SITE}/ · {SITE}/en/', ''] + llms_block('ko') + llms_block('en')
write('llms.txt', '\n'.join(llms))

print('pages:', len(pages) * 2, '| sitemap urls:', len(rows))
