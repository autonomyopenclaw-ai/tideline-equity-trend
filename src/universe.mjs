// The tradable set: deep, liquid, unlevered US listings spread over the index, sectors, metals, bonds and the largest
// single names, so the ranking can rotate out of equities when equities are what is falling.
export const ETFS = [
  'SPY', 'QQQ', 'IWM', 'DIA', 'SMH', 'SOXX', 'XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLY', 'XLP', 'XLU', 'XLC', 'XLB',
  'XBI', 'KRE', 'ITA', 'IGV', 'GLD', 'SLV', 'GDX', 'COPX', 'URA', 'XOP', 'TLT', 'EEM', 'FXI', 'EWY', 'EWZ', 'EFA',
];
export const STOCKS = [
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'AVGO', 'AMD', 'MU', 'INTC', 'ORCL', 'NFLX', 'PLTR', 'CRM',
  'QCOM', 'AMAT', 'LRCX', 'KLAC', 'TSM', 'WDC', 'STX', 'JPM', 'GS', 'BAC', 'C', 'XOM', 'CVX', 'LLY', 'UNH', 'JNJ',
  'WMT', 'COST', 'CAT', 'GE', 'BA', 'GEV', 'VRT', 'ANET', 'CSCO', 'UBER', 'COIN', 'HOOD', 'APP', 'NEM', 'FCX',
];
export const UNIVERSE = [...ETFS, ...STOCKS];
