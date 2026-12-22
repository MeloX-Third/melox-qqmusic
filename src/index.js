/* SPDX-License-Identifier: GPL-3.0-only */
(() => {
  const headers = { Referer: 'https://y.qq.com/', Accept: 'application/json' };
  const validMid = value => typeof value === 'string' && /^[a-zA-Z0-9]{1,40}$/.test(value);
  const label = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
  const list = value => Array.isArray(value) ? value : [];
  const fail = code => { throw { code }; };

  async function request(host, url, body, authenticated=false, bindings=[]) {
    const response = await host.http.request({ url, headers, ...(authenticated ? {credential:'active',bindings} : {}),
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
    if (response.status === 429) fail('RATE_LIMITED');
    if (response.status === 401 || response.status === 403) fail('LOGIN_REQUIRED');
    if (response.status < 200 || response.status >= 300) fail('NETWORK_REQUEST_FAILED');
    const raw = response.body.trim();
    const jsonp = /^\w+\s*\(([\s\S]*)\);?$/.exec(raw);
    try { return JSON.parse(jsonp ? jsonp[1] : raw); }
    catch (_) { fail('NETWORK_REQUEST_FAILED'); }
  }

  function artistRef(entry) {
    const name = label(entry?.name ?? entry?.title, 512);
    const id = entry?.mid ?? entry?.singerMid;
    return name ? { name, ...(validMid(id) ? { id } : {}) } : null;
  }

  const qualityRank = ['standard', 'high', 'lossless', 'hiResolution', 'immersive', 'master'];
  function qualityHint(row) {
    const file = row.file ?? row.fileInfo ?? row.songFile;
    const candidates = [];
    function readVariant(variant, direct = false) {
      if (!variant || typeof variant !== 'object') return;
      const raw = count(variant.bitrate ?? variant.br);
      const bitrate = raw > 0 && raw <= 2147483647 ? (raw < 10000 ? raw * 1000 : raw) : undefined;
      const format = [variant.format, variant.file_type, variant.type, variant.ext].join(' ').toLowerCase();
      let tier;
      if (format.includes('master')) tier = 'master';
      else if (/atmos|spatial/.test(format)) tier = 'immersive';
      else if (/hi[_-]?res/.test(format)) tier = 'hiResolution';
      else if (/flac|lossless/.test(format)) tier = 'lossless';
      else if (format.includes('320') || bitrate >= 256000) tier = 'high';
      else if (bitrate || (!direct && format.trim())) tier = 'standard';
      if (tier) candidates.push({ bestQuality: tier, ...(bitrate ? { bestBitrate: bitrate } : {}) });
    }
    if (file) {
      for (const [key, bestQuality, bestBitrate] of [
        ['size_hires', 'hiResolution', 1411200], ['size_flac', 'lossless', 1000000],
        ['size_320mp3', 'high', 320000], ['size_128mp3', 'standard'],
        ['size_96aac', 'standard'], ['size_48aac', 'standard'],
      ]) {
        if (count(file[key]) > 0) candidates.push({ bestQuality, ...(bestBitrate ? { bestBitrate } : {}) });
      }
      const modern = file.size_new && typeof file.size_new === 'object' ? Object.values(file.size_new) : [];
      for (const variant of [...modern, ...list(file.size)]) readVariant(variant);
    }
    if (candidates.length === 0) readVariant(file ?? row, true);
    return candidates.sort((a, b) => qualityRank.indexOf(b.bestQuality) - qualityRank.indexOf(a.bestQuality) ||
      (b.bestBitrate ?? 0) - (a.bestBitrate ?? 0))[0];
  }

  function track(row) {
    const id = [row?.mid, row?.songmid, row?.songMid, row?.mid?.song].find(validMid);
    if (!id) return null;
    const title = label(row.name ?? row.title ?? row.songname ?? row.songname_hilight, 1024) || '未知歌曲';
    const artists = list(row.singer ?? row.singers).slice(0, 32)
      .map(artistRef).filter(Boolean);
    const albumId = [row.album?.mid, row.albummid, row.albumMid].find(validMid);
    const albumName = label(row.album?.name ?? row.albumname, 1024);
    const durationMs = Math.round(Number(row.interval ?? row.duration) * 1000);
    const media = [row.file?.media_mid, row.file?.mediaMid, row.media_mid, row.mediaMid].find(validMid);
    return { id, title, ...(media ? {albumTrackId:media} : {}), ...qualityHint(row), artists: artists.length ? artists : [{ name: '未知歌手' }],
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

  const artwork = (type, id) => `https://y.qq.com/music/photo_new/${type}R300x300M000${id}.jpg?max_age=2592000`;
  const count = value => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return undefined;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
  };
  const numberField = (field, value, max = Number.MAX_SAFE_INTEGER) => {
    const parsed = count(value);
    return parsed !== undefined && parsed <= max ? { [field]: parsed } : {};
  };
  const textField = (field, value, max) => {
    const text = label(value, max);
    return text ? { [field]: text } : {};
  };
  const verifiedArtistNames = new Map();

  function playlist(row) {
    const id = count(row?.dissid ?? row?.id ?? row?.tid ?? row?.disstid ?? row?.playlistId);
    if (!id) return null;
    const cover = label(row.imgurl ?? row.picurl, 2048).replace(/^http:/, 'https:');
    return { id: String(id), title: label(row.dissname ?? row.title ?? row.name ?? row.dirName, 1024) || 'QQ音乐歌单',
      ...(typeof cover === 'string' && /^https:\/\/(?:music-file|qpic)\.y\.qq\.com\//.test(cover) && cover.length <= 2048
        ? { artworkUrl: cover } : {}),
      ...textField('creatorName', row.creator?.name ?? row.host_nick, 1024),
      ...textField('description', row.desc ?? row.introduction, 1024),
      ...numberField('trackCount', row.song_count ?? row.songnum, 2147483647),
      ...numberField('playCount', row.listennum) };
  }

  function album(row) {
    const id = row?.albumMID ?? row?.albumMid;
    const title = label(row?.albumName, 1024);
    if (!validMid(id) || !title) return null;
    const artists = list(row.singer_list).slice(0, 32).map(artistRef).filter(Boolean);
    return { id, title, artists, artworkUrl: artwork('T002', id),
      ...textField('releaseDate', row.publicTime ?? row.publishDate, 80),
      ...numberField('trackCount', row.song_count) };
  }

  function artist(row) {
    const id = row?.singerMID ?? row?.mid;
    const name = label(row?.singerName ?? row?.name, 512);
    if (!validMid(id) || !name) return null;
    return { id, name, artworkUrl: artwork('T001', id), ...numberField('songCount', row.songNum),
      ...numberField('albumCount', row.albumNum) };
  }

  async function catalogRequest(host, module, method, param, search = false) {
    const comm = search ? { ct: 11, cv: 0 } : { ct: 24, cv: 4747474, format: 'json' };
    const data = await request(host, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
      comm: { ...comm, platform: 'yqq.json', uin: 0 }, req_0: { module, method, param },
    });
    if (data?.code !== 0 || data.req_0?.code !== 0 || !data.req_0.data) fail('NETWORK_REQUEST_FAILED');
    return data.req_0.data;
  }

  // These three anonymous reads are the same public catalog operations used by the old home.
  const publicArt = (...values) => values.map(value => label(value, 2048).replace(/^http:/, 'https:')).find(url =>
    /^https:\/\/(?:music-file\.y\.qq\.com|qpic\.y\.qq\.com|y\.gtimg\.cn|y\.qq\.com)\/[^\s\\#]+$/.test(url));
  const firstLabel = (...values) => values.map(value => label(value, 1024)).find(Boolean);
  const firstList = (...values) => values.find(Array.isArray) ?? [];

  function recommendedPlaylist(row) {
    const basic = row?.Playlist?.basic ?? row?.basic ?? row;
    if (!basic || typeof basic !== 'object') return null;
    const id = [basic.id, basic.tid, basic.dissid, basic.disstid, basic.playlistId].map(count).find(value => value > 0);
    if (!id) return null;
    const artworkUrl = publicArt(basic.picurl, basic.picUrl, basic.logo, basic.coverUrl, basic.bigpicUrl, basic.cover?.default_url);
    return {id: String(id), title: firstLabel(basic.title, basic.dissname, basic.name, basic.dirName) || 'QQ音乐歌单',
      ...(artworkUrl ? {artworkUrl} : {}),
      ...textField('creatorName', firstLabel(basic.creator?.nick, basic.creator?.nickname, basic.creator?.name,
        basic.nick, basic.nickname, basic.creatorNick), 1024),
      ...textField('description', firstLabel(basic.desc, basic.description), 1024),
      ...numberField('trackCount', basic.songnum ?? basic.songNum ?? basic.song_cnt, 2147483647),
      ...numberField('playCount', basic.listennum ?? basic.playCnt ?? basic.play_cnt)};
  }

  function homeRanking(row) {
    const id = [row?.topId, row?.id].map(count).find(value => value > 0);
    if (!id) return null;
    const artworkUrl = publicArt(row.frontPicUrl, row.headPicUrl, row.cover);
    const preview = list(row.song).slice(0, 3).flatMap(song => {
      const title = firstLabel(song?.title, song?.name);
      const artist = firstLabel(song?.singerName, song?.singer_name);
      return title ? [artist ? `${title} · ${artist}` : title] : [];
    }).join('  /  ');
    return {id: String(id), title: firstLabel(row.title, row.titleDetail, row.name) || 'QQ音乐排行榜',
      ...(artworkUrl ? {artworkUrl} : {}),
      ...textField('subtitle', preview || firstLabel(row.titleSub, row.period, row.updateTime), 1024)};
  }

  function homeRows(raw, decode, limit) {
    const seen = new Set();
    const result = [];
    for (const row of raw) {
      const value = decode(row);
      if (value && !seen.has(value.id)) {
        seen.add(value.id);
        result.push(value);
        if (result.length === limit) break;
      }
    }
    return result;
  }

  async function homeSection(limit, load) {
    if (!Number.isInteger(limit) || limit < 0 || limit > 100) fail('INVALID_ARGUMENT');
    if (limit === 0) return [];
    try { return await load(); }
    catch (error) {
      if (error?.code === 'CANCELLED' || error?.code === 'RATE_LIMITED') throw error;
      return [];
    }
  }

  async function homeFeed(p, n, r, host) {
    const recommendedPlaylists = await homeSection(p, async () => {
      const data = await catalogRequest(host, 'music.playlist.PlaylistSquare', 'GetRecommendFeed', {From: 0, Size: Math.min(p, 30)});
      return homeRows(firstList(data.List, data.list, data.songlists), recommendedPlaylist, p);
    });
    const newSongs = await homeSection(n, async () => {
      const data = await catalogRequest(host, 'newsong.NewSongServer', 'get_new_song_info', {type: 5});
      return homeRows(firstList(data.songlist, data.songs), row => track(row?.songInfo ?? row?.trackInfo ?? row), n);
    });
    const rankings = await homeSection(r, async () => {
      const data = await catalogRequest(host, 'music.musicToplist.Toplist', 'GetAll', {});
      return homeRows(list(data.group).flatMap(group => firstList(group?.toplist, group?.list)), homeRanking, r);
    });
    return {recommendedPlaylists, newSongs, rankings};
  }

  async function searchCatalog(query, page, pageSize, host, type, key, decode) {
    if (!query.trim()) return { items: [], page, pageSize, hasMore: false, total: 0 };
    const size = Math.min(pageSize, 20);
    const result = await catalogRequest(host, 'music.search.SearchCgiService', 'DoSearchForQQMusicDesktop', {
      searchid: `${Date.now()}${Math.floor(Math.random() * 9000000 + 1000000)}`,
      query: query.trim(), search_type: type, num_per_page: size, page_num: page,
      highlight: false, grp: type !== 0, selectors: {}, vec_selectors: [],
    }, true);
    const rows = list(result.body?.[key]?.list).slice(0, size);
    const total = count(result.meta?.sum);
    const items = rows.map(decode).filter(Boolean);
    if (key === 'singer') {
      for (const item of items) verifiedArtistNames.set(item.id, item.name);
      while (verifiedArtistNames.size > 128) verifiedArtistNames.delete(verifiedArtistNames.keys().next().value);
    }
    return { items, page, pageSize, ...numberField('total', total),
      hasMore: rows.length > 0 && (total === undefined ? rows.length === size : page * size < total) };
  }

  async function detailPage(host, page, pageSize, module, method, params, listKey, totalKey, privatePlaylistId) {
    const limit = Math.min(pageSize, 30);
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset) || offset > 2147483647) fail('NOT_FOUND');
    const rows = [];
    let first;
    let total;
    let full = false;
    // Fetch small chunks to keep the upstream responses within the host HTTP limit.
    while (rows.length < limit) {
      const size = Math.min(10, limit - rows.length);
      const query = params(offset + rows.length, size);
      const data = privatePlaylistId ? await privateLibraryRead(host, module, method, query)
        : await catalogRequest(host, module, method, query);
      if (privatePlaylistId && (!first || data.dirinfo != null) && playlist(data.dirinfo)?.id !== privatePlaylistId) fail('NOT_FOUND');
      first ??= data;
      const observedTotal = count(typeof totalKey === 'function' ? totalKey(data) : data[totalKey]);
      if (privatePlaylistId && total !== undefined && observedTotal !== undefined && total !== observedTotal) fail('CONFLICT');
      total ??= observedTotal;
      if (privatePlaylistId && !Array.isArray(data[listKey])) fail('NETWORK_REQUEST_FAILED');
      const chunk = list(data[listKey]).slice(0, size);
      rows.push(...chunk);
      full = chunk.length === size;
      if (!full || (total !== undefined && offset + rows.length >= total)) break;
    }
    const items = rows.map(row => track(row?.songInfo ?? row?.trackInfo ?? row)).filter(Boolean);
    if (privatePlaylistId && items.length !== rows.length) fail('CONFLICT');
    return { first, tracks: { items, page, pageSize, ...numberField('total', total),
      hasMore: rows.length > 0 && (total === undefined ? full : offset + rows.length < total) } };
  }

  const guestQualities = {
    standard: [['M500', 'mp3', 'standard', 128000]],
    high: [['M800', 'mp3', 'high', 320000]],
    lossless: [['F000', 'flac', 'lossless']],
    immersive: [['Q001', 'flac', 'immersive'], ['Q000', 'flac', 'immersive']],
    master: [['AI00', 'flac', 'master']],
  };
  const safeCdn = /^https:\/\/(?:[a-z0-9-]+\.)*stream\.qqmusic\.qq\.com\//i;
  function secureCdn(value) {
    const https = value.replace(/^http:\/\//i, 'https://');
    return safeCdn.test(https) && !/[\s\\#]/.test(https) ? https : null;
  }
  async function resolveGuestPlayback(item, quality, host) {
    const mid = item?.id;
    if (!validMid(mid)) fail('INVALID_ARGUMENT');
    const orders = {
      standard: ['standard'], high: ['high', 'standard'],
      lossless: ['lossless', 'high', 'standard'], hiResolution: ['lossless', 'high', 'standard'],
      immersive: ['immersive', 'lossless', 'high', 'standard'], master: ['master', 'lossless', 'high', 'standard'],
    };
    const order = Object.prototype.hasOwnProperty.call(orders, quality) ? orders[quality] : orders.standard;
    const guid = String(Math.floor(1000000000 + Math.random() * 8999999999));
    for (const [prefix, format, actualQuality, bitrate] of order.flatMap(tier => guestQualities[tier])) {
      const media = validMid(item.albumTrackId) ? item.albumTrackId : mid + mid;
      const file = `${prefix}${media}.${format}`;
      const root = await request(host, 'https://u.y.qq.com/cgi-bin/musicu.fcg', {
        comm: { ct: 11, cv: 14090008, v: 14090008, qq: host.account ? '{{auth.uin}}' : '0', ...(host.account ? {authst:'{{var.jsonKey}}'} : {}), tmeAppID: 'qqmusic', format: 'json' },
        req_0: { module: 'music.vkey.GetVkey', method: 'UrlGetVkey',
          param: { uin: host.account ? '{{auth.uin}}' : '0', filename: [file], guid, songmid: [mid], songtype: [0], ctx: 0 } },
      },Boolean(host.account),[{name:'jsonKey',op:'json_escape',input:'{{auth.qm_keyst}}'}]);
      if (root.code !== 0 || root.req_0?.code !== 0) continue;
      const data = root.req_0.data;
      const result = data?.midurlinfo?.[0];
      const purl = result?.purl;
      if ((result?.result ?? 0) !== 0 || typeof purl !== 'string' || !purl) continue;
      let url = secureCdn(purl);
      if (!url && /^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:mp3|flac)\?[^\s\\#]+$/i.test(purl)) {
        const base = list(data?.sip).filter(value => typeof value === 'string').map(secureCdn)
          .find(value => value && /^https:\/\/[^/]+\/$/.test(value)) ?? 'https://isure.stream.qqmusic.qq.com/';
        url = secureCdn(base + purl);
      }
      if (url) return { type: 'playable', url, format, actualQuality, ...(bitrate ? { bitrate } : {}) };
    }
    return { type: 'loginRequired' };
  }

  async function profile(host) {
    if (!host.account) return null;
    const data = await request(host, 'https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?g_tk={{var.gtk}}&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&cid=205360838&needNewCode=0&loginUin={{auth.uin}}&hostUin=0&userid={{auth.uin}}&reqfrom=1', undefined, true,
      [{name:'gtk',op:'djb2_hash33',input:'{{auth.qm_keyst}}'}]);
    if (data.code!==0) fail('LOGIN_REQUIRED');
    const root = data.data ?? data;
    const user = root.creator ?? root.user ?? root.profile ?? root;
    const id = [user.uin,user.qq,user.userId,root.uin,host.account.accountId].map(v=>String(v??'')).find(v=>/^[1-9]\d{0,19}$/.test(v));
    if (!id || host.account.accountId && id!==host.account.accountId) fail('LOGIN_REQUIRED');
    const displayName = label(user.nick ?? user.nickname ?? user.name,120) || 'QQ音乐用户';
    const avatar = label(user.headpic ?? user.avatarUrl ?? user.avatar ?? root.headpic,2048).replace(/^http:/,'https:');
    const avatarUrl = /^https:\/\/(?:music-file\.y\.qq\.com|qpic\.y\.qq\.com|y\.gtimg\.cn|y\.qq\.com)\/[^\s\\#]+$/.test(avatar) ? avatar : undefined;
    return {id,displayName,...(avatarUrl ? {avatarUrl} : {})};
  }
  async function privateLibraryRead(host, module, method, param) {
    if (!host.account) fail('LOGIN_REQUIRED');
    const root=await request(host,'https://u.y.qq.com/cgi-bin/musicu.fcg',{
      comm:{ct:11,cv:14090008,uin:'{{auth.uin}}',authst:'{{var.jsonKey}}',format:'json'},
      req_0:{module,method,param},
    },true,[{name:'jsonKey',op:'json_escape',input:'{{auth.qm_keyst}}'}]);
    if (root.code!==0 || root.req_0?.code!==0) fail('LOGIN_REQUIRED');
    if (!root.req_0.data) fail('NETWORK_REQUEST_FAILED');
    return root.req_0.data;
  }
  async function library(page,pageSize,host) {
    const data=await privateLibraryRead(host,'music.musicasset.PlaylistBaseRead','GetPlaylistByUin',{uin:'{{auth.uin}}'});
    const rows = data.v_playlist;
    if (!Array.isArray(rows)) fail('NETWORK_REQUEST_FAILED');
    const offset=(page-1)*pageSize;
    return {items:rows.slice(offset,offset+pageSize).map(playlist).filter(Boolean),page,pageSize,total:rows.length,hasMore:offset+pageSize<rows.length};
  }

  globalThis.meloxPlugin = {
    async uiPage(req) { if(req.entry!=='login') throw {code:'INVALID_ARGUMENT'}; return {title:'QQ 音乐登录',template:'connection',controls:[{"id":"qqQr","type":"nativeSignIn","label":"用 QQ 扫码","value":"qqQr"},{"id":"wechatQr","type":"nativeSignIn","label":"用微信扫码","value":"wechatQr"},{"id":"qqSms","type":"nativeSignIn","label":"用手机号验证","value":"qqSms"}]}; },
    async uiAction() { throw {code:'UNSUPPORTED_OPERATION'}; },
    async writablePlaylists(page, pageSize, host) {
      if (!host.account) fail('LOGIN_REQUIRED');
      if (typeof host.catalogRead === 'function') {
        if (!Number.isInteger(page) || page<1 || page>100 || !Number.isInteger(pageSize) || pageSize<1 || pageSize>100) fail('INVALID_ARGUMENT');
        const response=await host.catalogRead('qq.channel.ownedPlaylists.snapshot.v1',{});
        const data=response?.data;
        if(response?.status!==200 || data?.complete!==true || !Array.isArray(data.rows) || data.rows.length>10000) fail('CONFLICT');
        const ids=new Map(),dirs=new Map();
        for(const row of data.rows){
          if(!row || typeof row.id!=='string'||!/^[1-9]\d{0,18}$/.test(row.id) ||
            !Number.isInteger(row.directory)||row.directory<1||row.directory>2147483647||
            typeof row.unambiguous!=='boolean'||typeof row.title!=='string'||!row.title.trim()||row.title.length>512||
            (row.trackCount!=null && (!Number.isInteger(row.trackCount)||row.trackCount<0||row.trackCount>2147483647))) fail('CONFLICT');
          ids.set(row.id,(ids.get(row.id)||0)+1);dirs.set(row.directory,(dirs.get(row.directory)||0)+1);
        }
        const all=data.rows.filter(r=>r.unambiguous && r.directory!==201 && ids.get(r.id)===1 && dirs.get(r.directory)===1);
        const at=(page-1)*pageSize;
        const items=all.slice(at,at+pageSize).map(r=>({id:r.id,title:r.title.trim(),isEditable:true,...(r.trackCount==null?{}:{trackCount:r.trackCount})}));
        return {items,page,pageSize,total:all.length,hasMore:at+pageSize<all.length};
      }
      if (!host.nativeCatalog?.qqOwnedPlaylist) fail('UNSUPPORTED_OPERATION');
      return host.nativeCatalog.qqOwnedPlaylist();
    },
    async addTrackToPlaylist(track, playlist, host) {
      if (!host.account) fail('LOGIN_REQUIRED');
      if (!host.nativeCatalog?.qqOwnedPlaylist) fail('UNSUPPORTED_OPERATION');
      if (typeof track?.id !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(track.id) ||
          typeof playlist !== 'string' || !/^[1-9]\d{0,18}$/.test(playlist)) fail('INVALID_ARGUMENT');
      await host.nativeCatalog.qqOwnedPlaylist({id:playlist,song:track.id});
    },
    async removePlaylistMember(id, member, host) {
      if (!host.account) fail('LOGIN_REQUIRED');
      if (!host.nativeCatalog?.qqOwnedPlaylist) fail('UNSUPPORTED_OPERATION');
      if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id) ||
          typeof member !== 'string' || !/^q1\.(0|[1-9]\d{0,2})\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(member)) fail('INVALID_ARGUMENT');
      await host.nativeCatalog.qqOwnedPlaylist({id, member});
    },
    async isFavorite(track, host) {
      if (!host.account) fail('LOGIN_REQUIRED');
      if (!host.nativeCatalog?.qqOwnedPlaylist) fail('UNSUPPORTED_OPERATION');
      if (typeof track?.id !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(track.id)) fail('INVALID_ARGUMENT');
      return host.nativeCatalog.qqOwnedPlaylist();
    },
    async setFavorite(track, favorite, host) {
      if (!host.account) fail('LOGIN_REQUIRED');
      if (!host.nativeCatalog?.qqOwnedPlaylist) fail('UNSUPPORTED_OPERATION');
      if (typeof track?.id !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(track.id) || typeof favorite !== 'boolean') fail('INVALID_ARGUMENT');
      await host.nativeCatalog.qqOwnedPlaylist({song:track.id,favorite});
    },
    async libraryMutation({action,song,songType,value}) {
      if(action!=='favorite'||typeof song!=='string'||!/^[1-9]\d{0,18}$/.test(song)||typeof value!=='boolean'||
        !Number.isInteger(songType)||songType<0||songType>2147483647) fail('INVALID_ARGUMENT');
      return {operation:value?'AddSonglist':'DelSonglist',payload:JSON.stringify({dirId:201,tid:0,bFmtUtf8:true,
        v_songInfo:[{songId:song,songType}]})};
    },
    accountSummary:profile,
    async authenticationStatus(host) {
      if (!host.account) return {type:'signedOut'};
      try { return {type:'signedIn',account:await profile(host)}; }
      catch (error) {
        if (error?.code==='LOGIN_REQUIRED') return {type:'expired',accountId:host.account.id};
        throw error;
      }
    },
    userPlaylists:library,
    async savedAlbums() { throw {code:'UNSUPPORTED_OPERATION'}; },
    async followedArtists() { throw {code:'UNSUPPORTED_OPERATION'}; },
    async resolveDownload(item, quality, host) {
      if (item?.availability === 'previewOnly' || item?.availability === 'unavailable') return { type: 'unavailable' };
      const result = await globalThis.meloxPlugin.resolvePlayback(item, quality, host);
      if (result.type === 'preview') return { type: 'unavailable', reason: '试听片段不能作为完整曲目保存' };
      return result;
    },
    resolvePlayback: resolveGuestPlayback,
    homeFeed,
    search(query, page, pageSize, host) {
      return searchCatalog(query, page, pageSize, host, 0, 'song', track);
    },
    async playlists(page, pageSize, host) {
      const size = Math.min(pageSize, 20);
      const begin = (page - 1) * size;
      const params = `format=json&platform=yqq.json&categoryId=10000000&sortId=5&sin=${begin}&ein=${begin + size - 1}`;
      const result = await request(host, `https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg?${params}`);
      if (result?.code !== 0 || !result.data) fail('NETWORK_REQUEST_FAILED');
      const rows = list(result.data.list).slice(0, size);
      const total = count(result.data.sum);
      return { items: rows.map(playlist).filter(Boolean), page, pageSize, ...numberField('total', total),
        hasMore: rows.length > 0 && (total === undefined ? rows.length === size : begin + rows.length < total) };
    },
    searchPlaylists(query, page, pageSize, host) {
      return searchCatalog(query, page, pageSize, host, 3, 'songlist', playlist);
    },
    searchAlbums(query, page, pageSize, host) {
      return searchCatalog(query, page, pageSize, host, 2, 'album', album);
    },
    searchArtists(query, page, pageSize, host) {
      return searchCatalog(query, page, pageSize, host, 1, 'singer', artist);
    },
    async playlistDetail(id, page, pageSize, host) {
      if (host.account && typeof host.catalogRead === 'function') {
        if(typeof id!=='string'||!/^[1-9]\d{0,18}$/.test(id)||!Number.isInteger(page)||page<1||page>300||
          !Number.isInteger(pageSize)||pageSize<1||pageSize>100) fail('INVALID_ARGUMENT');
        const reply=await host.catalogRead('qq.channel.playlistDetail.page.v1',{});
        const d=reply?.data,limit=Math.min(pageSize,30),offset=(page-1)*limit;
        if(reply?.status!==200||d?.id!==id||d.offset!==offset||typeof d.editable!=='boolean'||
          !Number.isSafeInteger(d.total)||d.total<0||!Array.isArray(d.rows)||
          d.rows.length!==Math.min(limit,Math.max(0,d.total-offset))||typeof d.title!=='string'||!d.title.trim()) fail('CONFLICT');
        const items=[],members=[],seen=new Set();
        for(const row of d.rows) {
          const item=track(row?.song);
          if(!item||item.id!==row.mid) fail('CONFLICT');
          if(d.editable) {
            const match=typeof row.member==='string'&&/^q1\.(0|[1-9]\d{0,2})\.([a-f0-9]{64})\.[a-f0-9]{64}$/.exec(row.member);
            if(!match||Number(match[1])!==offset+items.length||seen.has(row.member)||
              (members.length&&members[0].split('.')[2]!==match[2])) fail('CONFLICT');
            members.push(row.member);seen.add(row.member);
          } else if(row.member!==undefined) fail('CONFLICT');
          items.push(item);
        }
        const summary={id,title:label(d.title,1024),trackCount:d.total,isEditable:d.editable,
          ...textField('description',d.description,1024),...textField('creatorName',d.creatorName,1024)};
        const artworkUrl=publicArt(d.artworkUrl);if(artworkUrl)summary.artworkUrl=artworkUrl;
        return {summary,tracks:{items,page,pageSize,total:d.total,hasMore:offset+items.length<d.total},
          ...(d.editable&&members.length?{memberIds:members}:{})};
      }

      const numeric = count(id);
      if (!/^\d+$/.test(id) || !numeric) fail('NOT_FOUND');
      const data = await detailPage(host, page, pageSize, 'music.srfDissInfo.DissInfo', 'CgiGetDiss',
        (begin, size) => ({ disstid: numeric, dirid: 0, tag: true, song_begin: begin,
          song_num: size, userinfo: true, orderlist: true, onlysonglist: false }), 'songlist', 'total_song_num', host.account ? id : undefined);
      const summary = playlist(data.first?.dirinfo);
      if (summary?.id !== id) fail('NOT_FOUND');
      const result = { summary, tracks: data.tracks };
      if (!host.account || !host.nativeCatalog?.qqOwnedMembers) return result;
      let proof;
      try { proof = await host.nativeCatalog.qqOwnedMembers(); }
      catch (error) { if (error?.code === 'CANCELLED') throw error; }
      const rows = proof?.rows;
      if (!Array.isArray(rows) || rows.length === 0 || rows.length !== data.tracks.items.length ||
          proof.total !== data.tracks.total || proof.hasMore !== data.tracks.hasMore ||
          !rows.every((row, index) => row?.mid === data.tracks.items[index].id &&
            typeof row.member === 'string' && /^q1\.(0|[1-9]\d{0,2})\.[a-f0-9]{64}\.[a-f0-9]{64}$/.test(row.member)) ||
          new Set(rows.map(row => row.member)).size !== rows.length) return result;
      return { ...result, summary: { ...summary, isEditable: true }, memberIds: rows.map(row => row.member) };
    },
    async albumDetail(id, page, pageSize, host) {
      if (!validMid(id)) fail('NOT_FOUND');
      const numeric = /^\d+$/.test(id) ? count(id) : undefined;
      const identity = numeric ? { albumId: numeric } : { albumMid: id };
      const data = await detailPage(host, page, pageSize, 'music.musichallAlbum.AlbumSongList', 'GetAlbumSongList',
        (begin, num) => ({ ...identity, begin, num }), 'songList', 'totalNum');
      const info = await catalogRequest(host, 'music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail',
        numeric ? identity : { albumMId: id });
      const summary = album({ ...info.basicInfo, singer_list: info.singer?.singerList, song_count: data.tracks.total });
      if (!summary || (numeric ? count(info.basicInfo?.albumID) !== numeric : summary.id !== id)) fail('NOT_FOUND');
      return { summary: { ...summary, id }, tracks: data.tracks };
    },
    async artistDetail(id, page, pageSize, host) {
      if (!validMid(id)) fail('NOT_FOUND');
      const data = await detailPage(host, page, pageSize, 'musichall.song_list_server', 'GetSingerSongList',
        (begin, num) => ({ singerMid: id, order: 1, begin, num }), 'songList', 'totalNum');
      if (data.first?.singerMid !== id) fail('NOT_FOUND');
      const reference = data.tracks.items.flatMap(item => item.artists).find(entry => entry.id === id);
      const summary = artist({ mid: id, name: reference?.name ?? verifiedArtistNames.get(id) ?? id,
        songNum: data.tracks.total });
      return { summary, tracks: data.tracks };
    },
    async rankings(page, pageSize, host) {
      const data = await request(host, 'https://c.y.qq.com/v8/fcg-bin/fcg_myqq_toplist.fcg?format=json');
      if (data?.code !== 0 || !Array.isArray(data.data?.topList)) fail('NETWORK_REQUEST_FAILED');
      const rows = data.data.topList.flatMap(row => {
        const id = count(row?.id);
        const title = label(row?.topTitle, 1024);
        if (!id || !title) return [];
        const cover = /^https?:\/\/y\.gtimg\.cn(\/music\/photo_new\/[A-Za-z0-9._-]+)$/.exec(row.picUrl);
        return [{ id: String(id), title, ...(cover ? { artworkUrl: `https://y.gtimg.cn${cover[1]}` } : {}) }];
      });
      const offset = (page - 1) * pageSize;
      return { items: rows.slice(offset, offset + pageSize), page, pageSize, total: rows.length,
        hasMore: offset + pageSize < rows.length };
    },
    async rankingTracks(id, page, pageSize, host) {
      const topId = count(id);
      if (!topId) fail('NOT_FOUND');
      const result = await detailPage(host, page, pageSize, 'music.musicToplist.Toplist', 'GetDetail',
        (offset, num) => ({ topId, offset, num, withTags: true }), 'songInfoList', data => data.data?.totalNum);
      if (count(result.first?.data?.topId) !== topId) fail('NOT_FOUND');
      return result.tracks;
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
