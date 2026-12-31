import { invokeCommand } from './ipc'

export interface SaveFile {
  name: string
  revision: string
  modifiedAt: number
  bytes: number
  saveType?: 'auto' | 'manual' | 'unknown'
  country?: string
  date?: string
  version?: string
}

export interface SaveLibrary {
  directory: string
  isCustom: boolean
  files: SaveFile[]
  backups: SaveFile[]
  cloud?: SaveFile[]
  cloudStatus?: 'ready' | 'unknown' | 'error'
}

export interface ResumeSave {
  name: string
  revision: string
  title: string
  modifiedAt: number
}

/** 查询游戏记录的本地继续目标。无可用目标时返回 null。 */
export function gameResumeTarget(name: string): Promise<ResumeSave | null> {
  return invokeCommand<ResumeSave | null>('game_resume_target', { name })
}

type Action =
  | { kind: 'list' | 'details' | 'open' | 'chooseDirectory' | 'resetDirectory' | 'import' }
  | { kind: 'backup' | 'restore' | 'delete' | 'copyCloud'; file: string; revision: string }
  | { kind: 'rename' | 'duplicate'; file: string; revision: string; stem: string }
  | { kind: 'export'; cloud?: boolean; file: string; revision: string; backup: boolean }

/** 读取或操作游戏的存档库。原生对话框取消时返回空值。 */
export function gameSaves(name: string, action: Action): Promise<SaveLibrary | null> {
  return invokeCommand<SaveLibrary | null>('game_saves', { name, action })
}

/** 判断当前游戏是否展示本地存档入口，宿主仍会复核可执行文件。 */
export function supportsSaves(executablePath: string): boolean {
  return /(?:^|[/\\])(?:hoi4|eu4|stellaris)(?:\.exe)?$/i.test(executablePath)
}
