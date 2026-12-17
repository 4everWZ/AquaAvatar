"""The Q sprite contour shared by the release baker and the look comparison."""

from PIL import Image, ImageChops, ImageFilter


def finish_sprite(im: Image.Image) -> Image.Image:
    """Apply the same outline and downsampling to bodies, previews and separate props."""
    motion = im.width == 1536
    kernel = Image.Resampling.BICUBIC if motion else Image.Resampling.LANCZOS
    return add_graded_contour(im, motion=motion).resize((512, 512), kernel)


def add_graded_contour(im: Image.Image, *, motion=False) -> Image.Image:
    im = im.convert("RGBA")
    a = im.getchannel("A")
    # Threshold above ground shadow max alpha (<=62) so contour never outlines the soft shadow
    # Fine locks can cross the old threshold in a single subpixel step.
    # Grow the animated contour from continuous coverage above the shadow.
    a_body = (a.point(lambda v: max(0, (v - 62) * 255 // 193)) if motion else
              a.point(lambda v: v if v > 80 else 0))
    mask80 = a.point(lambda v: 255 if v > 80 else 0)
    rgb = Image.composite(im.convert("RGB"), Image.new("RGB", im.size, (0, 0, 0)), mask80)
    kernel = 7 if motion else 5
    mr, mg, mb = (c.filter(ImageFilter.MaxFilter(kernel)) for c in rgb.split())
    ring = ImageChops.subtract(a_body.filter(ImageFilter.MaxFilter(kernel)), a_body)
    skin_m = ImageChops.darker(
        Image.eval(ImageChops.subtract(mr, mb), lambda v: 255 if v > 22 else 0),
        Image.eval(mr, lambda v: 255 if v > 190 else 0),
    )
    spread = ImageChops.subtract(
        ImageChops.lighter(ImageChops.lighter(mr, mg), mb),
        ImageChops.darker(ImageChops.darker(mr, mg), mb),
    )
    white_m = ImageChops.darker(
        Image.eval(ImageChops.darker(ImageChops.darker(mr, mg), mb), lambda v: 255 if v > 155 else 0),
        Image.eval(spread, lambda v: 255 if v < 68 else 0),
    )
    ink = Image.new("RGB", im.size, (18, 26, 64))
    ink = Image.composite(Image.new("RGB", im.size, (104, 118, 174)), ink, white_m)
    ink = Image.composite(Image.new("RGB", im.size, (118, 72, 58)), ink, skin_m)
    outline = Image.merge("RGBA", (*ink.split(), ring.point(lambda v: min(230, v))))
    return Image.alpha_composite(outline, im)
