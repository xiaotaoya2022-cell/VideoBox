import { describe, expect, it } from 'vitest';
import { buildDouyinArticleResult, countArticleWords, markdownToPlainText } from './douyinArticle';

describe('douyinArticle builder', () => {
  const detail = {
    aweme_id: '7607365163280387362',
    aweme_type: 163,
    desc: '油管大神 Dankoe 分享 #dankoe',
    create_time: 1771241160,
    author: { nickname: '溯本析微' },
    article_info: {
      article_id: '7607365163280387362',
      article_title: 'AI 时代真正的高收入技能是成为你自己',
      article_content: JSON.stringify({
        long_article_abstract: '我想先问你一个乍听有些奇怪的问题。',
        markdown: '> Dan Koe 是美国知名的“一人公司”教父。\n\n## 第一节\n\n**核心观点**：成为你自己。\n\n- 第一点\n- 第二点'
      }),
      fe_data: JSON.stringify({
        head_poster_list: { url_list: ['https://p26-sign.douyinpic.com/tos-cn-i-jm8ajry58r/poster~tplv-dy-long-article:0:0.jpeg?x=1'] }
      })
    }
  };

  it('builds markdown and plain text variants for a long article', () => {
    const res = buildDouyinArticleResult(detail, 'https://www.douyin.com/article/7607365163280387362');

    expect(res.platform).toBe('douyin');
    expect(res.mediaKind).toBe('article');
    expect(res.title).toBe('AI 时代真正的高收入技能是成为你自己');
    expect(res.uploader).toBe('溯本析微');
    expect(res.uploadDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.description).toBe('我想先问你一个乍听有些奇怪的问题。');
    expect(res.coverUrl).toContain('douyinpic.com');
    expect(res.articleMarkdown).toContain('## 第一节');
    expect(res.articleWords && res.articleWords > 10).toBe(true);

    const md = res.variants.find((v) => v.ext === 'md');
    const txt = res.variants.find((v) => v.ext === 'txt');
    expect(md?.quality).toBe('article-md');
    expect(md?.textContent).toContain('# AI 时代真正的高收入技能是成为你自己');
    expect(md?.textContent).toContain('原文链接：https://www.douyin.com/article/7607365163280387362');
    expect(md?.textContent).toContain('## 第一节');
    expect(txt?.quality).toBe('article-txt');
    expect(txt?.textContent).not.toContain('## 第一节');
    expect(txt?.textContent).toContain('第一节');
    expect(txt?.textContent).toContain('核心观点：成为你自己。');
    expect(txt?.textContent).toContain('- 第一点');
  });

  it('throws a clear error when article body is empty', () => {
    expect(() =>
      buildDouyinArticleResult(
        { article_info: { article_title: '空文章', article_content: JSON.stringify({ markdown: '' }) } },
        'https://www.douyin.com/article/1'
      )
    ).toThrow(/正文为空/);
  });

  it('markdownToPlainText strips markup but keeps content', () => {
    const out = markdownToPlainText('## 标题\n\n> 引用 **加粗** 与 `代码`\n\n![图](https://x/y.png)\n\n[链接](https://a.com)');
    expect(out).toContain('标题');
    expect(out).not.toContain('##');
    expect(out).toContain('引用 加粗 与 代码');
    expect(out).toContain('[图片：图]');
    expect(out).toContain('链接（https://a.com）');
  });

  it('countArticleWords counts CJK chars and latin words', () => {
    expect(countArticleWords('你好世界 hello world 2026')).toBe(7);
  });
});