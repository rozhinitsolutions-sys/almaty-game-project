import * as THREE from 'three/webgpu';

export type Backend = 'WebGPU' | 'WebGL2';

async function start(canvas: HTMLCanvasElement, forceWebGL: boolean): Promise<THREE.WebGPURenderer> {
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL, powerPreference: 'high-performance' });
  await renderer.init();
  return renderer;
}

const UNSTABLE_KEY = 'almaty.webgpu-lost';
const store = {
  get: (): boolean => { try { return localStorage.getItem(UNSTABLE_KEY) === '1'; } catch { return false; } },
  /** true, если запомнили: только тогда перезагрузка не зациклится. */
  set: (): boolean => { try { localStorage.setItem(UNSTABLE_KEY, '1'); return true; } catch { return false; } },
};

/**
 * WebGPU с откатом на WebGL2. `?renderer=webgl` включает WebGL2 принудительно, `?renderer=webgpu` снова пробует WebGPU.
 * Если браузер потерял устройство WebGPU, запоминаем это и перезапускаемся на WebGL2.
 */
export async function createRenderer(host: HTMLElement, onLost: () => void): Promise<{ renderer: THREE.WebGPURenderer; backend: Backend }> {
  const choice = new URLSearchParams(location.search).get('renderer');
  const forced = choice === 'webgl' || (choice !== 'webgpu' && store.get());
  const addCanvas = () => host.appendChild(document.createElement('canvas'));
  let canvas = addCanvas();
  let renderer: THREE.WebGPURenderer;
  try {
    renderer = await start(canvas, forced || !('gpu' in navigator));
  } catch (error) {
    console.info('WebGPU не запустился, включаю WebGL2', error);
    // Холст, у которого уже брали контекст WebGPU, для WebGL не годится.
    canvas.remove();
    canvas = addCanvas();
    renderer = await start(canvas, true);
  }
  // Кривую яркости, сглаживание и перевод в sRGB делает обработка кадра.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  // Матрицы «модель → глаз» считаются на процессоре с двойной точностью: в двадцати километрах от центра ничего не дрожит.
  renderer.highPrecision = true;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Проверка ошибок программ заставляет WebGL2 ждать видеокарту. Нужна она только при разработке и в сценариях.
  renderer.debug.checkShaderErrors = import.meta.env.DEV || new URLSearchParams(location.search).has('test');
  const backend: Backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2';
  renderer.onDeviceLost = (info: { reason?: string | null; message: string }) => {
    if (info.reason === 'destroyed') return;
    console.warn(`Потеряно устройство ${backend}:`, info.message);
    if (backend === 'WebGPU' && store.set()) location.reload(); else onLost();
  };
  return { renderer, backend };
}
