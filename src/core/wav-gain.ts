import { clamp } from "es-toolkit";

/**
 * The volume a sound file is written at, in whole percent rounded to 5, so a
 * slider moved a little writes no new file.
 */
export const volumePercent = (volume: number) => Math.round(volume * 20) * 5;

const text = (bytes: Uint8Array, at: number) =>
  String.fromCodePoint(...bytes.subarray(at, at + 4));

/**
 * A copy of a 16-bit PCM WAV with each sample multiplied by `gain` and
 * clamped, every byte outside the samples kept. Throws for any other file,
 * since scaling another encoding's bytes as 16-bit samples makes noise.
 */
export const scaleWav = (
  wav: Uint8Array,
  gain: number
): Uint8Array<ArrayBuffer> => {
  if (wav.length < 12 || text(wav, 0) !== "RIFF" || text(wav, 8) !== "WAVE") {
    throw new Error("Not a WAV file");
  }

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  let isPcm16 = false;
  let samples: { start: number; end: number } | undefined;

  for (let at = 12; at + 8 <= wav.length;) {
    const id = text(wav, at);
    const size = view.getUint32(at + 4, true);
    const start = at + 8;

    if (id === "fmt " && size >= 16 && start + 16 <= wav.length) {
      isPcm16 =
        view.getUint16(start, true) === 1 &&
        view.getUint16(start + 14, true) === 16;
    } else if (id === "data") {
      samples = { start, end: Math.min(start + size, wav.length) };
    }

    // Chunks are padded to an even size.
    at = start + size + (size % 2);
  }

  if (!isPcm16 || !samples) {
    throw new Error("Not a 16-bit PCM WAV file");
  }

  // A copy, never `slice`, which on a Node Buffer shares the bytes.
  const scaled = new Uint8Array(wav);
  const out = new DataView(scaled.buffer);

  for (let at = samples.start; at + 2 <= samples.end; at += 2) {
    const sample = Math.round(view.getInt16(at, true) * gain);

    out.setInt16(at, clamp(sample, -32_768, 32_767), true);
  }

  return scaled;
};
