// Identify audio by the file's first bytes, never by what the client claims.
export const HEADER_BYTES = 12;

export function detectAudio(head: Buffer): 'wav' | 'mp3' | 'ogg' | 'flac' | null {
  const text = (from: number, to: number) => head.toString('latin1', from, to);

  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 4) === 'fLaC') return 'flac';
  if (text(0, 3) === 'ID3') return 'mp3'; // MP3 starting with a tag
  // MP3 starting directly with an audio frame: 11 sync bits, then "layer III"
  if (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0 && (head[1]! & 0x06) === 0x02) return 'mp3';
  return null;
}
