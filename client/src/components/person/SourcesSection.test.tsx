import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SourcesSection } from './SourcesSection';

afterEach(() => cleanup());

const listTexts = (name: string) =>
  within(screen.getByRole('list', { name })).getAllByRole('listitem').map(item => item.textContent);

describe('SourcesSection', () => {
  it('groups sources by the fact they support, with title and page', () => {
    render(<SourcesSection sources={[
      { title: 'Family Bible', author: 'Ben Example', publisher: 'Oldtown Press', repository: 'County Archive', page: 'Entry 4' },
      { fact: 'burial', page: 'Plot 7' },
      { fact: 'birth', title: 'Parish Register', page: '12' },
      { fact: 'birth', title: 'Census' },
    ]} />);

    expect(screen.getAllByRole('heading').map(heading => heading.textContent)).toEqual(['Sources', 'Birth', 'Burial', 'Person']);
    expect(listTexts('Birth sources')).toEqual(['Parish RegisterPage: 12', 'Census']);
    expect(listTexts('Burial sources')).toEqual(['Untitled sourcePage: Plot 7']);
    expect(listTexts('Person sources')).toEqual(['Family BiblePage: Entry 4Ben Example • Oldtown Press • County Archive']);
  });

  it.each([[undefined], [[]]])('shows nothing without sources', (sources) => {
    expect(render(<SourcesSection sources={sources} />).container.innerHTML).toBe('');
  });
});
