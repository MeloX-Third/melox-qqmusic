/* SPDX-License-Identifier: GPL-3.0-only */
// QRC block transform ported from MeloX Android QQMusicMeiQrcDecoder.kt (8b3bfb1).
const decodeQrcBlocks = (() => {
  const sBox1 = [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
        0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
        4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
        15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13];
  const sBox2 = [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
        3, 13, 4, 7, 15, 2, 8, 15, 12, 0, 1, 10, 6, 9, 11, 5,
        0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
        13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9];
  const sBox3 = [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
        13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
        13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
        1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12];
  const sBox4 = [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
        13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
        10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
        3, 15, 0, 6, 10, 10, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14];
  const sBox5 = [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
        14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
        4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
        11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3];
  const sBox6 = [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
        10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
        9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
        4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13];
  const sBox7 = [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
        13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
        1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
        6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12];
  const sBox8 = [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
        1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
        7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
        2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11];
  const keyRndShift = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
  const keyPermC = [56, 48, 40, 32, 24, 16, 8, 0, 57, 49, 41, 33, 25, 17,
            9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35];
  const keyPermD = [62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21,
            13, 5, 60, 52, 44, 36, 28, 20, 12, 4, 27, 19, 11, 3];
  const keyCompression = [13, 16, 10, 23, 0, 4, 2, 27, 14, 5, 20, 9,
            22, 18, 11, 3, 25, 7, 15, 6, 26, 19, 12, 1,
            40, 51, 30, 36, 46, 54, 29, 39, 50, 44, 32, 47,
            43, 48, 38, 55, 33, 52, 45, 41, 49, 35, 28, 31];
  const boxes = [sBox1, sBox2, sBox3, sBox4, sBox5, sBox6, sBox7, sBox8];
  const permutation = [15, 6, 19, 20, 28, 11, 27, 16, 0, 14, 22, 25, 4, 17, 30, 9,
    1, 7, 23, 13, 31, 26, 2, 8, 18, 12, 29, 5, 21, 10, 3, 24];
  const initial = [57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
    61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
    56, 48, 40, 32, 24, 16, 8, 0, 58, 50, 42, 34, 26, 18, 10, 2,
    60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6];
  const wordByte = bit => (bit >>> 3) ^ 3;
  const bitAt = (bytes, offset, bit, custom) =>
    (bytes[offset + (custom ? wordByte(bit) : bit >>> 3)] >>> (7 - (bit & 7))) & 1;
  const wordBit = (word, index) => (word >>> (31 - index)) & 1;

  function schedule(key, reverse, custom) {
    const bytes = Array.from(key, char => char.charCodeAt(0));
    const packed = table => table.reduce((word, pos) => (word << 1) | bitAt(bytes, 0, pos, custom), 0);
    let left = packed(keyPermC);
    let right = packed(keyPermD);
    const rounds = keyRndShift.map(shift => {
      left = ((left << shift) | (left >>> (28 - shift))) & 0xfffffff;
      right = ((right << shift) | (right >>> (28 - shift))) & 0xfffffff;
      const parts = [];
      for (let part = 0; part < 8; part++) {
        let value = 0;
        for (let index = part * 6; index < part * 6 + 6; index++) {
          const pos = keyCompression[index];
          value = (value << 1) | (index < 24 ? wordBit(left << 4, pos) : wordBit(right << 4, pos - (custom ? 27 : 28)));
        }
        parts.push(value);
      }
      return parts;
    });
    return reverse ? rounds.reverse() : rounds;
  }

  function round(value, key, custom) {
    let substituted = 0;
    for (let part = 0; part < 8; part++) {
      let bits = 0;
      for (let index = 0; index < 6; index++) {
        bits = (bits << 1) | wordBit(value, (part * 4 + index + 31) & 31);
      }
      bits ^= key[part];
      const lookup = (bits & 32) | ((bits & 1) << 4) | ((bits & 31) >>> 1);
      // The QRC variant has two substituted entries compared with standard DES.
      const mapped = !custom && part === 1 && lookup === 23 ? 14
        : !custom && part === 3 && lookup === 53 ? 1 : boxes[part][lookup];
      substituted = (substituted << 4) | mapped;
    }
    return permutation.reduce((word, index) => (word << 1) | wordBit(substituted, index), 0);
  }

  const schedules = [true, false].flatMap(custom => [
    [custom, [schedule('!@#)(NHL', true, custom), schedule('123ZXC!@', false, custom), schedule('!@#)(*$%', true, custom)]],
    ...(!custom ? [[false, [schedule('!@#)(*$%', true, false), schedule('123ZXC!@', false, false), schedule('!@#)(NHL', true, false)]]] : []),
  ]);
  return (encrypted, variant) => {
    const [custom, keys] = schedules[variant];
    const output = new Uint8Array(encrypted.length);
    for (let offset = 0; offset < encrypted.length; offset += 8) {
      let left = 0;
      let right = 0;
      for (let index = 0; index < 32; index++) {
        left = (left << 1) | bitAt(encrypted, offset, initial[index], custom);
        right = (right << 1) | bitAt(encrypted, offset, initial[index + 32], custom);
      }
      // Each transform ends with the swapped halves, so adjacent permutations cancel.
      for (const stages of keys) {
        for (const stage of stages) {
          const next = left ^ round(right, stage, custom);
          left = right;
          right = next;
        }
        [left, right] = [right, left];
      }
      for (let index = 0; index < 64; index++) {
        const bit = initial[index];
        output[offset + (custom ? wordByte(bit) : bit >>> 3)] |=
          wordBit(index < 32 ? left : right, index & 31) << (7 - (bit & 7));
      }
    }
    return output;
  };
})();
