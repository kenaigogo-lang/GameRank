import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockFetch, type Route } from './helpers.js';

vi.mock('../_lib/auth.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../_lib/auth.js')>()),
  requireUser: async () => 'user-1',
}));

type WikiPage = { title: string; image?: string; w?: number; h?: number };

const wikiResponse = (list: WikiPage[], start = 0) =>
  jsonResponse({
    query: {
      pages: Object.fromEntries(
        list.map((p, i) => [
          String(start + i + 1),
          {
            pageid: start + i + 1,
            index: i + 1,
            title: p.title,
            ...(p.image && {
              pageimage: p.image,
              original: { source: `https://upload.wikimedia.org/${p.image}`, width: p.w, height: p.h },
              thumbnail: { source: `https://upload.wikimedia.org/thumb/${p.image}`, width: p.w, height: p.h },
            }),
          },
        ])
      ),
    },
  });

/** 中文維基：titles= 是同名條目，generator=search 是搜尋結果 */
const wiki = (direct: WikiPage[] | 'missing', search: WikiPage[] = []): Route => url => {
  if (url.hostname !== 'zh.wikipedia.org') return undefined;
  if (url.searchParams.get('generator') === 'search') return wikiResponse(search, 100);
  if (direct === 'missing') return jsonResponse({ query: { pages: { '-1': { title: url.searchParams.get('titles'), missing: '' } } } });
  return wikiResponse(direct);
};

const steam: Route = url =>
  url.hostname === 'store.steampowered.com' ? jsonResponse({ items: [{ id: 1245620, name: 'ELDEN RING' }] }) : undefined;

const search = async (q: string) => {
  const { GET } = await import('../cover-search.js');
  const res = await GET(new Request(`https://x/api/cover-search?q=${encodeURIComponent(q)}`));
  return res.json() as Promise<{ results: { id: string; name: string; coverUrl: string; source: string }[]; failed: string[] }>;
};

describe('/api/cover-search', () => {
  beforeEach(() => {
    vi.resetModules();
    // 沒設 IGDB 金鑰：IGDB 直接回空陣列，不會連網
    vi.stubEnv('IGDB_CLIENT_ID', '');
    vi.stubEnv('IGDB_CLIENT_SECRET', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('同名條目的直式主圖排第一，來源標成 WIKI', async () => {
    mockFetch(steam, wiki([{ title: '艾爾登法環', image: 'Elden_Ring.jpg', w: 256, h: 320 }]));
    const { results, failed } = await search('艾爾登法環');
    expect(failed).toEqual([]);
    expect(results.map(r => r.source)).toEqual(['STEAM', 'WIKI']);
    expect(results[1]).toMatchObject({ id: 'wiki-1', name: '艾爾登法環', coverUrl: 'https://upload.wikimedia.org/thumb/Elden_Ring.jpg' });
  });

  it('不再呼叫 Google', async () => {
    vi.stubEnv('GOOGLE_API_KEY', 'k');
    vi.stubEnv('GOOGLE_CX', 'cx');
    const calls = mockFetch(steam, wiki('missing'));
    await search('艾爾登法環');
    expect(calls.some(c => c.includes('googleapis.com'))).toBe(false);
  });

  it('略過 SVG 標誌、橫的圖和沒有主圖的條目，同一條目不重複', async () => {
    mockFetch(
      steam,
      wiki(
        [{ title: '返校 (遊戲)', image: 'Detention.png', w: 220, h: 310 }],
        [
          { title: '返校 (遊戲)', image: 'Detention.png', w: 220, h: 310 },
          { title: '赤燭遊戲', image: 'Red_Candle_logo.svg', w: 300, h: 300 },
          { title: '返校 (電視劇)', image: 'Screenshot.jpg', w: 1280, h: 720 },
          { title: '返校', },
        ]
      )
    );
    const { results } = await search('返校');
    expect(results.filter(r => r.source === 'WIKI').map(r => r.name)).toEqual(['返校 (遊戲)']);
  });

  it('沒有同名條目時用搜尋結果', async () => {
    mockFetch(steam, wiki('missing', [{ title: '集合啦！動物森友會', image: 'ACNH.jpg', w: 250, h: 405 }]));
    const { results } = await search('動物森友會');
    expect(results.find(r => r.source === 'WIKI')?.name).toBe('集合啦！動物森友會');
  });

  it('維基百科失敗時列在 failed，其他來源照常回傳', async () => {
    mockFetch(steam, url => (url.hostname === 'zh.wikipedia.org' ? new Response('busy', { status: 503 }) : undefined));
    const { results, failed } = await search('艾爾登法環');
    expect(failed).toEqual(['維基百科']);
    expect(results.map(r => r.source)).toEqual(['STEAM']);
  });
});
