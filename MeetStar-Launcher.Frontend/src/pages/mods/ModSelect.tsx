import * as Menu from '@radix-ui/react-dropdown-menu'
import Icon from '../../components/ui/Icon'

/** 模组筛选和来源选择共用的单选菜单，保留空字符串作为全部选项。 */
export default function ModSelect<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  const selected = options.find((option) => option.value === value)?.label ?? label
  return (
    <Menu.Root>
      <Menu.Trigger
        type="button"
        className="mods-filter"
        disabled={disabled}
        aria-label={selected === label ? label : `${label} · ${selected}`}
        title={selected}
      >
        <span>{selected}</span>
        <Icon name="chevron-right" size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="menu mods-menu mods-filter-menu"
          sideOffset={5}
          align="start"
          collisionPadding={10}
          aria-label={label}
        >
          <Menu.RadioGroup
            value={value}
            onValueChange={(next) => {
              const option = options.find((item) => item.value === next)
              if (option && next !== value) onChange(option.value)
            }}
          >
            {options.map((option) => (
              <Menu.RadioItem
                key={option.value}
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
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
