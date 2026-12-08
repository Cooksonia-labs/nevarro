import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InlineEdit } from '@nevarro/ui';

describe('InlineEdit', () => {
  it('renders read state as a quiet pill that becomes an input on click', () => {
    render(<InlineEdit value="hello" onSave={() => {}} />);
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    expect(screen.getByTestId('inline-edit-input')).toHaveValue('hello');
  });

  it('saves on Enter when the value changed', () => {
    const onSave = vi.fn();
    render(<InlineEdit value="alice" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    const input = screen.getByTestId('inline-edit-input');
    fireEvent.change(input, { target: { value: 'bob' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith('bob');
  });

  it('reverts on Escape without saving', () => {
    const onSave = vi.fn();
    render(<InlineEdit value="alice" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    const input = screen.getByTestId('inline-edit-input');
    fireEvent.change(input, { target: { value: 'bob' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('inline-edit-trigger')).toHaveTextContent('alice');
  });

  it('saves on blur when the value changed', () => {
    const onSave = vi.fn();
    render(<InlineEdit value="alice" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    const input = screen.getByTestId('inline-edit-input');
    fireEvent.change(input, { target: { value: 'bob' } });
    fireEvent.blur(input);
    expect(onSave).toHaveBeenCalledWith('bob');
  });

  it('does not call onSave when the user enters edit mode but does not change the value', () => {
    const onSave = vi.fn();
    render(<InlineEdit value="alice" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    fireEvent.blur(screen.getByTestId('inline-edit-input'));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('select variant lists the supplied options', () => {
    render(
      <InlineEdit
        kind="select"
        value="b"
        onSave={() => {}}
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Bravo' },
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId('inline-edit-trigger'));
    expect(screen.getByTestId('inline-edit-input')).toHaveValue('b');
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});
