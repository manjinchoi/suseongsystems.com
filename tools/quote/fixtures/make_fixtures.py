#!/usr/bin/env python3
"""Writes the test workbooks of the quote importer (tools/quote/tests/import.test.js).

Run from the repository root:

    python3 -I tools/quote/fixtures/make_fixtures.py

The workbooks imitate quotations made by hand on the old standard form (sheets 견적갑 + 내역서): units written in
the 사양 column, a quantity format with the unit in it, mark-up formulas with fixed factors, labels with stray
spaces and the old spelling 代金指拂防法. Everything in them is invented: the sample quote of the unit tests plus one
line typed directly on the cover (현장 가설 / 작업 발판 외 / 1식 / 1,700,000); mark-ups 3 % and 7 %.

Eight files are written next to this script; every run writes the same bytes (fixed document dates and zip times) and
prints the sha256 of each file.

  legacy-normal            the form as people filled it in
  legacy-inserted-rows     two extra rows above both tables, an extra (empty) note row, a detail sheet named
                           '내 역 서': nothing is at the usual addresses
  legacy-overwritten       the subtotal of group 2 typed as a number 100 (천원) lower, the 合計金額 typed
  legacy-direct-row        the typed cover line has quantity 2 and unit price 850,000
  legacy-text-rows         group 2 holds two text-only rows and one row with a quantity but no price
  legacy-openpyxl-nocache  legacy-normal saved again by openpyxl: no cached formula values
  cowork-normal            the layout of the Cowork quotation skill (1SET blocks on the detail sheet, 안전관리비,
                           TRUNC), as Excel saves it
  cowork-nocache           cowork-normal as openpyxl writes it, which is how the skill writes its files
"""
import datetime
import hashlib
import io
import pathlib
import zipfile

import openpyxl
import xlsxwriter
from openpyxl.writer.excel import ExcelWriter

HERE = pathlib.Path(__file__).resolve().parent
STAMP = datetime.datetime(2026, 12, 3, 9, 0, 0)
ZIP_TIME = (1980, 1, 1, 0, 0, 0)
DATE_SERIAL = 46359  # 2026-12-03

COMPANY = {'name': '주식회사 예시기계', 'ceo': '홍길동', 'address': '가상시 예시구 시험로 1', 'tel': '000-0000-0000'}
HEADER = {
    'customer': '테스트산업(주)',
    'attention': '홍길동 책임 (생산기술팀)',
    'project': '조립라인 컨베이어 이설 공사',
    'delivery': '발주 후 8주',
    'place': '귀사 공장',
    'payment': '계약금 30%, 잔금 70%',
    'validity': '30일',
}
NOTES = [
    '▷ 인건비는 M/D(투입 인원 × 작업 일수) 기준이며 단가는 300,000원/일입니다.',
    '▷ 부가가치세 별도',
]
MGMT_RATE = 3
PROFIT_RATE = 7

# Detail groups: rows are (name, text of the 사양 column, quantity, quantity format, unit price in 천원).
GROUPS = [
    {'name': '설계', 'spec': 'M/D 기준', 'rows': [
        ('기구 설계', '2인 5일', 10, '#,##0', 300),
        ('제어 설계', '1인 6일', 6, '#,##0', 300),
    ]},
    {'name': '제작', 'spec': '컨베이어 L=18m', 'rows': [
        ('분리·이동', '1식', 1, '##\\식', 6400),
        ('구동부 재조립', '3.7kW 모터', 3, '#,##0"SET"', 1150),
        ('지지 프레임 보강', 'EA', 4, '#,##0', 780),
    ]},
]
# The line typed directly on the cover; it has no group in the detail sheet.
TYPED = {'name': '현장 가설', 'spec': '작업 발판 외', 'amount': 1700000}

# Extra rows of the variant legacy-text-rows inside group 2: (position among the group's rows, cells B..F).
TEXT_ROWS = [
    (1, ('※ 기존 컨베이어 철거·반출은 귀사 범위', None, None, None)),
    (3, ('(모터는 기존품 재사용)', None, None, None)),
    (4, ('예비 부품', 'EA', 2, None)),
]

