import assert from 'node:assert/strict';
import { roundMoney as queriesRoundMoney } from '../../src/db/queries.ts';
import { computeInvoiceValuesWithExecutor, type DbTransaction } from '../../src/server/workshopFinance.ts';
import {
  addMoney,
  fromPiasters,
  percentOfMoney,
  roundMoney,
  subtractMoney,
  sumMoney,
  toPiasters,
} from '../../src/utils/money.ts';

function createMockVatExecutor(vatPercentage: number | null): Pick<DbTransaction, 'select'> {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (vatPercentage === null ? [] : [{ vatPercentage }]),
        }),
      }),
    }),
  } as unknown as Pick<DbTransaction, 'select'>;
}

const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [
  {
    name: 'Half-piaster rounding boundaries match exact piaster values',
    fn: () => {
      assert.equal(toPiasters(0.005), 1);
      assert.equal(roundMoney(0.005), 0.01);
      assert.equal(toPiasters(0.004), 0);
      assert.equal(roundMoney(0.004), 0);
      assert.equal(toPiasters(1.005), 101);
      assert.equal(roundMoney(1.005), 1.01);
      assert.equal(toPiasters(10.005), 1001);
      assert.equal(roundMoney(10.005), 10.01);
      assert.equal(fromPiasters(toPiasters(19.99)), 19.99);
    },
  },
  {
    name: 'Floating-point drift eliminated in addMoney, subtractMoney, and sumMoney',
    fn: () => {
      assert.equal(addMoney(0.1, 0.2), 0.3);
      assert.equal(subtractMoney(0.3, 0.1), 0.2);
      assert.equal(subtractMoney(1.0, 0.9), 0.1);
      assert.equal(sumMoney([0.1, 0.2, 0.3]), 0.6);
      assert.equal(sumMoney([19.99, 0.01, 10.1, 0.2]), 30.3);
      assert.equal(sumMoney([]), 0);
    },
  },
  {
    name: '14% VAT percentOfMoney accurate on odd-piaster amounts',
    fn: () => {
      assert.equal(percentOfMoney(0.01, 14), 0);
      assert.equal(percentOfMoney(0.03, 14), 0);
      assert.equal(percentOfMoney(0.04, 14), 0.01);
      assert.equal(percentOfMoney(0.25, 14), 0.04); // 25 * 14 / 100 = 3.5 -> 4 piasters
      assert.equal(percentOfMoney(1.07, 14), 0.15); // 107 * 14 / 100 = 14.98 -> 15 piasters
      assert.equal(percentOfMoney(33.33, 14), 4.67); // 3333 * 14 / 100 = 466.62 -> 467 piasters
      assert.equal(percentOfMoney(35.75, 14), 5.01); // 3575 * 14 / 100 = 500.5 -> 501 piasters
      assert.equal(percentOfMoney(99.99, 14), 14); // 9999 * 14 / 100 = 1399.86 -> 1400 piasters
    },
  },
  {
    name: 'Zero, negative zero, and negative amounts handled consistently',
    fn: () => {
      assert.equal(Object.is(roundMoney(0), 0), true);
      assert.equal(Object.is(roundMoney(-0), 0), true);
      assert.equal(Object.is(toPiasters(-0), 0), true);
      assert.equal(Object.is(fromPiasters(-0), 0), true);
      assert.equal(Object.is(roundMoney(-0.005), 0), true);
      assert.equal(roundMoney(-1.005), -1);
      assert.equal(roundMoney(-10.25), -10.25);
      assert.equal(addMoney(-10.1, -0.2), -10.3);
      assert.equal(subtractMoney(0.1, 0.3), -0.2);
      assert.equal(percentOfMoney(-100, 14), -14);
    },
  },
  {
    name: 'Non-finite values handled explicitly matching legacy semantics',
    fn: () => {
      assert.equal(Number.isNaN(toPiasters(NaN)), true);
      assert.equal(Number.isNaN(fromPiasters(NaN)), true);
      assert.equal(Number.isNaN(roundMoney(NaN)), true);
      assert.equal(toPiasters(Infinity), Infinity);
      assert.equal(roundMoney(Infinity), Infinity);
      assert.equal(toPiasters(-Infinity), -Infinity);
      assert.equal(roundMoney(-Infinity), -Infinity);
      assert.equal(Number.isNaN(percentOfMoney(NaN, 14)), true);
      assert.equal(Number.isNaN(percentOfMoney(100, Infinity)), true);
    },
  },
  {
    name: 'queries.roundMoney re-exports the exact money.roundMoney function',
    fn: () => {
      assert.strictEqual(queriesRoundMoney, roundMoney);
      assert.equal(queriesRoundMoney(0.1 + 0.2), 0.3);
      assert.equal(queriesRoundMoney(1.005), 1.01);
    },
  },
  {
    name: 'computeInvoiceValuesWithExecutor clamps discount > subtotal, negatives, and computes 14% VAT in piasters',
    fn: async () => {
      const exec14 = createMockVatExecutor(14);
      const overDiscount = await computeInvoiceValuesWithExecutor(exec14, 1, 100, 150);
      assert.deepEqual(overDiscount, {
        subtotal: 100,
        discount: 100,
        taxAmount: 0,
        totalAmount: 0,
      });

      const zeroOrder = await computeInvoiceValuesWithExecutor(exec14, 1, 0, 0);
      assert.deepEqual(zeroOrder, {
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        totalAmount: 0,
      });

      const negOrder = await computeInvoiceValuesWithExecutor(exec14, 1, -50, -10);
      assert.deepEqual(negOrder, {
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        totalAmount: 0,
      });

      const oddPiasterInvoice = await computeInvoiceValuesWithExecutor(exec14, 1, 35.75, 0);
      assert.deepEqual(oddPiasterInvoice, {
        subtotal: 35.75,
        discount: 0,
        taxAmount: 5.01,
        totalAmount: 40.76,
      });

      const defaultVatInvoice = await computeInvoiceValuesWithExecutor(createMockVatExecutor(null), 1, 100.01, 0);
      assert.deepEqual(defaultVatInvoice, {
        subtotal: 100.01,
        discount: 0,
        taxAmount: 14,
        totalAmount: 114.01,
      });
    },
  },
  {
    name: 'computeInvoiceValuesWithExecutor clamps VAT percentage between 0% and 100%',
    fn: async () => {
      const negVat = await computeInvoiceValuesWithExecutor(createMockVatExecutor(-10), 1, 200, 50);
      assert.deepEqual(negVat, {
        subtotal: 200,
        discount: 50,
        taxAmount: 0,
        totalAmount: 150,
      });

      const highVat = await computeInvoiceValuesWithExecutor(createMockVatExecutor(250), 1, 200, 50);
      assert.deepEqual(highVat, {
        subtotal: 200,
        discount: 50,
        taxAmount: 150,
        totalAmount: 300,
      });
    },
  },
];

let passed = 0;
for (const t of tests) {
  await t.fn();
  passed += 1;
  console.log(`PASS: ${t.name}`);
}
console.log(`Money unit test summary: ${passed} passed, 0 failed (total ${tests.length}).`);
