/**
 * Reading-Home icon set — a SECOND, separately governed glyph list.
 *
 * The core app icon barrel (`packages/ui/src/icons/index.ts`) is deliberately
 * capped at ten glyphs for the dense inbox. The reading Home is a different,
 * more spacious surface (a rail of spaces, a hero, insight chips, a reader)
 * and needs a wider vocabulary. Rather than blow the 10-glyph inbox budget,
 * the Home surface draws from THIS module.
 *
 * Same rules apply here, scoped to this list: every reading-Home glyph import
 * goes through `HomeIcons`; reaching for `lucide-react` directly in a Home
 * component is the wrong instinct. Keep the list tight — a new glyph should
 * earn its place or replace one. Lucide's single-style, round-cap, 1.5-stroke
 * line set matches the prototype's drawing exactly, so we use it rather than
 * hand-rolling SVG paths.
 *
 * Consumed as a namespace so it never collides with the core barrel:
 *   import { HomeIcons } from '@nevarro/ui';
 *   <HomeIcons.Compass size={21} />
 */
export {
  // rail — one per space
  BookOpen, // Home (reading)
  Sparkles, // Assistant
  LayoutGrid, // Library
  Layers, // Stacks
  Compass, // Discover
  CreditCard, // Money & spend
  SlidersHorizontal, // Settings
  Moon, // theme — dark
  Sun, // theme — light
  // top bar
  Search,
  Command,
  // hero + reading actions
  Headphones, // Listen
  ThumbsUp, // more like this
  ThumbsDown, // less like this
  Clock, // read time / snooze
  Archive, // archive
  Check, // caught up / done
  // insight line
  Flame, // reading streak
  Scissors, // newsletters worth pruning
  // affordances
  Plus, // find more
  Pin, // pin a stack to the top of Home — the one affordance for "keep this
  // where I can see it". One glyph for both directions: pinned state is carried
  // by fill/colour and the label, not by a second PinOff icon.
  ChevronRight, // section "more"
  MessageSquare, // send feedback — earns its place for the public beta, where
  // reporting a bug is a first-class action rather than a settings sub-page.
  // If the beta ends and feedback moves back to being buried, retire it.
  // reader overlay
  ArrowLeft, // back / close reader
  ArrowLeftRight, // toggle reading width
  Share2, // share a read
  // assistant space (capability cards)
  Languages, // translate
  ListChecks, // reading assistant / tasks
  Bot, // AI agent
  TrendingUp, // mentions tracker; also "rising" in a stack-review topic chip
  // stack review — the trend arrows on a topic chip. These three plus Sparkles
  // ("new") are the complete set; a chip's trend is one of exactly four states,
  // so this list should not grow for that feature again.
  TrendingDown, // falling
  Minus, // steady
} from 'lucide-react';
