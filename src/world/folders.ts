/** Имена папок с картой и текстурами. В готовой сборке в них есть отпечаток содержимого (vite.config.ts). */
declare const __FOLDERS__: { data: string; textures: string };
export const FOLDERS = typeof __FOLDERS__ === 'undefined' ? { data: 'data', textures: 'textures' } : __FOLDERS__;
