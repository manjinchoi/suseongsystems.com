#!/usr/bin/env python3
"""Writes the test workbooks of the quote importer (tools/quote/tests/import.test.js).

Run from the repository root:

    python3 -I tools/quote/fixtures/make_fixtures.py

The workbooks imitate quotations made by hand on the old standard form (sheets 견적갑 + 내역서): units written in
the 사양 column, a quantity format with the unit in it, mark-up formulas with fixed factors, labels with stray
spaces and the old spelling 代金指拂防法. Everything in them is invented: the sample quote of the unit tests plus one
line typed directly on the cover (현장 가설 / 작업 발판 외 / 1식 / 1,700,000); mark-ups 3 % and 7 %.

Fourteen files are written next to this script; every run writes the same bytes (fixed document dates and zip times) and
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
  cowork-flat              the other layout Cowork writes (cover 견적서, flat detail sheet in 천원 with sections A. B.
                           C., mark-ups rounded to 천원, proposal rounded to 100,000 won); one cover line per section
  cowork-flat-summary      the same layout with sections Ⅰ. Ⅱ. Ⅲ., cover lines that sum several sections, no
                           안전관리비, amounts taken from extra sheets and mark-ups whose rounding shows
  cowork-std               the standard form of the Cowork skill from 2026-12-09: a summary block above the detail
                           table, unit lines whose unit price is the sum of the 1 SET rows below them (세부 금액
                           column), rates in the 단가 column of the mark-up rows, cover lines under section lines
  cowork-std-nocache       cowork-std as openpyxl writes it (no cached values: SUBTOTAL has to be worked out)
"""
import datetime
import hashlib
import io
import math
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


# ---- Cowork quotations on a flat detail sheet -----------------------------------------------------------------------
# The other layout Cowork writes: a cover sheet named 견적서 (labels on the left, the supplier block on the right,
# the 合計金額 sentence above the table, amounts in 천원) and a flat detail sheet: sections (a marker 'Ⅰ.' or 'A.'
# with the section subtotal on its own row), numbered work lines with a 단위 column, then the direct cost, the mark-ups
# rounded to whole 천원 with their rates in the labels, the sum and the proposal rounded to 100,000 won. Quantities or
# prices may come from extra sheets. Everything is invented.
# Sections: rows are (name, spec, quantity or (sheet, cell, cached), unit, unit price in 천원 or (sheet, cell, cached),
# remark); a row of one text is a text row.
FLAT_SECTIONS = {
    'lines': [
        ('A', '기구 설계', [
            ('설계 검토 · 기준서', '사양서 검토', 2, 'M/D', 300, '기존 도면 기준'),
            ('LAYOUT · GA', '평면 · 정면', 3, 'M/D', 300, None),
        ]),
        ('B', '제작 · 조립', [
            ('프레임 제작', 'SS400 □100', 4, 'EA', 187.5, None),
            ('구동부 재조립', '3.7kW 모터', 2, 'SET', 425, None),
            ('※ 도장 색상은 귀사 표준',),
            ('현장 설치 · 시운전', '2인 3일', 6, 'M/D', 300, None),
        ]),
        ('C', '운송', [
            ('운송', '5톤 카고 1대', 1, '식', ('출장내역', 'D4', 100), None),
        ]),
    ],
    'summary': [
        ('Ⅰ', '기본 설계', [
            ('사양 검토', '사양서 20쪽', 1.5, 'M/D', 300, '가상 비고'),
            ('LAYOUT', '평면 · 정면', 2.5, 'M/D', 300, None),
        ]),
        ('Ⅱ', '제작도', [
            ('프레임 부품도', '가공품 부품도', ('수량근거', 'C3', 3), 'M/D', 300, '추정 — 수량근거 시트'),
        ]),
        ('Ⅲ', '현지 출장', [
            ('① 초기 현장 조사', ('출장내역', '2명 × 3일'), 1, '식', ('출장내역', 'D4', 1234.5), '출장내역 참조'),
        ]),
    ],
}
# Cover lines of the variant 'lines': one per section, priced from its subtotal (name, spec, remark). As Cowork
# writes them, a name may repeat the section's marker and wrap with an indent, and a remark may point at the section
# on its first line.
FLAT_COVER_LINES = [('A. 기구\n    설계', '승인도\n포함', '내역서 A\n(설계 5.0 M/D)'), ('제작 · 조립', '프레임 · 구동부', '내역서 B'),
                    ('운송', '5톤 카고', '가상 비고')]
