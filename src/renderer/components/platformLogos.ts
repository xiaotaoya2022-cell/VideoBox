/**
 * 平台官方品牌图标（本地打包资源，来自各平台官网 favicon / 官方应用图标）。
 */
import tiktok from '../assets/platforms/tiktok.png';
import instagram from '../assets/platforms/instagram.png';
import x from '../assets/platforms/x.png';
import douyin from '../assets/platforms/douyin.png';
import xiaohongshu from '../assets/platforms/xiaohongshu.png';
import bilibili from '../assets/platforms/bilibili.png';
import youtube from '../assets/platforms/youtube.png';
import facebook from '../assets/platforms/facebook.png';
import kwai from '../assets/platforms/kwai.png';
import kuaishou from '../assets/platforms/kuaishou.png';
import vimeo from '../assets/platforms/vimeo.png';
import xinpianchang from '../assets/platforms/xinpianchang.png';

export const PLATFORM_LOGOS = {
  tiktok,
  instagram,
  x,
  douyin,
  xiaohongshu,
  bilibili,
  youtube,
  facebook,
  kwai,
  kuaishou,
  vimeo,
  xinpianchang
} as const;

export type PlatformLogoKey = keyof typeof PLATFORM_LOGOS;