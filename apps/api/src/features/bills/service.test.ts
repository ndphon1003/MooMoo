import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmBill, extractBill, reconcileBill } from './service';

const mocks = vi.hoisted(() => ({
  plan: { findUnique: vi.fn() },
  order: { findFirst: vi.fn() },
  groupMember: { findMany: vi.fn() },
  bill: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  billItem: { create: vi.fn(), deleteMany: vi.fn() },
  billItemMatch: { findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn() },
  billDiscrepancy: { createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  billAiAttempt: { count: vi.fn(), create: vi.fn() },
  billSplit: { createMany: vi.fn(), deleteMany: vi.fn() },
  billSplitDetail: { createMany: vi.fn(), deleteMany: vi.fn() },
  billAdjustment: { create: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  billAdjustmentItem: { createMany: vi.fn(), deleteMany: vi.fn() },
  requireGroupMember: vi.fn(),
  readImage: vi.fn(),
  readReceipt: vi.fn(),
  suggestReceiptMatches: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: { ...mocks, $transaction: (fn: (tx: unknown) => unknown) => fn(mocks) },
}));
vi.mock('@/features/users', () => ({ requireGroupMember: mocks.requireGroupMember }));
vi.mock('@/features/orders', () => ({ assertCredentialFree: vi.fn() }));
vi.mock('@/lib/storage', () => ({ storage: () => ({ read: mocks.readImage }) }));
vi.mock('./ai', () => ({
  readReceipt: mocks.readReceipt,
  suggestReceiptMatches: mocks.suggestReceiptMatches,
}));

const planId = '00000000-0000-4000-8000-000000000001';
const billId = '00000000-0000-4000-8000-000000000002';
const orderId = '00000000-0000-4000-8000-000000000003';
const buyerId = '00000000-0000-4000-8000-000000000004';
const memberId = '00000000-0000-4000-8000-000000000005';
const orderItemId = '00000000-0000-4000-8000-000000000006';
const billItemId = '00000000-0000-4000-8000-000000000007';
const revision = new Date('2026-11-29T10:00:00.000Z');
const receipt = {
  merchantName: 'Quán mẫu',
  billNumber: '001',
  subtotal: 45000,
  totalDiscount: 5000,
  totalFee: 0,
  totalAmount: 40000,
  items: [{ itemName: 'Cà phê - Nhỏ', quantity: 1, unitPrice: 45000, totalAmount: 45000 }],
};
const savedItem = {
  ...receipt.items[0],
  id: billItemId,
  billId,
  unitPrice: 45000n,
  totalAmount: 45000n,
  matches: [],
};
const bill = {
  id: billId,
  planId,
  orderId,
  status: 'DRAFT',
  paidByMemberId: buyerId,
  sourceType: 'IMAGE',
  imageKey: 'receipt-image',
  processingStatus: 'READY',
  createdAt: revision,
  updatedAt: revision,
  merchantName: receipt.merchantName,
  billNumber: receipt.billNumber,
  subtotal: 45000n,
  totalDiscount: 5000n,
  totalFee: 0n,
  totalAmount: 40000n,
  items: [savedItem],
  discrepancies: [],
  splits: [],
  adjustments: [],
};

function setup() {
  mocks.plan.findUnique.mockResolvedValue({
    id: planId,
    groupId: 'group',
    buyerMemberId: buyerId,
    status: 'ACTIVE',
  });
  mocks.requireGroupMember.mockResolvedValue({ id: buyerId });
  mocks.order.findFirst.mockResolvedValue({
    id: orderId,
    items: [
      {
        id: orderItemId,
        memberId,
        menuItemId: null,
        itemName: 'Cà phê',
        selectedOptions: [{ optionType: 'SIZE', name: 'Nhỏ' }],
        quantity: 1,
        unitPrice: 45000n,
      },
    ],
  });
  mocks.groupMember.findMany.mockResolvedValue([{ id: buyerId }, { id: memberId }]);
  mocks.billItemMatch.findMany.mockResolvedValue([]);
  mocks.billDiscrepancy.findMany.mockResolvedValue([]);
  mocks.billAiAttempt.count.mockResolvedValue(0);
  mocks.bill.findFirst.mockResolvedValue(bill);
  mocks.bill.update.mockImplementation(({ data }) => {
    if (data.reconcileStartedAt instanceof Date) {
      mocks.bill.findFirst.mockResolvedValueOnce({ ...bill, ...data });
    }
    return Promise.resolve({ ...bill, ...data });
  });
  mocks.readReceipt.mockResolvedValue(receipt);
  mocks.suggestReceiptMatches.mockResolvedValue([{ billIndex: 0, orderItemIds: [orderItemId] }]);
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('bill extraction and reconciliation separation', () => {
  it('extracts only receipt data, without querying order lines or assigning members', async () => {
    setup();
    const pending = { ...bill, processingStatus: 'PENDING', items: [] };
    mocks.bill.findFirst.mockResolvedValueOnce(pending);
    mocks.bill.update.mockImplementationOnce(({ data }) => {
      mocks.bill.findFirst.mockResolvedValueOnce({ ...pending, ...data });
      return Promise.resolve({ ...pending, ...data });
    });
    const image = { mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff]) };
    mocks.readImage.mockResolvedValue(image);
    const result = await extractBill(buyerId, planId, billId);
    expect(mocks.readReceipt).toHaveBeenCalledWith(image);
    expect(mocks.suggestReceiptMatches).not.toHaveBeenCalled();
    expect(mocks.order.findFirst).toHaveBeenCalledTimes(2);
    for (const [query] of mocks.order.findFirst.mock.calls) {
      expect(query.select).toEqual({ id: true });
      expect(query.include).toBeUndefined();
    }
    expect(mocks.groupMember.findMany).not.toHaveBeenCalled();
    expect(mocks.billItemMatch.createMany).not.toHaveBeenCalled();
    expect(mocks.billDiscrepancy.createMany).not.toHaveBeenCalled();
    expect(mocks.billItem.create).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      processingStatus: 'READY',
      items: [{ id: billItemId, matches: [] }],
      discrepancies: [],
    });
  });

  it('reconciles using AI suggestions and preserves receipt item identities', async () => {
    setup();
    await reconcileBill(buyerId, planId, billId, { expectedRevision: revision.toISOString() });
    expect(mocks.readReceipt).not.toHaveBeenCalled();
    expect(mocks.readImage).not.toHaveBeenCalled();
    expect(mocks.suggestReceiptMatches).toHaveBeenCalledWith({ ...receipt, purchasedAt: null }, [
      expect.objectContaining({ id: orderItemId, remaining: 1 }),
    ]);
    expect(mocks.billItem.deleteMany).not.toHaveBeenCalled();
    expect(mocks.billItem.create).not.toHaveBeenCalled();
    expect(mocks.billItemMatch.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          billItemId,
          orderItemId,
          memberId,
          matchedQuantity: 1,
          allocatedAmount: 45000n,
        }),
      ],
    });
    expect(mocks.billDiscrepancy.createMany).not.toHaveBeenCalled();
    expect(mocks.billSplit.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          billId,
          memberId,
          itemAmount: 45000n,
          discountAmount: 5000n,
          feeAmount: 0n,
          finalAmount: 40000n,
        }),
      ],
    });
    expect(mocks.billSplitDetail.createMany).toHaveBeenCalledOnce();
    expect(mocks.bill.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { updatedAt: expect.any(Date), reconcileStartedAt: null } }),
    );
  });

  it('keeps an omitted AI match unassigned and reports missing coverage', async () => {
    setup();
    mocks.suggestReceiptMatches.mockResolvedValue([]);
    await reconcileBill(buyerId, planId, billId, { expectedRevision: revision.toISOString() });
    expect(mocks.billItemMatch.createMany).not.toHaveBeenCalled();
    expect(mocks.billSplit.createMany).not.toHaveBeenCalled();
    expect(mocks.billDiscrepancy.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ type: 'MEMBER', billItemId }),
        expect.objectContaining({ type: 'QUANTITY', orderItemId }),
      ]),
    });
  });

  it('blocks confirmation of a receipt that has not been reconciled or manually assigned', async () => {
    setup();
    await expect(
      confirmBill(buyerId, planId, billId, {
        expectedRevision: revision.toISOString(),
        reviewed: true,
        resolutions: [],
      }),
    ).rejects.toMatchObject({ code: 'bill_reconcile_required' });
    expect(mocks.bill.update).not.toHaveBeenCalled();
  });
});