FLAT_RATES = {'lines': [('안전관리비', 1.5), ('관리비', 3), ('기업이윤', 7)], 'summary': [('관리비', 3), ('기업이윤', 7)]}
FLAT_NOTES = {'lines': ['1. 본 견적은 가상 자료로 만든 시험용입니다.', '2. 부가가치세 별도'], 'summary': ['1. 가상 견적입니다.']}
FLAT_FOOTNOTES = {'lines': ['※ M/D 단가 — 설계 · 설치 300천원 (가상)', '※ 노란 칸을 바꾸면 합계가 다시 계산됩니다.'],
                  'summary': ['※ 제작도 수량(M/D)은 수량근거 시트에서 옵니다.']}


def excel_round(x, digits=0):
    """ROUND of Excel for digits <= 0: halves away from zero."""
    unit = 10 ** -digits
    return math.floor(abs(x) / unit + 0.5 + 1e-9) * unit * (1 if x >= 0 else -1)


def build_cowork_flat(path, variant):
    """The flat Cowork layout as Excel saves it (cached values)."""
    wb = xlsxwriter.Workbook(str(path))
    wb.set_properties({'title': '견적서', 'created': STAMP})
    f = {
        'title': wb.add_format({'bold': True, 'font_size': 24, 'align': 'center'}),
        'label': wb.add_format({'bold': True, 'align': 'center', 'border': 1}),
        'cell': wb.add_format({'border': 1}),
        'wrap': wb.add_format({'border': 1, 'text_wrap': True, 'align': 'center'}),
        'num': wb.add_format({'border': 1, 'num_format': '#,##0.0'}),
        'sum': wb.add_format({'border': 1, 'bold': True, 'num_format': '#,##0'}),
        'section': wb.add_format({'border': 1, 'bold': True, 'bg_color': '#DDEBF7'}),
    }
    cover = wb.add_worksheet('견적서')
    detail = wb.add_worksheet('내역서')
    extra = {'수량근거': wb.add_worksheet('수량근거'), '출장내역': wb.add_worksheet('출장내역')}
    extra['수량근거'].write_string(0, 0, '수 량 근 거')
    extra['수량근거'].write_string(2, 1, '프레임 부품도 (종)')
    extra['수량근거'].write_number(2, 2, 3)
    extra['출장내역'].write_string(0, 0, '출 장 내 역')
    extra['출장내역'].write_number(3, 1, 2)
    extra['출장내역'].write_number(3, 2, 3)
    extra['출장내역'].write_number(3, 3, 1234.5 if variant == 'summary' else 100)

    # ---- detail sheet ----------------------------------------------------------------------------------------------
    detail.write_string(0, 2, f'내 역 서  — {HEADER["project"]}')
    for c, label in enumerate(['NO.', '품목 / 작업항목', '규격 / 내용', '수량', '단위', '단가', '금액', '비고']):
        detail.write_string(2, c, label, f['label'])
    r = 3
    no = 0
    section_rows = []
    for marker, name, rows in FLAT_SECTIONS[variant]:
        head = r
        r += 1
        units = 0
        md = 0
        for row in rows:
            if len(row) == 1:
                detail.write_string(r, 1, row[0])
                r += 1
                continue
            no += 1
            item, spec, qty, unit, price, remark = row
            detail.write_number(r, 0, no, f['cell'])
            detail.write_string(r, 1, item, f['cell'])
            if isinstance(spec, tuple):
                detail.write_formula(r, 2, f"='{spec[0]}'!$B$4&\"명 × \"&'{spec[0]}'!$C$4&\"일\"", f['cell'], spec[1])
            else:
                detail.write_string(r, 2, spec, f['cell'])
            if isinstance(qty, tuple):
                detail.write_formula(r, 3, f"='{qty[0]}'!${qty[1][0]}${qty[1][1:]}", f['num'], qty[2])
                qty = qty[2]
            else:
                detail.write_number(r, 3, qty, f['num'])
            detail.write_string(r, 4, unit, f['cell'])
            if isinstance(price, tuple):
                detail.write_formula(r, 5, f"='{price[0]}'!${price[1][0]}${price[1][1:]}", f['num'], price[2])
                price = price[2]
            else:
                detail.write_number(r, 5, price, f['num'])
            detail.write_formula(r, 6, f'={ref(r, 3)}*{ref(r, 5)}', f['num'], qty * price)
            if remark:
                detail.write_string(r, 7, remark, f['cell'])
            units += qty * price
            md += qty if unit == 'M/D' else 0
            r += 1
        detail.merge_range(head, 0, head, 5, f'{marker}. {name}', f['section'])
        detail.write_formula(head, 6, f'=SUBTOTAL(9,{ref(head + 1, 6)}:{ref(r - 1, 6)})', f['sum'], units)
        detail.write_formula(head, 7, f'="소계  ("&TEXT({md},"0.0")&" M/D)"', f['cell'], f'소계  ({md:.1f} M/D)')
        section_rows.append((head, units))
    last = r - 1

    def tail(label, formula, value, remark=None):
        nonlocal r
        detail.merge_range(r, 0, r, 5, label, f['label'])
        detail.write_formula(r, 6, formula, f['sum'], value)
        if remark:
            detail.write_string(r, 7, remark, f['cell'])
        r += 1
        return r - 1

    split = None
    if variant == 'summary':
        (h1, u1), (h2, u2), (h3, u3) = section_rows
        design_row = tail('설 계 비 소 계 (Ⅰ ~ Ⅱ)', f'={ref(h1, 6)}+{ref(h2, 6)}', u1 + u2)
        travel_row = tail('출 장 비 소 계 (Ⅲ)', f'={ref(h3, 6)}', u3)
        split = (design_row, u1 + u2, travel_row)
    direct = sum(units for _, units in section_rows)
    d_row = tail('직 접 비 소 계', f'=SUBTOTAL(9,{ref(3, 6)}:{ref(last, 6)})', direct)
    marks = []
    for name, rate in FLAT_RATES[variant]:
        spaced = ' '.join(name)
        won = excel_round(direct * rate / 100)
        marks.append((name, rate, tail(f'{spaced} (직접비 × {rate:g}%)', f'=ROUND({ref(d_row, 6)}*{rate / 100:g},0)', won,
                                       '현장 작업' if name == '안전관리비' else None), won))
    total = direct + sum(won for *_, won in marks)
    s_row = tail('합 계 (VAT 별도)', '=' + '+'.join(ref(row, 6) for row in [d_row] + [m[2] for m in marks]), total)
    proposal = excel_round(total, -2)
    p_row = tail('제 안 가 (십만원 단위 반올림)', f'=ROUND({ref(s_row, 6)},-2)', proposal, '관리비 · 이윤 포함')
    if split:
        design_row, design_units, _ = split
        first = excel_round(proposal * design_units / direct, -2)
        tail('제안가 구분 ① 설계비 (관리비 · 이윤 포함)',
             f'=IF({ref(d_row, 6)}=0,0,ROUND({ref(p_row, 6)}*{ref(design_row, 6)}/{ref(d_row, 6)},-2))', first)
        tail('제안가 구분 ② 출장비 (관리비 · 이윤 포함)', f'={ref(p_row, 6)}-{ref(r - 1, 6)}', proposal - first)
    r += 1
    for note in FLAT_FOOTNOTES[variant]:
        detail.merge_range(r, 0, r, 7, note, None)
        r += 1
    detail.set_column(0, 0, 6)
    detail.set_column(1, 2, 26)
    detail.set_column(3, 7, 11)

    # ---- cover sheet -----------------------------------------------------------------------------------------------
    cover.merge_range(0, 0, 0, 7, '見     積     書', f['title'])
    cover.merge_range(1, 0, 1, 7, '(QUOTATION)', None)
    left = [('수      신', f'{HEADER["customer"]}  귀중'), ('參      考', HEADER['attention']),
            ('工  事  名', HEADER['project']), ('納      期', HEADER['delivery']), ('代金支拂方法', HEADER['payment']),
            ('見積有效期間', HEADER['validity'])]
    if variant == 'summary':
        left = [entry for entry in left if entry[0] != '參      考']
    right = [('見積日字', '2026. 12. 03'), ('見 積 番 號', '가상-0001'), ('供 給 者', COMPANY['name']),
             ('代表理事', COMPANY['ceo']), ('住      所', COMPANY['address']), ('擔  當  者', '가상 담당자')]
    for i, ((label, value), (rlabel, rvalue)) in enumerate(zip(left, right)):
        cover.merge_range(3 + i, 0, 3 + i, 1, label, f['label'])
        cover.merge_range(3 + i, 2, 3 + i, 4, value, f['cell'])
        cover.write_string(3 + i, 5, rlabel, f['label'])
        cover.merge_range(3 + i, 6, 3 + i, 7, rvalue, f['cell'])
    cover.merge_range(10, 0, 10, 1, '合 計 金 額', f['label'])
    cover.merge_range(10, 2, 10, 7, '', f['cell'])
    cover.write_formula(10, 2, f'="一金  "&TEXT(\'내역서\'!{ref(p_row, 6)}*1000,"#,##0")&" 원整 (VAT 別途)"', f['cell'],
                        f'一金  {int(proposal * 1000):,} 원整 (VAT 別途)')
    for c, label in enumerate(['NO.', '品 目 / ITEM', '規 格 / DESCRIPTION, SIZE', "數量\nQ'TY", '單位\nUNIT',
                               '單 價 / PRICE\n(천원)', '金 額 / AMOUNT\n(천원)', '備 考 / REMARK']):
        cover.write_string(12, c, label, f['wrap'])
    r = 13
    if variant == 'lines':
        lines = [(name, spec, remark, 1, '식', head, units)
                 for (name, spec, remark), (head, units) in zip(FLAT_COVER_LINES, section_rows)]
    else:
        design_row, design_units, travel_row = split
        md = sum(row[2] if not isinstance(row[2], tuple) else row[2][2]
                 for _, _, rows in FLAT_SECTIONS['summary'][:2] for row in rows if len(row) > 1 and row[3] == 'M/D')
        lines = [('설계비', f'승인도 {md:.1f} M/D 외', '내역서 Ⅰ ~ Ⅱ', md, 'M/D', design_row, design_units),
                 ('출장비', '① 초기 현장 조사 2명 × 3일', '내역서 Ⅲ · 출장내역', 1, '식', travel_row, direct - design_units)]
    first = r
    for no, (name, spec, remark, qty, unit, source_row, units) in enumerate(lines, start=1):
        cover.write_number(r, 0, no, f['cell'])
        cover.write_string(r, 1, name, f['cell'])
        cover.write_string(r, 2, spec, f['cell'])
        cover.write_number(r, 3, qty, f['num'])
        cover.write_string(r, 4, unit, f['cell'])
        if qty == 1:
            cover.write_formula(r, 5, f"='내역서'!{ref(source_row, 6)}", f['num'], units)
            cover.write_formula(r, 6, f'={ref(r, 5)}*{ref(r, 3)}', f['num'], units)
        else:
            cover.write_formula(r, 5, f'=IF({ref(r, 3)}=0,0,{ref(r, 6)}/{ref(r, 3)})', f['num'], units / qty)
            cover.write_formula(r, 6, f"='내역서'!{ref(source_row, 6)}", f['num'], units)
        cover.write_string(r, 7, remark, f['cell'])
        r += 1
    cover.merge_range(r, 0, r, 5, '直 接 費 小 計', f['label'])
    cover.write_formula(r, 6, f'=SUM({ref(first, 6)}:{ref(r - 1, 6)})', f['sum'], direct)
    r += 1
    rates = dict((name, rate) for name, rate, *_ in marks)
    by_name = {name: (row, won) for name, _, row, won in marks}
    if '안전관리비' in rates:
        cover.merge_range(r, 0, r, 5, f'安全管理費 {rates["안전관리비"]:g}%', f['label'])
        cover.write_formula(r, 6, f"='내역서'!{ref(by_name['안전관리비'][0], 6)}", f['sum'], by_name['안전관리비'][1])
        r += 1
    cover.merge_range(r, 0, r, 5, f'管理費 {rates["관리비"]:g}% + 企業利潤 {rates["기업이윤"]:g}%', f['label'])
    cover.write_formula(r, 6, f"='내역서'!{ref(by_name['관리비'][0], 6)}+'내역서'!{ref(by_name['기업이윤'][0], 6)}",
                        f['sum'], by_name['관리비'][1] + by_name['기업이윤'][1])
    r += 1
    cover.merge_range(r, 0, r, 5, '合 計 (VAT 別途, 十萬원 단위 端數調整)', f['label'])
    cover.write_formula(r, 6, f"='내역서'!{ref(p_row, 6)}", f['sum'], proposal)
    r += 2
    cover.merge_range(r, 0, r, 7, '特 記 事 項', f['label'])
    r += 1
    for note in FLAT_NOTES[variant]:
        cover.merge_range(r, 0, r, 7, note, None)
        r += 1
    cover.merge_range(r + 1, 0, r + 1, 7, f'{COMPANY["name"]}   대표이사  {COMPANY["ceo"]}', None)
    cover.set_column(0, 0, 6)
    cover.set_column(1, 2, 24)
    cover.set_column(3, 7, 11)
    wb.close()


