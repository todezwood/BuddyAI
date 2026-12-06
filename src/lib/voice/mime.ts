// Recording formats. Chrome, Edge, Firefox and Safari 18.4+ record WebM or Ogg with Opus; older
// Safari (iOS 14.5–18.3) records only MP4/AAC. The server accepts all of them, since Deepgram
// detects the container itself.

const PREFERRED = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
];

// The best format this browser can record, or "" to let MediaRecorder pick its default.
export function pickRecorderMime(isSupported: (type: string) => boolean) {
  for (const type of PREFERRED) {
    try {
      if (isSupported(type)) return type;
    } catch {
      // Some browsers throw instead of returning false for an unknown type.
    }
  }
  return "";
}

// "audio/webm;codecs=opus" → "audio/webm".
export function baseMime(type: string) {
  return type.split(";")[0].trim().toLowerCase();
}

export const ALLOWED_AUDIO = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
]);
