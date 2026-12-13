import assert from 'node:assert/strict';
import test from 'node:test';
import { parseUcShareUrl, UcShareClient, openUcShare } from '../src/uc-share.mjs';

const reply = (data, code = 0, status = 200) => new Response(JSON.stringify({ code, data, status }), { status, headers: { 'content-type': 'application/json' } });
const credential = { cookie: '__pus=fixture-login; __puus=fixture-session' };

test('UC 只解析官方 HTTPS 分享和四位提取码', () => {
  assert.deepEqual(parseUcShareUrl('链接：https://drive.uc.cn/s/abc123 提取码：aB12'), { shareId: 'abc123', password: 'aB12', url: 'https://drive.uc.cn/s/abc123' });
  assert.equal(parseUcShareUrl('https://fast.uc.cn/s/abc123?pwd=aB12').password, 'aB12');
  for (const url of ['https://drive.uc.cn.evil.test/s/abc', 'http://drive.uc.cn/s/abc', 'https://drive.uc.cn/other/abc', 'https://user@drive.uc.cn/s/abc', 'https://fast.uc.cn:81/s/abc', 'https://drive.uc.cn/s/abc?pwd=12345']) assert.throws(() => parseUcShareUrl(url));
});

test('UC 校验官方账号后递归分页，获取指定文件直链且不导出账号 Cookie', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const request = new URL(url);
    calls.push({ request, options });
    assert.equal(request.origin, 'https://pc-api.uc.cn');
    assert.equal(request.searchParams.get('pr'), 'UCBrowser');
    assert.equal(request.searchParams.get('fr'), 'pc');
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Cookie, credential.cookie);
    assert.equal(options.headers.Origin, 'https://drive.uc.cn');
    assert.equal(options.headers.Referer, 'https://drive.uc.cn/');
    if (request.pathname.endsWith('/member')) {
      assert.equal(calls.length, 1);
      assert.equal(options.method, 'GET');
      assert.equal(request.searchParams.get('fetch_identity'), 'true');
      return reply({ total_capacity: 1024 });
    }
    if (request.pathname.endsWith('/token')) {
      assert.deepEqual(JSON.parse(options.body), { pwd_id: 'share123', passcode: '', share_for_transfer: true });
      return reply({ stoken: 'token123' });
    }
    if (request.pathname.endsWith('/detail')) {
      assert.equal(request.searchParams.get('stoken'), 'token123');
      const page = request.searchParams.get('_page');
      return reply({ list: request.searchParams.get('pdir_fid') === '0'
        ? page === '1' ? [{ fid: 'folder', file_name: '目录', file: false }, { fid: 'file1', share_fid_token: 'ft1', file_name: '根.txt', size: 3, file: true }]
          : [{ fid: 'file3', share_fid_token: 'ft3', file_name: '翻页.txt', size: 1, file: true }]
        : [{ fid: 'file2', share_fid_token: 'ft2', file_name: '目标.bin', size: 9, file: true }] });
    }
    assert.equal(request.pathname, '/1/clouddrive/file/download');
    assert.deepEqual(JSON.parse(options.body), { fids: ['file2'], fids_token: ['ft2'], pwd_id: 'share123', stoken: 'token123' });
    return reply([{ download_url: 'https://cdn.uc.cn/file?sign=abc', size: 9 }]);
  };
  const opened = await openUcShare('https://drive.uc.cn/s/share123', credential, { fetchImpl, pageSize: 2 });
  assert.deepEqual(opened.files.map(({ name, size }) => [name, size]), [['目录/目标.bin', 9], ['根.txt', 3], ['翻页.txt', 1]]);
  const link = await opened.client.getShareDownloadLink(opened.share, opened.files[0]);
  assert.equal(link.url, 'https://cdn.uc.cn/file?sign=abc');
  assert.equal(link.size, 9);
  assert.deepEqual(Object.keys(link.headers).sort(), ['Referer', 'User-Agent']);
  assert.doesNotMatch(JSON.stringify(link), /fixture-login|fixture-session|token123/);
  assert.equal(calls.length, 6);
});

test('UC 不允许未登录、失效会话或空账号响应退回游客接口', async () => {
  const raw = 'https://drive.uc.cn/s/abc';
  await assert.rejects(openUcShare(raw, null, { fetchImpl: () => assert.fail('must not request as a guest') }), /login uc/);
  await assert.rejects(openUcShare(raw, { cookie: 'credential=value\r\nInjected: private' }, { fetchImpl: () => assert.fail('must not send malformed credentials') }), /login uc/);
  for (const response of [reply(null, 31001, 401), reply(null, 31001), reply({}), reply({ uid: 42 }, null)]) {
    let calls = 0;
    const client = new UcShareClient(credential, { fetchImpl: async (url) => {
      calls++;
      assert.equal(url.pathname, '/1/clouddrive/member');
      return response;
    } });
    await assert.rejects(client.open(raw), /login uc|账号校验|拒绝请求/);
    assert.equal(calls, 1);
  }
});

test('UC 账号权限、跨域重定向和路径穿越都安全失败', async () => {
  const share = { pwd_id: 'a', stoken: 'b' };
  const file = { id: 'c', token: 'd' };
  const client = new UcShareClient(credential, { fetchImpl: async () => reply(null, 23018, 403) });
  await assert.rejects(client.getShareDownloadLink(share, file), /下载大小或账号权限/);
  let requests = 0;
  const redirect = new UcShareClient(credential, { fetchImpl: async () => {
    requests++;
    return new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } });
  } });
  await assert.rejects(redirect.open('https://drive.uc.cn/s/abc'), /HTTP 302/);
  await assert.rejects(redirect.request('https://evil.test/'), /指定的官方接口/);
  await assert.rejects(redirect.request('/ads/unknown'), /指定的官方接口/);
  assert.equal(requests, 1);
  const traversal = new UcShareClient(credential, { fetchImpl: async (url) => reply(url.pathname.endsWith('/member') ? { total_capacity: 1024 }
    : url.pathname.endsWith('/token') ? { stoken: 'abc' } : { list: [{ fid: 'abc', file_name: '../evil', file: true, size: 1, share_fid_token: 'ft' }] }) });
  await assert.rejects(traversal.open('https://drive.uc.cn/s/abc'), /路径|文件名/);
  const offline = new UcShareClient(credential, { fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); } });
  await assert.rejects(offline.open('https://drive.uc.cn/s/abc'), /网络请求失败（ENOTFOUND）/);
  for (const url of ['http://cdn.uc.cn/file', 'https://user:password@cdn.uc.cn/file', 'https://cdn.uc.cn:8080/file']) {
    const unsafe = new UcShareClient(credential, { fetchImpl: async () => reply([{ download_url: url }]) });
    await assert.rejects(unsafe.getShareDownloadLink(share, file), /安全 HTTPS/);
  }
});
