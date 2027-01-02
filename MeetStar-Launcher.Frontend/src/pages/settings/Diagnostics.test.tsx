import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { it, expect, vi } from 'vitest'
import * as api from '../../api/diagnostics'
import { LocaleProvider } from '../../i18n/react'
import Diagnostics from './Diagnostics'

it('诊断忽略旧快照和其他实例的结果，卸载后取消订阅', async () => {
  const host = document.createElement('div')
  const root = createRoot(host)
  const game = { name: 'test', instanceId: 'one', executablePath: 'test.exe' }
  const report: api.Report = {
    ...game,
    revision: 2,
    state: 'done',
    checks: [{ kind: 'mods', state: 'error', reason: 'busy', value: null }],
  }
  const off = vi.fn()
  let emit!: (value: api.Report) => void
  vi.spyOn(api, 'onReport').mockImplementation(async (accept) => {
    emit = accept
    accept(report)
    return off
  })
  vi.spyOn(api, 'inspect').mockResolvedValue({ ...report, revision: 1, checks: [] })
  try {
    await act(async () =>
      root.render(
        <LocaleProvider>
          <Diagnostics game={game} />
        </LocaleProvider>,
      ),
    )
    expect(host.querySelectorAll('.diagnostic-row')).toHaveLength(1)
    await act(async () => emit({ ...report, instanceId: 'other', revision: 3, checks: [] }))
    expect(host.querySelectorAll('.diagnostic-row')).toHaveLength(1)
    await act(async () => emit({ ...report, revision: 3, checks: [] }))
    expect(host.querySelectorAll('.diagnostic-row')).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    vi.restoreAllMocks()
  }
  expect(off).toHaveBeenCalledOnce()
})
