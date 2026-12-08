import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KeyCaptureInput } from '@nevarro/ui';

describe('KeyCaptureInput', () => {
  it('renders the current chord in a kbd-style pill', () => {
    render(<KeyCaptureInput value="j" onSave={() => {}} />);
    expect(screen.getByTestId('key-capture')).toHaveTextContent('j');
  });

  it('captures a plain letter chord and calls onSave with it', () => {
    const onSave = vi.fn();
    render(<KeyCaptureInput value="j" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('key-capture'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }));
    });
    expect(onSave).toHaveBeenCalledWith('g');
  });

  it('captures shift+letter as a Shift+lowercase chord', () => {
    const onSave = vi.fn();
    render(<KeyCaptureInput value="j" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('key-capture'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'A', shiftKey: true }));
    });
    expect(onSave).toHaveBeenCalledWith('Shift+a');
  });

  it('does not save when Escape cancels capture', () => {
    const onSave = vi.fn();
    render(<KeyCaptureInput value="j" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('key-capture'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('ignores bare modifier presses (Shift, Control)', () => {
    const onSave = vi.fn();
    render(<KeyCaptureInput value="j" onSave={onSave} />);
    fireEvent.click(screen.getByTestId('key-capture'));
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' }));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId('key-capture')).toHaveAttribute('data-capturing', '');
  });

  it('shows a Reset button when onReset is supplied', () => {
    const onReset = vi.fn();
    render(<KeyCaptureInput value="g" onSave={() => {}} onReset={onReset} />);
    fireEvent.click(screen.getByTestId('key-capture-reset'));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
