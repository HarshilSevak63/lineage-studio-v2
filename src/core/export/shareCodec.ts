export function slugifyFilename(name: string): string {
  return (
    String(name || 'lineage')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'lineage'
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64: string): Uint8Array {
  const norm = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(norm);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function runByteTransform(
  stream: CompressionStream | DecompressionStream,
  input: Uint8Array
): Promise<Uint8Array> {
  const bufPromise = new Response(stream.readable).arrayBuffer();
  const writer = stream.writable.getWriter();
  const chunk = new Uint8Array(input.byteLength);
  chunk.set(input);
  const writePromise = writer.write(chunk).then(() => writer.close());
  const [buf] = await Promise.all([bufPromise, writePromise]);
  return new Uint8Array(buf);
}

export async function encodeSharePayload(text: string): Promise<string> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const compressed = await runByteTransform(new CompressionStream('deflate-raw'), rawBytes);
      return 'z:' + bytesToBase64Url(compressed);
    } catch {
      // Fallback to uncompressed UTF-8 base64url
    }
  }
  return 'u:' + bytesToBase64Url(rawBytes);
}

export async function decodeShareHash(hash: string): Promise<string | null> {
  if (!hash || !hash.startsWith('#d=')) return null;
  const token = hash.slice(3);
  if (token.startsWith('z:')) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress shared deflate URLs.');
    }
    const bytes = base64UrlToBytes(token.slice(2));
    const decompressed = await runByteTransform(new DecompressionStream('deflate-raw'), bytes);
    return new TextDecoder().decode(decompressed);
  }
  if (token.startsWith('u:')) {
    return new TextDecoder().decode(base64UrlToBytes(token.slice(2)));
  }
  return null;
}
