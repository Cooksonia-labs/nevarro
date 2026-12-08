import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QuizPage } from '../src/pages/marketing/Quiz';

function renderQuiz() {
  return render(
    <MemoryRouter initialEntries={['/quiz']}>
      <QuizPage />
    </MemoryRouter>,
  );
}

/** Advance through the three multiple-choice steps. */
function answerAllSteps() {
  fireEvent.click(screen.getByRole('button', { name: '3–5' }));
  fireEvent.click(screen.getByRole('button', { name: '$10–$19' }));
  fireEvent.click(screen.getByRole('button', { name: 'About half (40–79%)' }));
}

describe('QuizPage', () => {
  it('opens on the first question', () => {
    renderQuiz();
    expect(
      screen.getByRole('heading', { level: 1, name: /how many paid newsletters/i }),
    ).toBeInTheDocument();
  });

  it('reveals the breakdown immediately after the third answer — no email gate', () => {
    renderQuiz();
    answerAllSteps();

    // 4 subs × $15 = $60/mo; cost/read = 60 / (4 × 0.6 × 4) = $6.25.
    expect(screen.getByText('/month')).toBeInTheDocument();
    expect(screen.getAllByText('$60').length).toBeGreaterThan(0);
    expect(screen.getByText('$6.25')).toBeInTheDocument();

    // The CTA carries the quiz result into signup so the banner can greet them.
    const cta = screen.getByRole('link', { name: /track your real numbers/i });
    expect(cta).toHaveAttribute('href', '/signup?from=quiz&spend=60&cpr=6.25');
  });

  it('skips the cost questions and shows the tailored result when the answer is 0', () => {
    renderQuiz();
    fireEvent.click(screen.getByRole('button', { name: '0' }));

    // No Question 2 — straight to the no-spend pitch with the free-tier CTA.
    expect(screen.queryByRole('heading', { name: /average monthly cost/i })).toBeNull();
    expect(
      screen.getByRole('heading', { level: 1, name: /not spending anything/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /get nevarro free/i })).toHaveAttribute(
      'href',
      '/signup?from=quiz',
    );
    // The savings comparison would be nonsense at $0 — it must not render.
    expect(screen.queryByText(/average person spends/i)).toBeNull();
  });

  it('returns to Question 1 from the tailored zero result via Back', () => {
    renderQuiz();
    fireEvent.click(screen.getByRole('button', { name: '0' }));
    fireEvent.click(screen.getByRole('button', { name: /back/i }));

    expect(
      screen.getByRole('heading', { level: 1, name: /how many paid newsletters/i }),
    ).toBeInTheDocument();
    // Revising to a non-zero answer resumes the normal three-question flow.
    fireEvent.click(screen.getByRole('button', { name: '1–2' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /average monthly cost/i }),
    ).toBeInTheDocument();
  });

  it('lets the user go back to revise an earlier answer', () => {
    renderQuiz();
    fireEvent.click(screen.getByRole('button', { name: '3–5' }));
    expect(
      screen.getByRole('heading', { level: 1, name: /average monthly cost/i }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(
      screen.getByRole('heading', { level: 1, name: /how many paid newsletters/i }),
    ).toBeInTheDocument();
  });
});
