import { describeUnknown } from '../describeUnknown';

describe('describeUnknown', () => {
  it('プリミティブは String と同じ表記にする', () => {
    expect(describeUnknown('text')).toBe('text');
    expect(describeUnknown(12)).toBe('12');
    expect(describeUnknown(null)).toBe('null');
    expect(describeUnknown(undefined)).toBe('undefined');
    expect(describeUnknown(false)).toBe('false');
  });

  it('Error は名前とメッセージにする', () => {
    expect(describeUnknown(new TypeError('boom'))).toBe('TypeError: boom');
  });

  it('Error でないオブジェクトは [object Object] にせず中身を出す', () => {
    expect(describeUnknown({ code: '42P01', message: 'relation does not exist' })).toBe(
      '{"code":"42P01","message":"relation does not exist"}',
    );
    expect(describeUnknown([1, 2])).toBe('[1,2]');
  });

  it('JSON にできないオブジェクトでも例外にしない', () => {
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(describeUnknown(circular)).toBe('[object Object]');
  });
});

describe('describeUnknown の機密項目', () => {
  it('入れ子の認証情報を伏せ、ほかの項目は残す', () => {
    const text = describeUnknown({
      status: 401,
      tokens: 12,
      config: { headers: { Authorization: 'Bearer abc', 'x-api-key': 'k1' }, service_role_key: 'k2' },
      items: [{ password: 'p', accessToken: 'a', secretAccessKey: 's', GITHUB_TOKEN: 'g', inputTokens: 5 }],
    });
    expect(JSON.parse(text)).toEqual({
      status: 401,
      tokens: 12,
      config: { headers: { Authorization: '[REDACTED]', 'x-api-key': '[REDACTED]' }, service_role_key: '[REDACTED]' },
      items: [
        {
          password: '[REDACTED]',
          accessToken: '[REDACTED]',
          secretAccessKey: '[REDACTED]',
          GITHUB_TOKEN: '[REDACTED]',
          inputTokens: 5,
        },
      ],
    });
  });
});
