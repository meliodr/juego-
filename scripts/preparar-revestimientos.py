"""Convert the original ImageGen material samples to tileable runtime textures."""
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "arte/referencias-mundo/04-acabados.png"
DEST = ROOT / "public/assets/arquitectura"
SIZE = 512


def soften_wrap(tile):
    # Bring the opposite edges together only at the outer strip, keeping the original interior grain.
    band = 18
    mask = Image.new("L", (1, band))
    mask.putdata([round(127.5 * (1 - i / (band - 1))) for i in range(band)])
    mask = mask.resize((SIZE, band))
    for _ in range(2):
        top = tile.crop((0, 0, SIZE, band))
        bottom = ImageOps.flip(tile.crop((0, SIZE - band, SIZE, SIZE)))
        tile.paste(Image.composite(bottom, top, mask), (0, 0))
        tile.paste(ImageOps.flip(Image.composite(top, bottom, mask)), (0, SIZE - band))
        tile = tile.transpose(Image.Transpose.TRANSPOSE)
    return tile


def finish_map(rgb, index):
    luma = rgb.convert("L")
    reference = luma.filter(ImageFilter.GaussianBlur(3))
    detail = ImageChops.subtract(luma, reference, offset=128)
    relief = detail.point(lambda x: max(30, min(224, 128 + (x - 128) * 1.4)))
    base = [199, 125, 214, 219][index]
    roughness = detail.point(lambda x: base - (x - 128) * .55)
    metalness = Image.new("L", rgb.size)
    if index == 1:
        # Oxidised copper is rougher and less metallic than the exposed red-brown areas.
        red, green, _ = rgb.split()
        difference = ImageChops.subtract(green, red, offset=128)
        oxide = difference.point(lambda x: max(0, min(255, (x - 100) * 7)))
        roughness = ImageChops.add(roughness, oxide.point(lambda x: x * .34))
        metalness = oxide.point(lambda x: 222 - .68 * x)
    return Image.merge("RGB", (relief, roughness, metalness))


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    sheet = Image.open(SOURCE).convert("RGB")
    color = Image.new("RGB", (SIZE * 2, SIZE * 2))
    finish = Image.new("RGB", color.size)
    side = sheet.width // 2
    for index in range(4):
        x, y = index % 2, index // 2
        crop = sheet.crop((x * side + 5, y * side + 5, (x + 1) * side - 5, (y + 1) * side - 5))
        tile = soften_wrap(crop.resize((SIZE, SIZE), Image.Resampling.LANCZOS))
        target = (x * SIZE, y * SIZE)
        color.paste(tile, target)
        finish.paste(finish_map(tile, index), target)
    color.save(DEST / "revestimientos.webp", quality=89, method=6)
    # Channel values are independent. Keep them free of chroma subsampling.
    finish = finish.resize((SIZE, SIZE), Image.Resampling.BOX).point(lambda value: 2 * round(value / 2))
    finish.save(DEST / "relieve-acabado.webp", lossless=True, method=6)
    floor = Image.open(ROOT / "arte/referencias-mundo/07-hojarasca.png").convert("RGB")
    floor = soften_wrap(floor.resize((SIZE, SIZE), Image.Resampling.LANCZOS))
    terrain = ROOT / "public/assets/terreno"
    terrain.mkdir(parents=True, exist_ok=True)
    floor.save(terrain / "hojarasca.webp", quality=91, method=6)


if __name__ == "__main__":
    main()
