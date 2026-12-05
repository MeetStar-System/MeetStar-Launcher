import { describe, expect, it } from 'vitest'
import { md5Hex } from './md5'

/**
 * 标准向量（RFC 1321 附录 A.5）+ 一个真实邮箱。
 * 这些用例是这份手写实现的唯一正确性依据：任何一处位移、K 表或字节序改错都会让它们失败。
 */
describe('md5Hex', () => {
  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['a', '0cc175b9c0f1b6a831c399e269772661'],
    ['abc', '900150983cd24fb0d6963f7d28e17f72'],
    ['message digest', 'f96b697d7cb7938d525a2f31aaf161d0'],
    ['abcdefghijklmnopqrstuvwxyz', 'c3fcd3d76192e4007dfb496cca67e13b'],
    [
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
      'd174ab98d277d9f5a5611c2c9f419d9f',
    ],
    [
      '12345678901234567890123456789012345678901234567890123456789012345678901234567890',
      '57edf4a22be3c955ac49da2e2107b67a',
    ],
  ])('%j 的摘要', (input, digest) => {
    expect(md5Hex(input)).toBe(digest)
  })

  it('跨过 56 字节补位边界', () => {
    // 55 字节时补位刚好塞进同一块，56 字节会多做一块；这里用 56 个字符固定住后者
    expect(md5Hex('a'.repeat(56))).toBe('3b0c8ac703f828b04c6c197006d17218')
    expect(md5Hex('a'.repeat(64))).toBe('014842d480b571495a4a0363793f7367')
  })

  it('非 ASCII 按 UTF-8 取字节', () => {
    expect(md5Hex('中文')).toBe('a7bac2239fcdcb3a067903d8077c4a07')
  })
})
