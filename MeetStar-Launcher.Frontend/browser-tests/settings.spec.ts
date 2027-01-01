import { expect, test } from '@playwright/test'

test('关闭行为菜单支持键盘选择和焦点返回', async ({ page }) => {
  await page.goto('/?mock=1')

  await page.getByRole('checkbox', { name: 'I have read and agree to these terms of use' }).check()
  await page.getByRole('button', { name: 'Agree and continue' }).click()
  const startupNotice = page.getByRole('dialog', { name: /^Current build: Development/ })
  await expect(startupNotice).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(startupNotice).toBeHidden()
  await page.getByRole('option', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Launcher', exact: true }).click()

  const trigger = page.getByRole('button', { name: /^When closing the window/ })
  const menu = page.getByRole('menu', { name: 'When closing the window' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(menu.getByRole('menuitemradio', { name: 'Ask every time' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(menu.getByRole('menuitemradio', { name: 'Ask every time' })).toBeFocused()
  await page.keyboard.press('End')
  await expect(menu.getByRole('menuitemradio', { name: 'Quit MSL' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await expect(trigger).toHaveAccessibleName('When closing the window · Quit MSL')
  await expect(trigger).toBeFocused()
})
