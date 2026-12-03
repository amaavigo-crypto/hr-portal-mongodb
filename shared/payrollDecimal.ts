import Decimal from 'decimal.js';

// Keep exact half ties rounding toward positive infinity, as in Math.round.
export const PayrollDecimal = Decimal.clone({ precision: 40 });
export const round = (value: Decimal.Value, places: number) =>
  new PayrollDecimal(value).toDecimalPlaces(places, Decimal.ROUND_HALF_CEIL).toNumber();
export const r2 = (value: Decimal.Value) => round(value, 2);
export const rInt = (value: Decimal.Value) => round(value, 0);
export const percentOf = (amount: Decimal.Value, percentage: number) =>
  new PayrollDecimal(amount).times(percentage).div(100);
export const sum = (amounts: readonly Decimal.Value[]) =>
  amounts.reduce<Decimal>((total, amount) => total.plus(amount), new PayrollDecimal(0));
