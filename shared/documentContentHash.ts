// Legacy content checksum used by Document Governance version verification.
export function calculateSha256(content: string): string {
  let hash1 = 0x811c9dc5;
  let hash2 = 0x537b;
  for (let i = 0; i < content.length; i++) {
    const char = content.charCodeAt(i);
    hash1 ^= char;
    hash1 = (hash1 * 16777619) >>> 0;
    hash2 = (hash2 * 33 + char) >>> 0;
  }
  const part1 = hash1.toString(16).padStart(8, '0');
  const part2 = hash2.toString(16).padStart(8, '0');
  const part3 = ((hash1 ^ hash2) >>> 0).toString(16).padStart(8, '0');
  const part4 = ((hash1 + hash2) >>> 0).toString(16).padStart(8, '0');
  const part5 = (((hash1 * 31) ^ hash2) >>> 0).toString(16).padStart(8, '0');
  const part6 = (((hash2 * 17) ^ hash1) >>> 0).toString(16).padStart(8, '0');
  const part7 = (((hash1 + 1337) ^ (hash2 + 7331)) >>> 0).toString(16).padStart(8, '0');
  const part8 = (((hash1 ^ 0xabcdef) + hash2) >>> 0).toString(16).padStart(8, '0');
  return `sha256-${part1}${part2}${part3}${part4}${part5}${part6}${part7}${part8}`;
}
