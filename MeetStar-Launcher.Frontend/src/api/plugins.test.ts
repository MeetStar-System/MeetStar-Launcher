import { beforeEach, describe, expect, it, vi } from 'vitest'

/** 共享 mock 状态：hostPresent 控制降级分支，invoke 记录命令名与参数。 */
const mocks = vi.hoisted(() => {
  class MockIpcError extends Error {
    readonly code?: string

    constructor(code: string | undefined, message: string) {
      super(message)
      this.name = 'IpcError'
      this.code = code
    }
  }

  return {
    hostPresent: true,
    invoke: vi.fn(),
    IpcError: MockIpcError,
  }
})

vi.mock('./ipc', () => ({
  hasHost: () => mocks.hostPresent,
  invokeCommand: mocks.invoke,
  IpcError: mocks.IpcError,
  IpcErrorCode: { PLUGIN_USER_REJECTED: 'PLUGIN_USER_REJECTED' },
}))

import {
  PERMISSION_LABEL_KEYS,
  completePendingPluginPath,
  confirmPluginInstall,
  invokePlugin,
  listPlugins,
  permissionKeys,
  pickPluginPackage,
  preparePluginInstall,
  rejectPluginInstall,
  setPluginEnabled,
  takePendingPluginPaths,
  uninstallPlugin,
  type InstallPreview,
  type InstalledPlugin,
} from './plugins'

const PREVIEW: InstallPreview = {
  id: 'com.example.demo',
  name: '示例插件',
  version: '1.2.3',
  permissions: ['network:fetch'],
  dependencies: [{ id: 'com.example.core', version: '^1.0.0', optional: false }],
  subscribes: ['apps.changed'],
  resolvedOrder: ['com.example.core', 'com.example.demo'],
  missingRequired: [],
  skippedOptional: ['com.example.optional'],
}

const INSTALLED: InstalledPlugin = {
  id: 'com.example.demo',
  name: '示例插件',
  version: '1.2.3',
  grantedPermissions: ['network:fetch'],
  enabled: true,
}

beforeEach(() => {
  mocks.hostPresent = true
  mocks.invoke.mockReset()
})

describe('权限清单', () => {
  it('permissionKeys 固定返回 7 项且顺序与白名单一致', () => {
    expect(permissionKeys()).toEqual([
      'network:fetch',
      'clipboard:read',
      'filesystem:read',
      'filesystem:write',
      'bus:subscribe',
      'bus:publish',
      'log:write',
    ])
  })

  it('每个权限项都有对应的语言包 key', () => {
    for (const key of permissionKeys()) {
      expect(PERMISSION_LABEL_KEYS[key]).toMatch(/^plugins\.perm\./)
    }
  })
})

describe('两段式安装的命令形状', () => {
  it('preparePluginInstall 走 plugin_install_prepare 并传 { packagePath }', async () => {
    mocks.invoke.mockResolvedValue(PREVIEW)
    const result = await preparePluginInstall('C:/pkgs/demo.mslplugin')

    expect(mocks.invoke).toHaveBeenCalledWith('plugin_install_prepare', {
      packagePath: 'C:/pkgs/demo.mslplugin',
    })
    expect(result).toEqual(PREVIEW)
  })

  it('confirmPluginInstall 走 plugin_install_confirm 并传 grantedPermissions', async () => {
    mocks.invoke.mockResolvedValue(INSTALLED)
    const result = await confirmPluginInstall(['network:fetch', 'log:write'])

    expect(mocks.invoke).toHaveBeenCalledWith('plugin_install_confirm', {
      grantedPermissions: ['network:fetch', 'log:write'],
    })
    expect(result).toEqual(INSTALLED)
  })

  it('rejectPluginInstall 走 plugin_install_reject，吞掉 PLUGIN_USER_REJECTED', async () => {
    mocks.invoke.mockRejectedValue(new mocks.IpcError('PLUGIN_USER_REJECTED', '用户已拒绝'))

    await expect(rejectPluginInstall()).resolves.toBeUndefined()
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_install_reject')
  })

  it('rejectPluginInstall 遇到其他 IpcError 照常抛出', async () => {
    const failure = new mocks.IpcError('PLUGIN_PACKAGE_INVALID', '包已损坏')
    mocks.invoke.mockRejectedValue(failure)

    await expect(rejectPluginInstall()).rejects.toBe(failure)
  })

  it('rejectPluginInstall 遇到非 IpcError 异常照常抛出', async () => {
    const failure = new Error('未知异常')
    mocks.invoke.mockRejectedValue(failure)

    await expect(rejectPluginInstall()).rejects.toBe(failure)
  })
})

