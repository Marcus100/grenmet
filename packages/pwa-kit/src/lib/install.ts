export type InstallAdvice = "installed" | "prompt" | "ios-steps" | "none";

/**
 * How this phone installs the app. Chrome (Android and desktop) can show its
 * own Install prompt; iPhone and iPad have no prompt, so the steps are spelled
 * out. A browser that offers neither gets no advice: a button that does
 * nothing is worse than no button.
 */
export function installAdvice(state: {
  standalone: boolean;
  ios: boolean;
  canPrompt: boolean;
}): InstallAdvice {
  if (state.standalone) {
    return "installed";
  }
  if (state.canPrompt) {
    return "prompt";
  }
  return state.ios ? "ios-steps" : "none";
}

const IOS_DEVICE = /iphone|ipad|ipod/iu;
const MAC = /macintosh/iu;

export function isIos(userAgent: string, maxTouchPoints: number): boolean {
  // iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad.
  return (
    IOS_DEVICE.test(userAgent) || (MAC.test(userAgent) && maxTouchPoints > 1)
  );
}
