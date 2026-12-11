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
  image: string | null;
  width: number | null;
  height: number | null;
  url: string | null;
  /** 直式或接近正方形的點陣圖才當成封面；橫的多半是標誌或遊戲畫面 */
  isCover: boolean;
}

const pages = async (params: string): Promise<Page[]> => {
  const res = await fetchWithTimeout(`${API}&${params}`, { headers: { 'user-agent': 'GameRank/1.0 (cover search)' } }, 5000);
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
  const all = Object.values((await res.json()).query?.pages || {}) as Page[];
  return all.filter(p => p.pageid && !('missing' in p)).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
};

const toCandidate = (p: Page): WikiCandidate => {
  const o = p.original;
  const image = p.pageimage ?? null;
  return {
    pageid: p.pageid!,
    title: p.title,
    image,
    width: o?.width ?? null,
    height: o?.height ?? null,
    url: p.thumbnail?.source ?? o?.source ?? null,
    isCover: !!image && !!o && !/\.svg$/i.test(image) && o.height >= o.width * 0.9,
  };
};

/** 同名條目放第一，其餘是維基搜尋的前幾筆；同一條目不重複 */
export const wikiCandidates = async (query: string): Promise<WikiCandidate[]> => {
  const [direct, found] = await Promise.all([
    pages(`titles=${encodeURIComponent(query)}`),
    pages(`generator=search&gsrnamespace=0&gsrlimit=4&gsrsearch=${encodeURIComponent(query)}`),
  ]);
  const seen = new Set<number>();
  return [...direct, ...found].filter(p => !seen.has(p.pageid!) && !!seen.add(p.pageid!)).map(toCandidate);
};

export const wikiCovers = async (query: string, limit = 4) =>
  (await wikiCandidates(query)).filter(c => c.isCover && c.url).slice(0, limit);
