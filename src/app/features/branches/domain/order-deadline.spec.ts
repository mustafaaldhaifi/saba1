import { orderDateExpired } from './order-deadline';

describe('orderDateExpired', () => {
  it('keeps the order open through its last grace day in Riyadh', () => {
    const order = new Date('2026-12-15T21:00:00Z'); // December 16 in Riyadh.
    expect(orderDateExpired(order, 2, new Date('2026-12-18T20:59:59Z'))).toBeFalse();
    expect(orderDateExpired(order, 2, new Date('2026-12-18T21:00:00Z'))).toBeTrue();
  });

  it('leaves types without a configured deadline available', () => {
    expect(orderDateExpired(new Date('2026-01-01T00:00:00Z'), null)).toBeFalse();
  });
});
