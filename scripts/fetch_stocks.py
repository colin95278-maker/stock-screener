#!/usr/bin/env python3
"""
Fetch US-listed stocks from target Asian countries,
filter by market cap < $300M and dollar volume > $3M.

Two modes:
  1. With SEC cache (comprehensive): uses local company_countries.json
     covering ALL 10,000+ US-listed companies. Run build_cache.py first.
  2. Without cache (fallback): uses NASDAQ API + OTC Markets API.

Market data: Yahoo Finance batch download.
Outputs JSON to stdout.
"""

import json
import os
import sys
import requests
import yfinance as yf
from datetime import datetime, timezone

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
CACHE_FILE = os.path.join(SCRIPT_DIR, 'company_countries.json')

TARGET_COUNTRIES_SEC = {
    'China', 'Hong Kong', 'Macau', 'Singapore', 'Malaysia',
}
TARGET_COUNTRIES_NASDAQ = ['china', 'hong kong', 'singapore', 'malaysia', 'macau']

COUNTRY_NORMALIZE = {
    'China': '中国大陆',
    'Hong Kong': '香港',
    'Macau': '澳门',
    'Singapore': '新加坡',
    'Malaysia': '马来西亚',
    'china': '中国大陆',
    'hong kong': '香港',
    'macau': '澳门',
    'singapore': '新加坡',
    'malaysia': '马来西亚',
}

MARKET_CAP_MAX = 300_000_000
DOLLAR_VOLUME_MIN = 3_000_000
HEADERS = {'User-Agent': 'Mozilla/5.0 (StockScreener/1.0)'}


# ── SEC Cache Mode (comprehensive) ──────────────────────────────

def load_sec_cache():
    """Load SEC EDGAR company country cache."""
    if not os.path.exists(CACHE_FILE):
        return None
    with open(CACHE_FILE, 'r') as f:
        return json.load(f)


def candidates_from_sec_cache(cache):
    """Get all candidates from SEC cache filtered by target countries."""
    candidates = []
    for ticker, info in cache.items():
        country = info.get('country', '')
        if country not in TARGET_COUNTRIES_SEC:
            continue
        candidates.append({
            'symbol': ticker,
            'name': info.get('name', ''),
            'country': country,
            'countryLabel': COUNTRY_NORMALIZE.get(country, country),
            'exchange': info.get('exchange', ''),
        })
    return candidates


# ── NASDAQ + OTC Fallback Mode ──────────────────────────────────

def fetch_nasdaq_stocks():
    """Get stocks from NASDAQ/NYSE/AMEX for target countries."""
    all_stocks = []
    for country in TARGET_COUNTRIES_NASDAQ:
        offset = 0
        while True:
            url = (
                f'https://api.nasdaq.com/api/screener/stocks'
                f'?tableType=earnings&limit=200&offset={offset}'
                f'&country={country.replace(" ", "%20")}'
            )
            try:
                r = requests.get(url, headers=HEADERS, timeout=15)
                data = r.json()
            except Exception as e:
                print(f"NASDAQ error {country}: {e}", file=sys.stderr)
                break

            rows = data.get('data', {}).get('table', {}).get('rows', [])
            if not rows:
                break

            for row in rows:
                mc_str = (row.get('marketCap') or '0').replace(',', '')
                try:
                    mc = int(mc_str)
                except (ValueError, TypeError):
                    mc = 0
                if mc > MARKET_CAP_MAX and mc != 0:
                    continue
                sym = row['symbol'].strip()
                if sym.endswith('W') or sym.endswith('WW'):
                    continue
                all_stocks.append({
                    'symbol': sym,
                    'name': row.get('name', ''),
                    'country': country,
                    'countryLabel': COUNTRY_NORMALIZE.get(country, country),
                    'exchange': 'NASDAQ/NYSE',
                })
            offset += len(rows)
            if len(rows) < 200:
                break
    return all_stocks


OTC_COUNTRY_MAP = {
    'China': 'china', 'Hong Kong': 'hong kong', 'Macau': 'macau',
    'Singapore': 'singapore', 'Malaysia': 'malaysia',
}


def fetch_otc_stocks():
    """Get stocks from OTC Markets for target countries."""
    all_stocks = []
    for otc_country, our_country in OTC_COUNTRY_MAP.items():
        page = 1
        while True:
            url = (
                f'https://www.otcmarkets.com/research/stock-screener/api'
                f'?pageSize=100&page={page}&country={otc_country.replace(" ", "%20")}'
            )
            try:
                r = requests.get(url, headers=HEADERS, timeout=15)
                data = json.loads(r.text)
                if isinstance(data, str):
                    data = json.loads(data)
            except Exception as e:
                print(f"OTC error {otc_country}: {e}", file=sys.stderr)
                break
            stocks = data.get('stocks', [])
            if not stocks:
                break
            for s in stocks:
                sym = s.get('symbol', '').strip()
                if not sym:
                    continue
                all_stocks.append({
                    'symbol': sym,
                    'name': s.get('securityName', ''),
                    'country': our_country,
                    'countryLabel': COUNTRY_NORMALIZE.get(our_country, our_country),
                    'exchange': s.get('market', 'OTC'),
                })
            if page >= data.get('pages', 1):
                break
            page += 1
    return all_stocks


# ── Market Data ─────────────────────────────────────────────────

