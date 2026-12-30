import type { Reaction } from './mascotEvents'
/** 挂载双角色动画，图集加载失败时通知关于页隐藏画布。 */
export function mountMascots(
  canvas: HTMLCanvasElement,
  src: string,
  onError: () => void,
  speak: (reaction: Reaction, actor: number) => void,
): { destroy(): void }
