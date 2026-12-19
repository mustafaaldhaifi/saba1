import { orderSubmissionWindow } from './order-deadline';

describe('orderSubmissionWindow', () => {
  const order = new Date('2026-12-20T21:00:00Z'); // December 21 in Riyadh.
  it('allows only the previous day and the order day in Riyadh', () => {
    expect(orderSubmissionWindow(order, new Date('2026-12-19T20:59:59Z'))).toBe('early');
    expect(orderSubmissionWindow(order, new Date('2026-12-19T21:00:00Z'))).toBe('open');
    expect(orderSubmissionWindow(order, new Date('2026-12-21T20:59:59Z'))).toBe('open');
    expect(orderSubmissionWindow(order, new Date('2026-12-21T21:00:00Z'))).toBe('expired');
  });
});
