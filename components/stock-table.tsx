"use client";

import { StockResult, SortField, SortDirection } from "@/lib/types";

interface StockTableProps {
  stocks: StockResult[];
  sortField: SortField;
  sortDirection: SortDirection;
  onSort: (field: SortField) => void;
}

function formatNumber(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (n > 0) return `$${n.toFixed(0)}`;
  return "—";
}

function formatVolume(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function formatPrice(n: number): string {
  return `$${n.toFixed(2)}`;
}

function formatPercent(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

function formatBuyRatio(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function formatShortDate(date: string): string {
  if (date === "today") return "当天";
  // "2026-03-25" -> "03/25"
  const parts = date.split("-");
  if (parts.length === 3) return `${parts[1]}/${parts[2]}`;
  return date;
}

type ColumnDef = {
  key: SortField;
  label: string;
  labelCn: string;
  align: string;
  requiresBuySell?: boolean;
  requiresIpo?: boolean;
  requiresDollarVolumes?: boolean;
};

const BASE_COLUMNS: ColumnDef[] = [
  { key: "symbol", label: "Ticker", labelCn: "代码", align: "left" },
  { key: "companyName", label: "Company", labelCn: "公司名称", align: "left" },
  { key: "exchange", label: "Exchange", labelCn: "交易所", align: "center" },
  { key: "countryLabel", label: "Country", labelCn: "所在地", align: "center" },
  { key: "ipoDate", label: "IPO Date", labelCn: "上市日期", align: "center", requiresIpo: true },
  { key: "marketCap", label: "Market Cap", labelCn: "市值", align: "right" },
  { key: "price", label: "Price", labelCn: "价格", align: "right" },
  { key: "changePercent", label: "Change%", labelCn: "涨跌幅", align: "right" },
  // dollarVolumes columns are rendered dynamically, not from this array
  { key: "dollarVolume", label: "$ Volume", labelCn: "成交额", align: "right", requiresDollarVolumes: true },
  { key: "buyVolume", label: "Buy Vol", labelCn: "主买量", align: "right", requiresBuySell: true },
  { key: "sellVolume", label: "Sell Vol", labelCn: "主卖量", align: "right", requiresBuySell: true },
  { key: "buyRatio", label: "Buy%", labelCn: "主买占比", align: "right", requiresBuySell: true },
  { key: "sector", label: "Sector", labelCn: "行业", align: "left" },
];

export default function StockTable({
  stocks,
  sortField,
  sortDirection,
  onSort,
}: StockTableProps) {
  const hasBuySell = stocks.length > 0 && stocks[0].buyRatio != null;
  const hasIpo = stocks.length > 0 && stocks[0].ipoDate != null;
  const hasDollarVolumes = stocks.length > 0 && stocks[0].dollarVolumes && stocks[0].dollarVolumes.length > 0;

  // Get day labels from the first stock that has data
  const dayLabels: string[] = [];
  if (hasDollarVolumes) {
    const sample = stocks.find((s) => s.dollarVolumes && s.dollarVolumes.length > 0);
    if (sample?.dollarVolumes) {
      for (const dv of sample.dollarVolumes) {
        dayLabels.push(dv.date);
      }
    }
  }

  const COLUMNS = BASE_COLUMNS.filter(
    (c) =>
      (!c.requiresBuySell || hasBuySell) &&
      (!c.requiresIpo || hasIpo) &&
      // Hide single dollarVolume column when we have multi-day columns
      !(c.requiresDollarVolumes && hasDollarVolumes)
  );

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="bg-gray-50 dark:bg-gray-800">
            <th className="px-3 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
              #
            </th>
            {COLUMNS.map((col) => {
              // Insert dollar volume day columns after changePercent
              if (col.key === "buyVolume" || col.key === "sector") {
                // Check if we need to insert day columns before this column
              }
              return (
                <th
                  key={col.key}
                  className={`px-3 py-3 text-${col.align} text-xs font-medium text-gray-500 dark:text-gray-400 cursor-pointer hover:text-gray-900 dark:hover:text-gray-100 select-none whitespace-nowrap`}
                  onClick={() => onSort(col.key)}
                >
                  <span className="inline-flex items-center gap-1">
                    <span>{col.labelCn}</span>
                    <span className="text-[10px] text-gray-400">{col.label}</span>
                    {sortField === col.key && (
                      <span className="text-blue-500">
                        {sortDirection === "asc" ? " ▲" : " ▼"}
                      </span>
                    )}
                  </span>
                </th>
              );
            })}
            {/* Multi-day dollar volume headers */}
            {hasDollarVolumes &&
              dayLabels.map((date, idx) => {
                const dvField = `dv${idx}` as SortField;
                return (
                  <th
                    key={`dv-${idx}`}
                    className={`px-3 py-3 text-right text-xs font-medium whitespace-nowrap cursor-pointer select-none ${
                      idx === 0
                        ? "text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-200"
                        : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100"
                    }`}
                    onClick={() => onSort(dvField)}
                  >
                    <span className="inline-flex flex-col items-end">
                      <span className="inline-flex items-center gap-1">
                        <span>{idx === 0 ? "当天" : `T-${idx}`}</span>
                        {sortField === dvField && (
                          <span className="text-blue-500">
                            {sortDirection === "asc" ? "▲" : "▼"}
                          </span>
                        )}
                      </span>
                      <span className="text-[10px] text-gray-400">
                        {formatShortDate(date)}
                      </span>
                    </span>
                  </th>
                );
              })}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
          {stocks.map((stock, i) => (
            <tr
              key={stock.symbol}
              className={`transition-colors ${
                stock.highVolume
                  ? "bg-yellow-50 dark:bg-yellow-900/20 hover:bg-yellow-100 dark:hover:bg-yellow-900/30 border-l-4 border-l-yellow-400"
                  : "hover:bg-gray-50 dark:hover:bg-gray-800/50"
              }`}
            >
              <td className="px-3 py-2 text-gray-400 text-xs">
                {i + 1}
                {stock.highVolume && (
                  <span className="ml-1 text-yellow-500" title="前日成交额 > $3M">★</span>
                )}
              </td>
              <td className="px-3 py-2 font-mono font-semibold text-blue-600 dark:text-blue-400">
                {stock.symbol}
              </td>
              <td className="px-3 py-2 max-w-[200px] truncate" title={stock.companyName}>
                {stock.companyName}
              </td>
              <td className="px-3 py-2 text-center">
                <span className="inline-block px-2 py-0.5 rounded text-xs bg-gray-100 dark:bg-gray-700">
                  {stock.exchange}
                </span>
              </td>
              <td className="px-3 py-2 text-center">{stock.countryLabel}</td>
              {hasIpo && (
                <td className="px-3 py-2 text-center font-mono text-xs text-gray-500">
                  {stock.ipoDate || "—"}
                </td>
              )}
              <td className="px-3 py-2 text-right font-mono">
                {formatNumber(stock.marketCap)}
              </td>
              <td className="px-3 py-2 text-right font-mono">
                {formatPrice(stock.price)}
              </td>
              <td
                className={`px-3 py-2 text-right font-mono font-medium ${
                  stock.changePercent >= 0
                    ? "text-green-600 dark:text-green-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {formatPercent(stock.changePercent)}
              </td>
              {/* Single dollar volume column (when no multi-day data) */}
              {!hasDollarVolumes && (
                <td className="px-3 py-2 text-right font-mono font-medium">
                  {formatNumber(stock.dollarVolume)}
                </td>
              )}
              {/* Multi-day dollar volume cells */}
              {hasDollarVolumes &&
                (stock.dollarVolumes || []).map((dv, idx) => (
                  <td
                    key={`dv-${idx}`}
                    className={`px-3 py-2 text-right font-mono text-xs ${
                      dv.amount >= 3_000_000
                        ? "font-semibold text-orange-600 dark:text-orange-400"
                        : dv.amount > 0
                        ? "text-gray-700 dark:text-gray-300"
                        : "text-gray-300 dark:text-gray-600"
                    }`}
                  >
                    {formatNumber(dv.amount)}
                  </td>
                ))}
              {/* Pad empty cells if this stock has fewer days than dayLabels */}
              {hasDollarVolumes &&
                Array.from({ length: Math.max(0, dayLabels.length - (stock.dollarVolumes?.length || 0)) }).map(
                  (_, idx) => (
                    <td key={`pad-${idx}`} className="px-3 py-2 text-right font-mono text-xs text-gray-300">
                      —
                    </td>
                  )
                )}
              {hasBuySell && (
                <>
                  <td className="px-3 py-2 text-right font-mono text-green-600 dark:text-green-400">
                    {formatVolume(stock.buyVolume ?? 0)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-red-600 dark:text-red-400">
                    {formatVolume(stock.sellVolume ?? 0)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <div className="w-16 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            (stock.buyRatio ?? 0.5) >= 0.5
                              ? "bg-green-500"
                              : "bg-red-500"
                          }`}
                          style={{ width: `${((stock.buyRatio ?? 0.5) * 100)}%` }}
                        />
                      </div>
                      <span
                        className={`font-mono text-xs font-medium ${
                          (stock.buyRatio ?? 0.5) >= 0.5
                            ? "text-green-600 dark:text-green-400"
                            : "text-red-600 dark:text-red-400"
                        }`}
                      >
                        {formatBuyRatio(stock.buyRatio ?? 0.5)}
                      </span>
                    </div>
                  </td>
                </>
              )}
              <td className="px-3 py-2 text-xs text-gray-500">{stock.sector}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {stocks.length === 0 && (
        <div className="text-center py-12 text-gray-500">
          没有找到符合条件的股票
        </div>
      )}
    </div>
  );
}
