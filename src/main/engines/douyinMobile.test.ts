import { describe, expect, it } from 'vitest';
import { extractDouyinArticleId, imageExtFromUrl, normalizeDouyinShareTarget, parseDouyinRouterHtml } from './douyinMobile';

describe('douyinMobile parser', () => {
  it('parses video _ROUTER_DATA and rewrites playwm to watermark-free play', () => {
    const router = {
      loaderData: {
        video_layout: {},
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7707669953352076582',
                desc: '分享一些炫酷的科普动画skill！ #ai动画',
                create_time: 1700000000,
                author: { nickname: 'Cooper说' },
                video: {
                  duration: 63574,
                  width: 1080,
                  height: 1440,
                  play_addr: {
                    url_list: ['https://aweme.snssdk.com/aweme/v1/playwm/?ratio=720p&video_id=abc']
                  },
                  cover: {
                    url_list: ['https://p26-sign.douyinpic.com/cover.jpg']
                  }
                },
                music: {
                  play_url: {
                    url_list: ['https://sf3-cdn.douyinstatic.com/audio.mp3']
                  }
                }
              }
            ]
          }
        }
      }
    };
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`;
    const res = parseDouyinRouterHtml(html, 'https://v.douyin.com/tuWLJEIDQ5g/');

    expect(res.platform).toBe('douyin');
    expect(res.title).toBe('分享一些炫酷的科普动画skill！ #ai动画');
    expect(res.uploader).toBe('Cooper说');
    expect(res.videoId).toBe('7707669953352076582');
    expect(res.durationSec).toBe(64);
    expect(res.uploadDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.coverUrl).toBe('https://p26-sign.douyinpic.com/cover.jpg');
    expect(res.variants).toHaveLength(5);
    expect(res.variants.slice(0, 4).map((v) => v.quality)).toEqual(['1080p', '720p', '540p', 'original']);
    expect(res.variants[0].url).toBe('https://aweme.snssdk.com/aweme/v1/play/?video_id=abc&ratio=1080p&line=0');
    expect(res.variants[1].url).toBe('https://aweme.snssdk.com/aweme/v1/play/?video_id=abc&ratio=720p&line=0');
    expect(res.variants[2].url).toBe('https://aweme.snssdk.com/aweme/v1/play/?video_id=abc&ratio=540p&line=0');
    expect(res.variants[3].url).toBe('https://aweme.snssdk.com/aweme/v1/play/?video_id=abc&ratio=default&line=0');
    expect(res.variants[0].engine).toBe('direct');
    expect(res.variants[4].quality).toBe('audio');
  });

  it('falls back to replacing playwm when video_id and uri are absent', () => {
    const router = {
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7707669953352076582',
                desc: 'fallback video',
                video: {
                  width: 720,
                  height: 1280,
                  play_addr: {
                    url_list: ['https://cdn.example.com/playwm/sample.mp4']
                  }
                }
              }
            ]
          }
        }
      }
    };
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`;
    const res = parseDouyinRouterHtml(html, 'https://v.douyin.com/fallback/');

    expect(res.variants).toHaveLength(1);
    expect(res.variants[0].url).toBe('https://cdn.example.com/play/sample.mp4');
    expect(res.variants[0].quality).toBe('720p');
    expect(res.variants[0].ext).toBe('mp4');
  });

  it('parses multi-image note payload', () => {
    const router = {
      loaderData: {
        'note_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '123456',
                desc: '图文笔记示例',
                author: { nickname: '作者A' },
                images: [
                  { url_list: ['https://p1.douyinpic.com/1.jpg'] },
                  { url_list: ['https://p1.douyinpic.com/2.jpg'] }
                ]
              }
            ]
          }
        }
      }
    };
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`;
    const res = parseDouyinRouterHtml(html, 'https://www.douyin.com/note/123456');

    expect(res.variants).toHaveLength(2);
    expect(res.variants[0].quality).toBe('image1');
    expect(res.variants[0].ext).toBe('jpg');
    expect(res.variants[1].quality).toBe('image2');
  });

  it('throws clear error when _ROUTER_DATA is missing', () => {
    expect(() => parseDouyinRouterHtml('<html><body>blocked</body></html>', 'https://v.douyin.com/x/')).toThrow(
      /_ROUTER_DATA/
    );
  });

  it('normalizes douyin long URLs to iesdouyin mobile share pages', () => {
    expect(normalizeDouyinShareTarget('https://www.douyin.com/video/7707669953352076582')).toBe(
      'https://www.iesdouyin.com/share/video/7707669953352076582/'
    );
    expect(normalizeDouyinShareTarget('https://www.douyin.com/note/987654321')).toBe(
      'https://www.iesdouyin.com/share/note/987654321/'
    );
    expect(normalizeDouyinShareTarget('https://v.douyin.com/tuWLJEIDQ5g/')).toBe(
      'https://v.douyin.com/tuWLJEIDQ5g/'
    );
    expect(normalizeDouyinShareTarget('https://www.douyin.com/article/7607365163280387362?from=share')).toBe(
      'https://www.douyin.com/article/7607365163280387362'
    );
    expect(normalizeDouyinShareTarget('https://www.douyin.com/discover?modal_id=7707669953352076582')).toBe(
      'https://www.iesdouyin.com/share/video/7707669953352076582/'
    );
    expect(normalizeDouyinShareTarget('https://m.douyin.com/share/note/987654321')).toBe(
      'https://www.iesdouyin.com/share/note/987654321/'
    );
  });

  it('extracts article id from douyin long article urls', () => {
    expect(extractDouyinArticleId('https://www.douyin.com/article/7607365163280387362?x=1')).toBe(
      '7607365163280387362'
    );
    expect(extractDouyinArticleId('https://www.iesdouyin.com/share/article/7607365163280387362/')).toBe(
      '7607365163280387362'
    );
    expect(extractDouyinArticleId('https://www.douyin.com/video/7707669953352076582')).toBeUndefined();
  });

  it('image note (aweme_type=2) yields only image variants with real extension, no fake mp4', () => {
    const router = {
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7666660957367651630',
                aweme_type: 2,
                desc: 'AI 图标不是越立体越好',
                author: { nickname: 'AI美术笔记' },
                images: [
                  {
                    url_list: ['https://p26-sign.douyinpic.com/tos-cn-i-dy/aaa~tplv-dy-lqen-new:1086:1448:q80.webp?x=1'],
                    width: 1086,
                    height: 1448
                  },
                  { url_list: ['https://p5-sign.douyinpic.com/tos-cn-i-dy/bbb.jpeg?x=2'] }
                ],
                video: {
                  duration: 0,
                  width: 1086,
                  height: 1448,
                  play_addr: {
                    uri: 'https://sf6-cdn-tos.douyinstatic.com/obj/tos-cn-ve-2774/o8ZVwqiMIgQ',
                    url_list: [
                      'https://aweme.snssdk.com/aweme/v1/playwm/?video_id=https://sf6-cdn-tos.douyinstatic.com/obj/tos-cn-ve-2774/o8ZVwqiMIgQ&ratio=720p&line=0'
                    ]
                  }
                },
                music: { play_url: { url_list: ['https://sf3-cdn.douyinstatic.com/audio.mp3'] } }
              }
            ]
          }
        }
      }
    };
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`;
    const res = parseDouyinRouterHtml(html, 'https://v.douyin.com/0Hxt5eGs22s/');

    expect(res.mediaKind).toBe('images');
    expect(res.variants.filter((v) => v.ext === 'mp4')).toHaveLength(0);
    expect(res.variants.map((v) => v.quality)).toEqual(['image1', 'image2', 'audio']);
    expect(res.variants[0].ext).toBe('webp');
    expect(res.variants[0].width).toBe(1086);
    expect(res.variants[0].height).toBe(1448);
    expect(res.variants[1].ext).toBe('jpg');
    // 图文作品的全部图片与原声都归入以作品名命名的子文件夹
    expect(res.variants.map((v) => v.subfolder)).toEqual(['AI 图标不是越立体越好', 'AI 图标不是越立体越好', 'AI 图标不是越立体越好']);
    expect(res.durationSec).toBeUndefined();
    expect(res.coverUrl).toContain('douyinpic.com');
  });

  it('imageExtFromUrl maps url suffix to real extension', () => {
    expect(imageExtFromUrl('https://p1.douyinpic.com/a~tplv-x:1086:1448:q80.webp?x=1')).toBe('webp');
    expect(imageExtFromUrl('https://p1.douyinpic.com/a.jpeg')).toBe('jpg');
    expect(imageExtFromUrl('https://p1.douyinpic.com/a.png')).toBe('png');
    expect(imageExtFromUrl('https://p1.douyinpic.com/a')).toBe('jpg');
  });

  it('image note without music.play_url falls back to video.play_addr as origin audio (m4a)', () => {
    const router = {
      loaderData: {
        'video_(id)/page': {
          videoInfoRes: {
            item_list: [
              {
                aweme_id: '7666660957367651630',
                aweme_type: 2,
                desc: '图文原声示例',
                images: [{ url_list: ['https://p1.douyinpic.com/a~tplv-x:q80.webp'] }],
                video: {
                  duration: 0,
                  play_addr: { uri: 'https://sf6-cdn-tos.douyinstatic.com/obj/tos-cn-ve-2774/o8ZVwqiMIgQ' }
                }
              }
            ]
          }
        }
      }
    };
    const html = `<script>window._ROUTER_DATA = ${JSON.stringify(router)}</script>`;
    const res = parseDouyinRouterHtml(html, 'https://v.douyin.com/0Hxt5eGs22s/');
    expect(res.variants.map((v) => v.quality)).toEqual(['image1', 'audio']);
    expect(res.variants[1].ext).toBe('m4a');
    expect(res.variants[1].url).toBe('https://sf6-cdn-tos.douyinstatic.com/obj/tos-cn-ve-2774/o8ZVwqiMIgQ');
    expect(res.variants[0].subfolder).toBe('图文原声示例');
    expect(res.variants[1].subfolder).toBe('图文原声示例');
  });
});
