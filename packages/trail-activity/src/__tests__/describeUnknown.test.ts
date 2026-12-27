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
