import { styleText } from 'node:util';

export const blue = (text: string): string => styleText('blue', text);
export const yellow = (text: string): string => styleText('yellow', text);
export const bold = (text: string): string => styleText('bold', text);
export const inverse = (text: string): string => styleText('inverse', text);

export function hexColor(hex: string, text: string): string {
  const enabled = process.stdout.isTTY && !process.env.NO_COLOR;
  if (!enabled) return text;
  const value = hex.replace(/^#/, '');
  const [red, green, blue] = [0, 2, 4].map(index => Number.parseInt(value.slice(index, index + 2), 16));
  return `\u001b[38;2;${red};${green};${blue}m${text}\u001b[39m`;
}
