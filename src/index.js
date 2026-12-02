/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const headers = { Referer: 'https://y.qq.com/', Accept: 'application/json' };
  const validMid = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,40}$/.test(value);
  const label = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const list = value => Array.isArray(value) ? value : [];
  const fail = code => { throw { code }; };

  async function request(host, url, body, requestHeaders = headers) {
    const response = await host.http.request({ url, headers: requestHeaders,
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

  function parseLyrics(value) {
    const raw = decodeLyric(value);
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

  const standard = { prefix: 'M500', format: 'mp3', actualQuality: 'standard', bitrate: 128000 };
  const high = { prefix: 'M800', format: 'mp3', actualQuality: 'high', bitrate: 320000 };
  const lossless = { prefix: 'F000', format: 'flac', actualQuality: 'lossless' };

  function playbackCandidates(quality) {
    const fallback = [lossless, high, standard];
    switch (quality) {
      case 'standard': return [standard];
      case 'high': return [high, standard];
      case 'immersive': return [
        { prefix: 'Q001', format: 'flac', actualQuality: 'immersive' },
        { prefix: 'Q000', format: 'flac', actualQuality: 'immersive' },
        ...fallback,
      ];
      case 'master': return [{ prefix: 'AI00', format: 'flac', actualQuality: 'master' }, ...fallback];
      default: return fallback;
    }
  }

  function mediaUrl(path, origins) {
    if (typeof path !== 'string' || !path || /[\s\x00-\x1f\\]/.test(path)) return null;
    const originPattern = /^https?:\/\/(isure|dl)\.stream\.qqmusic\.qq\.com/i;
    if (/^https?:/i.test(path)) {
      const origin = originPattern.exec(path)?.[0];
      return origin && path[origin.length] === '/' ? `https://${path.slice(path.indexOf('://') + 3)}` : null;
    }
    if (!/^[a-z0-9][a-z0-9._%-]*\.(mp3|flac)(?:\?|$)/i.test(path)) return null;
    const origin = list(origins).find(value => typeof value === 'string' && originPattern.test(value) &&
      /^https?:\/\/[^/]+\/?$/i.test(value) && value.replace(/\/$/, '') === originPattern.exec(value)?.[0]);
    const hostname = origin?.replace(/^https?:\/\//i, '').replace(/\/$/, '') ?? 'isure.stream.qqmusic.qq.com';
    return `https://${hostname}/${path}`;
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
    async resolvePlayback(item, quality, host) {
      if (!validMid(item.id)) return { type: 'unavailable' };
      const guid = String(Math.floor(1000000000 + Math.random() * 9000000000));
      for (const { prefix, format, actualQuality, bitrate } of playbackCandidates(quality)) {
        const response = await request(host, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
          comm: { ct: 11, cv: 14090008, v: 14090008, qq: '0', authst: '', tmeAppID: 'qqmusic', format: 'json' },
          req_0: { module: 'music.vkey.GetVkey', method: 'UrlGetVkey', param: {
            uin: '0', filename: [`${prefix}${item.id}${item.id}.${format}`], guid,
            songmid: [item.id], songtype: [0], ctx: 0,
          } },
        }, { ...headers, 'Content-Type': 'application/json', 'User-Agent': 'QQMusic 14090008(android 15)' });
        const reply = response?.req_0;
        if (response?.code !== 0 || reply?.code !== 0 || !Array.isArray(reply.data?.midurlinfo)) {
          fail('NETWORK_REQUEST_FAILED');
        }
        const stream = reply.data.midurlinfo[0];
        if (stream?.result !== 0) continue;
        const url = mediaUrl(stream.purl, reply.data.sip);
        if (url) return { type: 'playable', url, format, actualQuality, ...(bitrate ? { bitrate } : {}) };
      }
      return { type: 'unavailable' };
    },
    async lyrics(item, host) {
      if (!validMid(item.id)) return { lines: [] };
      const params = `songmid=${encodeURIComponent(item.id)}&pcachetime=${Date.now()}&g_tk=5381&loginUin=0&hostUin=0&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq&needNewCode=0`;
      const data = await request(host, `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${params}`);
      const translated = new Map(parseLyrics(data?.trans).map(line => [line.timeMs, line.text]));
      return { lines: parseLyrics(data?.lyric).map(line => ({ ...line,
        ...(translated.has(line.timeMs) ? { translation: translated.get(line.timeMs) } : {}) })) };
    },
  };
})();
