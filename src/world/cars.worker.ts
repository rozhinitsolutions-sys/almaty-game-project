import { CAR_SHAPES } from './carShapes';
import { carMap } from './carMaps';

/** Развёртки кузовов считаются в фоне, пока скачиваются файлы. */
const scope = globalThis as unknown as { WorkerGlobalScope?: unknown; onmessage: unknown; postMessage(m: unknown, t?: Transferable[]): void };
if (scope.WorkerGlobalScope) scope.onmessage = () => { for (const c of CAR_SHAPES) { const data = carMap(c); scope.postMessage({ id: c.id, data }, [data.buffer]); } scope.postMessage(null); };
