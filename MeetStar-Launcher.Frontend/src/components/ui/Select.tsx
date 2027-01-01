import { useCallback } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import DropdownContent from './DropdownContent'
import Icon from './Icon'
import './Select.css'

/** 受控单选菜单，选项缺失时显示字段名，保留空字符串作为全部选项。 */
export default function Select<T extends string>({
  id,
  label,
  value,
  options,
  disabled,
  reserveScrollbar,
  filterIcon,
  onChange,
}: {
  id?: string
  label: string
  value: T
  options: { value: T; label: string }[]
  disabled?: boolean
  reserveScrollbar?: boolean
  /** 紧凑筛选按钮以空字符串表示未筛选。 */
  filterIcon?: string
  onChange: (value: T) => void
}) {
  // 等浮层完成定位后再聚焦，避免长列表打开时跳到第一项。
  const focusSelected = useCallback((item: HTMLDivElement | null) => {
    if (!item) return
    const frame = requestAnimationFrame(() => {
      item.focus({ preventScroll: true })
      item.scrollIntoView?.({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  const selected = options.find((option) => option.value === value)?.label ?? label
  return (
    <Menu.Root>
      <Menu.Trigger
        type="button"
        {...(id ? { id } : {})}
        className="ui-select"
        data-filter={filterIcon ? (value ? 'active' : 'all') : undefined}
        disabled={disabled}
        aria-label={selected === label ? label : `${label} · ${selected}`}
        title={selected}
      >
        {filterIcon ? (
          <span>
            <Icon name={filterIcon} size={18} />
          </span>
        ) : (
          <>
            <span>{selected}</span>
            <Icon name="chevron-right" size={14} />
          </>
        )}
      </Menu.Trigger>
      <Menu.Portal>
        <DropdownContent
          className="menu ui-select-menu"
          data-reserve-scrollbar={reserveScrollbar || undefined}
          sideOffset={5}
          align={filterIcon ? 'end' : 'start'}
          collisionPadding={10}
          aria-label={label}
        >
          <Menu.RadioGroup
            className="ui-select-options"
            value={value}
            onValueChange={(next) => {
              const option = options.find((item) => item.value === next)
              if (option && next !== value) onChange(option.value)
            }}
          >
            {options.map((option) => (
              <Menu.RadioItem
                key={option.value}
                ref={option.value === value ? focusSelected : undefined}
                value={option.value}
                className="menu-item"
                textValue={option.label}
              >
                <span title={option.label}>{option.label}</span>
                <Menu.ItemIndicator>
                  <Icon name="check" size={16} />
                </Menu.ItemIndicator>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </DropdownContent>
      </Menu.Portal>
    </Menu.Root>
  )
}
