/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const headers = { Referer: 'https://y.qq.com/', Accept: 'application/json' };
  const validMid = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,40}$/.test(value);
  const label = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const list = value => Array.isArray(value) ? value : [];
  const fail = code => { throw { code }; };

  async function request(host, url, body) {
    const response = await host.http.request({ url, headers,
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
    if (response.status === 429) fail('RATE_LIMITED');
    if (response.status === 401 || response.status === 403) fail('LOGIN_REQUIRED');
    if (response.status < 200 || response.status >= 300) fail('NETWORK_REQUEST_FAILED');
    const raw = response.body.trim();
    const jsonp = /^\w+\s*\(([\s\S]*)\);?$/.exec(raw);
    try { return JSON.parse(jsonp ? jsonp[1] : raw); }
    catch (_) { fail('NETWORK_REQUEST_FAILED'); }
  }

  function track(row) {
    const id = [row?.mid, row?.songmid, row?.songMid, row?.mid?.song].find(validMid);
    if (!id) return null;
    const title = label(row.name ?? row.title ?? row.songname, 1024) || '未知歌曲';
    const artists = list(row.singer ?? row.singers).slice(0, 32)
      .map(entry => ({ name: label(entry?.name ?? entry?.title, 512) })).filter(entry => entry.name);
    const albumId = [row.album?.mid, row.albummid, row.albumMid].find(validMid);
    const albumName = label(row.album?.name ?? row.albumname, 1024);
    const durationMs = Math.round(Number(row.interval ?? row.duration) * 1000);
    return { id, title, artists: artists.length ? artists : [{ name: '未知歌手' }],
      ...(albumName ? { album: { name: albumName, ...(albumId ? { id: albumId } : {}) } } : {}),
      ...(albumId ? { artworkUrl: `https://y.qq.com/music/photo_new/T002R300x300M000${albumId}.jpg?max_age=2592000` } : {}),
      ...(durationMs > 0 && durationMs <= 86400000 ? { durationMs } : {}) };
  }

  function decodeLyric(value) {
    if (typeof value !== 'string' || !value) return '';
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const encoded = value.replace(/\s/g, '').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(encoded) || encoded.length % 4 === 1) return '';
    let pending = 0;
    let bits = 0;
    const bytes = [];
    for (const char of encoded) {
      pending = (pending << 6) | alphabet.indexOf(char);
      bits += 6;
      if (bits < 8) continue;
      bits -= 8;
      bytes.push('%' + ((pending >>> bits) & 255).toString(16).padStart(2, '0'));
    }
    try { return decodeURIComponent(bytes.join('')); } catch (_) { return ''; }
  }

  function parseLyrics(raw) {
    const offset = Number(/^\[offset:([+-]?\d+)\]/im.exec(raw)?.[1] ?? 0);
    const result = [];
    for (const row of raw.split(/\r?\n/)) {
      const prefix = /^(?:\[\d{1,4}:\d{2}(?:\.\d{1,3})?\])+/.exec(row)?.[0];
      if (!prefix) continue;
      const text = label(row.slice(prefix.length), 4096);
      if (!text || /^(?:null|\/\/)$/i.test(text)) continue;
      for (const stamp of prefix.matchAll(/\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g)) {
        const timeMs = Math.max(0, (+stamp[1] * 60 + +stamp[2]) * 1000 + Number((stamp[3] ?? '').padEnd(3, '0')) + offset);
        if (timeMs <= 86400000) result.push({ timeMs, text });
      }
    }
    return result.sort((left, right) => left.timeMs - right.timeMs).slice(0, 2000);
  }

  const maxTime = 86400000;
  const payloadLimit = 256 * 1024;
  const xmlEntities = { '#10': '\n', '#13': '\r', quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };

  function extractLyricText(payload) {
    const content = /LyricContent="([\s\S]*?)"/i.exec(payload)?.[1] ?? payload;
    return content.replace(/&(#10|#13|quot|apos|lt|gt|amp);/g, (_, entity) => xmlEntities[entity])
      .replace(/\\n/g, '\n').replace(/\\r/g, '\r');
  }

  function decodeQrc(value) {
    if (typeof value !== 'string') return '';
    const raw = value.trim();
    if (raw.startsWith('[') || raw.startsWith('<')) return extractLyricText(raw);
    if (raw.length < 16 || raw.length > 64 * 1024 || raw.length % 16 || !/^[\da-f]+$/i.test(raw)) return '';
    const encrypted = Uint8Array.from(raw.match(/../g), pair => parseInt(pair, 16));
    for (const variant of [0, 1, 2]) {
      try {
        const compressed = decodeQrcBlocks(encrypted, variant);
        const decoded = globalThis.fflate.unzlibSync(compressed, { out: new Uint8Array(payloadLimit) });
        if (decoded.length >= payloadLimit) continue;
        const bytes = Array.from(decoded, byte => '%' + byte.toString(16).padStart(2, '0'));
        const text = decodeURIComponent(bytes.join('')).replace(/\x00+$/, '');
        if (/^[\s\uFEFF]*[<\[]/.test(text)) return extractLyricText(text);
      } catch (_) { /* Try another QRC encoding. */ }
    }
    return '';
  }

  function parseQrc(raw) {
    const lines = [];
    for (const row of raw.split(/\r?\n/)) {
      const match = /^\[(\d+),(\d+)\](.*)$/.exec(row.trim());
      if (!match) continue;
      const timeMs = Number(match[1]);
      const duration = Number(match[2]);
      if (timeMs >= maxTime || !Number.isSafeInteger(duration)) continue;
      const content = match[3];
      const timings = [...content.matchAll(/\((\d+),(\d+)\)/g)];
      let position = 0;
      let previous = timeMs;
      const syllables = [];
      for (const timing of timings) {
        const text = content.slice(position, timing.index);
        position = timing.index + timing[0].length;
        if (!text) continue;
        const start = Number(timing[1]);
        const startTimeMs = start < timeMs ? timeMs + start : start;
        const endTimeMs = startTimeMs + Math.max(1, Number(timing[2]));
        if (startTimeMs < previous || endTimeMs > maxTime) continue;
        previous = startTimeMs;
        syllables.push({ text, startTimeMs, endTimeMs });
      }
      const text = label(content.replace(/\(\d+,\d+\)/g, ''), 4096);
      if (!text) continue;
      const declaredEnd = timeMs + Math.min(Math.max(1, duration), maxTime - timeMs);
      const end = syllables.reduce((max, word) => Math.max(max, word.endTimeMs), declaredEnd);
      lines.push({ timeMs, text, durationMs: end - timeMs,
        ...(syllables.length && syllables.length <= 512 ? { syllables } : {}) });
      if (lines.length === 2000) break;
    }
    return lines.sort((left, right) => left.timeMs - right.timeMs);
  }

  function alignAnnotation(lines, secondary) {
    const matches = new Map();
    let cursor = 0;
    for (const line of lines) {
      while (cursor + 1 < secondary.length &&
        Math.abs(secondary[cursor + 1].timeMs - line.timeMs) <
        Math.abs(secondary[cursor].timeMs - line.timeMs)) cursor++;
      const candidate = secondary[cursor];
      if (candidate && Math.abs(candidate.timeMs - line.timeMs) <= 1500) {
        if (candidate.text !== line.text) matches.set(line, candidate.text);
        cursor++;
      }
    }
    return matches;
  }

  async function richLyrics(item, host) {
    const data = await request(host, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
      comm: { ct: 19, cv: 2201, format: 'json', uin: 0 },
      req_0: { module: 'music.musichallSong.PlayLyricInfo', method: 'GetPlayLyricInfo',
        param: { songMid: item.id, type: 0, crypt: 1, lrc_t: 0, qrc: 1, qrc_t: 0,
          trans: 1, trans_t: 0, roma: 1, roma_t: 0 } },
    });
    if (data?.code !== 0 || data.req_0?.code !== 0) return [];
    const lyrics = data.req_0.data;
    const lines = parseQrc(decodeQrc(lyrics?.lyric));
    if (!lines.some(line => line.syllables?.length)) return [];
    const parseAnnotation = payload => {
      const text = decodeQrc(payload);
      const wordLines = parseQrc(text);
      return wordLines.length ? wordLines : parseLyrics(text);
    };
    const translations = alignAnnotation(lines, parseAnnotation(lyrics.trans));
    const romanizations = alignAnnotation(lines, parseAnnotation(lyrics.roma));
    let byteBudget = 112 * 1024;
    let wordBudget = 8000;
    const result = [];
    for (const line of lines) {
      const translation = translations.get(line);
      const romanization = romanizations.get(line);
      const { syllables, ...timing } = line;
      const annotated = { ...timing, ...(translation ? { translation } : {}),
        ...(romanization ? { romanization } : {}) };
      const lineBytes = encodeURIComponent(JSON.stringify(annotated)).replace(/%[0-9A-F]{2}/gi, 'x').length + 1;
      if (lineBytes > byteBudget) break;
      const entry = { line: annotated, syllables };
      result.push(entry);
      byteBudget -= lineBytes;
    }
    // Keep every line whenever possible and spend the remaining budget on word timing.
    return result.map(({ line, syllables }) => {
      if (!syllables || syllables.length > wordBudget) return line;
      const bytes = encodeURIComponent(JSON.stringify(syllables)).replace(/%[0-9A-F]{2}/gi, 'x').length + 13;
      if (bytes > byteBudget) return line;
      wordBudget -= syllables.length;
      byteBudget -= bytes;
      return { ...line, syllables };
    });
  }

  globalThis.meloxPlugin = {
    async search(query, page, pageSize, host) {
      const empty = { items: [], page, pageSize, hasMore: false };
      if (!query.trim()) return { ...empty, total: 0 };
      const size = Math.min(pageSize, 20);
      const data = await request(host, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
        comm: { ct: 11, cv: 0, platform: 'yqq.json', uin: 0 },
        req_0: { module: 'music.search.SearchCgiService', method: 'DoSearchForQQMusicDesktop',
          param: { searchid: `${Date.now()}${Math.floor(Math.random() * 9000000 + 1000000)}`,
            query: query.trim(), search_type: 0, num_per_page: size, page_num: page,
            highlight: false, grp: false, selectors: {}, vec_selectors: [] } },
      });
      if (data?.code !== 0 || data.req_0?.code !== 0) fail('NETWORK_REQUEST_FAILED');
      const result = data.req_0.data;
      const rows = list(result?.body?.song?.list).slice(0, size);
      const total = Number(result?.meta?.sum);
      const knownTotal = Number.isSafeInteger(total) && total >= 0;
      return { ...empty, items: rows.map(track).filter(Boolean), ...(knownTotal ? { total } : {}),
        hasMore: rows.length > 0 && (knownTotal ? page * size < total : rows.length === size) };
    },
    async lyrics(item, host) {
      if (!validMid(item.id)) return { lines: [] };
      try {
        const lines = await richLyrics(item, host);
        if (lines.length) return { lines };
      } catch (_) { /* The public line-lyric endpoint remains available independently. */ }
      const params = `songmid=${encodeURIComponent(item.id)}&pcachetime=${Date.now()}&g_tk=5381&loginUin=0&hostUin=0&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq&needNewCode=0`;
      const data = await request(host, `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${params}`);
      const translated = new Map(parseLyrics(decodeLyric(data?.trans)).map(line => [line.timeMs, line.text]));
      return { lines: parseLyrics(decodeLyric(data?.lyric)).map(line => ({ ...line,
        ...(translated.has(line.timeMs) ? { translation: translated.get(line.timeMs) } : {}) })) };
    },
  };
})();
