import { fetchWithTimeout } from './auth.js';

/**
 * 中文維基百科的條目主圖，通常就是遊戲的中文封面。不需要金鑰。
 * 取代原本的 Google 圖片搜尋（Custom Search JSON API 在 2027-01-01 停用）。
 */

const API =
  'https://zh.wikipedia.org/w/api.php?action=query&format=json&redirects=1&converttitles=1' +
  '&prop=pageimages&piprop=thumbnail%7Coriginal%7Cname&pithumbsize=600&pilicense=any';

interface Image { source: string; width: number; height: number }
interface Page { pageid?: number; index?: number; title: string; missing?: string; pageimage?: string; thumbnail?: Image; original?: Image }

export interface WikiCandidate {
  pageid: number;
  title: string;
  /** direct：和輸入同名的條目；search：維基搜尋結果 */
  from: 'direct' | 'search';
  image: string | null;
  width: number | null;
  height: number | null;
  url: string | null;
  isCover: boolean;
}

const pages = async (params: string): Promise<Page[]> => {
  const res = await fetchWithTimeout(`${API}&${params}`, { headers: { 'user-agent': 'GameRank/1.0 (cover search)' } }, 5000);
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
  const all = Object.values((await res.json()).query?.pages || {}) as Page[];
  return all.filter(p => p.pageid && !('missing' in p)).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
};

// 比對名稱時忽略空白、標點、大小寫，以及條目名稱後面的括號說明，例如「返校 (遊戲)」
const normalize = (text: string) =>
  text.replace(/\s*[（(][^)）]*[)）]\s*$/, '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

const toCandidate = (p: Page, from: WikiCandidate['from'], query: string): WikiCandidate => {
  const o = p.original;
  const image = p.pageimage ?? null;
  const url = p.thumbnail?.source ?? o?.source ?? null;
  // 遊戲封面在中文維基是「合理使用」的圖，存在中文維基自己的空間（/wikipedia/zh/）；
  // 維基共享資源（commons）上的多半是人物照片、標誌，不算封面
  const local = !!url && /\/wikipedia\/zh\//.test(url);
  const raster = !!image && !/\.svg$/i.test(image);
  // 同名條目就是這款遊戲，橫的圖（例如 Steam 橫幅）也收；
  // 搜尋結果雜訊多，只收名稱包含輸入文字、而且是直式的圖
  const relevant = from === 'direct' || normalize(p.title).includes(normalize(query));
  const portrait = !!o && o.height >= o.width * 0.9;
  return {
    pageid: p.pageid!,
    title: p.title,
    from,
    image,
    width: o?.width ?? null,
    height: o?.height ?? null,
    url,
    isCover: local && raster && relevant && (from === 'direct' || portrait),
  };
};

/** 先查同名條目；同名條目沒有可用的封面時，才用維基搜尋的前幾筆 */
export const wikiCandidates = async (query: string): Promise<WikiCandidate[]> => {
  const direct = (await pages(`titles=${encodeURIComponent(query)}`)).map(p => toCandidate(p, 'direct', query));
  if (direct.some(c => c.isCover)) return direct;
  const seen = new Set(direct.map(c => c.pageid));
  const found = (await pages(`generator=search&gsrnamespace=0&gsrlimit=5&gsrsearch=${encodeURIComponent(query)}`))
    .filter(p => !seen.has(p.pageid!))
    .map(p => toCandidate(p, 'search', query));
  return [...direct, ...found];
};

export const wikiCovers = async (query: string, limit = 3) =>
  (await wikiCandidates(query)).filter(c => c.isCover && c.url).slice(0, limit);
