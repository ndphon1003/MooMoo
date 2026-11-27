import { describe, expect, it } from 'vitest';
import { aiOutputSchema, itemSchema, parseText, patchSchema, validateItem } from './schema';

describe('menu text and validation', () => {
  it('parses ten Vietnamese VND lines and reports the exact invalid line', () => {
    const raw = Array.from({ length: 10 }, (_, i) => 'Món ' + i + ' - ' + (i + 20) + 'k').join('\n');
    const result = parseText(raw + '\nKhông rõ\n');
    expect(result.items).toHaveLength(10);
    expect(result.items[0]).toMatchObject({ name: 'Món 0', basePrice: 20000 });
    expect(result.items[9].basePrice).toBe(29000);
    expect(result.errors).toMatchObject([{ line: 11, text: 'Không rõ' }]);
  });

  it('accepts grouped prices, rejects fractions and negative prices', () => {
    const result = parseText('Cà phê – 35.000đ\nTrà: 40,000 VND\nMón - 3.5k\nMón - -100');
    expect(result.items.map((i) => i.basePrice)).toEqual([35000, 40000]);
    expect(result.errors.map((e) => e.line)).toEqual([3, 4]);
  });

  it('normalizes Vietnamese Unicode and whitespace without removing accents or changing names', () => {
    const result = parseText('  Cà phê   sữa - 25k'.normalize('NFD'));
    expect(result.items[0]).toMatchObject({ name: 'Cà phê sữa', basePrice: 25000 });
    expect(
      itemSchema.parse({
        name: '  Blende Coffee BalLey  ',
        description: '  Cà phê   rượu sữa  '.normalize('NFD'),
        basePrice: 30000,
        options: [{ optionType: 'TOPPING', name: '  Trân   châu  '.normalize('NFD'), additionalPrice: 5000 }],
      }),
    ).toMatchObject({
      name: 'Blende Coffee BalLey',
      description: 'Cà phê rượu sữa',
      options: [{ name: 'Trân châu' }],
    });
    expect(patchSchema.parse({ name: 'Trà   đào'.normalize('NFD') })).toEqual({ name: 'Trà đào' });
  });

  it('does not inject defaults into partial updates', () => {
    expect(patchSchema.parse({ basePrice: 10 })).toEqual({ basePrice: 10 });
    expect(patchSchema.safeParse({ price: 10 }).success).toBe(false);
  });

  it('rejects invalid prices and negative total option prices', () => {
    expect(itemSchema.safeParse({ name: 'A', basePrice: 1.5 }).success).toBe(false);
    expect(() =>
      validateItem(
        itemSchema.parse({
          name: 'A',
          basePrice: 1000,
          options: [{ optionType: 'SIZE', name: 'S', additionalPrice: -2000 }],
        }),
      ),
    ).toThrow();
    expect(
      aiOutputSchema.safeParse({ merchantName: null, items: [{ name: 'A', basePrice: '10' }] }).success,
    ).toBe(false);
  });
});
