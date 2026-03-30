import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

export const maxDuration = 60;

const FMP_KEY = process.env.FMP_API_KEY || "";
const BASE = "https://financialmodelingprep.com/stable";

const COUNTRIES = ["CN", "HK", "MO", "SG", "MY", "KY", "VG", "BM"] as const;
const COUNTRY_LABELS: Record<string, string> = {
  CN: "中国大陆",
  HK: "香港",
  MO: "澳门",
  SG: "新加坡",
  MY: "马来西亚",
  KY: "开曼群岛",
  VG: "英属维尔京群岛",
  BM: "百慕大",
};

const MAX_MARKET_CAP = 300_000_000;
const MIN_DOLLAR_VOLUME = 3_000_000;

let cache: { data: string; timestamp: number } | null = null;
const CACHE_TTL = 5 * 60 * 1000;

// File-based IPO cache (persists across server restarts)
const IPO_CACHE_FILE = join(process.cwd(), "data", "ipo-cache.json");
let ipoCache: Record<string, string> = {};
let ipoFetchInProgress = false;

function loadIpoCache() {
  try {
    if (existsSync(IPO_CACHE_FILE)) {
      ipoCache = JSON.parse(readFileSync(IPO_CACHE_FILE, "utf-8"));
      console.log(`[screener] Loaded IPO cache: ${Object.keys(ipoCache).length} entries`);
    }
  } catch {
    ipoCache = {};
  }
}

