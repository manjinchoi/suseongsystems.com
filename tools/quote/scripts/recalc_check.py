#!/usr/bin/env python3
"""Recalculation check for workbooks made by the quotation program.

The program writes every formula together with a cached result. This script proves that the cached results are what a
spreadsheet engine computes from the formulas:

  1. LibreOffice (headless, private profile, "recalculate always") re-saves each workbook.
  2. openpyxl reads the original (formulas + cached values) and the re-saved copy (recalculated values).
  3. Every formula cell must hold no error and the same value in both; cover lines that point at the detail sheet
     must equal the cell they point at.

Usage:
  python3 -I tools/quote/scripts/recalc_check.py [--pdf] [--out DIR] FILE.xlsx [FILE.xlsx ...]
  python3 -I tools/quote/scripts/recalc_check.py --selftest FILE.xlsx     # proves that a wrong cached value is caught

Exit code 0 = every file is consistent. Needs: soffice (LibreOffice), openpyxl; pdfinfo for --pdf page counts.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import openpyxl

ERROR_VALUES = {'#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#NULL!'}
RECALC_ALWAYS = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
"""
LINK = re.compile(r"^='?([^'!]+)'?!\$?([A-Z]+)\$?(\d+)(?:([*/])(\d+))?$")


def soffice(profile: Path, args: list[str], timeout: int = 180) -> None:
    """Runs LibreOffice headless with a private profile that recalculates on load."""
    user = profile / 'user'
    user.mkdir(parents=True, exist_ok=True)
    (user / 'registrymodifications.xcu').write_text(RECALC_ALWAYS, encoding='utf-8')
    cmd = ['soffice', f'-env:UserInstallation={profile.resolve().as_uri()}', '--headless', '--norestore', *args]
    done = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, check=False)
    if done.returncode != 0:
        raise RuntimeError(f'soffice failed ({done.returncode}): {done.stderr.strip() or done.stdout.strip()}')


def same(a, b) -> bool:
    """Cached and recalculated values agree. Whole numbers (amounts in won, counts) must be equal: one won off in a
    total of billions is a difference. Other numbers (quantities with decimals, ratios) may differ by float noise only.
    Text and empty cells must be equal."""
    if isinstance(a, bool) or isinstance(b, bool):
        return a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        if float(a).is_integer() and float(b).is_integer():
            return a == b
        return abs(a - b) <= 1e-9 * max(1.0, abs(a), abs(b))
    if a in (None, '') and b in (None, ''):
        return True
    return a == b


def check_file(original: Path, recalculated: Path) -> dict:
    """Compares one workbook with its recalculated copy. Returns a report dict; 'problems' empty = consistent."""
    formulas = openpyxl.load_workbook(original, data_only=False)
    cached = openpyxl.load_workbook(original, data_only=True)
    recalc = openpyxl.load_workbook(recalculated, data_only=True)
    problems = []
    n_formulas = 0
    if formulas.sheetnames != recalc.sheetnames:
        problems.append(f'sheet names changed: {formulas.sheetnames} -> {recalc.sheetnames}')
    for ws in formulas.worksheets:
        if ws.title not in recalc.sheetnames:
            continue
        ws_cached = cached[ws.title]
        ws_recalc = recalc[ws.title]
        for row in ws.iter_rows():
            for cell in row:
                value = cell.value
                if isinstance(value, str) and value in ERROR_VALUES:
                    problems.append(f'{ws.title}!{cell.coordinate}: error value {value}')
                if not (isinstance(value, str) and value.startswith('=')):
                    continue
                n_formulas += 1
                before = ws_cached[cell.coordinate].value
                after = ws_recalc[cell.coordinate].value
                if before is None:
                    problems.append(f'{ws.title}!{cell.coordinate}: formula {value} has no cached value')
                    continue
                if isinstance(after, str) and after in ERROR_VALUES:
                    problems.append(f'{ws.title}!{cell.coordinate}: {value} recalculates to {after}')
                    continue
                if not same(before, after):
                    problems.append(f'{ws.title}!{cell.coordinate}: {value} cached {before!r}, recalculated {after!r}')
                    continue
                link = LINK.match(value)
                if link and link.group(1) in recalc.sheetnames:
                    target = recalc[link.group(1)][f'{link.group(2)}{link.group(3)}'].value
                    if isinstance(target, (int, float)) and isinstance(after, (int, float)):
                        factor = int(link.group(5) or 1)
                        expect = target * factor if link.group(4) != '/' else target / factor
                        if not same(expect, after):
                            problems.append(f'{ws.title}!{cell.coordinate}: {value} = {after!r}, target gives {expect!r}')
    return {'file': original.name, 'formulas': n_formulas, 'problems': problems}


