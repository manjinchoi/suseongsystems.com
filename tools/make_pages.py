"""Build the business pages, the FAQ page, the quote request page, the privacy policy and their English
versions, plus sitemap.xml and llms.txt.

Writes business/<slug>/index.html, faq/index.html, rfq/index.html, privacy/index.html, the same under en/,
sitemap.xml and llms.txt. Service, project, process, film, photo and contact texts are read from
index.html and en/index.html, so the sub pages say exactly what the home pages say. Only page titles,
the FAQ questions and a few labels are written here.

Run after tools/make_en.py:  python3 tools/make_pages.py
"""
import html, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = 'https://suseongsystems.com'
DATE = '2026.12.19'        # shown in each page's title block
LASTMOD = '2026-12-19'     # sitemap
PAGE_REV = '03'            # revision shown in the sub pages' title blocks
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
    d['rfq_btn'] = one(r'<p class="contact-cta"><a [^>]*>(.*?)</a>', c, 'contact form button')
    d['rfq_btn_note'] = one(r'<p class="contact-cta">.*?</a><span>(.*?)</span>', c, 'contact form button note')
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
        faq='자주 묻는 질문', cta='견적 의뢰', cta_long='견적 의뢰', menu='메뉴', home='홈',
        privacy='개인정보처리방침', login='직원 로그인',
        lang_short='EN', lang_long='English', lang_aria='English page', lang_code='en',
        brand_aria='수성시스템스 홈', main_menu='주요 메뉴', foot_menu='하단 메뉴', crumbs_aria='현재 위치',
        foot=[('#about', '회사소개'), ('#business', '사업분야'), ('#process', '일하는 방식'), ('#references', '수행 실적'),
              ('#shopfloor', '현장 사진'), ('#videos', '설계 영상'), ('#company', '오시는 길'), ('rfq/', '견적 의뢰')],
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
        faq='FAQ', cta='Request a quote', cta_long='Request a quote', menu='Menu', home='Home',
        privacy='Privacy policy', login='Staff login',
        lang_short='KO', lang_long='한국어', lang_aria='한국어 페이지', lang_code='ko',
        brand_aria='Suseong Systems home', main_menu='Main menu', foot_menu='Footer menu', crumbs_aria='You are here',
        foot=[('#about', 'About'), ('#business', 'Services'), ('#process', 'Process'), ('#references', 'Projects'),
              ('#shopfloor', 'Shop floor'), ('#videos', 'Films'), ('#company', 'Location'), ('rfq/', 'Request a quote')],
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
    rfq_cur = ' aria-current="page"' if current == 'rfq' else ''
    return f'''{d['sprite']}
<header class="site-header">
  <div class="wrap bar">
    <a class="brand" href="{root}" aria-label="{l['brand_aria']}">{d['logo']}</a>
    <nav class="nav" aria-label="{l['main_menu']}">
      {links}<a href="{root}faq/"{faq_cur}>{l['faq']}</a>
      <a class="nav-cta" href="{root}rfq/"{rfq_cur}>{l['cta']}</a>
      <a class="lang" href="{other}" hreflang="{l['lang_code']}" lang="{l['lang_code']}" aria-label="{l['lang_aria']}">{l['lang_short']}</a>
    </nav>
    <details class="mmenu">
      <summary>{l['menu']}</summary>
      <div class="mmenu-list">
        {links}<a href="{root}faq/">{l['faq']}</a><a href="{other}" hreflang="{l['lang_code']}" lang="{l['lang_code']}">{l['lang_long']}</a><a class="cta" href="{root}rfq/">{l['cta_long']}</a>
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
        <p class="contact-cta"><a class="btn btn-primary" href="{l['root']}rfq/">{d['rfq_btn']}</a><span>{d['rfq_btn_note']}</span></p>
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
        f'<a href="{root}{l["foot"][-1][0]}">{l["foot"][-1][1]}</a>' + f'<a class="pp" href="{root}privacy/">{l["privacy"]}</a><a href="/work/" rel="nofollow">{l["login"]}</a>'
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
          <p class="ph-cta"><a class="btn" href="{root}rfq/?f={key}">{l['cta_long']}</a></p>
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
             f'설계부터 설치까지 한 창구에 맡기시면 사양이 바뀔 때 도면과 설비에 바로 반영됩니다.</p>'),
            ('가동 중인 라인도 개조할 수 있나요?', f'<p>네. {retro}</p><p>관련 수행 실적:</p>{mods_list}'),
            ('해외 공장에도 설치하나요?', f'<p>{field} {export}</p><p>해외 공장용 수행 실적:</p>{abroad_list}'),
            ('제작은 어디에서 하나요?', f'<p>{factory} 본사·공장 주소는 {address}입니다.</p>'),
            ('일은 어떤 순서로 진행되나요?', steps),
            ('견적을 받으려면 무엇을 보내면 되나요?', f'<p>{lead} {check_h}:</p>{check_list}'
             f'<p><a href="{root}rfq/">견적 의뢰서 쓰기</a>: 도면과 사양서를 첨부해 바로 보낼 수 있습니다.</p>'),
            ('만들기 전에 설비가 어떻게 움직이는지 볼 수 있나요?',
             f'<p>{design_step} {films_lead}</p><p><a href="{root}#videos">설계 영상 보기</a></p>'),
            ('문의는 어디로 하나요?', f'<p>{who}</p>{reach}<p><a href="{root}rfq/">견적 의뢰서 쓰기</a></p>'),
        ]
    return [
        ('What equipment do you design and build?', f'<p>{hero}</p>{biz_list}'),
        ('Which industries do you work for?', f'<p>{clients} {no_names}.</p>'),
        ('Can you take on design only, or fabrication only?',
         f'<p>Yes. Our projects include design-only work ({t(design_only)}) and fabrication-only work ({t(build_only)}). '
         f'When one point of contact handles everything from design to installation, a specification change goes straight into the drawings and the machine.</p>'),
        ('Can you modify a line that is already running?', f'<p>Yes. {retro}</p><p>Related projects:</p>{mods_list}'),
        ('Do you install equipment at plants outside Korea?', f'<p>{field} {export}</p><p>Projects for plants abroad:</p>{abroad_list}'),
        ('Where is the equipment built?', f'<p>{factory} Head office and factory: {address}.</p>'),
        ('How does a project run?', steps),
        ('What should we send for a quotation?', f'<p>{lead} {check_h}:</p>{check_list}'
         f'<p><a href="{root}rfq/">Fill in the quote request</a>: attach drawings and specifications and send them in one go.</p>'),
        ('Can we see how the machine will move before it is built?',
         f'<p>{design_step} {films_lead}</p><p><a href="{root}#videos">Watch the concept films</a></p>'),
        ('Who do we contact?', f'<p>{who}</p>{reach}<p><a href="{root}rfq/">Fill in the quote request</a></p>'),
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


# ---------- quote request form (/rfq/) and privacy policy (/privacy/) ----------
# The form posts to a Google Apps Script web app owned by the company (Sheet ledger + private Drive folder +
# e-mail to the person in charge). The URL goes here once the script is deployed; while it is empty the form
# tells visitors to use e-mail instead. js/rfq.js does the sending; the script's source is not in this repo.
RFQ_ENDPOINT = 'https://script.google.com/macros/s/AKfycbydffAViueI4OP3-RWBjW8b2hwG5aq11pdzXphdYXyPC9YMXPfpzPSXIWZsw1dgJ7Hg/exec'
RFQ_ACCEPT = '.pdf,.dwg,.dxf,.step,.stp,.igs,.iges,.ipt,.iam,.xlsx,.xls,.csv,.docx,.doc,.pptx,.jpg,.jpeg,.png,.zip'
PRIVACY_DATE = {'ko': '2026년 12월 19일', 'en': '19 December 2026'}   # effective date shown on the policy

RFQ_T = {
    'ko': dict(
        title='견적 의뢰 | 수성시스템스 (대구 공장자동화 설비)',
        desc='자동화 설비 견적 의뢰서. 만들 설비와 조건, 도면을 보내 주시면 검토한 뒤 연락드립니다. 주식회사 수성시스템스, 대구 달서구 본사·공장.',
        h1='견적 의뢰',
        lead='만들 설비와 조건을 적어 보내 주세요. 접수된 내용은 담당 최만진 전무이사에게 바로 전달되고, 검토한 뒤 연락드립니다. 사양이 정해지지 않은 단계라도 괜찮습니다.',
        points=[('바로 전달', '접수하면 담당자 메일로 바로 알림이 가고, 화면에 접수번호가 나옵니다.'),
                ('도면 보관', '첨부 파일은 공개되지 않는 회사 저장소에 보관하고 견적 검토에만 씁니다.'),
                ('NDA', '원하시면 도면을 받기 전에 비밀유지계약(NDA)을 먼저 맺습니다.')],
        form_aria='견적 의뢰서', req='필수', opt='선택',
        lg1='의뢰 내용', lg2='연락처', lg3='개인정보 수집·이용 동의',
        field='설비 분야', other='기타 · 아직 모름',
        scope='맡기실 범위', scope_help='여러 개 고를 수 있습니다.',
        scopes=[('concept', '사양·컨셉 검토'), ('design', '기계 설계'), ('build', '제작·조립'), ('install', '설치·시운전'),
                ('controls', '제어(전장) 포함'), ('tbd', '범위 협의')],
        ttl='설비·공정 이름', ttl_ph='예: 배터리 모듈 체결 공정 신설',
        detail='요청 내용', detail_help='대상 제품, 자동화할 작업, 지금 방식과 문제점, 꼭 지켜야 할 조건을 적어 주세요. 정해지지 않은 항목은 ‘미정’이라고 적으셔도 됩니다.',
        detail_ph='예: 모듈 하우징 볼트 8개를 지금은 작업자 2명이 수동으로 체결합니다. 체결 이력을 남기고 C/T를 줄이고 싶습니다.',
        more='조건 더 적기',
        volume='생산 수량 · 목표 C/T', volume_ph='예: 하루 1,200대 · C/T 45초',
        site='설치 장소', sites=[('kr', '국내'), ('abroad', '해외')], region_ph='지역·국가 (예: 충북 청주)', region_aria='설치 지역',
        due='희망 일정', due_ph='예: 2027년 6월 셋업',
        makers='구매품 메이커 지정', makers_ph='예: 로봇·PLC 메이커 지정',
        files='첨부 파일', pick='파일 선택', drop='또는 여기에 끌어다 놓기',
        files_help='PDF · DWG · DXF · STEP · IGES · 엑셀 · 이미지 · ZIP, 5개까지 합계 20MB. 이보다 크거나 사내 보안 때문에 올리기 어려우면 접수한 뒤 메일로 보내 주세요.',
        nda='도면을 보내기 전에 비밀유지계약(NDA)을 먼저 맺고 싶습니다',
        nda_help='체크하시면 도면은 첨부하지 마시고 개요만 적어 주세요. NDA를 맺은 뒤에 받겠습니다.',
        company='회사명', dept='부서', name='성함', position='직급',
        email='이메일', email_help='견적서와 검토 회신을 받으실 주소',
        phone='전화', phone_help='사양을 확인할 때 연락드릴 번호',
        consent_rows=[('수집 항목', '필수: 회사명, 성함, 이메일, 의뢰 내용과 첨부 파일에 들어 있는 정보 · 선택: 부서, 직급, 전화번호'),
                      ('이용 목적', '견적 검토와 회신, 기술 상담 연락'),
                      ('보유 기간', '접수일로부터 3년. 계약을 맺으면 거래와 사후관리(A/S)가 끝날 때까지 보관하고, 상법·국세기본법 등 법령에 보존 의무가 있으면 그 기간을 따릅니다.'),
                      ('동의 거부', '동의하지 않으셔도 됩니다. 필수 항목에 동의하지 않으시면 온라인 접수는 되지 않으니 전화나 메일로 문의해 주세요. 선택 항목은 동의하지 않아도 접수됩니다.')],
        consent_note='접수 내용은 Google 서비스(미국 등 국외)에 저장되고, 견적 검토에 AI 보조 도구를 쓸 수 있습니다. 원하지 않으시면 아래 칸에 표시해 주세요. NDA를 요청하신 건은 NDA를 맺기 전까지 AI 도구를 쓰지 않습니다. 자세한 내용은 <a href="{root}privacy/">개인정보처리방침</a>에 있습니다.',
        consent='필수 항목 수집·이용에 동의합니다.',
        consent_opt='선택 항목(부서, 직급, 전화번호) 수집·이용에 동의합니다.',
        no_ai='AI 보조 도구 없이 담당자가 직접 검토해 주세요',
        submit='견적 의뢰 보내기', submit_note='보내면 화면에 접수번호가 나옵니다.',
        done_h='접수되었습니다', done_id='접수번호',
        done_p1='담당자가 내용을 검토한 뒤 적어 주신 이메일이나 전화로 연락드립니다.',
        done_p2='자료를 더 보내실 때는 mjchoi@suseongsystems.com으로, 제목에 접수번호를 적어 보내 주세요. 급한 건은 053-586-6099로 전화 주세요.',
        again='새 의뢰서 쓰기',
        side_flow='진행 순서',
        flow=[('접수', '의뢰서가 담당자에게 바로 전달됩니다.'),
              ('사양 확인', '견적에 필요한 내용을 여쭙니다. 원하시면 이때 NDA를 맺습니다.'),
              ('컨셉 검토', '공정을 나누고 C/T와 레이아웃을 검토합니다.'),
              ('견적 제출', '견적서를 보내 드립니다. 신규 라인은 컨셉 레이아웃과 C/T 산출표를 함께 드립니다.')],
        side_cad='설계 파일', cad='Inventor(3D)와 AutoCAD(2D)로 설계합니다. STEP·IGES, DWG·DXF, PDF 파일로 주고받을 수 있습니다.',
        side_reach='바로 연락',
        msg=dict(
            err_field='설비 분야를 골라 주세요.', err_title='설비·공정 이름을 적어 주세요.', err_detail='요청 내용을 적어 주세요.',
            err_company='회사명을 적어 주세요.', err_name='성함을 적어 주세요.', err_email='이메일을 적어 주세요.',
            err_email_fmt='이메일 주소 형식을 확인해 주세요.', err_consent='필수 항목 수집·이용에 동의해야 보낼 수 있습니다.',
            err_consent_opt='부서·직급·전화번호를 적으셨다면 선택 항목 동의에 체크해 주세요. 동의하지 않으시면 그 칸을 비워 주세요.',
            err_nda_files='NDA를 먼저 맺으실 경우 도면은 첨부하지 말아 주세요. 첨부 파일을 빼거나 NDA 체크를 풀어 주세요.',
            err_summary='빠진 항목이 있습니다. 표시된 곳을 확인해 주세요.',
            err_ext='보낼 수 없는 파일 형식입니다: {name}', err_count='파일은 5개까지 보낼 수 있습니다.',
            err_size='첨부 파일 합계가 20MB를 넘습니다(지금 {mb}MB). 큰 파일은 접수한 뒤 메일로 보내 주세요.',
            err_send='보내지 못했습니다. 잠시 후 다시 보내 주시거나 mjchoi@suseongsystems.com으로 보내 주세요.',
            err_busy='짧은 시간에 여러 번 보내셨습니다. 몇 분 뒤에 다시 보내 주세요.',
            err_invalid='보낸 내용에 확인이 필요한 항목이 있습니다. 내용을 확인한 뒤 다시 보내 주세요.',
            err_offline='온라인 접수를 준비하고 있습니다. 지금은 mjchoi@suseongsystems.com으로 보내 주세요.',
            sending='보내는 중입니다. 첨부 파일이 크면 1분쯤 걸릴 수 있습니다.',
            remove='빼기', mb='MB', kb='KB')),
    'en': dict(
        title='Request a quote | Suseong Systems, Daegu, Korea',
        desc='Quote request form for automation equipment. Tell us what you need and send drawings; we review them and get back to you. Suseong Systems Co., Ltd., Daegu, Korea.',
        h1='Request a quote',
        lead='Tell us about the equipment and the conditions. Your request goes straight to CHOI Man-jin, Executive Director, who reviews it and gets back to you. It is fine if the specification is not fixed yet.',
        points=[('Straight to us', 'We are notified by e-mail at once, and you see a reference number on screen.'),
                ('Your drawings', 'Attachments are kept in a private company store and used only to review your quotation.'),
                ('NDA', 'If you prefer, we sign a non-disclosure agreement before you send drawings.')],
        form_aria='Quote request form', req='Required', opt='Optional',
        lg1='Your project', lg2='Contact', lg3='Consent to the use of personal information',
        field='Equipment type', other='Other / not sure',
        scope='Scope', scope_help='Choose as many as apply.',
        scopes=[('concept', 'Specification &amp; concept review'), ('design', 'Mechanical design'), ('build', 'Fabrication &amp; assembly'),
                ('install', 'Installation &amp; commissioning'), ('controls', 'Controls included'), ('tbd', 'To be discussed')],
        ttl='Equipment or process name', ttl_ph='e.g. New bolting station for battery modules',
        detail='What you need', detail_help='Describe the product, the work to automate, how it is done today and what must be kept. Write “TBD” for anything not decided.',
        detail_ph='e.g. Two operators tighten eight housing bolts by hand. We want a torque record for every bolt and a shorter cycle time.',
        more='Add more conditions',
        volume='Volume · target cycle time', volume_ph='e.g. 1,200 units a day · 45 s',
        site='Site', sites=[('kr', 'Korea'), ('abroad', 'Outside Korea')], region_ph='City, country', region_aria='Site location',
        due='Schedule', due_ph='e.g. set-up in June 2027',
        makers='Preferred makers', makers_ph='e.g. robot and PLC makers',
        files='Attachments', pick='Choose files', drop='or drop them here',
        files_help='PDF, DWG, DXF, STEP, IGES, Excel, images, ZIP: up to 5 files, 20 MB in total. For larger files, or if your security policy does not allow uploads, e-mail them after you send this form.',
        nda='We would like to sign an NDA before sending drawings',
        nda_help='If you tick this, please do not attach drawings; just describe the project. We will ask for them once the NDA is signed.',
        company='Company', dept='Department', name='Name', position='Job title',
        email='E-mail', email_help='Where we send the quotation and our reply',
        phone='Phone', phone_help='For questions about the specification',
        consent_rows=[('What we collect', 'Required: company, name, e-mail, and anything in your request and attachments. Optional: department, job title, phone.'),
                      ('Why', 'To review your request, reply and discuss it with you.'),
                      ('How long', 'Three years from the date of the request. If it leads to a contract, until the contract and after-sales service end, or longer where a law requires it.'),
                      ('If you decline', 'You may decline. Without consent to the required items the online form cannot be sent; please call or e-mail us instead. The optional items are not needed to send the form.')],
        consent_note='Requests are stored with Google services (outside Korea, e.g. in the United States), and we may use AI tools to help review them; tick the box below if you prefer we do not. Requests that ask for an NDA are kept away from AI tools until the NDA is signed. See our <a href="{root}privacy/">privacy policy</a>.',
        consent='I agree to the collection and use of the required items.',
        consent_opt='I agree to the collection and use of the optional items (department, job title, phone).',
        no_ai='Please have a person review my request without AI tools',
        submit='Send request', submit_note='You will see a reference number when it is sent.',
        done_h='Request received', done_id='Reference',
        done_p1='We will review it and reply by e-mail or phone.',
        done_p2='To send more material, e-mail mjchoi@suseongsystems.com with the reference number in the subject. If it is urgent, call +82-53-586-6099.',
        again='Write another request',
        side_flow='How it goes',
        flow=[('Received', 'Your request goes straight to the person in charge.'),
              ('Questions', 'We ask what we need for the quotation. An NDA can be signed at this point.'),
              ('Concept', 'We split the process into stations and check cycle time and layout.'),
              ('Quotation', 'We send the quotation; for a new line, with a concept layout and a cycle-time sheet.')],
        side_cad='CAD files', cad='We design in Inventor (3D) and AutoCAD (2D), and exchange STEP, IGES, DWG, DXF and PDF files.',
        side_reach='Direct contact',
        msg=dict(
            err_field='Please choose the equipment type.', err_title='Please enter the equipment or process name.',
            err_detail='Please describe what you need.', err_company='Please enter your company.', err_name='Please enter your name.',
            err_email='Please enter your e-mail.', err_email_fmt='Please check the e-mail address.',
            err_consent='We can only accept the form with your consent to the required items.',
            err_consent_opt='If you entered a department, job title or phone, please agree to the optional items, or leave those fields empty.',
            err_nda_files='If you want an NDA first, please do not attach drawings. Remove the attachments or untick the NDA box.',
            err_summary='Some fields need your attention; they are marked below.',
            err_ext='This file type cannot be sent: {name}', err_count='You can attach up to 5 files.',
            err_size='Attachments exceed 20 MB in total (now {mb} MB). Please e-mail large files after sending the form.',
            err_send='The form could not be sent. Please try again in a moment, or e-mail mjchoi@suseongsystems.com.',
            err_busy='Several requests came in a short time. Please try again in a few minutes.',
            err_invalid='Something in the form needs checking. Please review it and send it again.',
            err_offline='Online requests are being set up. For now, please e-mail mjchoi@suseongsystems.com.',
            sending='Sending… large attachments can take about a minute.',
            remove='Remove', mb='MB', kb='KB')),
}


def rfq_page(lang):
    l, d, t = L[lang], DATA[lang], RFQ_T[lang]
    root = l['root']
    path = '/rfq/'
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "ContactPage", "@id": url(lang, path) + "#page", "url": url(lang, path), "name": t['h1'],
         "inLanguage": l['lang'], "about": org_ref(lang)},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": l['home'], "item": url(lang, '/')},
            {"@type": "ListItem", "position": 2, "name": t['h1'], "item": url(lang, path)}]}]}
    dwg = f"{l['dwg']}-301{'-EN' if lang == 'en' else ''} · {PAGE_REV}"

    def tag(req):
        return f'<em class="req">{t["req"]}</em>' if req else f'<span class="opt">{t["opt"]}</span>'

    def field(key, label, req, ctrl, help_=None):
        hp = f'<p class="help" id="h-{key}">{help_}</p>' if help_ else ''
        return (f'<div class="field" data-f="{key}"><label for="f-{key}">{label}{tag(req)}</label>{hp}{ctrl}'
                f'<p class="err" id="e-{key}" hidden></p></div>')

    def text(key, req, max_, ph='', typ='text', auto='off', extra=''):
        desc = ' '.join(x for x in (f'h-{key}' if t.get(f'{key}_help') else '', f'e-{key}') if x)
        r = ' required aria-required="true"' if req else ''
        p = f' placeholder="{attr(ph)}"' if ph else ''
        return (f'<input id="f-{key}" name="{key}" type="{typ}" maxlength="{max_}" autocomplete="{auto}"{r}{p}'
                f' aria-describedby="{desc}"{extra}>')

    fields = [(k, d['biz'][k]['title']) for _, k, _ in SERVICES] + [('other', t['other'])]
    chips = ''.join(f'<label class="opt-chip"><input type="radio" name="field" value="{k}" required><span>{lab}</span></label>'
                    for k, lab in fields)
    scopes = ''.join(f'<label class="opt-chip"><input type="checkbox" name="scope" value="{k}"><span>{lab}</span></label>'
                     for k, lab in t['scopes'])
    sites = ''.join(f'<label class="opt-chip"><input type="radio" name="site" value="{k}"><span>{lab}</span></label>' for k, lab in t['sites'])
    points = ''.join(f'<li><b>{h}</b><span>{p}</span></li>' for h, p in t['points'])
    rows = ''.join(f'<div><dt>{h}</dt><dd>{p}</dd></div>' for h, p in t['consent_rows'])
    flow = ''.join(f'<li><b>{h}</b><span>{p}</span></li>' for h, p in t['flow'])
    reach = ''.join(f'<div><dt>{dt}</dt><dd><a href="{href}">{txt}</a></dd></div>' for dt, cls, href, txt in d['reach'][:3])
    msg = json.dumps(t['msg'], ensure_ascii=False).replace('</', '<\\/')

    form = f'''<form class="rfq-form" id="rfq-form" novalidate aria-label="{t['form_aria']}" data-endpoint="{attr(RFQ_ENDPOINT)}" data-lang="{lang}">
        <p class="form-alert" id="rfq-alert" role="alert" hidden></p>
        <fieldset class="sec">
          <legend><span class="no">01</span>{t['lg1']}</legend>
          <fieldset class="field" data-f="field" aria-describedby="e-field">
            <legend>{t['field']}{tag(True)}</legend>
            <div class="opt-set">{chips}</div>
            <p class="err" id="e-field" hidden></p>
          </fieldset>
          <fieldset class="field" data-f="scope">
            <legend>{t['scope']}{tag(False)}</legend>
            <p class="help">{t['scope_help']}</p>
            <div class="opt-set">{scopes}</div>
          </fieldset>
          {field('title', t['ttl'], True, text('title', True, 120, t['ttl_ph']))}
          {field('detail', t['detail'], True,
                 f'<textarea id="f-detail" name="detail" rows="7" maxlength="5000" required aria-required="true" placeholder="{attr(t["detail_ph"])}" aria-describedby="h-detail e-detail"></textarea>',
                 t['detail_help'])}
          <details class="more">
            <summary>{t['more']}<span class="opt">{t['opt']}</span></summary>
            <div class="more-grid">
              {field('volume', t['volume'], False, text('volume', False, 200, t['volume_ph']))}
              {field('due', t['due'], False, text('due', False, 100, t['due_ph']))}
              <fieldset class="field" data-f="site">
                <legend>{t['site']}</legend>
                <div class="opt-set">{sites}</div>
                <input id="f-region" name="region" type="text" maxlength="100" autocomplete="off" placeholder="{attr(t['region_ph'])}" aria-label="{attr(t['region_aria'])}">
              </fieldset>
              {field('makers', t['makers'], False, text('makers', False, 200, t['makers_ph']))}
            </div>
          </details>
          <div class="field" data-f="files">
            <span class="lab" id="l-files">{t['files']}{tag(False)}</span>
            <p class="help" id="h-files">{t['files_help']}</p>
            <div class="drop" id="drop">
              <label class="btn btn-line" for="f-files">{t['pick']}</label><span>{t['drop']}</span>
              <input id="f-files" type="file" multiple accept="{RFQ_ACCEPT}" aria-labelledby="l-files" aria-describedby="h-files e-files">
            </div>
            <ul class="file-list" id="file-list"></ul>
            <p class="err" id="e-files" hidden></p>
          </div>
          <div class="field" data-f="nda">
            <label class="check-row"><input id="f-nda" type="checkbox" name="nda" value="1" aria-describedby="h-nda e-nda"><span>{t['nda']}</span></label>
            <p class="help indent" id="h-nda">{t['nda_help']}</p>
            <p class="err" id="e-nda" hidden></p>
          </div>
        </fieldset>
        <fieldset class="sec">
          <legend><span class="no">02</span>{t['lg2']}</legend>
          <div class="pair">
            {field('company', t['company'], True, text('company', True, 100, auto='organization'))}
            {field('dept', t['dept'], False, text('dept', False, 100))}
          </div>
          <div class="pair">
            {field('name', t['name'], True, text('name', True, 50, auto='name'))}
            {field('position', t['position'], False, text('position', False, 50, auto='organization-title'))}
          </div>
          <div class="pair">
            {field('email', t['email'], True, text('email', True, 200, typ='email', auto='email', extra=' inputmode="email" spellcheck="false"'), t['email_help'])}
            {field('phone', t['phone'], False, text('phone', False, 40, typ='tel', auto='tel', extra=' inputmode="tel"'), t['phone_help'])}
          </div>
        </fieldset>
        <fieldset class="sec">
          <legend><span class="no">03</span>{t['lg3']}</legend>
          <dl class="consent-box">{rows}</dl>
          <p class="help">{t['consent_note'].format(root=root)}</p>
          <div class="field" data-f="consent">
            <label class="check-row strong"><input id="f-consent" type="checkbox" name="consent" value="1" required aria-required="true" aria-describedby="e-consent"><span>{t['consent']}<em class="req">{t['req']}</em></span></label>
            <p class="err" id="e-consent" hidden></p>
          </div>
          <div class="field" data-f="consent_opt">
            <label class="check-row"><input id="f-consent_opt" type="checkbox" name="consent_opt" value="1" aria-describedby="e-consent_opt"><span>{t['consent_opt']}<span class="opt">{t['opt']}</span></span></label>
            <p class="err" id="e-consent_opt" hidden></p>
          </div>
          <label class="check-row"><input type="checkbox" name="no_ai" value="1"><span>{t['no_ai']}</span></label>
        </fieldset>
        <div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
        <div class="submit-row">
          <button class="btn btn-brand" type="submit" id="rfq-send">{t['submit']}</button>
          <p class="help">{t['submit_note']}</p>
        </div>
        <p class="form-status" id="rfq-status" role="status" aria-live="polite"></p>
      </form>'''
    done = f'''<div class="rfq-done" id="rfq-done" tabindex="-1" hidden>
        <p class="kicker-l">RFQ</p>
        <h2>{t['done_h']}</h2>
        <p class="ref-no"><span>{t['done_id']}</span><b class="mono" id="rfq-id"></b></p>
        <p>{t['done_p1']}</p>
        <p>{t['done_p2']}</p>
        <p><button type="button" class="btn btn-line" id="rfq-again">{t['again']}</button></p>
      </div>'''
    s = head(lang, path, t['title'], t['desc'], ld) + header(lang, path, current='rfq')
    s += f'''<main id="top">
  <section class="page-head deep" aria-labelledby="page-h">
    <div class="wrap">
      {crumbs(lang, [(root, l['home']), (None, t['h1'])])}
      <p class="kicker">RFQ</p>
      <h1 id="page-h">{t['h1']}</h1>
      <p class="ph-lead">{t['lead']}</p>
      <ul class="ph-points">{points}</ul>
    </div>
  </section>
  <section class="band rfq">
    <div class="wrap rfq-grid">
      <div class="rfq-main">
      {form}
      {done}
      </div>
      <aside class="rfq-side">
        <section aria-labelledby="sd-flow"><h2 id="sd-flow">{t['side_flow']}</h2><ol class="flow">{flow}</ol></section>
        <section aria-labelledby="sd-cad"><h2 id="sd-cad">{t['side_cad']}</h2><p>{t['cad']}</p></section>
        <section aria-labelledby="sd-reach"><h2 id="sd-reach">{t['side_reach']}</h2><p class="who-s">{d['who']}</p><dl class="reach-s">{reach}</dl></section>
      </aside>
    </div>
  </section>
