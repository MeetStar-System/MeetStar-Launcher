/**
 * MD5（RFC 1321）。Cravatar 要求邮箱哈希按 MD5 计算，而 WebCrypto 不提供 MD5，
 * 只为这一处引入哈希库不划算，所以自带一份最小实现。
 * 只用于拼头像 URL，不参与任何签名或凭据校验。
 * 正确性由 md5.test.ts 的标准向量钉住。
 */

/** 每轮的左旋位数，索引即轮次 */
const SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

/** K[i] = floor(|sin(i + 1)| × 2³²)，标准表由它生成，省掉 64 个魔数的抄写风险 */
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000))

/** 小写 32 位十六进制摘要 */
export function md5Hex(text: string): string {
  const input = new TextEncoder().encode(text)

  // 补位：追加 0x80 与若干 0，使长度 ≡ 56 (mod 64)，末尾 8 字节写原始比特长度（小端）
  const paddedLength = (((input.length + 8) >> 6) + 1) << 6
  const buffer = new Uint8Array(paddedLength)
  buffer.set(input)
  buffer[input.length] = 0x80

  const view = new DataView(buffer.buffer)
  const bitLength = input.length * 8
  view.setUint32(paddedLength - 8, bitLength >>> 0, true)
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 0x100000000), true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const words = new Uint32Array(16)

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4, true)

    let a = a0
    let b = b0
    let c = c0
    let d = d0

    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) & 15
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) & 15
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) & 15
      }

      // 四项相加在 mod 2³² 下封闭，总和不超过 2⁵³ 所以 double 运算不丢精度
      const sum = (a + f + K[i] + words[g]) >>> 0
      const shifted = SHIFTS[i]
      a = d
      d = c
      c = b
      b = (b + ((sum << shifted) | (sum >>> (32 - shifted)))) >>> 0
    }

    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  return [a0, b0, c0, d0].map(littleEndianHex).join('')
}

function littleEndianHex(word: number): string {
  let out = ''
  for (let i = 0; i < 4; i++) {
    out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0')
  }
  return out
}
