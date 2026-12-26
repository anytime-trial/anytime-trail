import { isSafeIdentifier, assertSafeIdentifier, quoteIdentifier } from '../identifier';

describe('isSafeIdentifier', () => {
  it.each(['users', 'TableA', '_private', 'tbl_1', 'a1b2c3'])(
    'returns true for valid: %s',
    (s) => expect(isSafeIdentifier(s)).toBe(true),
  );

  it.each(['', '1users', 'tbl-name', 'tbl name', 'tbl"name', 'sqlite_master', null, undefined])(
    'returns false for invalid: %s',
    (s) => expect(isSafeIdentifier(s as string)).toBe(false),
  );
});

describe('assertSafeIdentifier', () => {
  it('returns the identifier when valid', () => {
    expect(assertSafeIdentifier('users')).toBe('users');
  });

  it('throws for invalid identifier', () => {
    expect(() => assertSafeIdentifier('1bad')).toThrow(/unsafe identifier/i);
  });

  it('rejects sqlite_ prefix', () => {
    expect(() => assertSafeIdentifier('sqlite_master')).toThrow();
  });
});

describe('quoteIdentifier', () => {
  it('二重引用符で囲む', () => {
    expect(quoteIdentifier('users')).toBe('"users"');
    expect(quoteIdentifier('order-items')).toBe('"order-items"');
    expect(quoteIdentifier('注文')).toBe('"注文"');
  });

  it('内部の二重引用符を二重化する', () => {
    expect(quoteIdentifier('a"; DROP TABLE t; --')).toBe('"a""; DROP TABLE t; --"');
  });

  it.each(['', 'a\u0000b', null, undefined, 1])('識別子にできない値 %p を拒否する', (v) => {
    expect(() => quoteIdentifier(v)).toThrow(/invalid identifier/);
  });
});
