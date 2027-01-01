import type { ComponentPropsWithoutRef } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { showFloatingLayer } from '../../motion'

function enterMenu(element: HTMLDivElement | null) {
  if (!element) return
  return showFloatingLayer(element, 'menu')
}

/** 菜单碰到视口边缘翻转时，沿 Radix 最终定位的触发边展开。 */
export default function DropdownContent({
  style,
  ...props
}: ComponentPropsWithoutRef<typeof Menu.Content>) {
  return (
    <Menu.Content
      {...props}
      ref={enterMenu}
      style={{ transformOrigin: 'var(--radix-dropdown-menu-content-transform-origin)', ...style }}
    />
  )
}