# The 2026-12 standard form. Sections: (marker, name, summary text, lines); a line is (name, spec, qty, unit, price in
# 천원, remark) or, for a unit line, (name, spec, qty, unit, None, remark, [(element, spec, qty, unit, price)]).
STD_SECTIONS = [
    ('A', '설계', '기구 설계 8 M/D', [
        ('기구 설계', '2명 × 4일', 8, 'M/D', 300, ''),
    ]),
    ('B', '제작·구매 (기구)', '컨베이어 프레임 2 SET, 지그 플레이트', [
        ('컨베이어 프레임', 'L2,000 × W500', 2, 'SET', None, '', [
            ('자재비', 'SS275 각관', 1, '식', 500),
            ('가공비', '', 1, '식', 300),
            ('구매품', '레벨 풋', 2, 'EA', 40),
        ]),
        ('지그 플레이트', 'AL6061', 1, 'EA', 150, '도장 제외'),
    ]),
    ('E', '현장 설치·시운전', '설치·시운전 6 M/D, 운송', [
        ('현장 설치·시운전', '2명 × 3일', 6, 'M/D', 350, ''),
        ('운송 및 장비비', '', 1, '식', 200, ''),
    ]),
]
STD_RATES = [('안전관리비', 2.23), ('관리비', 5), ('기업이윤', 10)]