AREA_ROWS = 11      # item rows of the cover table
NOTE_ROWS = 5       # rows of the 特記事項 block


def col(c):
    return 'ABCDEFGHI'[c]


def ref(r, c):
    """0-based row and column -> A1."""
    return f'{col(c)}{r + 1}'


def quoted(sheet):
    return f"'{sheet}'" if ' ' in sheet else sheet


def build(path, variant):
    inserted = variant == 'inserted-rows'
    top = 2 if inserted else 0          # extra rows above the cover table
    dtop = 2 if inserted else 0         # extra rows above the detail header
    detail_name = '내 역 서' if inserted else '내역서'

    wb = xlsxwriter.Workbook(str(path))
    wb.set_properties({'title': '견적서', 'created': STAMP})
    f = {
        'title': wb.add_format({'bold': True, 'font_size': 36, 'align': 'center'}),
        'bold': wb.add_format({'bold': True}),
        'date': wb.add_format({'num_format': 'yyyy"년" m"월" d"일"', 'align': 'left'}),
        'head': wb.add_format({'align': 'center', 'bg_color': '#99CC00', 'border': 1}),
        'cell': wb.add_format({'border': 1}),
        'center': wb.add_format({'border': 1, 'align': 'center'}),
        'acct': wb.add_format({'border': 1, 'num_format': '#,##0'}),
        'sum': wb.add_format({'border': 2, 'bold': True, 'align': 'center', 'bg_color': '#00FFFF'}),
        'sumv': wb.add_format({'border': 2, 'bold': True, 'num_format': '#,##0', 'bg_color': '#00FFFF'}),
        'total': wb.add_format({'border': 2, 'bold': True, 'align': 'center', 'bg_color': '#FF9900'}),
        'totalv': wb.add_format({'border': 2, 'bold': True, 'num_format': '#,##0', 'bg_color': '#FF9900'}),
        'note': wb.add_format({'border': 2, 'bold': True, 'font_color': '#FF0000', 'text_wrap': True}),
        'dtitle': wb.add_format({'bold': True, 'font_size': 14, 'underline': 1, 'align': 'center'}),
        'dhead': wb.add_format({'bold': True, 'align': 'center', 'bg_color': '#CCFFCC', 'border': 1}),
        'paren': wb.add_format({'border': 1, 'num_format': '##\\)', 'align': 'right'}),
        'int': wb.add_format({'border': 1, 'num_format': '#,##0'}),
        'yellow': wb.add_format({'border': 1, 'num_format': '#,##0', 'bg_color': '#FFFF00'}),
        'ea': wb.add_format({'border': 1, 'num_format': '##"EA"', 'align': 'center'}),
    }
    qty_formats = {}

    def qty_format(code):
        if code not in qty_formats:
            qty_formats[code] = wb.add_format({'border': 1, 'num_format': code, 'align': 'center'})
        return qty_formats[code]

    cover = wb.add_worksheet('견적갑')
    detail = wb.add_worksheet(detail_name)

    # ---- detail sheet ---------------------------------------------------------------------------------------
    groups = [dict(g, rows=list(g['rows'])) for g in GROUPS]
    if variant == 'text-rows':
        for at, cells in TEXT_ROWS:
            groups[1]['rows'].insert(at, ('text', cells))

    detail.merge_range(0, 0, 0, 6, '내   역   서', f['dtitle'])
    hr = 1 + dtop
    heads = ['NO', '품      명', '사양', '수량', '단 가 (천 원)', '금   액 (천  원)', '비  고']
    for c, label in enumerate(heads):
        detail.write_string(hr, c, label, f['dhead'])

    r = hr + 1
    subtotal_rows = []
    group_units = []
    for gi, group in enumerate(groups):
        no = gi + 1
        detail.write_number(r, 0, no, f['center'])
        detail.write_string(r, 1, f'{no}. {group["name"]}', f['bold'])
        r += 1
        first = r
        units = 0
        running = 0
        qty_sum = 0
        for row in group['rows']:
            if row[0] == 'text':
                name, spec, qty, price = row[1]
                detail.write_string(r, 1, name, f['cell'])
                if spec is not None:
                    detail.write_string(r, 2, spec, f['center'])
                if qty is not None:
                    running += 1
                    detail.write_number(r, 0, running, f['paren'])
                    detail.write_number(r, 3, qty, f['center'])
                    detail.write_formula(r, 5, f'={ref(r, 3)}*{ref(r, 4)}', f['int'], 0)
                r += 1
                continue
            name, spec, qty, code, price = row
            running += 1
            detail.write_number(r, 0, running, f['paren'])
            detail.write_string(r, 1, name, f['cell'])
            detail.write_string(r, 2, spec, f['center'])
            detail.write_number(r, 3, qty, qty_format(code))
            detail.write_number(r, 4, price, f['int'])
            detail.write_formula(r, 5, f'={ref(r, 3)}*{ref(r, 4)}', f['int'], qty * price)
            units += qty * price
            qty_sum += qty
            r += 1
        last = r - 1
        detail.write_string(r, 1, f'{no}. 소계', f['cell'])
        if gi == 0:
            # the old form summed the quantities of the first group and showed them as "EA"
            detail.write_formula(r, 3, f'=SUM({ref(first, 3)}:{ref(last, 3)})', f['ea'], qty_sum)
        if variant == 'overwritten' and gi == 1:
            units -= 100
            detail.write_number(r, 5, units, f['yellow'])
        else:
            detail.write_formula(r, 5, f'=SUM({ref(first, 5)}:{ref(last, 5)})', f['yellow'], units)
        subtotal_rows.append(r)
        group_units.append(units)
        r += 1
    total_row = r
    direct_units = sum(group_units)
    detail.write_string(r, 1, '총 소  계', f['cell'])
    detail.write_formula(r, 5, '=' + '+'.join(ref(s, 5) for s in subtotal_rows), f['yellow'], direct_units)
    r += 1
    detail.write_string(r, 1, 'GRAND TOTAL', f['cell'])
    detail.write_formula(r, 5, f'={ref(total_row, 5)}*1000', f['yellow'], direct_units * 1000)
    detail.set_column(0, 0, 6)
    detail.set_column(1, 1, 33)
    detail.set_column(2, 2, 14)
    detail.set_column(3, 6, 12)

    # ---- cover sheet ----------------------------------------------------------------------------------------
    cover.set_column(0, 0, 2.75)
    cover.set_column(1, 1, 6.25)
    cover.set_column(2, 3, 16)
    cover.set_column(4, 5, 4.75)
    cover.set_column(6, 8, 13)
    cover.merge_range(1, 1, 1, 8, '  見     積     書    ', f['title'])
    cover.write_string(3, 1, '西   紀 ')
    cover.merge_range(3, 2, 3, 3, DATE_SERIAL, f['date'])
    cover.merge_range(4, 1, 4, 4, f'{HEADER["customer"]}  貴中', None)
    cover.merge_range(5, 1, 5, 4, f'參    考 : {HEADER["attention"]}', None)
    cover.write_string(6, 1, '工事名 :', f['bold'])
    cover.merge_range(6, 2, 6, 5, HEADER['project'], f['bold'])
    cover.merge_range(7, 1, 7, 5, f'納      期 : {HEADER["delivery"]}', None)
    cover.merge_range(8, 1, 8, 5, f'引渡場所 : {HEADER["place"]}', None)
    cover.merge_range(9, 1, 9, 5, f'代金指拂防法 : {HEADER["payment"]}', None)
    cover.merge_range(10, 1, 10, 5, f'見積有效期間 : {HEADER["validity"]}', None)
    cover.write_string(7, 7, '대표이사')
    cover.write_string(7, 8, COMPANY['ceo'])
    cover.merge_range(8, 6, 8, 8, COMPANY['address'], None)
    cover.merge_range(9, 6, 9, 8, f'    T E L : {COMPANY["tel"]}', None)

    t0 = 13 + top                       # table header (two rows)
    first = t0 + 2                      # first item row
    rM = first + AREA_ROWS              # 관리비
    rP = rM + 1                         # 기업이윤
    rS = rP + 3                         # 소계 (two empty box rows before it)
    rT = rS + 1                         # 合計金額

    cover.merge_range(t0, 1, t0 + 1, 1, 'NO', f['head'])
    upper = [(2, '品         目'), (3, '規         格'), (6, '單   價'), (7, '金        額'), (8, '備     考')]
    lower = [(2, 'ITEM'), (3, 'DESCRIPTION SIZE'), (6, 'PRICE'), (7, 'AMOUNT'), (8, 'REMARK')]
    for c, label in upper:
        cover.write_string(t0, c, label, f['head'])
    for c, label in lower:
        cover.write_string(t0 + 1, c, label, f['head'])
    cover.merge_range(t0, 4, t0, 5, '數 量', f['head'])
    cover.merge_range(t0 + 1, 4, t0 + 1, 5, "Q'TY", f['head'])

    amounts = []
    for gi, group in enumerate(groups):
        rr = first + gi
        won = group_units[gi] * 1000
        cover.write_number(rr, 1, gi + 1, f['center'])
        cover.write_string(rr, 2, group['name'], f['cell'])
        cover.write_string(rr, 3, group['spec'], f['center'])
        cover.write_string(rr, 4, '식', f['center'])
        cover.write_number(rr, 5, 1, f['center'])
        cover.write_formula(rr, 6, f'={ref(rr, 7)}', f['acct'], won)
        link = f'={quoted(detail_name)}!{ref(subtotal_rows[gi], 5)}*1000'
        cover.write_formula(rr, 7, link, f['acct'], won)
        amounts.append(won)

    rr = first + len(groups)
    cover.write_number(rr, 1, len(groups) + 1, f['center'])
    cover.write_string(rr, 2, TYPED['name'], f['cell'])
    cover.write_string(rr, 3, TYPED['spec'], f['center'])
    cover.write_string(rr, 4, '식', f['center'])
    if variant == 'direct-row':
        cover.write_number(rr, 5, 2, f['center'])
        cover.write_number(rr, 6, TYPED['amount'] // 2, f['acct'])
        cover.write_formula(rr, 7, f'={ref(rr, 5)}*{ref(rr, 6)}', f['acct'], TYPED['amount'])
    else:
        cover.write_number(rr, 5, 1, f['center'])
        cover.write_number(rr, 6, TYPED['amount'], f['acct'])
        cover.write_number(rr, 7, TYPED['amount'], f['acct'])
    amounts.append(TYPED['amount'])
    for empty in range(rr + 1, rM):
        for c in range(1, 9):
            cover.write_blank(empty, c, None, f['cell'])

    direct = sum(amounts)
    base = f'SUM({ref(first, 7)}:{ref(first + 3, 7)})'      # the old form: only the first four item rows
    mgmt = direct * MGMT_RATE // 100
    profit = direct * PROFIT_RATE // 100
    for row, no, label, rate, won in [(rM, len(groups) + 2, '관리비', MGMT_RATE, mgmt),
                                      (rP, len(groups) + 3, ' 기업이윤', PROFIT_RATE, profit)]:
        cover.write_number(row, 1, no, f['center'])
        cover.write_string(row, 2, label, f['cell'])
        cover.write_string(row, 4, '%', f['center'])
        cover.write_number(row, 5, rate, f['center'])
        cover.write_formula(row, 7, f'={base}*0.0{rate}', f['acct'], won)
    subtotal = direct + mgmt + profit
    total = round(subtotal, -6)
    cover.merge_range(rS, 1, rS, 6, '소  계', f['sum'])
    cover.write_formula(rS, 7, f'=SUM({ref(first, 7)}:{ref(rS - 1, 7)})', f['sumv'], subtotal)
    cover.merge_range(rT, 1, rT, 6, '合      計      金      額', f['total'])
    if variant == 'overwritten':
        total = 21000000
        cover.write_number(rT, 7, total, f['totalv'])
    else:
        cover.write_formula(rT, 7, f'=ROUND(SUM({ref(rS, 7)}),-6)', f['totalv'], total)
    cover.merge_range(11, 1, 11, 6, '', None)
    cover.write_formula(11, 1, f'="合計金額 : "&TEXT({ref(rT, 7)},"#,##0")&"원정"', f['bold'],
                        f'合計金額 : {total:,}원정')
    cover.merge_range(11, 7, 11, 8, '', None)
    cover.write_formula(11, 7, f'={ref(rT, 7)}', f['totalv'], total)

    note_rows = NOTE_ROWS + (1 if inserted else 0)
    for i in range(note_rows):
        row = rT + 1 + i
        cover.merge_range(row, 1, row, 2, '特  記  事  項' if i == 0 else '', f['note'])
        cover.merge_range(row, 3, row, 8, NOTES[i] if i < len(NOTES) else '', f['note'])
    wb.close()


def resave_without_cache(source, target):
    """A workbook as openpyxl writes it: formulas kept, no cached values; fixed dates and zip times."""
    wb = openpyxl.load_workbook(source)
    wb.properties.created = STAMP
    wb.properties.modified = STAMP
    buffer = io.BytesIO()
    archive = zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED)
    ExcelWriter(wb, archive).save()
    with zipfile.ZipFile(io.BytesIO(buffer.getvalue())) as src, zipfile.ZipFile(target, 'w') as out:
        for info in src.infolist():
            entry = zipfile.ZipInfo(info.filename, ZIP_TIME)
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o600 << 16
            out.writestr(entry, src.read(info.filename))


