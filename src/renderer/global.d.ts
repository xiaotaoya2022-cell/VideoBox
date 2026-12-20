import type { VideoBoxApi } from '../preload/bridge';

declare global {
  interface Window {
    videobox: VideoBoxApi;
  }
}

export {};
