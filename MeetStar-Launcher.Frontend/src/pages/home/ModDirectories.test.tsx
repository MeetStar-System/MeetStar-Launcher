import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import * as api from '../../api/mods'
import { IpcError } from '../../api/ipc'
import { LocaleProvider } from '../../i18n/react'
import ModDirectories from './ModDirectories'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
vi.mock('../../components/ui/Select', () => ({
  default: ({
    value,
    onChange,
    disabled,
  }: {
    value: string
    onChange: (value: string) => void
    disabled: boolean
  }) => (
    <button disabled={disabled} onClick={() => onChange('D:/Mods')}>
      {value}
    </button>
  ),
}))
vi.mock('../../components/ui/ModalDialog', () => ({
  default: ({
    open,
    children,
    footer,
  }: {
    open: boolean
    children: ReactNode
    footer: ReactNode
  }) =>
    open ? (
      <section role="dialog">
        {children}
        {footer}
      </section>
    ) : null,
}))

const snapshot: api.ModPaths = {
  defaultDir: 'C:/game/mod',
  directories: { roots: ['D:/Mods'], install: null },
  workshop: [],
  warnings: [],
  count: 1,
  preview: null,
}
const preview = {
  token: 'checked',
  names: ['example'],
  source: snapshot.defaultDir,
  destination: 'D:/Mods/MSL-game',
  bytes: 1024,
  available: 2048,
}

it('取消和空间不足均不迁移，确认时携带原清单摘要，失败保留原位置', async () => {
  const request = vi
    .spyOn(api, 'modPaths')
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, preview: { ...preview, available: 0 } })
    .mockResolvedValueOnce({ ...snapshot, preview })
    .mockRejectedValueOnce(new IpcError('MOD_PATH_CHANGED', 'changed'))
  const host = document.createElement('div')
  const root = createRoot(host)
  const click = async (selector: string) =>
    act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <ModDirectories game="Game" canMigrate saving={false} onBusy={vi.fn()} />
        </LocaleProvider>,
      ),
    )
    await click('.mod-path-select button')
    expect(host.querySelector<HTMLButtonElement>('.btn-primary')!.disabled).toBe(true)
    await click('[role="dialog"] button')
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(request).toHaveBeenCalledTimes(2)
    await click('.mod-path-select button')
    await click('.btn-primary')
    expect(request).toHaveBeenLastCalledWith(
      'Game',
      { kind: 'migrate', target: 'D:/Mods', token: 'checked' },
      expect.any(Function),
    )
    expect(host.querySelector('.mod-path-select button')!.textContent).toBe('')
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
})