</main>
<script type="application/json" id="rfq-msg">{msg}</script>
<script src="/js/rfq.js" defer></script>
''' + footer(lang, dwg)
    return path, s


PRIV = {
    'ko': dict(
        title='개인정보처리방침 | 수성시스템스',
        desc='주식회사 수성시스템스 홈페이지와 견적 의뢰서의 개인정보처리방침.',
        h1='개인정보처리방침',
        lead='주식회사 수성시스템스(이하 ‘회사’)는 「개인정보 보호법」에 따라 정보주체의 개인정보를 보호하고 관련 고충을 빨리 처리할 수 있도록 다음과 같이 개인정보처리방침을 정해 공개합니다.',
        eff='시행일',
        sections=[
            ('1. 개인정보의 처리 목적',
             '<p>회사는 홈페이지 견적 의뢰서와 메일·전화 문의로 받은 개인정보를 다음 목적으로만 처리합니다. 목적이 바뀌면 미리 동의를 받습니다.</p>'
             '<ul><li>견적 의뢰 검토와 회신</li><li>기술 상담과 사양 확인 연락</li><li>견적·계약 진행에 필요한 연락</li></ul>'),
            ('2. 처리하는 개인정보 항목',
             '<div class="tbl"><table><thead><tr><th scope="col">구분</th><th scope="col">항목</th></tr></thead><tbody>'
             '<tr><td>견적 의뢰서 · 필수</td><td>회사명, 성함, 이메일</td></tr>'
             '<tr><td>견적 의뢰서 · 선택</td><td>부서, 직급, 전화번호</td></tr>'
             '<tr><td>함께 받는 정보</td><td>의뢰 내용과 첨부 파일에 들어 있는 정보</td></tr>'
             '</tbody></table></div>'
             '<p>홈페이지는 쿠키나 방문 분석 도구를 쓰지 않습니다. 다만 홈페이지를 열 때 호스팅(GitHub Pages)과 글꼴 제공(Google Fonts) 서버에 IP 주소 같은 접속 기록이 남을 수 있습니다.</p>'),
            ('3. 개인정보의 처리 및 보유 기간',
             '<ul><li>견적 의뢰 정보: 접수일로부터 3년</li><li>계약으로 이어진 경우: 거래와 사후관리(A/S)가 끝날 때까지</li>'
             '<li>상법·국세기본법 등 법령에 보존 의무가 있는 경우: 그 기간</li></ul>'),
            ('4. 개인정보의 파기 절차 및 방법',
             '<p>보유 기간이 끝나거나 처리 목적을 이루면 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 지우고, 종이 문서는 분쇄하거나 소각합니다.</p>'),
            ('5. 개인정보의 제3자 제공',
             '<p>회사는 정보주체의 개인정보를 제3자에게 제공하지 않습니다. 법령에 특별한 규정이 있는 경우는 예외로 합니다.</p>'),
            ('6. 개인정보 처리의 위탁과 국외 이전',
             '<p>회사는 견적 의뢰를 처리하려고 아래 업체의 서비스를 씁니다. 이 업체의 서버는 국외에 있어, 의뢰서를 보내면 개인정보가 국외로 이전됩니다.</p>'
             '<div class="tbl"><table><thead><tr><th scope="col">이전받는 자</th><th scope="col">이전 국가</th><th scope="col">위탁 업무</th><th scope="col">이전 항목·시기·방법</th><th scope="col">보유 기간</th></tr></thead><tbody>'
             '<tr><td>Google LLC<br><small>policies.google.com/privacy</small></td><td>미국 등 Google 데이터센터가 있는 국가</td>'
             '<td>견적 의뢰서 접수·보관(스프레드시트·드라이브), 접수 알림 메일 전송</td><td>의뢰서의 개인정보와 첨부 파일 · 의뢰서를 보낼 때 · 네트워크 전송</td><td>3항과 같음</td></tr>'
             '<tr><td>Anthropic PBC<br><small>www.anthropic.com/legal/privacy</small></td><td>미국</td>'
             '<td>견적 검토 보조(의뢰 내용 정리, 질의서·견적 초안 작성). ‘AI 도구 없이 검토’를 고른 의뢰와 NDA 요청 건은 보내지 않음</td><td>의뢰서의 개인정보와 첨부 파일 · 접수 후 검토할 때 · 네트워크 전송</td><td>해당 업체의 보관 정책에 따름</td></tr>'
             '</tbody></table></div>'
             '<p>국외 이전을 원하지 않으시면 온라인 의뢰서 대신 전화(053-586-6099)로 문의해 주세요. AI 도구 사용만 원하지 않으시면 의뢰서에서 ‘AI 보조 도구 없이 담당자가 직접 검토’에 표시해 주세요. 그 의뢰는 담당자만 봅니다.</p>'),
            ('7. 정보주체의 권리와 행사 방법',
             '<p>정보주체는 언제든 자신의 개인정보 열람, 정정, 삭제, 처리 정지를 요구할 수 있습니다. 아래 개인정보 보호책임자에게 메일이나 전화로 요청하시면 지체 없이 조치합니다. 대리인을 통해서도 요구할 수 있습니다.</p>'),
            ('8. 개인정보의 안전성 확보 조치',
             '<ul><li>접수 자료는 공개 링크 없이 회사 담당자 계정에만 보관합니다.</li><li>개인정보를 다루는 사람을 담당자로 한정합니다.</li>'
             '<li>홈페이지와 의뢰서 전송은 암호화된 연결(HTTPS)로만 이루어집니다.</li></ul>'),
            ('9. 개인정보 보호책임자',
             '<p>성명 최만진 · 직책 전무이사<br>전화 053-586-6099 · 이메일 mjchoi@suseongsystems.com</p>'),
            ('10. 권익침해 구제 방법',
             '<p>개인정보 침해에 대한 신고나 상담이 필요하면 아래 기관에 문의할 수 있습니다.</p>'
             '<ul><li>개인정보분쟁조정위원회: (국번 없이) 1833-6972 · www.kopico.go.kr</li><li>개인정보침해신고센터: (국번 없이) 118 · privacy.kisa.or.kr</li>'
             '<li>대검찰청: (국번 없이) 1301 · www.spo.go.kr</li><li>경찰청: (국번 없이) 182 · ecrm.police.go.kr</li></ul>'),
        ]),
    'en': dict(
        title='Privacy policy | Suseong Systems',
        desc='Privacy policy of Suseong Systems Co., Ltd. for its website and quote request form.',
        h1='Privacy policy',
        lead='Suseong Systems Co., Ltd. (“we”) handles personal information under the Personal Information Protection Act of Korea. This policy explains what we collect through this website and the quote request form, and how we handle it.',
        eff='Effective',
        sections=[
            ('1. Purpose',
             '<p>We use personal information from the quote request form, e-mails and calls only to review and answer quote requests, to discuss technical questions and specifications, and to contact you about a quotation or contract. If the purpose changes, we ask for your consent first.</p>'),
            ('2. What we collect',
             '<p>Required: company, name, e-mail. Optional: department, job title, phone. We also receive whatever you write in the request and its attachments.</p>'
             '<p>This website uses no cookies or analytics. When you open it, the hosting service (GitHub Pages) and the font service (Google Fonts) may log access data such as your IP address.</p>'),
            ('3. How long we keep it',
             '<p>Three years from the date of the request. If it leads to a contract, until the contract and after-sales service end. Longer only where a law (such as the Commercial Act or tax law) requires it.</p>'),
            ('4. Deletion',
             '<p>When the period ends or the purpose is met, we delete the information without delay: electronic files so that they cannot be recovered, paper by shredding.</p>'),
            ('5. Disclosure to third parties',
             '<p>We do not give your personal information to third parties, except where a law requires it.</p>'),
            ('6. Service providers and transfer abroad',
             '<p>We use the following services to handle quote requests. Their servers are outside Korea, so sending the form transfers your information abroad.</p>'
             '<ul><li><b>Google LLC</b> (United States and other countries with Google data centres): receiving and storing requests (Sheets, Drive) and sending notification e-mails. Data: the personal information and attachments in your request, sent over the network when you submit the form. Kept as in section 3.</li>'
             '<li><b>Anthropic PBC</b> (United States): AI assistance in reviewing requests (summaries, question lists, draft quotations). Requests marked “without AI tools” and requests asking for an NDA are not sent. Data: the same, sent over the network when we review the request. Kept under the provider’s retention policy.</li></ul>'
             '<p>If you do not want your information transferred abroad, please call us (+82-53-586-6099) instead of using the form. If you only object to AI tools, tick the box on the form; a person will then handle your request.</p>'),
            ('7. Your rights',
             '<p>You may ask at any time to see, correct or delete your personal information, or to stop its processing. Contact the privacy officer below; you may also act through a representative.</p>'),
            ('8. Security',
             '<ul><li>Requests are kept only in the company account of the person in charge, without public links.</li><li>Only the people in charge handle them.</li><li>The website and the form use encrypted connections (HTTPS).</li></ul>'),
            ('9. Privacy officer',
             '<p>CHOI Man-jin, Executive Director · +82-53-586-6099 · mjchoi@suseongsystems.com</p>'),
            ('10. Help and complaints (Korea)',
             '<ul><li>Personal Information Dispute Mediation Committee: 1833-6972 · www.kopico.go.kr</li><li>Personal Information Infringement Report Center: 118 · privacy.kisa.or.kr</li></ul>'),
        ]),
}


def privacy_page(lang):
    l, p = L[lang], PRIV[lang]
    root = l['root']
    path = '/privacy/'
    ld = {"@context": "https://schema.org", "@graph": [
        {"@type": "WebPage", "@id": url(lang, path) + "#page", "url": url(lang, path), "name": p['h1'],
         "inLanguage": l['lang'], "about": org_ref(lang)},
        {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": l['home'], "item": url(lang, '/')},
            {"@type": "ListItem", "position": 2, "name": p['h1'], "item": url(lang, path)}]}]}
    dwg = f"{l['dwg']}-302{'-EN' if lang == 'en' else ''} · {PAGE_REV}"
    body = ''.join(f'<section class="pp-sec" aria-labelledby="pp{i}"><h2 id="pp{i}">{h}</h2>{b}</section>'
                   for i, (h, b) in enumerate(p['sections'], 1))
    s = head(lang, path, p['title'], p['desc'], ld) + header(lang, path)
    s += f'''<main id="top">
  <section class="page-head deep" aria-labelledby="page-h">
    <div class="wrap">
      {crumbs(lang, [(root, l['home']), (None, p['h1'])])}
      <p class="kicker">PRIVACY</p>
      <h1 id="page-h">{p['h1']}</h1>
      <p class="ph-lead">{p['lead']}</p>
    </div>
  </section>
  <section class="band">
    <div class="wrap">
      <div class="pp">{body}<p class="pp-eff">{p['eff']}: {PRIVACY_DATE[lang]}</p></div>
    </div>
  </section>
</main>
''' + footer(lang, dwg)
    return path, s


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
    for build in (rfq_page, privacy_page):
        path, s = build(lang)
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
    lines += ['', f'### {"자주 묻는 질문" if lang == "ko" else "FAQ"}', f'- [{L[lang]["faq_h1"]}]({root}faq/)',
              f'- [{RFQ_T[lang]["h1"]}]({root}rfq/)', '',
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
