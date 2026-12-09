type BrowserPlatform = Pick<Navigator, 'userAgent'>
  & { userAgentData?: { platform: string; getHighEntropyValues(keys: string[]): Promise<{ architecture?: string; bitness?: string }> } }

export async function detectDownloadPlatform(browser: BrowserPlatform) {
  const hints = browser.userAgentData
  const identity = hints?.platform || browser.userAgent
  const platform = /Android|iPhone|iPad|iPod/i.test(identity) || /Macintosh.*Mobile/i.test(browser.userAgent) ? undefined
    : /Windows/i.test(identity) ? 'Windows'
    : /macOS|Macintosh/i.test(identity) ? 'macOS'
    : /Linux/i.test(identity) ? 'Linux' : undefined
  if (!platform) return {}
  const hardware = await hints?.getHighEntropyValues(['architecture', 'bitness']).catch(() => undefined)
  const arm = (hardware?.architecture === 'arm' && hardware.bitness === '64') || /aarch64|arm64/i.test(browser.userAgent)
  // Browsers often report Macintosh Intel on Apple silicon and Win64 on ARM.
  const x64 = (hardware?.architecture === 'x86' && hardware.bitness === '64')
    || (platform === 'Linux' && /x86_64/i.test(browser.userAgent))
  const processor = arm ? (platform === 'macOS' ? 'Apple silicon' : 'ARM64')
    : x64 ? (platform === 'macOS' ? 'Intel' : 'Intel / AMD 64-bit') : undefined
  return { platform, processor }
}
