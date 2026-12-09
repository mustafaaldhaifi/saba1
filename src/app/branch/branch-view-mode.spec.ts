import { BranchComponent } from './branch.component';

describe('Branch stock columns by view mode', () => {
  let page: BranchComponent;

  beforeEach(() => {
    page = Object.create(BranchComponent.prototype) as BranchComponent;
    page.branch = { data: { hideDailyStockColumns: true } };
  });

  it('shows both stock columns to the administrator even when the branch hides them', () => {
    page.isAdmin = true;
    expect(page.hideDailyStockColumnsInTable).toBeFalse();
  });

  it('hides both stock columns in branch mode when the branch setting requests it', () => {
    page.isAdmin = false;
    expect(page.hideDailyStockColumnsInTable).toBeTrue();
  });

  it('preserves separate legacy column choices in branch mode', () => {
    page.isAdmin = false;
    page.branch = { data: { hideOpeningStockColumn: true, hideClosingStockColumn: false } };
    expect(page.hideDailyStockColumnsInTable).toBeFalse();
  });

  it('hides only the columns selected for a branch', () => {
    page.isAdmin = false;
    page.branch = { data: { dailyInventoryHiddenColumns: ['add', 'closeStock'] } };
    expect(page.isDailyColumnHidden('add')).toBeTrue();
    expect(page.isDailyColumnHidden('closeStock')).toBeTrue();
    expect(page.isDailyColumnHidden('recieved')).toBeFalse();
  });

  it('shows every column to the administrator', () => {
    page.isAdmin = true;
    page.branch = { data: { dailyInventoryHiddenColumns: ['add', 'closeStock'] } };
    expect(page.isDailyColumnHidden('add')).toBeFalse();
  });

  it('allows the administrator to edit manual fields even when matching lock rules exist', () => {
    page.isAdmin = true;
    page.isReadDailyMode = true;
    spyOn(page, 'isItemLocked').and.returnValue(true);
    spyOn(page, 'isColumnLocked').and.returnValue(true);
    expect(page.isDailyManualFieldDisabled('child', 'staffMeal', '2026-12-09')).toBeFalse();
    expect(page.isDailyManualFieldDisabled('child', 'transfer', '2026-12-09')).toBeFalse();
  });

  it('keeps the branch view locked by the matching product and column rules', () => {
    page.isAdmin = false;
    page.isReadDailyMode = false;
    spyOn(page, 'isItemLocked').and.callFake((id) => id === 'child');
    spyOn(page, 'isColumnLocked').and.callFake((id, column) => id === 'parent' && column === 'transfer');
    expect(page.isDailyManualFieldDisabled('child', 'staffMeal', '2026-12-09')).toBeTrue();
    expect(page.isDailyManualFieldDisabled('other', 'staffMeal', '2026-12-09')).toBeFalse();
    expect(page.isDailyManualFieldDisabled('parent', 'transfer', '2026-12-09')).toBeTrue();
    expect(page.isDailyManualFieldDisabled('child', 'transfer', '2026-12-09')).toBeFalse();
  });
});
