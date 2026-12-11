import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockFetch, type Route } from './helpers.js';

vi.mock('../_lib/auth.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../_lib/auth.js')>()),
  requireUser: async () => 'user-1',
}));

/** commons：圖放在維基共享資源（人物照片、標誌），不是中文維基自己的合理使用圖 */
type WikiPage = { title: string; tw?: string; image?: string; w?: number; h?: number; commons?: boolean };

const wikiResponse = (list: WikiPage[], start = 0) =>
  jsonResponse({
    query: {
      pages: Object.fromEntries(
        list.map((p, i) => {
          const base = `https://upload.wikimedia.org/wikipedia/${p.commons ? 'commons' : 'zh'}/${p.image}`;
          return [
            String(start + i + 1),
            {
              pageid: start + i + 1,
              index: i + 1,
              title: p.title,
              ...(p.tw && { varianttitles: { 'zh-tw': p.tw, 'zh-cn': p.title } }),
              ...(p.image && {
                pageimage: p.image,
                original: { source: base, width: p.w, height: p.h },
                thumbnail: { source: `${base}?thumb`, width: p.w, height: p.h },
              }),
            },
          ];
        })
      ),
    },
  });

/** 中文維基：titles= 是同名條目，generator=search 是搜尋結果；searched 記錄有沒有用到搜尋 */
const wiki = (direct: WikiPage[] | 'missing', search: WikiPage[] = []) => {
  const state = { searched: false };
  const route: Route = url => {
    if (url.hostname !== 'zh.wikipedia.org') return undefined;
    if (url.searchParams.get('generator') === 'search') {
      state.searched = true;
      return wikiResponse(search, 100);
    }
    if (direct === 'missing') return jsonResponse({ query: { pages: { '-1': { title: url.searchParams.get('titles'), missing: '' } } } });
    return wikiResponse(direct);
  };
  return { route, state };
};

const steam: Route = url =>
  url.hostname === 'store.steampowered.com' ? jsonResponse({ items: [{ id: 1245620, name: 'ELDEN RING' }] }) : undefined;

const search = async (q: string) => {
  const { GET } = await import('../cover-search.js');
  const res = await GET(new Request(`https://x/api/cover-search?q=${encodeURIComponent(q)}`));
  return res.json() as Promise<{ results: { id: string; name: string; coverUrl: string; source: string }[]; failed: string[] }>;
};

const wikiNames = (results: { name: string; source: string }[]) => results.filter(r => r.source === 'WIKI').map(r => r.name);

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

  it('同名條目有封面時直接用，來源標成 WIKI，不再搜尋', async () => {
    const w = wiki([{ title: '艾爾登法環', image: 'Elden_Ring_cover.png', w: 330, h: 330 }]);
    mockFetch(steam, w.route);
    const { results, failed } = await search('艾爾登法環');
    expect(failed).toEqual([]);
    expect(results.map(r => r.source)).toEqual(['STEAM', 'WIKI']);
    expect(results[1]).toMatchObject({
      id: 'wiki-1',
      name: '艾爾登法環',
      coverUrl: 'https://upload.wikimedia.org/wikipedia/zh/Elden_Ring_cover.png?thumb',
    });
    expect(w.state.searched).toBe(false);
  });

  it('同名條目的橫式主圖也收（例如 Steam 橫幅）', async () => {
    mockFetch(steam, wiki([{ title: '返校', image: '返校.jpg', w: 460, h: 215 }]).route);
    expect(wikiNames((await search('返校')).results)).toEqual(['返校']);
  });

  it('沒有同名條目時用搜尋，只留名稱相符、直式、中文維基自己的圖', async () => {
    const w = wiki('missing', [
      { title: '集合啦！動物森友會', image: 'ACNH.png', w: 248, h: 402 },
      { title: '傑克 (動物森友會)', image: 'Jack.png', w: 166, h: 350 },
      { title: '動物森友會系列角色列表', image: 'Characters.png', w: 400, h: 229 },
      { title: '動物森友會 (電影)', image: 'Poster_logo.svg', w: 300, h: 400 },
      { title: '動物森友會玩家聚會', image: 'Photo.jpg', w: 4000, h: 6000, commons: true },
      { title: '動物森友會系列' },
    ]);
    mockFetch(steam, w.route);
    expect(wikiNames((await search('動物森友會')).results)).toEqual(['集合啦！動物森友會']);
    expect(w.state.searched).toBe(true);
  });

  it('簡體條目顯示正體名稱；標明「(遊戲)」的條目橫的圖也收', async () => {
    mockFetch(
      steam,
      wiki(
        [{ title: '還願', image: 'Ex-votos.jpg', w: 2048, h: 1360, commons: true }],
        [
          { title: '还愿 (游戏)', tw: '還願 (遊戲)', image: 'Devotion.png', w: 434, h: 235 },
          { title: '赤燭遊戲', image: 'Red_Candle.jpg', w: 316, h: 316 },
        ]
      ).route
    );
    expect(wikiNames((await search('還願')).results)).toEqual(['還願 (遊戲)']);
  });

  it('不再呼叫 Google', async () => {
    vi.stubEnv('GOOGLE_API_KEY', 'k');
    vi.stubEnv('GOOGLE_CX', 'cx');
    const calls = mockFetch(steam, wiki('missing').route);
    await search('艾爾登法環');
    expect(calls.some(c => c.includes('googleapis.com'))).toBe(false);
  });

  it('維基百科失敗時列在 failed，其他來源照常回傳', async () => {
    mockFetch(steam, url => (url.hostname === 'zh.wikipedia.org' ? new Response('slow down', { status: 429 }) : undefined));
    const { results, failed } = await search('艾爾登法環');
    expect(failed).toEqual(['維基百科']);
    expect(results.map(r => r.source)).toEqual(['STEAM']);
  });
});
