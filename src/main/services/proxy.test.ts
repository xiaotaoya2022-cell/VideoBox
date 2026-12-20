import { describe, expect, it } from 'vitest';
import { normalizeProxyUrl, platformGroup, resolveProxyForPlatform } from './proxy';
import type { AppSettings } from '../../shared/types';

function makeSettings(patch: Partial<AppSettings>): AppSettings {
  return {
    downloadDir: 'D:/dl',
    tempDir: 'D:/tmp',
    maxDownloadQueue: 3,
    chunkConcurrency: 4,
    namingTemplate: '{platform}/{user_name}-{content}.{ext}',
    proxyMode: 'system',
    proxyUrl: '',
    proxyDomestic: true,
    proxyInternational: true,
    parseServiceUrl: 'http://127.0.0.1:8721',
    parseServiceToken: 'tok',
    uiLang: 'zh-CN',
    uiTheme: 'dark',
    cookies: {},
    whisperModel: 'base',
    asrCloudBaseUrl: '',
    asrCloudApiKey: '',
    asrCloudModel: '',
    llmBaseUrl: '',
    llmApiKey: '',
    llmModel: '',
    ...patch
  };
}

describe('proxy routing & 4 proxy modes', () => {
  it('classifies domestic vs international platforms accurately', () => {
    expect(platformGroup('douyin')).toBe('domestic');
    expect(platformGroup('bilibili')).toBe('domestic');
    expect(platformGroup('xhs')).toBe('domestic');
    expect(platformGroup('youtube')).toBe('international');
    expect(platformGroup('tiktok')).toBe('international');
  });

  it('supports none, system, http, and socks5 proxy modes with split rules', () => {
    expect(resolveProxyForPlatform(makeSettings({ proxyMode: 'none' }), 'youtube')).toEqual({
      ytdlpProxy: '',
      clientProxy: undefined
    });
    expect(resolveProxyForPlatform(makeSettings({ proxyMode: 'system' }), 'youtube')).toEqual({});

    const httpSplit = makeSettings({
      proxyMode: 'http',
      proxyUrl: '127.0.0.1:7890',
      proxyDomestic: false,
      proxyInternational: true
    });
    expect(resolveProxyForPlatform(httpSplit, 'youtube')).toEqual({
      ytdlpProxy: 'http://127.0.0.1:7890',
      clientProxy: 'http://127.0.0.1:7890'
    });
    expect(resolveProxyForPlatform(httpSplit, 'bilibili')).toEqual({
      ytdlpProxy: '',
      clientProxy: undefined
    });

    const socks = makeSettings({ proxyMode: 'socks5', proxyUrl: '127.0.0.1:10808' });
    expect(normalizeProxyUrl('socks5', '127.0.0.1:10808')).toBe('socks5://127.0.0.1:10808');
    expect(resolveProxyForPlatform(socks, 'youtube')).toEqual({
      ytdlpProxy: 'socks5://127.0.0.1:10808',
      clientProxy: undefined
    });
  });
});
