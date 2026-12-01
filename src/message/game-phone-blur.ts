// TelephoneManager's BlurBlendImage uses Hidden/VL SRP/UIBlur, not Gaussian blur.
// This is the four-tap kernel from APK globalgamemanagers.assets, Shader pathID 69,
// with the native DownsampleBlur mip/offset calculation and blurSize 4.3.
const vertexSource = `#version 300 es
in vec2 position;
out vec2 uv;
void main() { gl_Position = vec4(position, 0.0, 1.0); uv = position * 0.5 + 0.5; }
`;

const fragmentSource = `#version 300 es
precision highp float;
uniform sampler2D source;
uniform vec2 offset;
uniform bool composite;
uniform bool unpackPortrait;
in vec2 uv;
out vec4 color;
vec3 toSrgb(vec3 value) {
  return mix(12.92 * value, 1.055 * pow(max(value, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), value));
}
vec3 toLinear(vec3 value) {
  return mix(value / 12.92, pow((value + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), value));
}
void main() {
  if (unpackPortrait) {
    // The updater packs unmodified RGB above grayscale alpha in an opaque,
    // lossless image. Browser image decoding otherwise erases transparent RGB,
    // which the game's straight-alpha blur deliberately samples.
    vec3 rgb = texture(source, vec2(uv.x, 0.5 + uv.y * 0.5)).rgb;
    float alpha = texture(source, vec2(uv.x, uv.y * 0.5)).r;
    color = vec4(toLinear(rgb), alpha);
    return;
  }
  // Original UIBlur downsample/upsample passes average the same four corners.
  color = (texture(source, uv - offset)
    + texture(source, uv + vec2(-offset.x, offset.y))
    + texture(source, uv + vec2(offset.x, -offset.y))
    + texture(source, uv + offset)) * 0.25;
  if (composite) {
    // The game uses linear rendering. Composite CanvasGroup alpha .25 over its
    // #333333 background in linear light before presenting in the browser.
    color = vec4(toSrgb(mix(vec3(0.0331047666), color.rgb, color.a * 0.25)), 1.0);
  }
}
`;

/** Draw once, then release GPU resources; movement is a compositor transform. */
export function drawGamePhonePortrait(target: HTMLCanvasElement, image: HTMLImageElement): boolean {
  if (!image.naturalWidth || !image.naturalHeight || image.naturalHeight % 2) return false;
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl2', { alpha: false, antialias: false, premultipliedAlpha: false });
  if (!gl) return false;
  const originalWidth = image.naturalWidth;
  const originalHeight = image.naturalHeight / 2;
  const textures: WebGLTexture[] = [];
  const shaders: WebGLShader[] = [];
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const framebuffer = gl.createFramebuffer();
  if (!program || !buffer || !framebuffer) {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return false;
  }
  try {
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(kind);
      if (!shader) return false;
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return false;
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const offsetLocation = gl.getUniformLocation(program, 'offset');
    const compositeLocation = gl.getUniformLocation(program, 'composite');
    const unpackLocation = gl.getUniformLocation(program, 'unpackPortrait');
    gl.uniform1i(gl.getUniformLocation(program, 'source'), 0);

    const allocate = (width: number, height: number, source?: HTMLImageElement, srgb = false) => {
      const texture = gl.createTexture();
      if (!texture) throw new Error('Texture allocation failed');
      textures.push(texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, source ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, source ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (source) {
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      return { texture, width, height };
    };
    let input = allocate(image.naturalWidth, image.naturalHeight, image);
    const render = (width: number, height: number, radius: number, output = true, unpack = false) => {
      const next = output ? allocate(width, height, undefined, unpack) : null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, next ? framebuffer : null);
      if (next) {
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, next.texture, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer incomplete');
      }
      gl.viewport(0, 0, width, height);
      gl.bindTexture(gl.TEXTURE_2D, input.texture);
      gl.uniform2f(offsetLocation, radius / input.width, radius / input.height);
      gl.uniform1i(compositeLocation, output ? 0 : 1);
      gl.uniform1i(unpackLocation, unpack ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (next) input = next;
    };

    // Reconstruct the original sRGB RGBA texture at its native dimensions.
    // The sRGB attachment encodes RGB while leaving alpha linear; later hardware
    // bilinear sampling then matches Unity's original Texture2D sampling.
    const packedTexture = input.texture;
    render(originalWidth, originalHeight, 0, true, true);
    gl.deleteTexture(packedTexture);
    textures.splice(textures.indexOf(packedTexture), 1);

    // RenderTargetBlurPass halves the source descriptor before DownsampleBlur,
    // whose first output is halved again. Its final upsample returns one mip up.
    const firstWidth = Math.max(1, originalWidth >> 2);
    const firstHeight = Math.max(1, originalHeight >> 2);
    const mipValue = Math.log2(Math.max(firstWidth, firstHeight)) + 4.3 - 10;
    const mipFloor = Math.floor(mipValue);
    const mipCount = Math.max(2, Math.min(5, mipFloor));
    for (let i = 0; i < mipCount; i++) render(Math.max(1, firstWidth >> i), Math.max(1, firstHeight >> i), 1);
    render(Math.max(1, firstWidth >> (mipCount - 2)), Math.max(1, firstHeight >> (mipCount - 2)), (mipValue - mipFloor + 0.5) * 0.5);
    surface.width = Math.max(1, originalWidth >> 1);
    surface.height = Math.max(1, originalHeight >> 1);
    render(surface.width, surface.height, 0, false);
    const context = target.getContext('2d');
    if (!context || gl.getError() !== gl.NO_ERROR) return false;
    target.width = surface.width;
    target.height = surface.height;
    context.drawImage(surface, 0, 0);
    return true;
  } catch {
    // CORS, unavailable WebGL or memory pressure keep the original image layers.
    return false;
  } finally {
    textures.forEach(texture => gl.deleteTexture(texture));
    shaders.forEach(shader => gl.deleteShader(shader));
    gl.deleteFramebuffer(framebuffer);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
