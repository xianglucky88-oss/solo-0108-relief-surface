// 极简 PNG 编解码（Node 内置 zlib），供硬影工单 CLI 读写轮廓/照片与产物。
// 编码：8 位灰度(0)/RGB(2)/RGBA(6)，无隔行。
// 解码：支持 8 位 灰度/RGB/灰α/RGBA、调色板(含 tRNS)，以及 1/2/4 位灰度与调色板；
// 输出统一为 RGBA Uint8ClampedArray。不支持 Adam7 隔行（遇到会明确报错）。

import zlib from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

// image: {width,height,data: Uint8Array|Uint8ClampedArray, channels?:1|3|4}
export function encodePng(image) {
  const {width: W, height: H, data} = image;
  const channels = image.channels ?? Math.floor(data.length / (W * H));
  if (![1, 2, 3, 4].includes(channels) || (channels === 2)) {
    throw new Error(`PNG 编码仅支持 1/3/4 通道，收到 channels=${channels}`);
  }
  const colorType = channels === 1 ? 0 : channels === 3 ? 2 : 6;
  const stride = W * channels;
  const raw = Buffer.alloc(H * (1 + stride));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + stride)] = 0; // filter None
    raw.set(data.subarray(y * stride, (y + 1) * stride), y * (1 + stride) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const idat = zlib.deflateSync(raw, {level: 9});
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw, W, H, channels, bitDepth) {
  const bytesPerPixel = Math.max(1, Math.ceil((channels * bitDepth) / 8));
  const rowBytes = Math.ceil((W * channels * bitDepth) / 8);
  const out = Buffer.alloc(H * rowBytes);
  let src = 0;
  for (let y = 0; y < H; y++) {
    const filter = raw[src++];
    const rowStart = y * rowBytes;
    const prevStart = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const cur = raw[src++];
      const left = x >= bytesPerPixel ? out[rowStart + x - bytesPerPixel] : 0;
      const up = y > 0 ? out[prevStart + x] : 0;
      const upLeft = y > 0 && x >= bytesPerPixel ? out[prevStart + x - bytesPerPixel] : 0;
      let value;
      switch (filter) {
        case 0: value = cur; break;
        case 1: value = cur + left; break;
        case 2: value = cur + up; break;
        case 3: value = cur + ((left + up) >> 1); break;
        case 4: value = cur + paeth(left, up, upLeft); break;
        default: throw new Error(`PNG 未知过滤器类型 ${filter}`);
      }
      out[rowStart + x] = value & 0xff;
    }
  }
  return out;
}

function unpackSample(row, x, bitDepth) {
  if (bitDepth === 8) return row[x];
  const perByte = 8 / bitDepth;
  const byte = row[Math.floor(x / perByte)] ?? 0;
  const shift = 8 - bitDepth - (x % perByte) * bitDepth;
  return (byte >> shift) & ((1 << bitDepth) - 1);
}

function expandToRgba(indexed, W, H, bitDepth, palette, trns) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const rowBytes = Math.ceil((W * bitDepth) / 8);
    const row = indexed.subarray(y * rowBytes, y * rowBytes + rowBytes);
    for (let x = 0; x < W; x++) {
      const index = unpackSample(row, x, bitDepth);
      const p = index * 3;
      const o = (y * W + x) * 4;
      rgba[o] = palette[p] ?? 0;
      rgba[o + 1] = palette[p + 1] ?? 0;
      rgba[o + 2] = palette[p + 2] ?? 0;
      rgba[o + 3] = trns && index < trns.length ? trns[index] : 255;
    }
  }
  return rgba;
}

export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('不是有效的 PNG 文件（签名不符）。');
  }
  let offset = 8;
  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  const idat = [];
  let palette = null, trns = null;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const data = buf.subarray(dataStart, dataStart + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'PLTE') {
      palette = Uint8Array.from(data);
    } else if (type === 'tRNS') {
      trns = Uint8Array.from(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataStart + length + 4; // data + CRC
  }
  if (interlace !== 0) throw new Error('暂不支持 Adam7 隔行 PNG，请另存为非隔行 PNG。');
  if (!width || !height) throw new Error('PNG 缺少 IHDR。');
  const raw = zlib.inflateSync(Buffer.concat(idat));

  const channelsByType = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4};
  const channels = channelsByType[colorType];
  if (channels == null) throw new Error(`PNG 颜色类型 ${colorType} 不受支持。`);

  // 16 位深度按字节做滤镜重建（bpp=每像素字节数），取色时用高字节。
  const filtered = unfilter(raw, width, height, channels, bitDepth);

  if (colorType === 3) {
    if (!palette) throw new Error('调色板 PNG 缺少 PLTE。');
    return {width, height, data: expandToRgba(filtered, width, height, bitDepth, palette, trns)};
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  const sampleMax = (1 << bitDepth) - 1;
  for (let y = 0; y < height; y++) {
    const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 0) {
        let gray;
        if (bitDepth === 8) gray = filtered[y * rowBytes + x];
        else if (bitDepth === 16) gray = filtered[y * rowBytes + x * 2];
        else gray = Math.round(unpackSample(filtered.subarray(y * rowBytes), x, bitDepth) * 255 / sampleMax);
        rgba[o] = gray; rgba[o + 1] = gray; rgba[o + 2] = gray; rgba[o + 3] = 255;
      } else if (colorType === 4) {
        const g = bitDepth === 8 ? filtered[y * rowBytes + x * 2] : filtered[y * rowBytes + x * 2];
        const a = bitDepth === 8 ? filtered[y * rowBytes + x * 2 + 1] : 255;
        rgba[o] = g; rgba[o + 1] = g; rgba[o + 2] = g; rgba[o + 3] = a;
      } else if (colorType === 2) {
        const s = y * rowBytes + x * 3;
        if (bitDepth === 16) {
          rgba[o] = filtered[s]; rgba[o + 1] = filtered[s + 2]; rgba[o + 2] = filtered[s + 4];
        } else {
          rgba[o] = filtered[s]; rgba[o + 1] = filtered[s + 1]; rgba[o + 2] = filtered[s + 2];
        }
        rgba[o + 3] = 255;
      } else if (colorType === 6) {
        const s = y * rowBytes + x * 4;
        if (bitDepth === 16) {
          rgba[o] = filtered[s]; rgba[o + 1] = filtered[s + 2];
          rgba[o + 2] = filtered[s + 4]; rgba[o + 3] = filtered[s + 6];
        } else {
          rgba[o] = filtered[s]; rgba[o + 1] = filtered[s + 1];
          rgba[o + 2] = filtered[s + 2]; rgba[o + 3] = filtered[s + 3];
        }
      }
    }
  }
  return {width, height, data: rgba};
}
