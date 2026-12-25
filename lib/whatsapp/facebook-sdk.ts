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
    fedCM?: boolean;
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
let initialized = false;

function ensureFbRoot() {
  if (typeof document === "undefined") return;
  if (!document.getElementById("fb-root")) {
    const root = document.createElement("div");
    root.id = "fb-root";
    document.body.appendChild(root);
  }
}

/**
 * Loads Meta's SDK and initializes it exactly once via the documented
 * window.fbAsyncInit callback. Never calls FB.init on a loader stub, and never
 * re-initializes on React re-renders.
 */
export function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Meta Embedded Signup is browser-only."));
  }
  if (!/^v\d+\.\d+$/.test(version)) {
    return Promise.reject(new Error("Meta Graph API version is invalid. Check META_GRAPH_API_VERSION."));
  }
  if (!appId) {
    return Promise.reject(new Error("Meta App ID is missing. Check META_APP_ID."));
  }
  if (sdkPromise) return sdkPromise;

  ensureFbRoot();

  sdkPromise = new Promise<FacebookSdk>((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      sdkPromise = null;
      reject(new Error("Timed out waiting for Meta's Embedded Signup SDK."));
    }, 15_000);

    const finish = (sdk: FacebookSdk | undefined) => {
      if (settled) return;
      if (!sdk) {
        settled = true;
        window.clearTimeout(timeout);
        sdkPromise = null;
        reject(new Error("Meta's SDK loaded without the FB global."));
        return;
      }
      try {
        if (!initialized) {
          sdk.init({
            appId,
            autoLogAppEvents: true,
            xfbml: true,
            // Login for Business configurations are not supported by FedCM.
            fedCM: false,
            version,
          });
          initialized = true;
        }
        settled = true;
        window.clearTimeout(timeout);
        resolve(sdk);
      } catch (error) {
        settled = true;
        window.clearTimeout(timeout);
        sdkPromise = null;
        reject(error instanceof Error ? error : new Error("Could not initialize Meta's SDK."));
      }
    };

    window.fbAsyncInit = () => finish(window.FB);

    if (document.getElementById("facebook-jssdk")) {
      // The SDK script is already present; if it already finished loading,
      // run our fbAsyncInit callback manually. Otherwise wait for it to call us.
      if (window.FB && initialized) finish(window.FB);
      return;
    }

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
