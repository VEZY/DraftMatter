import { expect, it } from 'vitest'
import { detectDownloadPlatform } from './downloadPlatform'

it('offers both Mac architectures when the browser reports an ambiguous Intel user agent', async () => {
  expect(await detectDownloadPlatform({ userAgent: 'Macintosh; Intel Mac OS X 10_15_7' }))
    .toEqual({ platform: 'macOS', processor: undefined })
})

it('uses architecture hints when available and excludes mobile platforms', async () => {
  expect(await detectDownloadPlatform({
    userAgent: 'Windows NT 10.0; Win64; x64',
    userAgentData: {
      platform: 'Windows',
      getHighEntropyValues: async () => ({ architecture: 'arm', bitness: '64' }),
    },
  })).toEqual({ platform: 'Windows', processor: 'ARM64' })
  expect(await detectDownloadPlatform({ userAgent: 'Linux; Android 15' })).toEqual({})
})
