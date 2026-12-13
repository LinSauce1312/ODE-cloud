import { safeSharePath } from '../lib/game-share.mjs';

export const UC_API_ORIGIN = 'https://pc-api.uc.cn';
export const UC_LOGIN_URL = 'https://drive.uc.cn/';
export const UC_MEMBER_PATH = '/1/clouddrive/member';
const TOKEN_PATH = '/1/clouddrive/share/sharepage/token';
const DETAIL_PATH = '/1/clouddrive/transfer_share/detail';
const DOWNLOAD_PATH = '/1/clouddrive/file/download';
const UC_PATHS = new Set([UC_MEMBER_PATH, TOKEN_PATH, DETAIL_PATH, DOWNLOAD_PATH]);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const LOGIN_REQUIRED = 'UC 网盘会话未登录或已失效；请执行 node cli.mjs login uc 后重试';

const cookieName = /^[!#$%&'*+\-.^_`|~\w]+$/;
const cookieValue = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]+$/;

export function ucApiCookie(cookies) {
  return cookies.filter(item => item && ['.uc.cn', 'pc-api.uc.cn', '.pc-api.uc.cn'].includes(item.domain?.toLowerCase())
    && ['/', '/1', '/1/', '/1/clouddrive', '/1/clouddrive/'].includes(item.path ?? '/')
    && !item.partitionKey && cookieName.test(item.name || '') && cookieValue.test(item.value || ''))
    .map(item => `${item.name}=${item.value}`).join('; ');
}

export function hasUcCredential(credential) {
  const { cookie } = credential ?? {};
  return typeof cookie === 'string' && cookie.length > 0 && cookie.length <= 32768 && !/[\r\n]/.test(cookie)
    && cookie.split(';').every(pair => {
      const value = pair.trim();
      const separator = value.indexOf('=');
      return separator > 0 && cookieName.test(value.slice(0, separator)) && cookieValue.test(value.slice(separator + 1));
    });
}

