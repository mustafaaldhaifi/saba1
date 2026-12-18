/** Compare whole calendar dates in Riyadh, independently of the browser timezone. */
export function orderDateExpired(date: Date, graceDays: number | null, now = new Date()): boolean {
  if (graceDays === null || !Number.isInteger(graceDays) || graceDays < 0) return false;
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const dayKey = (value: Date): string => {
    const parts = formatter.formatToParts(value);
    const part = (type: string) => parts.find(item => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
  const orderDay = Date.parse(`${dayKey(date)}T00:00:00Z`);
  const today = Date.parse(`${dayKey(now)}T00:00:00Z`);
  return Number.isFinite(orderDay) && Number.isFinite(today) && today > orderDay + graceDays * 86400000;
}
