FROM node:24-bookworm-slim AS node
FROM node AS node-dependencies
WORKDIR /srv/booktsall
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM python:3.12-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libgl1 libglib2.0-0 libgomp1 poppler-utils tesseract-ocr tesseract-ocr-eng && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/booktsall
COPY scripts/ocr/requirements.ocr.txt ./requirements.ocr.txt
RUN python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.15.0+cpu torchvision==0.29.2+cpu && python -m pip install --no-cache-dir -r requirements.ocr.txt
COPY scripts/ocr/hosted-worker.mjs scripts/ocr/run-evidence-jobs.mjs scripts/ocr/zevidt_ocr_worker.py ./scripts/ocr/
COPY --from=node-dependencies /srv/booktsall/node_modules ./node_modules
COPY package.json ./
COPY lib/ ./lib/
RUN useradd --system --create-home --home-dir /home/booktsall booktsall
USER booktsall
ENV ZEVIDT_OCR_ORDER=PaddleOCR,docTR,Tesseract NODE_ENV=production ZEVIDT_OCR_BIND_HOST=0.0.0.0 ZEVIDT_OCR_PYTHON=python3 PORT=8788
ENV HF_HOME=/home/booktsall/models/hf PADDLE_PDX_CACHE_HOME=/home/booktsall/models/paddle TORCH_HOME=/home/booktsall/models/torch DOCTR_CACHE_DIR=/home/booktsall/models/doctr
ENV ZEVIDT_OCR_PADDLE_ENABLE_MKLDNN=false
RUN ZEVIDT_OCR_ALLOW_MODEL_DOWNLOAD=true python -c "from pathlib import Path; from PIL import Image,ImageDraw,ImageFont; from scripts.ocr.zevidt_ocr_worker import run_paddle,run_doctr; p=Path('/tmp/ocr-check.png'); im=Image.new('RGB',(900,250),'white'); ImageDraw.Draw(im).text((30,50),'BOOKTSALL OCR CHECK 12345',fill='black',font=ImageFont.load_default(size=44)); im.save(p); assert '12345' in ' '.join(run_paddle(p)), 'PaddleOCR failed synthetic startup check'; assert '12345' in ' '.join(run_doctr(p)), 'docTR failed synthetic startup check'; p.unlink()"
ENV ZEVIDT_OCR_ALLOW_MODEL_DOWNLOAD=true HF_HUB_OFFLINE=1
EXPOSE 8788
CMD ["node","scripts/ocr/hosted-worker.mjs"]
