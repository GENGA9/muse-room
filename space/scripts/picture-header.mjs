const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const JPEG_START_OF_SCAN = 0xda;
const JPEG_END = Buffer.from([0xff, 0xd9]);
const JPEG_EXIF = 0xe1;
const EXIF_ORIENTATION = 0x0112;
const UPRIGHT = 1;
const WEBP_ANIMATED = 0x02;

function readPng(content) {
  if (content.length < 24 || !content.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let complete = false;
  for (let offset = 8; offset + 12 <= content.length; ) {
    const end = offset + 12 + content.readUInt32BE(offset);
    if (end > content.length) break;
    if (content.toString("latin1", offset + 4, offset + 8) === "IEND") {
      complete = true;
      break;
    }
    offset = end;
  }
  return { type: "png", width: content.readUInt32BE(16), height: content.readUInt32BE(20), complete, animated: false };
}

function exifOrientation(segment) {
  if (segment.length < 14 || segment.toString("latin1", 0, 6) !== "Exif\0\0") return UPRIGHT;
  const tiff = segment.subarray(6);
  const little = tiff.toString("latin1", 0, 2) === "II";
  const short = (at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const directory = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (directory + 2 > tiff.length) return UPRIGHT;
  for (let at = directory + 2, left = short(directory); left > 0 && at + 12 <= tiff.length; at += 12, left--) {
    if (short(at) === EXIF_ORIENTATION) return short(at + 8);
  }
  return UPRIGHT;
}

function readJpeg(content) {
  if (content.length < 4 || content[0] !== 0xff || content[1] !== 0xd8 || content[2] !== 0xff) return null;
  let size = { width: 0, height: 0 };
  let rotated = false;
  for (let offset = 2; offset + 9 <= content.length && content[offset] === 0xff; ) {
    const marker = content[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === JPEG_START_OF_SCAN) break;
    if (JPEG_FRAME_MARKERS.has(marker)) {
      size = { width: content.readUInt16BE(offset + 7), height: content.readUInt16BE(offset + 5) };
      break;
    }
    const next = offset + 2 + content.readUInt16BE(offset + 2);
    if (marker === JPEG_EXIF && exifOrientation(content.subarray(offset + 4, next)) > UPRIGHT) rotated = true;
    offset = next;
  }
  return { type: "jpeg", ...size, complete: content.lastIndexOf(JPEG_END) > 2, animated: false, rotated };
}

function webpSize(content) {
  const kind = content.toString("latin1", 12, 16);
  if (kind === "VP8X") return { width: content.readUIntLE(24, 3) + 1, height: content.readUIntLE(27, 3) + 1, animated: (content[20] & WEBP_ANIMATED) !== 0 };
  if (kind === "VP8L") {
    const bits = content.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (kind === "VP8 ") return { width: content.readUInt16LE(26) & 0x3fff, height: content.readUInt16LE(28) & 0x3fff, animated: false };
  return { width: 0, height: 0, animated: false };
}

function readWebp(content) {
  if (content.length < 30 || content.toString("latin1", 0, 4) !== "RIFF" || content.toString("latin1", 8, 12) !== "WEBP") return null;
  return { type: "webp", ...webpSize(content), complete: content.readUInt32LE(4) + 8 <= content.length };
}

export function readPictureHeader(content) {
  return readPng(content) ?? readJpeg(content) ?? readWebp(content);
}
