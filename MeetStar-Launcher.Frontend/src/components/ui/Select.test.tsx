import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import Select from './Select'

afterEach(cleanup)

it('报告新选项，受控值更新后显示已选状态', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const options = [
    { value: 'all', label: '全部' },
    { value: 'local', label: '本地' },
  ]
  const { rerender } = render(
    <Select label="来源" value="all" options={options} onChange={onChange} />,
  )

  await user.click(screen.getByRole('button', { name: '来源 · 全部' }))
  await user.click(await screen.findByRole('menuitemradio', { name: '本地' }))
  expect(onChange).toHaveBeenCalledExactlyOnceWith('local')

  rerender(<Select label="来源" value="local" options={options} onChange={onChange} />)
  await user.click(screen.getByRole('button', { name: '来源 · 本地' }))
  const selected = await screen.findByRole('menuitemradio', { name: '本地', checked: true })
  await user.click(selected)
  expect(onChange).toHaveBeenCalledTimes(1)
})
