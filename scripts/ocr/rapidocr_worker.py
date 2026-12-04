"""CPU-only RapidOCR worker. More than one document is processed by the queue."""
import re
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from rapidocr import EngineType, RapidOCR

MAX_PAGES = 12
MAX_PIXELS = 25_000_000
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


def recognize(engine, name):
    with Image.open(name) as image:
        if image.width * image.height > MAX_PIXELS or getattr(image, "n_frames", 1) > 1:
            raise ValueError("Unsupported image size or frame count")
    return "\n".join(engine(str(name)).txts or ())


def recognize_pdf(engine, name):
    preview = subprocess.run(
        ["pdfinfo", str(name)], check=True, capture_output=True, text=True
    ).stdout
    pages = re.search(r"^Pages:\s+(\d+)\s*$", preview, re.MULTILINE)
    if not pages or not 1 <= int(pages[1]) <= MAX_PAGES:
        raise ValueError("PDF exceeds the page limit or has no readable pages")
    with TemporaryDirectory(prefix="booktsall-rapidocr-") as directory:
        prefix = Path(directory) / "page"
        for page in range(1, int(pages[1]) + 1):
            subprocess.run(
                ["pdftoppm", "-f", str(page), "-l", str(page), "-png", "-singlefile",
                 "-r", "300", "-scale-to", "5000", str(name), str(prefix)],
                check=True, capture_output=True,
            )
            yield recognize(engine, prefix.with_suffix(".png"))


def main(name):
    engine = RapidOCR(params={
        "Det.engine_type": EngineType.ONNXRUNTIME,
        "Cls.engine_type": EngineType.ONNXRUNTIME,
        "Rec.engine_type": EngineType.ONNXRUNTIME,
        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
        "EngineConfig.onnxruntime.use_cuda": False,
    })
    if name.suffix.lower() == ".pdf":
        print("\n\n".join(recognize_pdf(engine, name)))
    else:
        print(recognize(engine, name))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
