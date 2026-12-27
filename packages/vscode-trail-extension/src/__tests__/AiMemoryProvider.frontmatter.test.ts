import { parseFrontmatter } from '../providers/AiMemoryProvider';

describe('parseFrontmatter', () => {
  it('name と type を読む', () => {
    expect(parseFrontmatter('---\nname: a-b\ntype: user\n---\n本文')).toEqual({ name: 'a-b', type: 'user' });
  });

  it('値が空の項目を、次の行の内容で埋めない', () => {
    expect(parseFrontmatter('---\nname:\ntype: user\n---\n')).toEqual({ name: '', type: 'user' });
  });
});