export function parseUcShareUrl(raw) {
  const match = String(raw || '').match(/https?:\/\/[^\s<>"'，。]+/i);
  if (!match) throw new Error('请输入 UC 网盘官方分享链接');
  let url;
  try { url = new URL(match[0].replace(/[),，。；;]+$/, '')); } catch { throw new Error('UC 分享链接无效'); }
  if (url.protocol !== 'https:' || !['drive.uc.cn', 'fast.uc.cn'].includes(url.hostname) || url.username || url.password || url.port) throw new Error('只支持 UC 官方 HTTPS 分享链接');
  const shareId = url.pathname.match(/^\/(?:s|share)\/([A-Za-z0-9]+)\/?$/)?.[1];
  if (!shareId) throw new Error('UC 分享路径须为 /s/<分享ID> 或 /share/<分享ID>');
  const password = url.searchParams.get('pwd') || String(raw).slice((match.index || 0) + match[0].length).match(/(?:提取码|访问码|密码)\s*[:：=]\s*([A-Za-z0-9]{4})/)?.[1] || '';
  if (password && !/^[A-Za-z0-9]{4}$/.test(password)) throw new Error('UC 提取码须为4位字母或数字');
  return { shareId, password, url: 'https://' + url.hostname + url.pathname };
}

function checkReply(reply, response) {
  const code = typeof reply?.code === 'number' || /^\d+$/.test(reply?.code ?? '') ? Number(reply.code) : NaN;
  if (response.ok && code === 0 && (reply.status == null || Number(reply.status) === 200)) return reply.data;
  if (response.status === 401 || code === 31001) throw new Error(LOGIN_REQUIRED);
  if (code === 23018) throw new Error('UC 官方限制该文件的下载大小或账号权限；请在官网登录后检查是否可下载');
  throw new Error('UC 官方接口拒绝请求（HTTP ' + response.status + '，code=' + (Number.isSafeInteger(code) ? code : 'unknown') + '）；检查账号权限、提取码或分享有效性');
}

function tokenValue(value) {
  if (typeof value !== 'string' || !value || value.length > 16384 || /[\x00-\x20\x7f]/.test(value)) throw new Error('UC 分享令牌无效');
  return value;
}

function identifier(value) {
  const text = String(value ?? '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(text)) throw new Error('UC 分享文件标识无效');
  return text;
}

export class UcShareClient {
  #cookie;

  constructor(credential, { fetchImpl = fetch, pageSize = 50, maxPages = 1000, maxDepth = 32, maxEntries = 100000 } = {}) {
    if (!hasUcCredential(credential)) throw new Error(LOGIN_REQUIRED);
    this.#cookie = credential.cookie;
    this.fetchImpl = fetchImpl;
    for (const [key, value] of Object.entries({ pageSize, maxPages, maxDepth, maxEntries })) {
      if (!Number.isInteger(value) || value < 1 || value > (key === 'maxEntries' ? 100000 : key === 'maxDepth' ? 64 : 1000)) throw new Error('UC 列举安全上限无效');
      this[key] = value;
    }
  }

  async request(pathname, params = {}, body) {
    if (!UC_PATHS.has(pathname)) throw new Error('UC API 仅允许指定的官方接口');
    const url = new URL(pathname, UC_API_ORIGIN);
    for (const [key, value] of Object.entries({ pr: 'UCBrowser', fr: 'pc', ...params })) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await this.fetchImpl(url, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(15000),
        headers: { Accept: 'application/json', Origin: new URL(UC_LOGIN_URL).origin, Referer: UC_LOGIN_URL, 'User-Agent': USER_AGENT, Cookie: this.#cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined });
    } catch (error) {
      const code = String(error?.cause?.code || error?.code || error?.name || 'NETWORK_ERROR');
      throw new Error('UC 官网网络请求失败（' + (/^[A-Z_a-z0-9]{1,64}$/.test(code) ? code : 'NETWORK_ERROR') + '）；请检查网络或稍后重试');
    }
    if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw new Error('UC 官方 API 返回 HTTP ' + response.status + ' 重定向；已停止请求，请检查官网登录'); }
    if (response.status === 401) { await response.body?.cancel(); throw new Error(LOGIN_REQUIRED); }
    let reply;
    try { reply = await response.json(); } catch { throw new Error('UC 官方 API 返回非 JSON；可能要求官网登录或验证'); }
    return checkReply(reply, response);
  }

  async member() {
    // 官网分享页与公开 UC 驱动使用 /member；游客返回 401/31001，不用返回 OK/空数据的 /account/info。
    const data = await this.request(UC_MEMBER_PATH, { fetch_subscribe: false, _ch: 'home', fetch_identity: true });
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length) {
      throw new Error('UC 官方账号校验未返回账号信息');
    }
    return data;
  }

  async open(raw) {
    const parsed = parseUcShareUrl(raw);
    await this.member();
    const share = { pwd_id: parsed.shareId, passcode: parsed.password };
    const token = await this.request(TOKEN_PATH, { entry: 'ft' }, { ...share, share_for_transfer: true });
    share.stoken = tokenValue(token?.stoken);
    const files = [];
    const visited = new Set();
    const ids = new Set();
    let entries = 0;
    const walk = async (directory, prefix, depth) => {
      if (depth > this.maxDepth || visited.has(directory)) throw new Error('UC 分享目录循环或层级超限');
      visited.add(directory);
      for (let page = 1; page <= this.maxPages; page += 1) {
        const data = await this.request(DETAIL_PATH, { ...share, entry: 'ft', pdir_fid: directory,
          fetch_file_list: 1, _page: page, _size: this.pageSize, _fetch_total: 1, _fetch_share: 1,
          _sort: 'file_type:asc,file_name:asc' });
        if (!Array.isArray(data?.list)) throw new Error('UC 分享列表结构无效');
        for (const item of data.list) {
          if (++entries > this.maxEntries) throw new Error('UC 分享文件数量超过安全上限');
          const id = identifier(item.fid);
          if (ids.has(id)) throw new Error('UC 分享分页重复或未前进');
          ids.add(id);
          const segment = safeSharePath(item.file_name);
          if (segment.includes('/')) throw new Error('UC 文件名单段含路径分隔符');
          const name = prefix ? prefix + '/' + segment : segment;
          if (item.file === false || item.file === 0) await walk(id, name, depth + 1);
          else {
            if (item.file !== true && item.file !== 1) throw new Error('UC 分享条目文件类型无效');
            const size = Number(item.size);
            if (!Number.isSafeInteger(size) || size < 0) throw new Error('UC 文件大小无效');
            files.push({ id, name: safeSharePath(name), size, token: tokenValue(item.share_fid_token) });
          }
        }
        if (data.list.length < this.pageSize) return;
      }
      throw new Error('UC 分享分页超过安全上限');
    };
    await walk('0', '', 0);
    return { client: this, share, files };
  }

  async getShareDownloadLink(share, file) {
    const data = await this.request(DOWNLOAD_PATH, { sys: 'win32', ve: '1.8.8' },
      { fids: [file.id], fids_token: [file.token], pwd_id: share.pwd_id, stoken: share.stoken });
    const direct = Array.isArray(data) ? data[0]?.download_url : data?.download_url;
    let url;
    try { url = new URL(direct); } catch { throw new Error('UC 未返回有效文件直链'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('UC 未返回安全 HTTPS 下载链接');
    return { url: url.href, headers: { 'User-Agent': USER_AGENT, Referer: UC_LOGIN_URL }, size: file.size };
  }
}

export async function openUcShare(raw, credential, options = {}) {
  return new UcShareClient(credential, options).open(raw);
}
