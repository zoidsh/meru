import { describe, expect, it } from "vitest";

import { scaleWav, volumePercent } from "./wav-gain.ts";

const chunk = (id: string, body: Uint8Array) => {
  const bytes = new Uint8Array(8 + body.length + (body.length % 2));
  const view = new DataView(bytes.buffer);

  bytes.set(new TextEncoder().encode(id), 0);
  view.setUint32(4, body.length, true);
  bytes.set(body, 8);

  return bytes;
};

const fmt = ({ format = 1, bits = 16 } = {}) => {
  const body = new Uint8Array(16);
  const view = new DataView(body.buffer);

  view.setUint16(0, format, true);
  view.setUint16(2, 2, true);
  view.setUint32(4, 48_000, true);
  view.setUint32(8, 48_000 * 4, true);
  view.setUint16(12, 4, true);
  view.setUint16(14, bits, true);

  return chunk("fmt ", body);
};

const data = (samples: number[]) => {
  const body = new Uint8Array(samples.length * 2);
  const view = new DataView(body.buffer);

  for (const [index, sample] of samples.entries()) {
    view.setInt16(index * 2, sample, true);
  }

  return chunk("data", body);
};

const wav = (...chunks: Uint8Array[]) => {
  const size = chunks.reduce((total, { length }) => total + length, 4);
  const bytes = new Uint8Array(8 + size);

  bytes.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(bytes.buffer).setUint32(4, size, true);
  bytes.set(new TextEncoder().encode("WAVE"), 8);

  let at = 12;

  for (const part of chunks) {
    bytes.set(part, at);
    at += part.length;
  }

  return bytes;
};

const samplesOf = (file: Uint8Array) => {
  const header = file.length - (data([]).length + 2 * 4);
  const view = new DataView(file.buffer, file.byteOffset);

  return Array.from({ length: 4 }, (_, index) =>
    view.getInt16(header + 8 + index * 2, true)
  );
};

describe(scaleWav, () => {
  it("multiplies each sample by the gain and keeps every byte before them", () => {
    const original = wav(fmt(), data([1000, -1000, 333, 0]));
    const scaled = scaleWav(original, 0.4);

    expect(samplesOf(scaled)).toStrictEqual([400, -400, 133, 0]);
    expect(scaled.subarray(0, 44)).toStrictEqual(original.subarray(0, 44));
  });

  it("keeps a chunk other than the samples as it was, an odd-sized one too", () => {
    const list = chunk("LIST", new Uint8Array([1, 2, 3]));
    const original = wav(fmt(), list, data([1000, 1000, 1000, 1000]));
    const scaled = scaleWav(original, 0.5);

    expect(scaled.subarray(0, 36 + list.length)).toStrictEqual(
      original.subarray(0, 36 + list.length)
    );
    expect(samplesOf(scaled)).toStrictEqual([500, 500, 500, 500]);
  });

  it("clamps a sample that would pass the 16-bit range", () => {
    const scaled = scaleWav(wav(fmt(), data([30_000, -30_000, 1, -1])), 2);

    expect(samplesOf(scaled)).toStrictEqual([32_767, -32_768, 2, -2]);
  });

  it("leaves the file it was given untouched", () => {
    const original = wav(fmt(), data([1000, 1000, 1000, 1000]));

    scaleWav(original, 0.5);

    expect(samplesOf(original)).toStrictEqual([1000, 1000, 1000, 1000]);
  });

  it("refuses anything but 16-bit PCM", () => {
    expect(() => scaleWav(wav(fmt({ bits: 24 }), data([0])), 1)).toThrow(
      "Not a 16-bit PCM WAV file"
    );
    expect(() => scaleWav(wav(fmt({ format: 3 }), data([0])), 1)).toThrow(
      "Not a 16-bit PCM WAV file"
    );
    expect(() => scaleWav(wav(fmt()), 1)).toThrow("Not a 16-bit PCM WAV file");
    expect(() =>
      scaleWav(new TextEncoder().encode("ID3 not a wav"), 1)
    ).toThrow("Not a WAV file");
  });
});

describe(volumePercent, () => {
  it("rounds the volume to 5 %, as whole percent", () => {
    expect([0.05, 0.4, 0.42, 0.43, 0.999, 1].map(volumePercent)).toStrictEqual([
      5, 40, 40, 45, 100, 100,
    ]);
  });
});
