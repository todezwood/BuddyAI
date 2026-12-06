// Browsers built into other apps (Instagram, Facebook, TikTok…) often block the microphone even
// when the page asks properly. Used only to suggest opening Buddy in Safari or Chrome; whether the
// mic works is still decided by feature detection and the permission prompt.
const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Line\/|TikTok|musical_ly|LinkedInApp|Snapchat|Twitter|GSA\//i;

export function isInAppBrowser(userAgent: string) {
  return IN_APP.test(userAgent);
}
