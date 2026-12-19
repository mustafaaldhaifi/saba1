/** Fixed window for requested quantities: the Riyadh calendar day before and the order day. */
export function orderSubmissionWindow(date: Date, now = new Date()): 'early' | 'open' | 'expired' {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const dayNumber = (value: Date): number => {
    const parts = formatter.formatToParts(value);
    const part = (type: string) => Number(parts.find(item => item.type === type)?.value);
    return Date.UTC(part('year'), part('month') - 1, part('day')) / 86400000;
  };
  const difference = dayNumber(now) - dayNumber(date);
  return difference < -1 ? 'early' : difference > 0 ? 'expired' : 'open';
}
