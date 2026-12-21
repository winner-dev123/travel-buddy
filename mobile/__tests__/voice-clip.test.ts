import { hasSound } from '@/features/media/upload';

/** An MP4 box: 32-bit size, type, payload. */
function box(type: string, payload: Uint8Array = new Uint8Array()): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(
    [...type].map((c) => c.charCodeAt(0)),
    4,
  );
  out.set(payload, 8);
  return out;
}

function file(...boxes: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(boxes.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of boxes) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

const ftyp = box('ftyp', new TextEncoder().encode('M4A \0\0\0\0'));
const audio = new Uint8Array(4000).fill(7);

describe('hasSound (DM-017)', () => {
  it('accepts a clip with an index and audio data', () => {
    expect(hasSound(file(ftyp, box('mdat', audio), box('moov', new Uint8Array(40))))).toBe(true);
    expect(hasSound(file(ftyp, box('moov', new Uint8Array(40)), box('mdat', audio)))).toBe(true);
  });

  it('refuses what a recorder leaves when the microphone gave nothing', () => {
    expect(hasSound(new Uint8Array())).toBe(false);
    // Space kept for the index, and an empty data box: no index was written.
    expect(hasSound(file(ftyp, box('free', new Uint8Array(3000)), box('mdat')))).toBe(false);
    // An index for no samples.
    expect(hasSound(file(ftyp, box('moov', new Uint8Array(40)), box('mdat')))).toBe(false);
  });

  it('reads 64-bit and to-the-end box sizes', () => {
    const large = new Uint8Array(16 + audio.length);
    const view = new DataView(large.buffer);
    view.setUint32(0, 1);
    large.set(
      [...'mdat'].map((c) => c.charCodeAt(0)),
      4,
    );
    view.setUint32(12, large.length);
    large.set(audio, 16);
    expect(hasSound(file(ftyp, box('moov', new Uint8Array(40)), large))).toBe(true);

    const open = box('mdat', audio);
    new DataView(open.buffer).setUint32(0, 0);
    expect(hasSound(file(ftyp, box('moov', new Uint8Array(40)), open))).toBe(true);
  });
});