describe('列表、卸载与调用', () => {
  it('listPlugins 走 plugin_list 并返回数组', async () => {
    mocks.invoke.mockResolvedValue([INSTALLED])
    expect(await listPlugins()).toEqual([INSTALLED])
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_list')
  })

  it('setPluginEnabled 保存状态并返回宿主确认后的插件', async () => {
    const disabled = { ...INSTALLED, enabled: false }
    mocks.invoke.mockResolvedValue(disabled)
    await expect(setPluginEnabled(INSTALLED.id, false)).resolves.toEqual(disabled)
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_set_enabled', {
      pluginId: INSTALLED.id,
      enabled: false,
    })
  })

  it('uninstallPlugin 走 plugin_uninstall 并传 { pluginId }', async () => {
    mocks.invoke.mockResolvedValue(undefined)
    await uninstallPlugin('com.example.demo')
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_uninstall', { pluginId: 'com.example.demo' })
  })

  it('invokePlugin 传 pluginId / export / argsJson', async () => {
    mocks.invoke.mockResolvedValue({ returnCode: 0, hostResult: { ok: true } })
    const result = await invokePlugin('com.example.demo', 'on_tick', '{"n":1}')

    expect(mocks.invoke).toHaveBeenCalledWith('plugin_invoke', {
      pluginId: 'com.example.demo',
      export: 'on_tick',
      argsJson: '{"n":1}',
    })
    expect(result).toEqual({ returnCode: 0, hostResult: { ok: true } })
  })
})

describe('系统文件关联入口', () => {
  it('takePendingPluginPaths 走 plugin_take_pending_path 并返回路径快照', async () => {
    mocks.invoke.mockResolvedValue(['C:/pkgs/a.mslplugin'])
    expect(await takePendingPluginPaths()).toEqual(['C:/pkgs/a.mslplugin'])
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_take_pending_path')
  })

  it('completePendingPluginPath 走 plugin_take_complete 并传 { path }', async () => {
    mocks.invoke.mockResolvedValue(true)
    expect(await completePendingPluginPath('C:/pkgs/a.mslplugin')).toBe(true)
    expect(mocks.invoke).toHaveBeenCalledWith('plugin_take_complete', {
      path: 'C:/pkgs/a.mslplugin',
    })
  })
})

describe('文件选择与浏览器预览降级', () => {
  it('pickPluginPackage 用户取消时返回 null', async () => {
    mocks.invoke.mockResolvedValue(null)
    expect(await pickPluginPackage()).toBeNull()
    expect(mocks.invoke).toHaveBeenCalledWith('dialog_pick_plugin')
  })

  it('hasHost 为 false 时各函数返回空值且不调用 invokeCommand', async () => {
    mocks.hostPresent = false

    expect(await preparePluginInstall('x')).toEqual({
      id: '',
      name: '',
      version: '',
      permissions: [],
      dependencies: [],
      subscribes: [],
      resolvedOrder: [],
      missingRequired: [],
      skippedOptional: [],
    })
    expect(await confirmPluginInstall(['network:fetch'])).toEqual({
      id: '',
      name: '',
      version: '',
      grantedPermissions: [],
      enabled: true,
    })
    await expect(rejectPluginInstall()).resolves.toBeUndefined()
    expect(await listPlugins()).toEqual([])
    await expect(uninstallPlugin('com.example.demo')).resolves.toBeUndefined()
    expect(await invokePlugin('com.example.demo', 'on_tick')).toEqual({
      returnCode: 0,
      hostResult: null,
    })
    expect(await pickPluginPackage()).toBeNull()
    expect(await takePendingPluginPaths()).toEqual([])
    expect(await completePendingPluginPath('x')).toBe(false)
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
