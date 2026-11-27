/// <reference types="vite/client" />
import type { ShortsFactoryBridge } from "../shared/ipcTypes.js";

declare global {
  interface Window {
    shortsFactory: ShortsFactoryBridge;
  }
}

export {};
