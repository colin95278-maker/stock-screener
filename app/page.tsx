"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import StockTable from "@/components/stock-table";
import { StockResult, SortField, SortDirection } from "@/lib/types";

interface ScreenerResponse {
  stocks: StockResult[];
  totalScreened: number;
  updatedAt: string;
  mode?: string;
  error?: string;
}

function exportCSV(stocks: StockResult[]) {
  const headers = [
    "Symbol",
    "Company",
    "Exchange",
    "Country",
    "Market Cap",
    "Price",
    "Change%",
    "Volume",
    "Dollar Volume",
    "Sector",
    "Industry",
  ];
  const rows = stocks.map((s) => [
    s.symbol,
    `"${s.companyName}"`,
    s.exchange,
    s.countryLabel,
    s.marketCap,
    s.price,
    s.changePercent,
    s.volume,
    s.dollarVolume,
    s.sector,
    s.industry,
  ]);
  const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `stock-screener-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Home() {
  const [stocks, setStocks] = useState<StockResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [totalScreened, setTotalScreened] = useState(0);
  const [mode, setMode] = useState<string>("");
  const [sortField, setSortField] = useState<SortField>("dollarVolume");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/screener");
      const data: ScreenerResponse = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        setStocks(data.stocks);
        setTotalScreened(data.totalScreened);
        setUpdatedAt(data.updatedAt);
        setMode(data.mode || "");
      }
    } catch {
      setError("网络错误，无法获取数据");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();

    // Auto-refresh every 5 minutes
    const interval = setInterval(fetchData, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchData]);

  const handleSort = (field: SortField) => {
    if (field === sortField) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDirection(field === "symbol" || field === "companyName" ? "asc" : "desc");
    }
  };

  const sortedStocks = [...stocks].sort((a, b) => {
    const aVal = a[sortField];
    const bVal = b[sortField];
    const dir = sortDirection === "asc" ? 1 : -1;
    if (typeof aVal === "string" && typeof bVal === "string") {
      return aVal.localeCompare(bVal) * dir;
    }
    return ((aVal as number) - (bVal as number)) * dir;
  });

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      {/* Header */}
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-[1400px] mx-auto px-4 py-4">
          <div className="flex items-center gap-4 mb-2">
            <Link
              href="/global"
              className="text-sm text-blue-600 hover:text-blue-800 dark:text-blue-400"
            >
              全球小盘股筛选器 &rarr;
            </Link>
          </div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">
            美股亚洲小盘股筛选器
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            筛选条件：所在地为中国大陆/香港/澳门/新加坡/马来西亚/开曼/BVI/百慕大 · 市值 &lt; $300M · <span className="text-yellow-600">★ 前一交易日成交额 &gt; $3M 特别标注</span>
          </p>
        </div>
      </header>

      {/* Stats + Controls */}
      <div className="max-w-[1400px] mx-auto px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-6 text-sm">
            <div>
              <span className="text-gray-500">共</span>
              <span className="font-semibold text-gray-900 dark:text-gray-100 mx-1">
                {stocks.length}
              </span>
              <span className="text-gray-400">只 / {totalScreened} 已筛选</span>
              <span className="ml-3 text-yellow-600">
                ★ {stocks.filter((s) => s.highVolume).length} 只成交额 &gt; $3M
              </span>
              {mode && (
                <span className="ml-2 px-2 py-0.5 rounded text-xs bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300">
                  FMP
                </span>
              )}
            </div>
            {updatedAt && (
              <div className="text-gray-400">
                更新时间：{new Date(updatedAt).toLocaleString("zh-CN")}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={fetchData}
              disabled={loading}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {loading ? "加载中..." : "刷新数据"}
            </button>
            <button
              onClick={() => exportCSV(sortedStocks)}
              disabled={stocks.length === 0}
              className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
            >
              导出 CSV
            </button>
          </div>
        </div>

        {/* Error */}
        {error && (
          <div className="mb-4 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-400 text-sm">
            {error}
          </div>
        )}

        {/* Loading */}
        {loading && stocks.length === 0 && (
          <div className="text-center py-20">
            <div className="inline-block w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
            <p className="mt-4 text-gray-500">正在从各交易所获取数据...</p>
          </div>
        )}

        {/* Table */}
        {(!loading || stocks.length > 0) && (
          <StockTable
            stocks={sortedStocks}
            sortField={sortField}
            sortDirection={sortDirection}
            onSort={handleSort}
          />
        )}
      </div>
    </div>
  );
}
