"""Resolve the texture exposed by a Unity bundle, including same-named variants."""
PHONE_BACKGROUND_SUFFIX = '__phone_rgba_v1'


def roster_image_name(bank):
    """Identify roster variants independently of the original texture cache."""
    if bank.startswith('img_group_kv_'):
        return bank + '__native'
    if bank.startswith('img_group_name_'):
        return bank + '__trim'
    return bank


def trim_wordmark(image):
    # The original compressed textures have near-invisible alpha noise at their edges.
    alpha = image.convert('RGBA').getchannel('A')
    bounds = alpha.point(lambda value: 255 if value >= 8 else 0).getbbox()
    if not bounds:
        return image
    left, top, right, bottom = bounds
    return image.crop((max(0, left - 1), max(0, top - 1),
                       min(image.width, right + 1), min(image.height, bottom + 1)))


def pack_phone_background(picture):
    """Preserve hidden RGB through browser image decoding using two opaque halves."""
    from PIL import Image
    rgba = picture.convert('RGBA')
    red, green, blue, alpha = rgba.split()
    packed = Image.new('RGB', (rgba.width, rgba.height * 2))
    packed.paste(Image.merge('RGB', (red, green, blue)), (0, 0))
    packed.paste(Image.merge('RGB', (alpha, alpha, alpha)), (0, rgba.height))
    return packed


def select_texture(env, name):
    # UnityPy ContainerHelper supports indexing, but older releases have no get().
    try:
        reference = env.container[name]
    except KeyError:
        reference = None
    if reference is not None and getattr(reference, 'm_PathID', None) != 0 and reference.type.name == 'Texture2D':
        return reference.read()
    candidates = [obj.read() for obj in env.objects if obj.type.name == 'Texture2D']
    exact = [obj for obj in candidates if obj.m_Name == name]
    if len(exact) == 1:
        return exact[0]
    if len(candidates) == 1:
        return candidates[0]
    raise ValueError('Ambiguous texture without a bundle reference')
