import { expect, it } from 'vitest'
import { isNewerDesktopVersion } from './DesktopUpdateNotice'

it('compares alpha numbers numerically and respects release stages', () => {
  expect(isNewerDesktopVersion('0.1.0-alpha.18', '0.1.0-alpha.9')).toBe(true)
  expect(isNewerDesktopVersion('0.1.0-beta.1', '0.1.0-alpha.18')).toBe(true)
  expect(isNewerDesktopVersion('0.1.0', '0.1.0-rc.2')).toBe(true)
  expect(isNewerDesktopVersion('0.1.0-alpha.18', '0.1.0')).toBe(false)
  expect(isNewerDesktopVersion('0.1.0-alpha.18', '0.1.0-alpha.18')).toBe(false)
})
