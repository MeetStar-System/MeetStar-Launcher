import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import Avatar from './Avatar.vue'

/**
 * 三级回退是这组用例的全部内容：图片可用时渲染图片，图片失败时换首字，
 * 首字也没有时用默认插槽。任一级缺失都会在标题栏留一个空圆。
 */
describe('Avatar', () => {
  it('有邮箱时渲染 Cravatar 图片', () => {
    const wrapper = mount(Avatar, {
      props: { email: 'tester@example.com', letter: 'T', size: 20 },
    })
    const img = wrapper.get('img')
    expect(img.attributes('src')).toContain('cravatar.com/avatar/')
    expect(img.attributes('src')).toContain('d=404')
    expect(wrapper.text()).toBe('')
  })

  it('图片加载失败后改用首字', async () => {
    const wrapper = mount(Avatar, { props: { email: 'a@b.c', letter: 'A' } })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('A')
  })

  it('没有邮箱时直接显示首字，不发请求', () => {
    const wrapper = mount(Avatar, { props: { email: null, letter: 'B' } })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('B')
  })

  it('邮箱和首字都没有时渲染默认插槽', () => {
    const wrapper = mount(Avatar, {
      props: { email: null, letter: '' },
      slots: { default: '<i class="fallback" />' },
    })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('.fallback').exists()).toBe(true)
  })

  it('换账户后重新尝试图片', async () => {
    const wrapper = mount(Avatar, { props: { email: 'a@b.c', letter: 'A' } })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)

    await wrapper.setProps({ email: 'other@example.com' })
    expect(wrapper.get('img').attributes('src')).toContain('cravatar.com/avatar/')
  })

  it('按设备像素比请求更大的图，避免高分屏发糊', () => {
    const wrapper = mount(Avatar, { props: { email: 'a@b.c', size: 20 } })
    const src = wrapper.get('img').attributes('src') ?? ''
    const scale = window.devicePixelRatio || 1
    expect(src).toContain(`s=${Math.round(20 * scale)}&`)
  })
})
