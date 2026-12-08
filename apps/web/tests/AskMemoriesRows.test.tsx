import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ApiClient, AskMemoryDto } from '@nevarro/api-client';
import { ApiProvider, createQueryClient } from '@nevarro/hooks';
import { AskMemoriesRows } from '../src/components/settings/AskMemoriesRows';

function memory(over: Partial<AskMemoryDto> = {}): AskMemoryDto {
  return {
    id: 'm1',
    kind: 'CONTEXT',
    value: 'Trades investment-grade credit.',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...over,
  };
}

function makeClient(memories: AskMemoryDto[]) {
  return {
    listAskMemories: vi.fn(async () => memories),
    deleteAskMemory: vi.fn(async () => undefined),
    clearAskMemories: vi.fn(async () => undefined),
  } as unknown as ApiClient;
}

function renderRows(client: ApiClient) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApiProvider client={client}>
        <AskMemoriesRows />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('AskMemoriesRows', () => {
  it('lists what Ask learned, with a reader-facing kind label', async () => {
    renderRows(makeClient([memory(), memory({ id: 'm2', kind: 'PREFERENCE', value: 'Short.' })]));

    await waitFor(() =>
      expect(screen.getByText('Trades investment-grade credit.')).toBeInTheDocument(),
    );
    // The stored enum is never shown raw.
    expect(screen.getByText(/About them/)).toBeInTheDocument();
    expect(screen.getByText(/Preference/)).toBeInTheDocument();
    expect(screen.queryByText(/CONTEXT/)).not.toBeInTheDocument();
  });

  it('says so plainly when nothing has been learned', async () => {
    renderRows(makeClient([]));
    await waitFor(() =>
      expect(screen.getByText(/hasn’t learned anything about you yet/)).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: 'Forget everything' })).not.toBeInTheDocument();
  });

  it('forgets one fact', async () => {
    const client = makeClient([memory()]);
    renderRows(client);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget' })).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: 'Forget' }));
    expect(client.deleteAskMemory).toHaveBeenCalledWith('m1');
  });

  it('forgets everything', async () => {
    const client = makeClient([memory()]);
    renderRows(client);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Forget everything' })).toBeInTheDocument(),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Forget everything' }));
    expect(client.clearAskMemories).toHaveBeenCalledTimes(1);
  });

  /**
   * A reader can forget a fact and let Ask relearn it, but cannot hand-author
   * one — otherwise the list stops being an honest record of what the model
   * was actually told.
   */
  it('offers no way to add or edit a memory', async () => {
    renderRows(makeClient([memory()]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Forget' })).toBeInTheDocument());
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    for (const name of [/add/i, /edit/i, /save/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });
});
