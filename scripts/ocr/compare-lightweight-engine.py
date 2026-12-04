"""Experimental OCR adapter for synthetic fixtures. No application import or network OCR."""
import os
import subprocess
import sys
from PIL import Image, ImageOps

mode, filename = sys.argv[1:]
if mode == 'rapid':
    from rapidocr import EngineType, RapidOCR
    import onnxruntime
    assert 'CPUExecutionProvider' in onnxruntime.get_available_providers()
    engine = RapidOCR(params={
        'Det.engine_type': EngineType.ONNXRUNTIME,
        'Cls.engine_type': EngineType.ONNXRUNTIME,
        'Rec.engine_type': EngineType.ONNXRUNTIME,
        'EngineConfig.onnxruntime.intra_op_num_threads': 2,
        'EngineConfig.onnxruntime.inter_op_num_threads': 1,
        'EngineConfig.onnxruntime.use_cuda': False,
    })
    result = engine(filename)
    print('\n'.join(result.txts or ()))
else:
    from tempfile import TemporaryDirectory
    from pathlib import Path
    with Image.open(filename) as image, TemporaryDirectory() as folder:
        thumb = ImageOps.grayscale(image)
        thumb.thumbnail((300,300))
        ink = ImageOps.invert(thumb).point(lambda v: 255 if v >= 65 else 0)
        def score(angle):
            shifted = ink.rotate(angle)
            pixels = shifted.tobytes()
            width = shifted.width
            rows = [sum(pixels[i:i+width]) for i in range(0,len(pixels),width)]
            return sum((right-left)**2 for left,right in zip(rows,rows[1:]))
        angle = max(range(-15,16,3), key=score)
        adjusted = image.rotate(angle,expand=True,fillcolor='white') if angle else image
        target = Path(folder) / 'deskew.png'
        adjusted.save(target)
        subprocess.run(['tesseract',str(target),'stdout','-l','eng'], check=True,
                       env=dict(os.environ, OMP_THREAD_LIMIT='2'))
