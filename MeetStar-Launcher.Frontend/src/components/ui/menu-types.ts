/** 菜单项定义：与 Menu.vue 分离，避免在 <script setup> 里写导出 */
export interface MenuItem {
  id: string
  label: string
  icon?: string
  danger?: boolean
  disabled?: boolean
  /** 在该项之前画一条分隔线 */
  separatorBefore?: boolean
}
