#!/usr/bin/env python3
"""
Build a local cache of all US-listed companies with their business address country.
Data source: SEC EDGAR.

SEC rate limit: 10 requests/second. This script uses 5 req/s to stay safe.
Total time: ~35 minutes for ~10,000 companies.

Usage: python3 scripts/build_cache.py
Output: scripts/company_countries.json
"""

import json
import os
import sys
import time
import requests

CACHE_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'company_countries.json')
SEC_HEADERS = {'User-Agent': 'StockScreener/1.0 (contact@example.com)'}
RATE_DELAY = 0.25  # 4 requests/second (conservative)


def main():
    # Load existing cache for incremental updates
    existing = {}
    if os.path.exists(CACHE_FILE):
        with open(CACHE_FILE, 'r') as f:
            existing = json.load(f)
        # Count how many have valid data
        valid = sum(1 for v in existing.values() if v.get('country') or v.get('stateOrCountry'))
        print(f"Existing cache: {len(existing)} entries, {valid} with country data")

    # Get all tickers from SEC
    print("Downloading SEC company list...")
    url = 'https://www.sec.gov/files/company_tickers_exchange.json'
    r = requests.get(url, headers=SEC_HEADERS, timeout=30)
    data = r.json()
    companies = data['data']
    total = len(companies)
    print(f"Total companies: {total}")

    # Filter: only fetch companies that don't have country data yet
    to_fetch = []
    for row in companies:
        cik, name, ticker, exchange = row
        if not ticker:
            continue
        cached = existing.get(ticker, {})
        if cached.get('country') or cached.get('stateOrCountry'):
            continue  # Already have data
        to_fetch.append(row)

    print(f"Need to fetch: {to_fetch.__len__()} companies")
    if not to_fetch:
        print("Cache is already complete!")
        return

    est_minutes = len(to_fetch) * RATE_DELAY / 60
    print(f"Estimated time: ~{est_minutes:.0f} minutes")
    print()

    results = dict(existing)  # Start with existing data
    done = 0
    errors = 0
    start = time.time()

    for cik, name, ticker, exchange in to_fetch:
        cik_str = str(cik).zfill(10)
        url = f'https://data.sec.gov/submissions/CIK{cik_str}.json'

        try:
            r = requests.get(url, headers=SEC_HEADERS, timeout=10)

            if r.status_code == 429:
                # Rate limited - exponential backoff
                for wait in [60, 120, 300]:
                    print(f"  Rate limited at {done}/{len(to_fetch)}, waiting {wait}s...", file=sys.stderr)
                    time.sleep(wait)
                    r = requests.get(url, headers=SEC_HEADERS, timeout=10)
                    if r.status_code != 429:
                        break

            if r.status_code == 200:
                sub = r.json()
                biz_addr = sub.get('addresses', {}).get('business', {})
                results[ticker] = {
                    'ticker': ticker,
                    'name': name,
                    'exchange': exchange or '',
                    'cik': cik,
                    'country': biz_addr.get('country', '') or '',
                    'stateOrCountry': biz_addr.get('stateOrCountry', '') or '',
                    'sic': sub.get('sic', ''),
                }
            else:
                errors += 1
                if errors <= 5:
                    print(f"  HTTP {r.status_code} for {ticker}", file=sys.stderr)
        except Exception as e:
            errors += 1
            if errors <= 5:
                print(f"  Error {ticker}: {e}", file=sys.stderr)

        done += 1
        time.sleep(RATE_DELAY)

        if done % 200 == 0:
            elapsed = time.time() - start
            rate = done / elapsed if elapsed > 0 else 0
            eta = (len(to_fetch) - done) / rate / 60 if rate > 0 else 0
            valid_now = sum(1 for v in results.values() if v.get('country') or v.get('stateOrCountry'))
            print(f"  Progress: {done}/{len(to_fetch)} ({done*100//len(to_fetch)}%) "
                  f"- {rate:.1f} req/s - ETA: {eta:.0f} min - {valid_now} valid - {errors} errors")

            # Save intermediate results
            with open(CACHE_FILE, 'w') as f:
                json.dump(results, f)

    # Final save
    with open(CACHE_FILE, 'w') as f:
        json.dump(results, f)

    elapsed = time.time() - start
    valid_count = sum(1 for v in results.values() if v.get('country') or v.get('stateOrCountry'))
    print(f"\nDone! {done} fetched in {elapsed/60:.1f} min, {errors} errors")
    print(f"Total: {len(results)} entries, {valid_count} with country data")

    # Show target country stats
    target = {'China', 'Hong Kong', 'Macau', 'Singapore', 'Malaysia'}
    matched = [v for v in results.values() if v.get('country') in target]
    print(f"\nTarget countries: {len(matched)}")
    by_country = {}
    for v in matched:
        c = v['country']
        by_country[c] = by_country.get(c, 0) + 1
    for c, n in sorted(by_country.items(), key=lambda x: -x[1]):
        print(f"  {c}: {n}")

    print(f"\nCache saved to {CACHE_FILE} ({os.path.getsize(CACHE_FILE)/1024/1024:.1f}MB)")


if __name__ == '__main__':
    main()
