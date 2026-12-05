import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Btn from './Btn.vue'

describe('Btn', () => {
  it('默认渲染普通按钮', () => {
    const wrapper = mount(Btn, { slots: { default: '启动' } })
    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('button')
    expect(button.classes()).toContain('btn')
    // 默认 variant/size 不加修饰类，样式完全走 .btn
    expect(button.classes()).not.toContain('btn-primary')
    expect(button.classes()).not.toContain('btn-md')
    expect(button.text()).toBe('启动')
  })

  it('variant 与 size 映射成类名', () => {
    const wrapper = mount(Btn, { props: { variant: 'primary', size: 'sm' } })
    const button = wrapper.get('button')
    expect(button.classes()).toEqual(expect.arrayContaining(['btn', 'btn-primary', 'btn-sm']))
  })

  it('透传 click 与其他属性', async () => {
    const wrapper = mount(Btn, {
      props: { type: 'submit' },
      attrs: { title: '确认', disabled: true },
    })
    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('submit')
    expect(button.attributes('title')).toBe('确认')
    expect(button.attributes('disabled')).toBeDefined()
  })
})
