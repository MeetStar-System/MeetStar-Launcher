import { hasHost, invokeCommand } from './ipc'

/** 对应官启布局中已存在的字段，候选项以配置值、显示文字成对传输。 */
export interface GamePreferences {
  debugSupported: boolean
  revision: string
  overrides: Record<string, string>
  fields: {
    key: string
    value: string
    options: [string, string][]
    independentOptions: [string, string][]
  }[]
}

/** 读取或提交同一份设置快照。文件缺失返回 null，拒绝保存时由界面提示。 */
export function gamePreferences(
  name: string,
  edit?: {
    revision: string
    values: Record<string, string>
    expectedOverrides?: Record<string, string>
    overrideChanges?: Record<string, string | null>
  },
  instanceId?: string,
): Promise<GamePreferences | null> {
  return invokeCommand('game_preferences', { name, edit, instanceId })
}

export const teamLogins = ['kojo-joly', 'Wuchang325'] as const
export type TeamLogin = (typeof teamLogins)[number]

export async function projectOpen(
  target: 'github' | 'issues' | 'bilibili' | 'organization' | TeamLogin,
): Promise<void> {
  const repo = 'https://github.com/MeetStar-Team/MeetStar-Launcher'
  const issues = target === 'issues'
  if (target === 'github' || target === 'issues') {
    if (hasHost()) return invokeCommand('project_open', { issues })
    window.open(repo + (issues ? '/issues' : ''), '_blank', 'noopener,noreferrer')
  } else if (target === 'organization') {
    if (hasHost()) return invokeCommand('project_open', { issues, organization: true })
    window.open('https://github.com/MeetStar-Team', '_blank', 'noopener,noreferrer')
  } else if (target === 'bilibili') {
    if (hasHost()) return invokeCommand('project_open', { issues, bilibili: true })
    window.open('https://b23.tv/syUbsyQ', '_blank', 'noopener,noreferrer')
  } else {
    if (hasHost()) return invokeCommand('project_open', { issues, member: target })
    window.open(`https://github.com/${target}`, '_blank', 'noopener,noreferrer')
  }
}
