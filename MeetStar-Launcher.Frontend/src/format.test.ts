import { describe, expect, it } from 'vitest'
import { fileName, parentDir } from './format'

describe('fileName', () => {
  it('取出 Windows 完整路径里的文件名', () => {
    expect(fileName('C:\\Games\\Stellaris\\stellaris.exe')).toBe('stellaris.exe')
  })

  it('也认正斜杠与末尾分隔符', () => {
    expect(fileName('C:/Games/CK3/ck3.exe')).toBe('ck3.exe')
    expect(fileName('C:\\Games\\CK3\\')).toBe('CK3')
  })

  it('路径里没有分隔符时原样返回', () => {
    expect(fileName('stellaris.exe')).toBe('stellaris.exe')
  })
})

describe('parentDir', () => {
  it('拼出可执行文件所在目录', () => {
    expect(parentDir('C:\\Games\\Stellaris\\stellaris.exe')).toBe('C:\\Games\\Stellaris')
  })

  it('盘符根目录下的文件只剩根路径', () => {
    expect(parentDir('C:\\stellaris.exe')).toBe('C:\\')
  })

  it('层级不足时返回空串', () => {
    expect(parentDir('stellaris.exe')).toBe('')
  })
})