def pdf_pages(pdf: Path) -> int | None:
    """Page count through pdfinfo, or None when it is not installed."""
    if not shutil.which('pdfinfo'):
        return None
    out = subprocess.run(['pdfinfo', str(pdf)], capture_output=True, text=True, check=False).stdout
    found = re.search(r'^Pages:\s+(\d+)', out, re.M)
    return int(found.group(1)) if found else None


def sabotage(source: Path, target: Path) -> str:
    """Copies a workbook and changes the cached value of its first numeric formula cell. Returns that cell's ref."""
    changed = ''
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if not changed and re.fullmatch(r'xl/worksheets/sheet\d+\.xml', item.filename):
                text = data.decode('utf-8')
                found = re.search(r'<c r="([A-Z]+\d+)"[^>]*><f>[^<]*</f><v>(-?\d+(?:\.\d+)?)</v>', text)
                if found:
                    wrong = repr(float(found.group(2)) + 1)
                    start, end = found.span(2)
                    data = (text[:start] + wrong + text[end:]).encode('utf-8')
                    changed = found.group(1)
            zout.writestr(item, data)
    if not changed:
        raise RuntimeError('no numeric formula cell found to sabotage')
    return changed


def run(files: list[Path], out_dir: Path, want_pdf: bool) -> list[dict]:
    """Recalculates the files and returns one report per file."""
    out_dir.mkdir(parents=True, exist_ok=True)
    profile = Path(tempfile.mkdtemp(prefix='lo-profile-', dir=out_dir))
    recalc_dir = Path(tempfile.mkdtemp(prefix='recalc-', dir=out_dir))
    try:
        soffice(profile, ['--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(recalc_dir), *map(str, files)])
        if want_pdf:
            soffice(profile, ['--convert-to', 'pdf', '--outdir', str(recalc_dir), *map(str, files)])
        reports = []
        for original in files:
            copy = recalc_dir / (original.stem + '.xlsx')
            if not copy.exists():
                reports.append({'file': original.name, 'formulas': 0, 'problems': ['LibreOffice produced no output']})
                continue
            report = check_file(original, copy)
            if want_pdf:
                pdf = recalc_dir / (original.stem + '.pdf')
                report['pdf'] = str(pdf) if pdf.exists() else None
                report['pdf_pages'] = pdf_pages(pdf) if pdf.exists() else None
            reports.append(report)
        return reports
    finally:
        shutil.rmtree(profile, ignore_errors=True)
        if not want_pdf:
            shutil.rmtree(recalc_dir, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('files', nargs='+', type=Path)
    parser.add_argument('--out', type=Path, default=Path(__file__).resolve().parents[1] / 'out' / 'recalc')
    parser.add_argument('--pdf', action='store_true', help='also convert to PDF and report page counts (files are kept)')
    parser.add_argument('--selftest', action='store_true', help='corrupt one cached value and expect the check to fail')
    parser.add_argument('--json', action='store_true', help='print the reports as JSON')
    args = parser.parse_args()
    files = [f.resolve() for f in args.files]
    missing = [str(f) for f in files if not f.is_file()]
    if missing:
        print(f'missing: {", ".join(missing)}', file=sys.stderr)
        return 2
    if not shutil.which('soffice'):
        print('soffice (LibreOffice) is not installed', file=sys.stderr)
        return 2

    if args.selftest:
        args.out.mkdir(parents=True, exist_ok=True)
        work = Path(tempfile.mkdtemp(prefix='selftest-', dir=args.out))
        try:
            broken = work / files[0].name
            ref = sabotage(files[0], broken)
            report = run([broken], args.out, False)[0]
            caught = any(f'!{ref}:' in p for p in report['problems'])
            print(f'selftest: changed the cached value of {ref}; {"caught" if caught else "NOT caught"}')
            for problem in report['problems']:
                print(f'  {problem}')
            return 0 if caught else 1
        finally:
            shutil.rmtree(work, ignore_errors=True)

    reports = run(files, args.out, args.pdf)
    if args.json:
        print(json.dumps(reports, ensure_ascii=False, indent=1))
    bad = 0
    for report in reports:
        ok = not report['problems']
        bad += 0 if ok else 1
        pages = f", pdf {report['pdf_pages']} page(s)" if report.get('pdf_pages') is not None else ''
        print(f"{'ok  ' if ok else 'FAIL'} {report['file']}: {report['formulas']} formulas{pages}")
        for problem in report['problems'][:40]:
            print(f'     {problem}')
        if len(report['problems']) > 40:
            print(f"     ... {len(report['problems']) - 40} more")
    print(f'{len(reports) - bad}/{len(reports)} workbooks consistent')
    return 1 if bad else 0


if __name__ == '__main__':
    os.environ.setdefault('HOME', tempfile.gettempdir())
    sys.exit(main())
