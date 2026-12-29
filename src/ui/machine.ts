/** soft: браузер рисует процессором, weak: слабая встроенная видеокарта, usual: всё остальное. */
export type Power = 'soft' | 'weak' | 'usual';

/** По названию видеокарты. Safari и часть браузеров его скрывают: тогда считаем обычной, дальше решит «Авто». */
export function powerOf(gpu: string, cores: number): Power {
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i.test(gpu)) return 'soft';
  if (/intel.*\b(u?hd|gma)\b|mali-|adreno|powervr|radeon(\(tm\))? (hd|r[2-7]|vega [2-8])\b|geforce (gt|mx|[2-9]\d\dm?)\b|\bgt ?\d{3}\b/i.test(gpu)) return 'weak';
  return cores > 0 && cores <= 2 ? 'weak' : 'usual';
}

/** Спрашивает у браузера до запуска игры, на отдельном холсте. */
export function probePower(): Power {
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* название скрыто */ }
  return powerOf(gpu, navigator.hardwareConcurrency || 0);
}
