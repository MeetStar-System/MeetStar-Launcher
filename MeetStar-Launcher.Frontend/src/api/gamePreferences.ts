import { hasHost, invokeCommand } from './ipc'

/** 对应官启布局中已存在的字段，候选项以配置值、显示文字成对传输。 */
export interface GamePreferences {
  revision: string
  fields: { key: string; value: string; options: [string, string][] }[]
}

/** 读取或提交同一份设置快照。文件缺失返回 null，拒绝保存时由界面提示。 */
export function gamePreferences(
  name: string,
  edit?: { revision: string; values: Record<string, string> },
): Promise<GamePreferences | null> {
  return invokeCommand('game_preferences', { name, edit })
}

/** 浏览器预览打开新标签页，桌面端只由宿主打开固定项目地址。 */
export async function projectOpen(issues: boolean): Promise<void> {
  if (hasHost()) return invokeCommand('project_open', { issues })
  window.open(
    'https://github.com/MeetStar-System/MeetStar-Launcher' + (issues ? '/issues' : ''),
    '_blank',
    'noopener,noreferrer',
  )
}
