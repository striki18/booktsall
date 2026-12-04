"""Independent synthetic layouts and predeclared matching expectations."""
import json
import random
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
rng = random.Random(39117)
rows = []
for category in ('receipt', 'credit', 'supplier', 'customer', 'regional', 'statement'):
    for variant in range(6):
        index = len(rows) + 1
        ref = f'HV-{8000 + index}'
        issuer = rng.choice(('Granite Office Services', 'North River Trading', 'Orchard Parts'))
        buyer = rng.choice(('Cypress Repair Shop', 'Meadow Studio', 'Blue Hill Design'))
        date = f'2026-{1 + index % 12:02d}-{15 + index % 12:02d}'
        amount = 215.00 + index * 3.25
        kind = 'Bill'
        party = issuer
        review = category == 'statement'
        vendor_field = issuer
        heading = 'INVOICE'
        labels = ['Supplier: ' + issuer, 'Invoice number: ' + ref, 'Invoice date: ' + date]
        total = f'USD {amount:.2f}'
        if category == 'receipt':
            heading = 'RECEIPT'
            kind = 'Purchase'
            label = ('Receipt No: ', 'Receipt # ', 'Receipt Reference: ')[variant % 3]
            labels = ['Vendor: ' + issuer, label + ref, 'Receipt date: ' + date]
        if category == 'credit':
            heading = 'CREDIT NOTE' if variant % 2 else 'REFUND RECEIPT'
            kind = 'CreditMemo' if variant % 2 else 'RefundReceipt'
            total = f'-USD {amount:.2f}' if variant % 2 else f'(USD {amount:.2f})'
            amount = -amount
        if category in ('supplier', 'customer'):
            labels.insert(0, 'Bill To: ' + buyer)
            if category == 'customer':
                kind, party = 'Invoice', buyer
        if category == 'regional':
            amount = 118000.25 + variant
            left = str(int(amount))
            grouped = f'{left[:-5]},{left[-5:-3]},{left[-3:]}.25'
            total = ('INR ' + grouped) if variant < 4 else f'{amount:,.2f}'.replace(',', '_').replace('.', ',').replace('_', '.') + ' EUR'
        if category == 'statement':
            heading = 'BANK STATEMENT'
        lines = [heading, *labels, f'Total: {total}']
        if review:
            lines.append(f'Closing Balance: {amount:.2f}')
        image = Image.new('RGB', (1280, 850), ('white', '#fffdf0', '#f5f7fb')[variant % 3])
        draw = ImageDraw.Draw(image)
        for offset, text in enumerate(lines):
            draw.text((70 + variant * 4, 42 + 92 * offset), text,
                      font=ImageFont.load_default(size=45 if offset == 0 else 39), fill='#182236')
        if variant == 3:
            image = image.rotate(3, expand=True, fillcolor='white')
        if variant == 4:
            image = image.filter(ImageFilter.GaussianBlur(0.85))
        if variant == 5:
            image = image.resize((810, 540))
        extension = 'pdf' if variant == 2 else 'jpg' if variant % 2 else 'png'
        filename = f'held-{index:02d}-{category}.{extension}'
        image.save(out / filename)
        rows.append(dict(
            id=f'held-{index}', filename=filename, category=category, requiresReview=review,
            expected=dict(vendorName=vendor_field, documentNumber=ref, documentDate=date,
                          totalAmount=None if review else amount),
            transaction=dict(txnType=kind, vendor=party, amount=amount, documentDate=date, documentNumber=ref),
        ))
assert len(rows) == 36
(out / 'manifest.json').write_text(json.dumps(rows, indent=2), encoding='utf8')
