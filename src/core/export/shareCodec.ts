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

export async function encodeSharePayload(text: string): Promise<string> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      await writer.write(rawBytes);
      await writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      return 'z:' + bytesToBase64Url(new Uint8Array(buf));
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
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(bytes));
    await writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder().decode(buf);
  }
  if (token.startsWith('u:')) {
    return new TextDecoder().decode(base64UrlToBytes(token.slice(2)));
  }
  return null;
}
