export function hasPdfSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const header = new TextDecoder().decode(bytes.subarray(0, 5));
  const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.length - 1_024)));
  return header === "%PDF-" && tail.includes("%%EOF");
}

export function safePdfFilename(value: string): string {
  const basename = value.split(/[\\/]/).pop() ?? "ai-chat.pdf";
  const safe = Array.from(basename)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("")
    .trim()
  if (!safe.toLowerCase().endsWith(".pdf")) return "ai-chat.pdf";
  return safe.length <= 180 ? safe : `${safe.slice(0, 176)}.pdf`;
}

/** Check the final cross-reference pointer before storing a conversation PDF. */
export function hasPdfStructure(bytes: Uint8Array): boolean {
  if (!hasPdfSignature(bytes)) return false;
  const decoder = new TextDecoder();
  if (!/^%PDF-[12]\.\d[\r\n]/.test(decoder.decode(bytes.subarray(0, 12)))) return false;
  const tail = decoder.decode(bytes.subarray(Math.max(0, bytes.length - 1024)));
  const offset = Number(/startxref\s+(\d+)\s+%%EOF[\s\0]*$/.exec(tail)?.[1]);
  if (!Number.isSafeInteger(offset) || offset < 8 || offset >= bytes.length) return false;
  // PDF 1.x may use a table or a cross-reference stream in an indirect object.
  const target = decoder.decode(bytes.subarray(offset, offset + 8192));
  return /^xref\s+\d+\s+\d+\s/.test(target) ||
    /^\d+\s+\d+\s+obj\b[^]*?\/Type\s*\/XRef\b[^]*?\bstream\b/.test(target);
}
