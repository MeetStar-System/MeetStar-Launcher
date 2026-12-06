/** 菜单项定义（Menu.tsx 与 App.tsx 共用） */
export interface MenuItem {
  id: string
  label: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  /** 在该项之前画一条分隔线 */
  separatorBefore?: boolean
}
