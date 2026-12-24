"use client";

// Browser-only loader for Meta's official JavaScript SDK.

export type FacebookLoginResponse = {
  authResponse?: { code?: string } | null;
  status?: string;
};

export type FacebookSdk = {
  init(options: {
    appId: string;
    autoLogAppEvents?: boolean;
    xfbml?: boolean;
    version: string;
  }): void;
  login(
    callback: (response: FacebookLoginResponse) => void,
    options: {
      config_id: string;
      response_type: "code";
      override_default_response_type: boolean;
      extras?: { setup?: Record<string, unknown> };
    },
  ): void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

let sdkPromise: Promise<FacebookSdk> | null = null;

export function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Meta Embedded Signup is browser-only."));
  }
  const initialize = (sdk: FacebookSdk) => {
    sdk.init({ appId, autoLogAppEvents: true, xfbml: true, version });
    return sdk;
  };
  if (window.FB) return Promise.resolve(initialize(window.FB));
  if (sdkPromise) return sdkPromise.then(initialize);

  sdkPromise = new Promise<FacebookSdk>((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      sdkPromise = null;
      reject(new Error("Timed out waiting for Meta's Embedded Signup SDK."));
    }, 15_000);

    window.fbAsyncInit = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (!window.FB) {
        sdkPromise = null;
        reject(new Error("Meta's SDK loaded without the FB global."));
        return;
      }
      resolve(window.FB);
    };

    if (document.getElementById("facebook-jssdk")) return;
    const script = document.createElement("script");
    script.id = "facebook-jssdk";
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      sdkPromise = null;
      reject(new Error("Could not load Meta's Embedded Signup SDK. Check your network or ad blocker."));
    };
    document.body.appendChild(script);
  });

  return sdkPromise;
}
