"""Generate deterministic financial fixtures and ground truth without OCR."""
import json
import random
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
rng = random.Random(2603)
categories = ('digital', 'scan', 'multipage', 'photo', 'receipt', 'faded', 'rotated', 'lowres', 'complex', 'credit', 'handwritten', 'unreadable')
counts = (9,9,8,9,9,8,8,8,8,8,8,8)
vendors = ('Harbor Office Supply', 'Cedar Paper Company', 'Maple Equipment', 'Westfield Supplies')

def text_pdf(path, rows):
    stream = 'BT /F1 17 Tf 55 760 Td ' + ' 0 -30 Td '.join('(' + row + ') Tj' for row in rows) + ' ET'
    objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
               '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
               '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
               f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream']
    pdf = b'%PDF-1.4\n'
    offsets = [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f'{i} 0 obj\n{obj}\nendobj\n'.encode('ascii')
    start = len(pdf)
    pdf += ('xref\n0 6\n0000000000 65535 f \n' + ''.join(f'{pos:010} 00000 n \n' for pos in offsets[1:]) +
            f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n').encode('ascii')
    path.write_bytes(pdf)

fixtures = []
for category, count in zip(categories, counts):
    for variant in range(count):
        number = len(fixtures) + 1
        vendor = vendors[(variant + number) % len(vendors)]
        invoice = f'BS-{6100 + number}'
        date = f'2026-{1+number%12:02d}-{13+number%14:02d}'
        amount = (6500 + number * 113) / 100
        shown_date = date
        shown_total = f'${amount:.2f}'
        manual = category in ('credit','unreadable')
        if category == 'complex':
            shown_date = date[8:] + '-' + date[5:7] + '-' + date[:4]
            shown_total = f'{amount:.2f}'.replace('.', ',') + ' EUR'
        if category == 'credit':
            shown_total = f'-{amount:.2f}'
            amount = -amount
        if category == 'receipt' and variant % 3 == 0:
            invoice = None
            manual = True
        rows = ['Vendor: ' + vendor]
        if invoice:
            rows.append('Invoice number: ' + invoice)
        if category == 'credit':
            rows.insert(0,'CREDIT NOTE')
        if category == 'complex':
            rows.append('Due Date: 2027-01-17')
        rows += ['Invoice Date: ' + shown_date, 'Subtotal: 55.00', 'Tax: 4.20', 'Discount: 2.00', 'Total: ' + shown_total]
        ext = 'pdf' if category in ('digital','scan','multipage') else 'jpg' if category == 'photo' else 'png'
        name = f'{number:03d}-{category}.{ext}'
        path = out / name
        if category == 'digital':
            text_pdf(path, rows)
        else:
            img = Image.new('RGB', (1120, 760), '#fffdf5' if category == 'photo' else 'white')
            draw = ImageDraw.Draw(img)
            if category == 'unreadable':
                if variant >= 4:
                    for _ in range(90):
                        x,y = rng.randrange(1100),rng.randrange(730)
                        draw.line((x,y,x+12,y+5), fill='#9c9c9c',width=2)
            else:
                font = ImageFont.load_default(size=40 if category != 'receipt' else 32)
                for i, row in enumerate(rows):
                    draw.text((56+(i%2)*14, 65+i*73),row,font=font,fill='#777777' if category == 'faded' else 'black')
                if category == 'handwritten':
                    for i in range(5):
                        draw.arc((730+i*14, 640-i*4, 790+i*16, 689),15,270,fill='#31549a',width=3)
            if category == 'photo':
                img = img.rotate(2 + variant * .5, expand=True, fillcolor='#5c544e')
            if category == 'rotated':
                img = img.rotate((8, -12, 90, -90)[variant % 4], expand=True, fillcolor='white')
            if category == 'faded':
                img = img.filter(ImageFilter.GaussianBlur(1.2 + variant*.28))
            if category == 'lowres':
                img = img.resize((336 + variant*24,228 + variant*16))
            if category == 'multipage':
                cover = Image.new('RGB', img.size,'white')
                ImageDraw.Draw(cover).text((56,90),'Supporting invoice detail on next page',font=ImageFont.load_default(size=38),fill='black')
                cover.save(path,save_all=True,append_images=[img],resolution=145)
            else:
                img.save(path)
        expected = dict(vendorName=vendor,documentNumber=invoice,documentDate=date,totalAmount=amount)
        if category == 'unreadable':
            expected = dict.fromkeys(expected)
        fixtures.append(dict(id=str(number),filename=name,category=category,expected=expected,requiresReview=manual))
assert len(fixtures) == 100
(out / 'manifest.json').write_text(json.dumps(fixtures,indent=2),encoding='utf-8')
