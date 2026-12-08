import { describe, expect, it } from 'vitest';
import { classifyTurn } from '../../src/services/ask/turn.js';

describe('classifyTurn', () => {
  describe('social', () => {
    const greetings = [
      'hi',
      'hey',
      'hello',
      'yo',
      'sup',
      'howdy',
      'hi there',
      'hey there',
      'good morning',
      'good afternoon',
      'good evening',
      'morning',
      'evening',
      'how are you',
      "how's it going",
      'you there',
    ];
    it.each(greetings)('treats %j as social', (q) => {
      expect(classifyTurn(q)).toBe('social');
    });

    const closers = [
      'thanks',
      'thank you',
      'ty',
      'thx',
      'cheers',
      'ok',
      'okay',
      'got it',
      'perfect',
      'nevermind',
      'bye',
      'good night',
      'see you',
      'later',
      'test',
      'ping',
    ];
    it.each(closers)('treats %j as social', (q) => {
      expect(classifyTurn(q)).toBe('social');
    });

    it('ignores case, punctuation, and surrounding whitespace', () => {
      expect(classifyTurn('  Hello!!  ')).toBe('social');
      expect(classifyTurn('Good Morning.')).toBe('social');
      expect(classifyTurn('Thanks :)')).toBe('social');
    });

    it('accepts a greeting followed only by filler', () => {
      expect(classifyTurn('hey ask')).toBe('social');
      expect(classifyTurn('hi there again')).toBe('social');
      expect(classifyTurn('hello nevarro')).toBe('social');
    });

    // The reason the social prompt exists: this arrives mid-conversation, after
    // a cited answer, and must not trigger another retrieval.
    it('classifies a thanks that follows a real answer', () => {
      expect(classifyTurn('thanks!')).toBe('social');
    });
  });

  describe('meta', () => {
    const metas = [
      'what can you do',
      'what do you do',
      'who are you',
      'what are you',
      'what is ask',
      "what's this",
      'how does this work',
      'how do i use this',
      'what can i ask',
      'help',
      'are you an ai',
      'are you a bot',
      'what model are you',
    ];
    it.each(metas)('treats %j as meta', (q) => {
      expect(classifyTurn(q)).toBe('meta');
    });

    it('anchors the patterns so a topic sentence containing one stays content', () => {
      expect(classifyTurn('explain how this works in the bond market')).toBe('content');
      expect(classifyTurn('which senders help me understand rates')).toBe('content');
    });
  });

  describe('content — the failure mode that matters', () => {
    // A real question that opens with a greeting token must never be swallowed.
    // There is no prefix matching, so this fails the set lookup as well as the
    // length bail; both are load-bearing and tested separately below.
    it('does not swallow a real question that starts with a greeting', () => {
      expect(classifyTurn('hi what did stratechery say about apple')).toBe('content');
      expect(classifyTurn('hey what came in today')).toBe('content');
    });

    it('rejects a greeting followed by a topic word, regardless of length', () => {
      // Four words — under the bail — so only the "every rest token is filler"
      // rule stands between this and a misfire.
      expect(classifyTurn('hi what about rates')).toBe('content');
      expect(classifyTurn('hello about inflation')).toBe('content');
    });

    it('bails on anything longer than a fragment', () => {
      // Six words of pure filler still classifies; seven never reaches the set.
      expect(classifyTurn('hey there again friend mate all')).toBe('social');
      expect(classifyTurn('hey there again friend mate all everyone')).toBe('content');
    });

    const questions = [
      'what about inflation?',
      'summarize this',
      'what did the fed do',
      "what's new",
      'any news',
      'morning brew',
      'the morning newsletter',
    ];
    it.each(questions)('treats %j as content', (q) => {
      expect(classifyTurn(q)).toBe('content');
    });

    it('treats an empty or punctuation-only question as content', () => {
      expect(classifyTurn('')).toBe('content');
      expect(classifyTurn('   ')).toBe('content');
      expect(classifyTurn('???')).toBe('content');
    });
  });
});