def build_cowork_std(path):
    """The standard form of the Cowork skill (2026-12-09) as Excel saves it (cached values)."""
    wb = xlsxwriter.Workbook(str(path))
    wb.set_properties({'title': '견적서', 'created': STAMP})
    f = {
        'title': wb.add_format({'bold': True, 'font_size': 24, 'align': 'center'}),
        'label': wb.add_format({'bold': True, 'align': 'center', 'border': 1}),
        'cell': wb.add_format({'border': 1}),
        'wrap': wb.add_format({'border': 1, 'text_wrap': True, 'align': 'center'}),
        'num': wb.add_format({'border': 1, 'num_format': '#,##0'}),
        'rate': wb.add_format({'border': 1, 'num_format': '0.0#'}),
        'section': wb.add_format({'border': 1, 'bold': True, 'bg_color': '#DDEBF7'}),
    }
    cover = wb.add_worksheet('견적서')
    detail = wb.add_worksheet('내역서')

    # ---- detail sheet: the detail table first (the summary block above it refers to its rows) -----------------------
    head_row = 16
    for c, label in enumerate(['NO.', '품목 / 작업항목', '규격 / 내용', '수량', '단위', '단가', '세부 금액\n(1 SET)',
                               '금   액', '비   고']):
        detail.write_string(head_row, c, label, f['wrap'])
    r = head_row + 1
    no = 0
    sections = []      # (marker, name, summary, row, amount, [(cover line, detail row)])
    for marker, name, summary, lines in STD_SECTIONS:
        head = r
        r += 1
        total = 0
        refs = []
        for line in lines:
            no += 1
            item, spec, qty, unit, price, remark = line[:6]
            detail.write_number(r, 0, no, f['cell'])
            detail.write_string(r, 1, item, f['cell'])
            if spec:
                detail.write_string(r, 2, spec, f['cell'])
            detail.write_number(r, 3, qty, f['num'])
            detail.write_string(r, 4, unit, f['cell'])
            unit_row = r
            if price is None:
                elements = line[6]
                price = sum(e[2] * e[4] for e in elements)
                detail.write_formula(r, 5, f'=SUM({ref(r + 1, 6)}:{ref(r + len(elements), 6)})', f['num'], price)
            else:
                detail.write_number(r, 5, price, f['num'])
            detail.write_formula(r, 7, f'={ref(r, 3)}*{ref(r, 5)}', f['num'], qty * price)
            if remark:
                detail.write_string(r, 8, remark, f['cell'])
            r += 1
            if line[4] is None:
                for element, espec, eqty, eunit, eprice in line[6]:
                    detail.write_string(r, 1, element, f['cell'])
                    if espec:
                        detail.write_string(r, 2, espec, f['cell'])
                    detail.write_number(r, 3, eqty, f['num'])
                    detail.write_string(r, 4, eunit, f['cell'])
                    detail.write_number(r, 5, eprice, f['num'])
                    detail.write_formula(r, 6, f'={ref(r, 3)}*{ref(r, 5)}', f['num'], eqty * eprice)
                    r += 1
            total += qty * price
            refs.append(((item, spec, unit), unit_row))
        detail.merge_range(head, 0, head, 6, f'{marker}.  {name}', f['section'])
        detail.write_formula(head, 7, f'=SUBTOTAL(9,{ref(head + 1, 7)}:{ref(r - 1, 7)})', f['num'], total)
        sections.append((marker, name, summary, head, total, refs))
    last = r - 1
    direct = sum(s[4] for s in sections)
    d_row = r
    detail.merge_range(r, 0, r, 6, '직 접 비 소 계', f['label'])
    detail.write_formula(r, 7, f'=SUBTOTAL(9,{ref(head_row + 1, 7)}:{ref(last, 7)})', f['num'], direct)
    r += 1
    marks = []
    for name, rate in STD_RATES:
        won = excel_round(direct * rate / 100)
        detail.merge_range(r, 0, r, 4, f'{" ".join(name)}  (직접비 × 요율)', f['label'])
        detail.write_number(r, 5, rate, f['rate'])
        detail.write_formula(r, 7, f'=ROUND({ref(d_row, 7)}*{ref(r, 5)}/100,0)', f['num'], won)
        marks.append((name, rate, r, won))
        r += 1
    total = direct + sum(m[3] for m in marks)
    s_row = r
    detail.merge_range(r, 0, r, 6, '합   계  (VAT 별도)', f['label'])
    detail.write_formula(r, 7, f'=SUM({ref(d_row, 7)}:{ref(r - 1, 7)})', f['num'], total)
    r += 1
    proposal = excel_round(total, -2)
    p_row = r
    detail.merge_range(r, 0, r, 6, '제 안 가  (십만원 단위 반올림)', f['label'])
    detail.write_formula(r, 7, f'=ROUND({ref(s_row, 7)},-2)', f['num'], proposal)

    # the summary block above the table
    detail.write_string(0, 0, '내   역   서')
    detail.write_string(1, 0, f'{HEADER["project"]}      (단위: 천원, VAT 별도)')
    detail.write_string(3, 0, "금액 구성 요약    항목별 금액과 구성비 — 세부는 아래 '세부 내역'")
    for c, label in [(0, '구   분'), (2, '내   용'), (7, '금액 (천원)'), (8, '구성비')]:
        detail.write_string(4, c, label, f['label'])
    r = 5
    for marker, name, summary, head, amount, _ in sections:
        detail.write_string(r, 0, f'{marker}.  {name}', f['cell'])
        detail.write_string(r, 2, summary, f['cell'])
        detail.write_formula(r, 7, f'={ref(head, 7)}', f['num'], amount)
        detail.write_formula(r, 8, f'=IF({ref(d_row, 7)}=0,"",{ref(r, 7)}/{ref(d_row, 7)}*100)', f['num'],
                             amount / direct * 100)
        r += 1
    detail.write_string(r, 0, '직접비 소계', f['cell'])
    detail.write_formula(r, 7, f'={ref(d_row, 7)}', f['num'], direct)
    r += 1
    for name, rate, row, won in marks:
        detail.write_string(r, 0, f'{name}  (직접비 × {rate:g} %)', f['cell'])
        detail.write_formula(r, 7, f'={ref(row, 7)}', f['num'], won)
        r += 1
    detail.write_string(r, 0, '합계  (VAT 별도)', f['cell'])
    detail.write_formula(r, 7, f'={ref(s_row, 7)}', f['num'], total)
    detail.write_string(r + 1, 0, '제안가  (십만원 단위 반올림)', f['cell'])
    detail.write_formula(r + 1, 7, f'={ref(p_row, 7)}', f['num'], proposal)
    detail.write_string(head_row - 1, 0, "세부 내역    유닛 금액 = 수량 × 단가.  합계에는 '금액' 열만 더합니다.")
    detail.set_column(0, 0, 6)
    detail.set_column(1, 2, 26)
    detail.set_column(3, 8, 11)

    # ---- cover sheet -----------------------------------------------------------------------------------------------
    cover.merge_range(0, 0, 0, 7, '見     積     書', f['title'])
    cover.merge_range(1, 0, 1, 7, '(QUOTATION)', None)
    left = [('수      신', f'{HEADER["customer"]}  貴中'), ('參      考', HEADER['attention']),
            ('工  事  名', HEADER['project']), ('納      期', HEADER['delivery']), ('引 渡 場 所', HEADER['place']),
            ('代金支拂方法', HEADER['payment']), ('見積有效期間', HEADER['validity'])]
    right = [('見 積 日 字', '2026. 12. 03'), ('見 積 番 號', '가상-0002  (Rev.0)'), ('供  給  者', COMPANY['name']),
             ('代 表 理 事', COMPANY['ceo']), ('住      所', COMPANY['address']), ('擔  當  者', '가상 담당자'),
             ('連  絡  處', COMPANY['tel'])]
    for i, ((label, value), (rlabel, rvalue)) in enumerate(zip(left, right)):
        cover.merge_range(3 + i, 0, 3 + i, 1, label, f['label'])
        cover.write_string(3 + i, 2, value, f['cell'])
        cover.write_string(3 + i, 5, rlabel, f['label'])
        cover.write_string(3 + i, 6, rvalue, f['cell'])
    cover.write_string(11, 0, '合 計 金 額', f['label'])
    cover.write_formula(11, 5, f"=내역서!{ref(p_row, 7)}*1000", f['num'], proposal * 1000)
    cover.write_string(11, 7, 'VAT 別途')
    cover.write_string(12, 0, '(단위: 천원, VAT 別途)')
    for c, label in enumerate(['NO.', '品 目 / ITEM', '規 格 / DESCRIPTION, SIZE', "數量\nQ'TY", '單位\nUNIT',
                               '單 價 / PRICE\n(천원)', '金 額 / AMOUNT\n(천원)', '備 考 / REMARK']):
        cover.write_string(13, c, label, f['wrap'])
    r = 14
    no = 0
    for marker, name, _, head, amount, refs in sections:
        cover.write_string(r, 0, marker, f['cell'])
        cover.write_string(r, 1, name, f['cell'])
        cover.write_formula(r, 6, f'=내역서!{ref(head, 7)}', f['num'], amount)
        r += 1
        for (item, spec, unit), row in refs:
            no += 1
            line = next(l for _, _, _, ls in STD_SECTIONS for l in ls if l[0] == item)
            price = line[4] if line[4] is not None else sum(e[2] * e[4] for e in line[6])
            cover.write_number(r, 0, no, f['cell'])
            cover.write_string(r, 1, item, f['cell'])
            if spec:
                cover.write_string(r, 2, spec, f['cell'])
            cover.write_formula(r, 3, f'=내역서!{ref(row, 3)}', f['num'], line[2])
            cover.write_string(r, 4, unit, f['cell'])
            cover.write_formula(r, 5, f'=내역서!{ref(row, 5)}', f['num'], price)
            cover.write_formula(r, 6, f'=내역서!{ref(row, 7)}', f['num'], line[2] * price)
            r += 1
    cover.write_string(r, 0, '直 接 費 小 計', f['label'])
    cover.write_formula(r, 6, f'=내역서!{ref(d_row, 7)}', f['num'], direct)
    r += 1
    safety = marks[0]
    cover.write_formula(r, 0, f'="安 全 管 理 費  "&TEXT(내역서!{ref(safety[2], 5)},"0.0#")&" %"', f['label'],
                        f'安 全 管 理 費  {safety[1]:g} %')
    cover.write_formula(r, 6, f'=내역서!{ref(safety[2], 7)}', f['num'], safety[3])
    r += 1
    mgmt, profit = marks[1], marks[2]
    cover.write_formula(r, 0, f'="管 理 費 "&내역서!{ref(mgmt[2], 5)}&" %  +  企 業 利 潤 "&내역서!{ref(profit[2], 5)}&" %"',
                        f['label'], f'管 理 費 {mgmt[1]:g} %  +  企 業 利 潤 {profit[1]:g} %')
    cover.write_formula(r, 6, f'=내역서!{ref(mgmt[2], 7)}+내역서!{ref(profit[2], 7)}', f['num'], mgmt[3] + profit[3])
    r += 1
    cover.write_string(r, 0, '合   計   (VAT 別途, 十萬원 단위 端數調整)', f['label'])
    cover.write_formula(r, 6, f'=내역서!{ref(p_row, 7)}', f['num'], proposal)
    r += 2
    cover.write_string(r, 0, '特 記 事 項', f['label'])
    cover.write_string(r + 1, 0, '1. 본 견적은 가상 자료로 만든 시험용입니다.')
    cover.write_string(r + 2, 0, '2. 부가가치세 별도')
    cover.write_string(r + 4, 0, f'{COMPANY["name"]}      대표이사   {COMPANY["ceo"]}      (인)')
    cover.set_column(0, 0, 6)
    cover.set_column(1, 2, 24)
    cover.set_column(3, 7, 11)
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
    for variant, name in [('lines', 'cowork-flat'), ('summary', 'cowork-flat-summary')]:
        path = HERE / f'{name}.xlsx'
        build_cowork_flat(path, variant)
        written.append(path)
    std = HERE / 'cowork-std.xlsx'
    build_cowork_std(std)
    written.append(std)
    std_nocache = HERE / 'cowork-std-nocache.xlsx'
    resave_without_cache(std, std_nocache)
    written.append(std_nocache)
    for path in written:
        print(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}')


if __name__ == '__main__':
    main()
