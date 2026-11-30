"""用 Python 标准库导出中文交付文档，无需安装依赖。"""
from pathlib import Path
from xml.sax.saxutils import escape
from zipfile import ZipFile, ZIP_DEFLATED
import re

ROOT = Path(__file__).resolve().parents[1]
NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'


def plain(text):
    text = re.sub(r'\[([^\]]+)\]\(([^)]+)\)', r'\1（\2）', text)
    return text.replace('**', '').replace('`', '')


def paragraph(text, style='Normal'):
    return ('<w:p><w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>'
            '<w:r><w:t xml:space="preserve">' + escape(text) + '</w:t></w:r></w:p>')


def table(lines):
    rows = []
    for index, line in enumerate(lines):
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        if all(re.fullmatch(r':?-+:?', c) for c in cells):
            continue
        rows.append('<w:tr>' + ''.join('<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>'
                    + ('<w:shd w:fill="E8EEF5"/>' if index == 0 else '')
                    + '</w:tcPr>' + paragraph(plain(c), 'TableText') + '</w:tc>' for c in cells) + '</w:tr>')
    borders = ''.join(f'<w:{side} w:val="single" w:sz="4" w:color="B8C4D0"/>'
                      for side in ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'])
    return '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>' + borders + '</w:tblBorders></w:tblPr>' + ''.join(rows) + '</w:tbl>'


def export(name):
    source = ROOT / 'docs' / (name + '.md')
    lines = source.read_text(encoding='utf-8').splitlines()
    body, index, code = [], 0, False
    while index < len(lines):
        line = lines[index]
        if line.startswith('```'):
            code = not code
        elif code:
            body.append(paragraph(line, 'Code'))
        elif line.startswith('|'):
            group = []
            while index < len(lines) and lines[index].startswith('|'):
                group.append(lines[index]); index += 1
            body.append(table(group)); continue
        elif line.startswith('#'):
            level = len(line) - len(line.lstrip('#'))
            body.append(paragraph(plain(line[level:].strip()), 'Title' if level == 1 else 'Heading' + str(min(level - 1, 3))))
        elif line.strip():
            body.append(paragraph(plain(line)))
        index += 1
    styles = f'''<w:styles xmlns:w="{NS}">
    <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="微软雅黑"/><w:sz w:val="21"/><w:lang w:val="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="100" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="300"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
    ''' + ''.join(f'<w:style w:type="paragraph" w:styleId="Heading{n}"><w:name w:val="heading {n}"/><w:pPr><w:keepNext/><w:outlineLvl w:val="{n-1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="{30-n*2}"/><w:color w:val="234E70"/></w:rPr></w:style>' for n in range(1, 4)) + '''
    <w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:pPr><w:spacing w:after="0"/><w:shd w:fill="F1F3F5"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="17"/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style></w:styles>'''
    document = f'<w:document xmlns:w="{NS}"><w:body>' + ''.join(body) + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1000" w:bottom="1134" w:left="1000"/></w:sectPr></w:body></w:document>'
    parts = {
        '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>',
        '_rels/.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        'word/document.xml': document,
        'word/styles.xml': styles,
        'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    }
    target = source.with_suffix('.docx')
    with ZipFile(target, 'w', ZIP_DEFLATED) as package:
        for file, content in parts.items():
            package.writestr(file, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + content)
    from xml.etree import ElementTree
    with ZipFile(target) as package:
        assert package.testzip() is None
        for file in package.namelist():
            ElementTree.fromstring(package.read(file))
    print(target.relative_to(ROOT))


if __name__ == '__main__':
    for name in ['project-delivery.zh-CN', 'deployment-record.zh-CN']:
        export(name)