function saveIpoCache() {
  try {
    const dir = join(process.cwd(), "data");
    if (!existsSync(dir)) {
      const { mkdirSync } = require("fs");
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(IPO_CACHE_FILE, JSON.stringify(ipoCache, null, 2));
  } catch (e) {
    console.error("[screener] Failed to save IPO cache:", e);
  }
}

// Load cache on module init
loadIpoCache();

interface FMPScreenerResult {
  symbol: string;
  companyName: string;
  marketCap: number;
  sector: string;
  industry: string;
  price: number;
  volume: number;
  exchange: string;
  exchangeShortName: string;
  country: string;
  isEtf: boolean;
  isFund: boolean;
  isActivelyTrading: boolean;
}

interface HistoricalDay {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  change: number;
  changePercent: number;
}

async function fetchScreenerByCountry(country: string): Promise<FMPScreenerResult[]> {
  const url = `${BASE}/company-screener?country=${country}&marketCapLowerThan=${MAX_MARKET_CAP}&isEtf=false&isFund=false&isActivelyTrading=true&apikey=${FMP_KEY}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    console.error(`FMP screener error for ${country}: ${res.status}`);
    return [];
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

function getLastCompletedTradingDate(): string {
  const now = new Date();
  const etStr = now.toLocaleString("en-US", { timeZone: "America/New_York" });
  const et = new Date(etStr);
  const hour = et.getHours();

  let d = new Date(et);
  if (hour < 16) {
    d.setDate(d.getDate() - 1);
  }

  const wd = d.getDay();
  if (wd === 0) d.setDate(d.getDate() - 2);
  if (wd === 6) d.setDate(d.getDate() - 1);

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

async function fetchWithRetry(url: string, maxRetries = 2): Promise<Response | null> {
  for (let i = 0; i <= maxRetries; i++) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) return res;
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
        continue;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchHistorical5Days(
  symbols: string[],
  concurrency: number = 10
): Promise<Map<string, HistoricalDay[]>> {
  const map = new Map<string, HistoricalDay[]>();
  const targetDate = getLastCompletedTradingDate();
  console.log(`[screener] Target date: ${targetDate}, fetching 5-day historical for ${symbols.length} symbols`);
  let idx = 0;

  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      const res = await fetchWithRetry(`${BASE}/historical-price-eod/full?symbol=${sym}&apikey=${FMP_KEY}`);
      if (!res) continue;
      try {
        const data = await res.json();
        if (!Array.isArray(data) || data.length === 0) continue;
        // Data is sorted newest first; pick 5 entries on or before targetDate
        const entries: HistoricalDay[] = [];
        for (const d of data) {
          if (d.date <= targetDate) {
            entries.push({
              date: d.date,
              open: d.open,
              high: d.high,
              low: d.low,
              close: d.close,
              volume: d.volume,
              change: d.change ?? 0,
              changePercent: d.changePercent ?? 0,
            });
            if (entries.length >= 5) break;
          }
        }
        if (entries.length > 0) {
          map.set(sym, entries);
        }
      } catch {
        // skip
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, symbols.length) }, () => worker());
  await Promise.all(workers);
  return map;
}

// Background IPO fetcher with file persistence
async function backgroundFetchIpoDates(symbols: string[]) {
  if (ipoFetchInProgress) return;
  const missing = symbols.filter((s) => !(s in ipoCache));
  if (missing.length === 0) return;

  ipoFetchInProgress = true;
  console.log(`[screener] Background IPO fetch: ${missing.length} missing out of ${symbols.length}`);

  let fetched = 0;
  let errors = 0;

  for (const sym of missing) {
    try {
      const res = await fetchWithRetry(`${BASE}/profile?symbol=${sym}&apikey=${FMP_KEY}`, 1);
      if (!res) {
        errors++;
        if (errors > 10) {
          console.log(`[screener] Too many IPO fetch errors, pausing. Fetched ${fetched} so far.`);
          break;
        }
        continue;
      }
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0 && data[0].ipoDate) {
        ipoCache[sym] = data[0].ipoDate;
      } else {
        ipoCache[sym] = "";
      }
      fetched++;
      errors = 0; // reset error counter on success

      // Save every 50 entries
      if (fetched % 50 === 0) {
        saveIpoCache();
        console.log(`[screener] IPO progress: ${fetched}/${missing.length}`);
      }

      // Rate limit: 3 requests per second (well under 300/min)
      await new Promise((r) => setTimeout(r, 350));
    } catch {
      ipoCache[sym] = "";
    }
  }

  saveIpoCache();
  console.log(`[screener] IPO fetch complete: ${fetched}/${missing.length}, cache total: ${Object.keys(ipoCache).length}`);
  ipoFetchInProgress = false;
}

export async function GET() {
  if (cache && Date.now() - cache.timestamp < CACHE_TTL) {
    // Even with cache, update IPO dates if available
    const parsed = JSON.parse(cache.data);
    let updated = false;
    for (const s of parsed.stocks) {
      if (!s.ipoDate && s.symbol in ipoCache && ipoCache[s.symbol]) {
        s.ipoDate = ipoCache[s.symbol];
        updated = true;
      }
    }
    if (updated) {
      const cachedIpoCount = parsed.stocks.filter((s: { ipoDate: string }) => s.ipoDate).length;
      parsed.ipoProgress = `${cachedIpoCount}/${parsed.stocks.length}`;
      cache.data = JSON.stringify(parsed);
    }
    return new Response(cache.data, {
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    // Step 1: Fetch all candidates from all target countries
    const results = await Promise.all(COUNTRIES.map(fetchScreenerByCountry));
    const allCandidates = results.flat();

    const seen = new Set<string>();
    const unique = allCandidates.filter((s) => {
      if (seen.has(s.symbol)) return false;
      seen.add(s.symbol);
      return true;
    });

    const totalScreened = unique.length;

    // Step 2: Pre-filter for historical lookup
    const histCandidates = unique.filter((s) => {
      const estimatedDV = (s.volume || 0) * (s.price || 0);
      return estimatedDV >= MIN_DOLLAR_VOLUME * 0.1;
    });

    console.log(`[screener] ${totalScreened} total, ${histCandidates.length} for historical lookup`);

    // Step 3: Fetch 5-day historical data
    const historical = await fetchHistorical5Days(histCandidates.map((s) => s.symbol), 10);

    // Step 4: Build result with ALL stocks
    const stocks = unique
      .map((s) => {
        const days = historical.get(s.symbol) || [];
        const latest = days[0];
        const prevClose = latest?.close ?? 0;
        const prevVolume = latest?.volume ?? 0;
        const dollarVolume = prevClose > 0 ? prevClose * prevVolume : 0;

        // Today's estimated dollar volume from screener data
        const todayDollarVolume = (s.volume || 0) * (s.price || 0);

        // 5-day dollar volumes: [today, T-1, T-2, T-3, T-4]
        const dollarVolumes: { date: string; amount: number }[] = [
          { date: "today", amount: todayDollarVolume },
        ];
        for (const d of days.slice(0, 4)) {
          dollarVolumes.push({
            date: d.date,
            amount: d.close * d.volume,
          });
        }

        return {
          symbol: s.symbol,
          companyName: s.companyName,
          exchange: s.exchangeShortName || s.exchange,
          country: s.country,
          countryLabel: COUNTRY_LABELS[s.country] || s.country,
          marketCap: s.marketCap,
          price: s.price,
          volume: prevVolume,
          dollarVolume,
          dollarVolumes,
          dv0: dollarVolumes[0]?.amount ?? 0,
          dv1: dollarVolumes[1]?.amount ?? 0,
          dv2: dollarVolumes[2]?.amount ?? 0,
          dv3: dollarVolumes[3]?.amount ?? 0,
          dv4: dollarVolumes[4]?.amount ?? 0,
          change: latest?.change ?? 0,
          changePercent: latest?.changePercent ?? 0,
          sector: s.sector || "",
          industry: s.industry || "",
          prevDate: latest?.date || "",
          ipoDate: ipoCache[s.symbol] || "",
          highVolume: dollarVolume >= MIN_DOLLAR_VOLUME,
        };
      })
      .filter((s) => s.marketCap > 0 && s.marketCap <= MAX_MARKET_CAP && s.price > 0)
      .sort((a, b) => b.dollarVolume - a.dollarVolume);

    const ipoCacheCount = stocks.filter((s) => s.ipoDate).length;

    // Step 5: Start background IPO fetch (after historical is done, to avoid rate limit conflicts)
    const allSymbols = stocks.map((s) => s.symbol);
    // Use setTimeout to avoid blocking the response
    setTimeout(() => backgroundFetchIpoDates(allSymbols), 2000);

    const response = JSON.stringify({
      stocks,
      totalScreened,
      updatedAt: new Date().toISOString(),
      mode: "FMP",
      ipoProgress: `${ipoCacheCount}/${stocks.length}`,
    });

    cache = { data: response, timestamp: Date.now() };

    return new Response(response, {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Screener error:", error);
    return Response.json(
      { error: "Failed to fetch stock data. Check server logs." },
      { status: 500 }
    );
  }
}
