import { describe, expect, it } from 'vitest'
import { avatarEmail, cravatarUrl } from './avatar'

describe('cravatarUrl', () => {
  it('按 Cravatar 的三步规范算什么：去空格 → 小写 → MD5', () => {
    expect(cravatarUrl('tester@example.com', 20)).toBe(
      'https://cravatar.com/avatar/f40aca99b2ca1491dbf6ec55597c4397?s=20&d=404',
    )
  })

  it('大小写与首尾空格不影响哈希', () => {
    const canonical = cravatarUrl('tester@example.com', 40)
    expect(cravatarUrl('  Tester@Example.COM  ', 40)).toBe(canonical)
    expect(cravatarUrl('TESTER@EXAMPLE.COM', 40)).toBe(canonical)
  })

  it('没有邮箱时返回 null，调用方不发请求', () => {
    expect(cravatarUrl(null, 20)).toBeNull()
    expect(cravatarUrl(undefined, 20)).toBeNull()
    expect(cravatarUrl('', 20)).toBeNull()
    expect(cravatarUrl('   ', 20)).toBeNull()
  })

  it('打码邮箱不参与哈希：Cravatar 只认完整地址', () => {
    expect(cravatarUrl('kxx*****@q*.com', 20)).toBeNull()
  })

  it('尺寸取整并夹到 Cravatar 接受的范围内', () => {
    expect(cravatarUrl('a@b.c', 20.4)).toContain('s=20&')
    expect(cravatarUrl('a@b.c', 0)).toContain('s=1&')
    expect(cravatarUrl('a@b.c', 9999)).toContain('s=2048&')
  })

  it('固定带 d=404：不传 d 时 Cravatar 会给随机几何图', () => {
    expect(cravatarUrl('a@b.c', 20)).toContain('d=404')
  })
})

describe('avatarEmail', () => {
  it('完整资料优先，打码或空白资料回退到登录记录', () => {
    expect(avatarEmail('new@example.com', 'old@example.com')).toBe('new@example.com')
    expect(avatarEmail('t***@example.com', 'test@example.com')).toBe('test@example.com')
    expect(avatarEmail(' ', 'test@example.com')).toBe('test@example.com')
    expect(avatarEmail('t***@example.com', null)).toBeNull()
    expect(avatarEmail(null, 't***@example.com')).toBeNull()
  })
})
