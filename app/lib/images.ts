const jpegMagic = Buffer.from("ffd8ff", "hex");
const pngMagic = Buffer.from("89504e470d0a1a0a", "hex");

export function detectImageType(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(jpegMagic)) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(pngMagic)) return "image/png";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && /^WEBP(?:VP8 |VP8L|VP8X)$/.test(bytes.toString("latin1", 8, 16)))
    return "image/webp";
  return undefined;
}

export type ImageType = NonNullable<ReturnType<typeof detectImageType>>;