def fetch_volume_data(symbols):
    """Batch fetch volume + close price using yf.download()."""
    result = {}
    batch_size = 100

    for i in range(0, len(symbols), batch_size):
        batch = symbols[i:i + batch_size]
        try:
            data = yf.download(
                batch, period='2d', group_by='ticker',
                progress=False, threads=True,
            )
            if len(batch) == 1:
                sym = batch[0]
                if not data.empty and len(data) > 0:
                    last = data.iloc[-1]
                    close = float(last['Close']) if last['Close'] == last['Close'] else 0
                    vol = int(last['Volume']) if last['Volume'] == last['Volume'] else 0
                    if vol > 0:
                        result[sym] = {'close': close, 'volume': vol}
            else:
                for sym in batch:
                    try:
                        if sym in data.columns.get_level_values(0):
                            sym_data = data[sym]
                            if not sym_data.empty and len(sym_data) > 0:
                                last = sym_data.iloc[-1]
                                close = float(last['Close']) if last['Close'] == last['Close'] else 0
                                vol = int(last['Volume']) if last['Volume'] == last['Volume'] else 0
                                if vol > 0:
                                    result[sym] = {'close': close, 'volume': vol}
                    except Exception:
                        pass
        except Exception as e:
            print(f"yf download error: {e}", file=sys.stderr)

    return result


def fetch_market_caps(symbols):
    """Fetch market cap for symbols using yfinance fast_info (batched)."""
    result = {}
    batch_size = 20

    for i in range(0, len(symbols), batch_size):
        batch = symbols[i:i + batch_size]
        try:
            tickers = yf.Tickers(' '.join(batch))
            for sym in batch:
                try:
                    fi = tickers.tickers[sym].fast_info
                    mcap = fi.market_cap
                    if mcap and mcap > 0:
                        result[sym] = mcap
                except Exception:
                    pass
        except Exception as e:
            print(f"yf mcap error: {e}", file=sys.stderr)

    return result


# ── Main ────────────────────────────────────────────────────────

def main():
    # Step 1: Get candidates
    sec_cache = load_sec_cache()

    if sec_cache:
        print(f"Using SEC cache ({len(sec_cache)} companies total)", file=sys.stderr)
        candidates = candidates_from_sec_cache(sec_cache)
        print(f"  Target country companies: {len(candidates)}", file=sys.stderr)
        mode = 'sec'
    else:
        print("No SEC cache found. Using NASDAQ + OTC APIs (partial coverage).", file=sys.stderr)
        print("Run 'python3 scripts/build_cache.py' for full coverage.", file=sys.stderr)
        nasdaq = fetch_nasdaq_stocks()
        print(f"  NASDAQ/NYSE/AMEX: {len(nasdaq)}", file=sys.stderr)
        otc = fetch_otc_stocks()
        print(f"  OTC Markets: {len(otc)}", file=sys.stderr)
        seen = set()
        candidates = []
        for s in nasdaq + otc:
            if s['symbol'] not in seen:
                seen.add(s['symbol'])
                candidates.append(s)
        print(f"  Total unique: {len(candidates)}", file=sys.stderr)
        mode = 'fallback'

    if not candidates:
        print(json.dumps({"stocks": [], "totalScreened": 0, "updatedAt": ""}))
        return

    # Step 2: Fetch volume data
    symbols = [s['symbol'] for s in candidates]
    print(f"Fetching volume data for {len(symbols)} symbols...", file=sys.stderr)
    vol_data = fetch_volume_data(symbols)
    print(f"  Got volume for {len(vol_data)} symbols", file=sys.stderr)

    # Step 3: Pre-filter by volume, then fetch market caps for remaining
    vol_candidates = []
    for stock in candidates:
        sym = stock['symbol']
        vd = vol_data.get(sym)
        if not vd:
            continue
        price = vd['close']
        volume = vd['volume']
        dollar_volume = price * volume
        if dollar_volume >= DOLLAR_VOLUME_MIN:
            vol_candidates.append((stock, vd, dollar_volume))

    print(f"  {len(vol_candidates)} pass volume filter, checking market caps...", file=sys.stderr)

    # Fetch market caps only for volume-passing stocks
    mcap_symbols = [s[0]['symbol'] for s in vol_candidates]
    mcaps = fetch_market_caps(mcap_symbols) if mcap_symbols else {}
    print(f"  Got market caps for {len(mcaps)} symbols", file=sys.stderr)

    # Step 4: Build final results
    results = []
    for stock, vd, dollar_volume in vol_candidates:
        sym = stock['symbol']
        mcap = mcaps.get(sym, 0)

        if mcap <= 0 or mcap >= MARKET_CAP_MAX:
            continue

        price = vd['close']
        volume = vd['volume']
        prev_close = price  # Approximate
        # Try to get previous close from 2-day data
        change = 0
        change_pct = 0

        results.append({
            'symbol': sym,
            'companyName': stock['name'],
            'exchange': stock.get('exchange', ''),
            'country': stock['country'],
            'countryLabel': stock['countryLabel'],
            'marketCap': mcap,
            'price': round(price, 4),
            'volume': volume,
            'dollarVolume': round(dollar_volume, 2),
            'change': round(change, 4),
            'changePercent': round(change_pct, 2),
            'sector': '',
            'industry': '',
        })

    results.sort(key=lambda x: x['dollarVolume'], reverse=True)

    output = {
        'stocks': results,
        'totalScreened': len(candidates),
        'updatedAt': datetime.now(timezone.utc).isoformat(),
        'mode': 'comprehensive (SEC)' if mode == 'sec' else 'partial (NASDAQ+OTC)',
    }

    print(f"Final: {len(results)} stocks match all filters", file=sys.stderr)
    print(json.dumps(output))


if __name__ == '__main__':
    main()
