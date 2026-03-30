export const maxDuration = 60;

const FMP_KEY = process.env.FMP_API_KEY || "";
const BASE = "https://financialmodelingprep.com/stable";

// Countries already covered by the Asian screener - EXCLUDE these
const EXCLUDE_COUNTRIES = new Set(["CN", "HK", "MO", "SG", "MY", "KY", "VG", "BM"]);

const COUNTRY_LABELS: Record<string, string> = {
  US: "美国",
  CA: "加拿大",
  GB: "英国",
  IL: "以色列",
  AU: "澳大利亚",
  IE: "爱尔兰",
  GR: "希腊",
  TW: "台湾",
  IN: "印度",
  BR: "巴西",
  JP: "日本",
  KR: "韩国",
  DE: "德国",
  FR: "法国",
  NL: "荷兰",
  CH: "瑞士",
  SE: "瑞典",
  NO: "挪威",
  DK: "丹麦",
  MX: "墨西哥",
  AR: "阿根廷",
  CL: "智利",
  CO: "哥伦比亚",
  ZA: "南非",
  ID: "印度尼西亚",
  TH: "泰国",
  PH: "菲律宾",
  CY: "塞浦路斯",
  PA: "巴拿马",
  UY: "乌拉圭",
  GG: "根西岛",
  JE: "泽西岛",
  LU: "卢森堡",
  MC: "摩纳哥",
  TR: "土耳其",
  RU: "俄罗斯",
  PE: "秘鲁",
  NZ: "新西兰",
  FI: "芬兰",
  IT: "意大利",
  ES: "西班牙",
  PT: "葡萄牙",
  PL: "波兰",
  AT: "奥地利",
  BE: "比利时",
};

const MAX_MARKET_CAP = 300_000_000;
const MIN_DOLLAR_VOLUME = 3_000_000;

let cache: { data: string; timestamp: number } | null = null;
const CACHE_TTL = 5 * 60 * 1000;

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

function getLastCompletedTradingDate(): string {
  const now = new Date();
  const et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const hour = et.getHours();

  let d = new Date(et);
  if (hour < 16) {
    d.setDate(d.getDate() - 1);
  }

  const wd = d.getDay();
  if (wd === 0) d.setDate(d.getDate() - 2);
  if (wd === 6) d.setDate(d.getDate() - 1);

  return d.toISOString().slice(0, 10);
}

async function fetchHistorical(
  symbols: string[],
  concurrency: number = 20
): Promise<Map<string, HistoricalDay>> {
  const map = new Map<string, HistoricalDay>();
  const targetDate = getLastCompletedTradingDate();
  console.log(`[global-screener] Target date: ${targetDate}, symbols: ${symbols.length}`);
  let idx = 0;

  async function worker() {
    while (idx < symbols.length) {
      const sym = symbols[idx++];
      try {
        const url = `${BASE}/historical-price-eod/full?symbol=${sym}&apikey=${FMP_KEY}`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) continue;
        const data = await res.json();
        if (!Array.isArray(data) || data.length === 0) continue;

        const entry = data.find((d: { date: string }) => d.date <= targetDate);
        if (entry) {
          map.set(sym, {
            date: entry.date,
            open: entry.open,
            high: entry.high,
            low: entry.low,
            close: entry.close,
            volume: entry.volume,
            change: entry.change ?? 0,
            changePercent: entry.changePercent ?? 0,
          });
        }
      } catch {
        // skip
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, symbols.length) }, () => worker());
  await Promise.all(workers);
  return map;
}

export async function GET() {
  if (cache && Date.now() - cache.timestamp < CACHE_TTL) {
    return new Response(cache.data, {
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    // Step 1: Get ALL stocks with market cap < $300M (with retry on 429)
    const url = `${BASE}/company-screener?marketCapLowerThan=${MAX_MARKET_CAP}&isEtf=false&isFund=false&isActivelyTrading=true&limit=10000&apikey=${FMP_KEY}`;
    let allStocks: FMPScreenerResult[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        allStocks = await res.json();
        break;
      }
      if (res.status === 429 && attempt < 2) {
        console.log(`[global-screener] Rate limited, waiting 10s (attempt ${attempt + 1})`);
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }
      throw new Error(`FMP screener error: ${res.status}`);
    }

    // Step 2: Exclude Asian/offshore countries & deduplicate
    const seen = new Set<string>();
    const unique = allStocks.filter((s) => {
      if (seen.has(s.symbol)) return false;
      if (EXCLUDE_COUNTRIES.has(s.country)) return false;
      seen.add(s.symbol);
      return true;
    });

    const totalScreened = unique.length;

    // Step 3: Pre-filter by estimated dollar volume
    const candidates = unique.filter((s) => {
      const estimatedDV = (s.volume || 0) * (s.price || 0);
      return estimatedDV >= MIN_DOLLAR_VOLUME * 0.1;
    });

    console.log(`[global-screener] ${totalScreened} total, ${candidates.length} candidates`);

    // Step 4: Fetch previous trading day data
    const symbols = candidates.map((s) => s.symbol);
    const historical = await fetchHistorical(symbols, 20);

    // Step 5: Merge and filter
    const stocks = candidates
      .map((s) => {
        const hist = historical.get(s.symbol);
        const prevClose = hist?.close ?? s.price;
        const prevVolume = hist?.volume ?? 0;
        const dollarVolume = prevClose * prevVolume;

        // CLV-based buy/sell volume estimation
        const high = hist?.high ?? 0;
        const low = hist?.low ?? 0;
        const range = high - low;
        let buyVolume = 0;
        let sellVolume = 0;
        let buyRatio = 0.5;
        if (range > 0 && prevVolume > 0) {
          buyRatio = (prevClose - low) / range;
          buyVolume = Math.round(prevVolume * buyRatio);
          sellVolume = prevVolume - buyVolume;
        } else if (prevVolume > 0) {
          buyVolume = Math.round(prevVolume * 0.5);
          sellVolume = prevVolume - buyVolume;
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
          change: hist?.change ?? 0,
          changePercent: hist?.changePercent ?? 0,
          sector: s.sector || "",
          industry: s.industry || "",
          prevDate: hist?.date || "",
          buyVolume,
          sellVolume,
          buyRatio,
        };
      })
      .filter(
        (s) =>
          s.dollarVolume >= MIN_DOLLAR_VOLUME &&
          s.marketCap > 0 &&
          s.marketCap <= MAX_MARKET_CAP &&
          s.volume > 0 &&
          s.price > 0
      )
      .sort((a, b) => b.dollarVolume - a.dollarVolume);

    const response = JSON.stringify({
      stocks,
      totalScreened,
      updatedAt: new Date().toISOString(),
      mode: "FMP-Global",
    });

    cache = { data: response, timestamp: Date.now() };

    return new Response(response, {
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Global screener error:", error);
    return Response.json(
      { error: "Failed to fetch stock data. Check server logs." },
      { status: 500 }
    );
  }
}