# ---- quotations of the Cowork quotation skill ----------------------------------------------------------------------
# Cover lines sit under numbered group rows (a group of one line is that line); a line may take its unit price from a
# "1SET" block of the detail sheet (=내역서!E<TOTAL row>). A block lists the seven standard cost elements (those not
# used stay as empty rows) and its own extras, then SUB TOTAL and TOTAL. The mark-ups are taken on the direct cost
# without rounding and the total is cut to 10,000 won with TRUNC. Everything is invented.
COWORK_RATES = [('안전관리비', 3), ('관리비', 3), (' 기업이윤', 7)]
COWORK_NOTES = ['추가 사양 변경분은 별도 견적으로 진행함.', '부가가치세 별도']
COWORK_ELEMENTS = ['자재비', '레이져,절단', '구매품', '가공비', '후처리비', '조립,조정비', '기타잡자재비']
# Blocks in sheet order: rows are (element, spec, quantity per SET, unit price, remark).
COWORK_BLOCKS = {
    'roller': {'title': '제작비', 'desc': '가이드 롤러 및 축', 'rows': [
        ('자재비', 'SS400, S45C', 1, 90000, None),
        ('레이져,절단', None, 1, 40000, None),
        ('구매품', '베어링 6204', 4, 6500, None),
        ('가공비', None, 1, 120000, None),
        ('후처리비', '흑착색', 1, 15000, None),
        ('기타잡자재비', '볼트 외', 1, 9000, None),
    ]},
    'bracket': {'title': '제작비', 'desc': '시험 브래킷', 'rows': [
        ('자재비', 'SS400', 1, 35000, None),
        ('레이져,절단', None, 1, 12000, None),
        ('구매품', '우레탄 패드', 2, 4000, None),
        ('가공비', None, 1, 30000, None),
        ('후처리비', None, 1, 5000, ' 추정'),
        ('기타잡자재비', '볼트 외', 1, 3000, None),
    ]},
}
# Groups: lines are (item, spec, unit, quantity, unit price or block key, remark); a group of one line has no lines.
COWORK_GROUPS = [
    {'name': '장치 제작', 'lines': [
        ('가이드 롤러 교체', '롤러 φ60', 'SET', 3, 'roller', None),
        (None, '체인 커버', 'EA', 2, 45000, None),
        ('시험 브래킷 추가', None, 'SET', 2, 'bracket', None),
    ]},
    {'name': '설계', 'spec': None, 'unit': 'M/D', 'qty': 2, 'price': 300000, 'remark': None},
    {'name': '가상 부대비', 'spec': '시험용 지그 대여', 'unit': '식', 'qty': 1, 'price': 170000, 'remark': '가상 비고'},
    {'name': '현장 설치·시운전', 'spec': '2인 2일', 'unit': 'M/D', 'qty': 4, 'price': 300000, 'remark': None},
]
COWORK_FAX = '000-0000-0001'


