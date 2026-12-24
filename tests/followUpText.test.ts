import { expect, it } from 'vitest';
import { followUpMarkdown } from '../src/lib/followUpText';

it('renders fenced model answers with paragraphs, lists and formula delimiters', () => {
  expect(followUpMarkdown([
    '~~~markdown', '**结论**', '', '1. \\(x^2\\)', '2. \\[\\ce{H2O}\\]', '~~~',
  ].join('\n'))).toBe('**结论**\n\n1. $x^2$\n2. \n\n$$\n\\ce{H2O}\n$$\n\n');
});

it('preserves literal formula delimiters in code examples', () => {
  expect(followUpMarkdown('例子 \x60\\(x\\)\x60 和 \\(y\\)')).toBe('例子 \x60\\(x\\)\x60 和 $y$');
});
