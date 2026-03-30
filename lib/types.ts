export interface DayDollarVolume {
  date: string;
  amount: number;
}

export interface StockResult {
  symbol: string;
  companyName: string;
  exchange: string;
  country: string;
  countryLabel: string;
  marketCap: number;
  price: number;
  volume: number;
  dollarVolume: number;
  dollarVolumes?: DayDollarVolume[]; // [today, T-1, T-2, T-3, T-4]
  change: number;
  changePercent: number;
  sector: string;
  industry: string;
  prevDate?: string;
  buyVolume?: number;
  sellVolume?: number;
  buyRatio?: number;
  ipoDate?: string;
  highVolume?: boolean;
  dv0?: number;
  dv1?: number;
  dv2?: number;
  dv3?: number;
  dv4?: number;
}

export type SortField = keyof StockResult;
export type SortDirection = "asc" | "desc";
