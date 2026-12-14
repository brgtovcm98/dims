declare global {
  namespace App {
    interface Locals {
      sessionId?: string;
      deviceId?: string;
      deviceRevoked?: boolean;
    }
    // interface Error {}
    // interface PageData {}
    // interface Platform {}
  }
}

export {};