def hangul_amount(n):
    """3550000 -> '삼백오십오만' (what NUMBERSTRING(n, 1) writes)."""
    digits = '영일이삼사오육칠팔구'
    out = ''
    for i, big in enumerate(['', '만', '억', '조']):
        part = n // 10000 ** i % 10000
        if part == 0:
            continue
        text = ''.join(digits[part // 10 ** j % 10] + small
                       for j, small in [(3, '천'), (2, '백'), (1, '십'), (0, '')] if part // 10 ** j % 10)
        out = text + big + out
    return out or '영'


def build_cowork(path):
    """The Cowork layout as Excel saves it (cached values); every formula is the one the skill writes."""
    wb = xlsxwriter.Workbook(str(path))
    wb.set_properties({'title': '견적서', 'created': STAMP})
    f = {
        'title': wb.add_format({'bold': True, 'font_size': 36, 'align': 'center'}),
        'date': wb.add_format({'num_format': '[$-F800]dddd, mmmm dd, yyyy', 'align': 'left'}),
        'bold': wb.add_format({'bold': True}),
        'brand': wb.add_format({'bold': True, 'font_size': 16, 'align': 'center'}),
        'head': wb.add_format({'align': 'center', 'bg_color': '#99CC00', 'border': 1}),
        'cell': wb.add_format({'border': 1}),
        'num': wb.add_format({'border': 1, 'num_format': '_-* #,##0_-;\\-* #,##0_-;_-* \\-_-;_-@_-'}),
        'sum': wb.add_format({'border': 1, 'bold': True, 'align': 'center', 'bg_color': '#00FFFF'}),
        'sumv': wb.add_format({'border': 1, 'bold': True, 'num_format': '#,##0', 'bg_color': '#00FFFF'}),
        'total': wb.add_format({'border': 1, 'bold': True, 'align': 'center', 'bg_color': '#FF9900'}),
        'totalv': wb.add_format({'border': 1, 'bold': True, 'num_format': '#,##0', 'bg_color': '#FF9900'}),
        'note': wb.add_format({'border': 1, 'bold': True}),
        'dtitle': wb.add_format({'bold': True, 'font_size': 18, 'align': 'center'}),
        'dhead': wb.add_format({'bold': True, 'align': 'center', 'bg_color': '#CCFFCC', 'border': 1}),
        'dsum': wb.add_format({'border': 1, 'bold': True, 'num_format': '#,##0', 'align': 'center'}),
        'dtotal': wb.add_format({'border': 1, 'bold': True, 'num_format': '#,##0', 'bg_color': '#FFFF00'}),
    }
    cover = wb.add_worksheet('견적갑')
    detail = wb.add_worksheet('내역서')

    # ---- detail sheet: one block per key, then the cell each cover line takes its unit price from -------------------
    detail.merge_range(0, 0, 0, 6, '내   역   서', f['dtitle'])
    for c, label in enumerate(['NO', '품      명', '사양', '수량', '단 가', '금   액 (원)', '비  고']):
        detail.write_string(1, c, label, f['dhead'])
    links = {}
    r = 2
    for bi, (key, block) in enumerate(COWORK_BLOCKS.items(), start=1):
        detail.write_number(r, 0, bi, f['cell'])
        detail.write_string(r, 1, block['title'], f['bold'])
        detail.write_string(r, 2, block['desc'], f['cell'])
        r += 1
        named = {row[0]: row for row in block['rows']}
        rows = [named.get(name, (name, None, None, None, None)) for name in COWORK_ELEMENTS]
        rows += [row for row in block['rows'] if row[0] not in COWORK_ELEMENTS]
        top = r
        set_won = 0
        for i, (name, spec, qty, price, remark) in enumerate(rows, start=1):
            detail.write_number(r, 0, i, f['cell'])
            detail.write_string(r, 1, name, f['cell'])
            for c, value in [(2, spec), (3, qty), (4, price), (6, remark)]:
                if value is None:
                    detail.write_blank(r, c, None, f['cell'])
                elif isinstance(value, str):
                    detail.write_string(r, c, value, f['cell'])
                else:
                    detail.write_number(r, c, value, f['num'] if c == 4 else f['cell'])
            amount = (qty or 0) * (price or 0)
            detail.write_formula(r, 5, f'=IFERROR({ref(r, 4)}*{ref(r, 3)},0)', f['num'], amount)
            set_won += amount
            r += 1
        detail.write_string(r, 1, 'SUB TOTAL', f['dsum'])
        detail.write_string(r, 3, '1SET', f['dsum'])
        detail.write_formula(r, 5, f'=SUM({ref(top, 5)}:{ref(r - 1, 5)})', f['dsum'], set_won)
        detail.write_string(r + 1, 1, 'TOTAL', f['dtotal'])
        detail.write_formula(r + 1, 4, f'={ref(r, 5)}', f['dtotal'], set_won)
        links[key] = (ref(r + 1, 4), set_won)
        r += 2
    detail.set_column(0, 0, 5.8)
    detail.set_column(1, 1, 20)
    detail.set_column(2, 2, 24.7)
    detail.set_column(3, 6, 12)

    # ---- cover sheet --------------------------------------------------------------------------------------------
    for c, width in enumerate([2.8, 6.2, 17.6, 15.6, 4.8, 4.8, 13.0, 14.7, 12.1]):
        cover.set_column(c, c, width)
    cover.merge_range(1, 1, 1, 8, '  見     積     書    ', f['title'])
    cover.write_string(3, 1, '西   紀 ')
    cover.merge_range(3, 2, 3, 4, DATE_SERIAL, f['date'])
    cover.merge_range(3, 6, 4, 8, COMPANY['name'], f['brand'])
    cover.write_string(4, 1, f' {HEADER["customer"]} 貴中')
    cover.write_string(5, 1, f'參    考 : {HEADER["attention"]}')
    cover.write_string(6, 1, '工事名 :', f['bold'])
    cover.merge_range(6, 2, 6, 5, ' ' + HEADER['project'], f['bold'])
    cover.write_string(7, 1, f'納      期 : {HEADER["delivery"]}')
    cover.write_string(8, 1, f'引渡場所 : {HEADER["place"]}')
    cover.write_string(9, 1, f'代金指拂防法 : {HEADER["payment"]}')
    cover.write_string(10, 1, f'見積有效期間 : {HEADER["validity"]}')
    cover.write_string(9, 8, COMPANY['tel'])
    cover.write_string(10, 8, COWORK_FAX)

    cover.merge_range(13, 1, 14, 1, 'NO', f['head'])
    for c, upper, lower in [(2, '品         目', 'ITEM'), (3, '規         格', 'DESCRIPTION SIZE'),
                            (6, '單   價', 'PRICE'), (7, '金        額', 'AMOUNT'), (8, '備     考', 'REMARK')]:
        cover.write_string(13, c, upper, f['head'])
        cover.write_string(14, c, lower, f['head'])
    cover.merge_range(13, 4, 13, 5, '數 量', f['head'])
    cover.merge_range(14, 4, 14, 5, "Q'TY", f['head'])

    first = 15
    r = first
    direct = 0
    for no, group in enumerate(COWORK_GROUPS, start=1):
        lines = group.get('lines')
        if lines is None:
            lines = [(group['name'], group['spec'], group['unit'], group['qty'], group['price'], group['remark'])]
        else:
            cover.write_number(r, 1, no, f['cell'])
            cover.write_string(r, 2, group['name'], f['cell'])
            r += 1
        for k, (item, spec, unit, qty, price, remark) in enumerate(lines):
            if k == 0 and 'lines' not in group:
                cover.write_number(r, 1, no, f['cell'])
            for c, value in [(2, item), (3, spec), (4, unit), (8, remark)]:
                if value is not None:
                    cover.write_string(r, c, value, f['cell'])
            cover.write_number(r, 5, qty, f['cell'])
            if isinstance(price, str):
                cell, unit_won = links[price]
                cover.write_formula(r, 6, f'=내역서!{cell}', f['num'], unit_won)
            else:
                unit_won = price
                cover.write_number(r, 6, price, f['num'])
            cover.write_formula(r, 7, f'={ref(r, 6)}*{ref(r, 5)}', f['num'], unit_won * qty)
            direct += unit_won * qty
            r += 1
    sub = max(r, first + 14)                    # the row of the direct cost
    for rr in range(r, sub):
        for c in range(1, 9):
            cover.write_blank(rr, c, None, f['cell'])
    cover.write_formula(sub, 7, f'=SUM({ref(first, 7)}:{ref(sub - 1, 7)})', f['num'], direct)
    rr = sub + 1
    subtotal = direct
    for no, (name, rate) in enumerate(COWORK_RATES, start=len(COWORK_GROUPS) + 1):
        cover.write_number(rr, 1, no, f['cell'])
        cover.write_string(rr, 2, name, f['cell'])
        cover.write_string(rr, 4, '%', f['cell'])
        cover.write_number(rr, 5, rate, f['cell'])
        won = direct * rate / 100
        cover.write_formula(rr, 7, f'={ref(sub, 7)}*{ref(rr, 5)}%', f['num'], won)
        subtotal += won
        rr += 1
    s_row, t_row = rr + 2, rr + 3
    total = int(subtotal // 10000 * 10000)
    cover.merge_range(s_row, 1, s_row, 6, '소  계', f['sum'])
    cover.write_formula(s_row, 7, f'=SUM({ref(sub, 7)}:{ref(rr - 1, 7)})', f['sumv'], subtotal)
    cover.merge_range(t_row, 1, t_row, 6, '合      計      金      額', f['total'])
    cover.write_formula(t_row, 7, f'=TRUNC({ref(s_row, 7)},-4)', f['totalv'], total)
    for i in range(max(5, len(COWORK_NOTES))):
        row = t_row + 1 + i
        if i == 0:
            cover.merge_range(row, 1, row, 2, '特  記  事  項', f['note'])
        elif i == 1:
            cover.merge_range(row, 1, row + max(5, len(COWORK_NOTES)) - 2, 2, '', f['note'])
        cover.merge_range(row, 3, row, 8, f' ▷{COWORK_NOTES[i]}' if i < len(COWORK_NOTES) else '', f['note'])
    words = hangul_amount(total)
    cover.merge_range(11, 1, 11, 6, '', None)
    cover.write_formula(11, 1, f'="合計金額 : "&IFERROR(NUMBERSTRING({ref(t_row, 7)},1),"{words}")&"원정(VAT별도)"',
                        f['bold'], f'合計金額 : {words}원정(VAT별도)')
    cover.merge_range(11, 7, 11, 8, '', None)
    cover.write_formula(11, 7, f'={ref(t_row, 7)}', f['totalv'], total)
    wb.close()


def main():
    names = ['normal', 'inserted-rows', 'overwritten', 'direct-row', 'text-rows']
    written = []
    for name in names:
        path = HERE / f'legacy-{name}.xlsx'
        build(path, name)
        written.append(path)
    nocache = HERE / 'legacy-openpyxl-nocache.xlsx'
    resave_without_cache(HERE / 'legacy-normal.xlsx', nocache)
    written.append(nocache)
    cowork = HERE / 'cowork-normal.xlsx'
    build_cowork(cowork)
    written.append(cowork)
    cowork_nocache = HERE / 'cowork-nocache.xlsx'
    resave_without_cache(cowork, cowork_nocache)
    written.append(cowork_nocache)
    for path in written:
        print(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}')


if __name__ == '__main__':
    main()
